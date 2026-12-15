/* 聖誕村攝影師：拍一張照片的流程圖。
   產圖（OpenAI）→ 換回標準背景、找臉、貼回（本機）→ 人物、場景、接縫、像不像、放大檢查五個檢查員同時看（Claude）
   → 裁判（寫死的規則）→ 先看的檢查員（Haiku）報嚴重問題時請 Opus 複查 → 確認了才重拍 1 次 → 交付分數最高的那張。

   節點都是一般的函式。同一份節點與走法有兩種跑法：LangGraph（lib.StateGraph）與內建的小跑法。
   開頁時先用假的產圖、假的檢查員把整張圖試跑一遍（selfTest：不連網、不花錢）；
   LangGraph 走不出和內建一樣的結果，這一頁就都用內建的。tools/test-graph.js 也會比兩種跑法。

   這個檔不碰畫面、不碰金鑰檔、不直接連 OpenAI。要用的東西都由外面給（deps）：
     lib      { StateGraph, Annotation, START, END, Anthropic, zodOutputFormat, z }（photo-graph-lib.js；可以是 null）
     prompts  PhotoPrompts（photo-prompts.js）
     shoot    async (job, 第幾次, 提示詞) → { ok: true, shot, usage, cost, token } 或 { ok: false, kind, status, code }
              token：經 Supabase 的函式產圖時，函式給的那一次的憑證（沒有就不給）。只留在這一次執行裡，不進狀態
     fit      async (job, shot) → { result, faces: [{ pasted, … 數字 }], imgs: { sent, people, empty, result, 'face:1', 'zhead:1:sent', … } }（換回標準背景、找臉、貼回、裁出要給檢查員看的圖）
     antKey   () → Anthropic 的金鑰（只在呼叫的當下拿，不放進狀態）
     antRelay () → null 或 { url, pass }：經 Supabase 的函式（photo-drop）呼叫 Claude，通行碼放 x-pass、不送金鑰（公司連不到 api.anthropic.com，12/11 傍晚）。有給就不用 antKey
              函式第 6 版起（12/14）要看產圖的憑證：每個請求多帶 x-shot（那一次嘗試的 token）。手機上的網路版沒有通行碼，pass 給空字串，就只帶 x-shot
     now      () → 毫秒（測試時換成假的鐘）
     onStep   (info) → 畫面用來顯示走到哪一步（可以不給）
     check    async (檢查員, 第幾次, ctx) → { score, issues, summary }：假的檢查員（示範頁用）。有給就不連 Anthropic
     effort   { 檢查員: 思考深度 }（考試時比較用；可以不給）；fallbacks: false＝Opus 不開備援；clientOptions＝測試時多給 SDK 的選項
   job：{ style, n, place, frame, clothes, outfits, skin, zoom, imgs: { 'closeup:1', … }, cancelled: () → 布林 }。圖都是 JPEG 的 base64 字串。
        place：哪個地點（hall／street／room／lane／gate，或坐著的 hill）；frame：構圖的數字（photo-bg.js 的 frameOf()，hill 是 photo-sit.js 的），
        提示詞、修正句與檢查員的問法都看它；imgs 在 hill 多一張 body（原照裡的整個人）；
        clothes：中世紀每位穿哪一套（由左到右；後面有「+」的連頭飾一起戴）；outfits：其中有圖、跟著一起送的（沒有就是整組用文字畫）。檢查員看的一律是文字；
        skin：有勾膚色校正時是 'orig' 或 'lighter'（提示詞多一段膚色句）；zoom：false＝這次不做放大檢查。

   狀態只放數字與代碼（可以整個複製出來比對）；照片的像素放在這一次執行自己的清單裡，不進狀態。
   一般腳本：瀏覽器裡是全域的 PhotoGraph，Node 裡是 module.exports。 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PhotoGraph = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var VERSION = '10';
  var LIMITS = { retakes: 1, timeoutMs: 40000, retries: 1, maxFixes: 4 };
  var FALLBACK_BETA = 'server-side-fallback-2026-07-01';
  var CHECK_NODES = ['person', 'scene', 'seam', 'likeness', 'zoom'];   // 同時看的五個
  // 每百萬 token 的美元價（Anthropic 價目頁，2026-12-11；Haiku 是提示 10 萬 token 以內的價；Opus 4.8 是備援接手時的價）
  var PRICE = {
    'claude-haiku-5-5': { input: 0.10e-6, output: 0.50e-6 },
    'claude-opus-5-5': { input: 4e-6, output: 20e-6 },
    'claude-opus-4-8': { input: 5e-6, output: 25e-6 }
  };
  // 一個有效的檢查都沒有的那次嘗試的分數。確認有嚴重問題的最高只有 5 − 2 = 3，所以沒檢查到的重拍一定排在它前面。
  var UNCHECKED_SCORE = 3.5;

  /* 重拍時加進提示詞的修正句：只能從這張清單挑，不讓模型自己改提示詞。
     每一句都只是把原本提示詞已經有的要求再講一次；沒有一句要求改臉、改表情、改姿勢。
     清單裡沒有的代碼（例如「其他」）重拍時不加句子。{PEOPLE} 由人數填。 */
  var FIXES = {
    extra_person: 'People: there was an extra person. Exactly {PEOPLE} in the foreground, the ones in Image 1 and nobody else.',
    missing_person: 'People: someone was missing. The picture shows exactly {PEOPLE} in the foreground, the same as in Image 1.',
    person_moved: 'Position and size: someone was moved or resized. Each person stays exactly where they are in Image 1, at the same size.',
    person_resized: 'Position and size: someone was moved or resized. Each person stays exactly where they are in Image 1, at the same size.',
    pose_changed: 'Pose: a pose was changed. Keep every pose, arm and hand exactly as in Image 1.',
    hands_wrong: 'Hands: copy the hands exactly from Image 1; do not redraw them.',
    feet_wrong: 'Feet: the legs or feet were wrong. Every leg and every foot is where it is in Image 1, each foot at the end of its own leg, and there are no others.',
    missing_at_head: 'Heads: a part of a head was missing. Every head is whole, with the same outline of hair or hat as in Image 1.',
    head_too_big: 'Proportions: a head was the wrong size. Each head keeps exactly the size it has in Image 1; do not enlarge or shrink heads.',
    head_too_small: 'Proportions: a head was the wrong size. Each head keeps exactly the size it has in Image 1; do not enlarge or shrink heads.',
    body_reshaped: 'Proportions: a body was reshaped. Keep every body exactly as in Image 1; do not stretch, slim or shorten anyone.',
    clothes_changed: 'Clothes: the clothes were changed. Keep the same garments and colors as in Image 1.',
    modern_clothes_left: 'Clothes: modern items were left over. Replace every modern garment and bag with the historical dress described above.',
    hair_covered: 'Hair: a new hat or hood covered the hair. No new hats, hoods or headscarves; every head and hairline stays as in the photo.',
    photo_left: "Background: parts of the photo's own background were left. Inside the pasted rectangle only the people stay; everywhere else in it, show the scene exactly as in Image 2.",
    floating: 'Ground: the people did not stand on the ground. Where their feet are in the picture, they stand firmly on the ground of the scene, with a soft contact shadow under each shoe.',
    light_mismatch: 'Light: the light on the people did not fit the scene. Light them the way the scene lights them, as described above; the scene stays as in Image 2, and faces, features and expressions do not change.',
    faces_too_dark: 'Exposure: the people were too dark. Expose the picture for the people: their faces are clear and about as bright as in Image 1; the scene stays as in Image 2.',
    orange_cast: 'Color: the people looked orange. They keep the skin tones they have in Image 1; the warm lights do not tint them.',
    cutout_halo: 'Edges: there was an outline around the people. Their edges meet the scene naturally, with no bright or dark rim.',
    text_or_logo: 'No text: there was text or a logo in the picture. Do not add any text, letters, numbers, logos or watermark.',
    malformed_object: 'Objects: something next to the people was malformed. Around them, show the scene exactly as in Image 2.',
    extra_figure_near: 'Nobody and nothing extra near the people: around them, show the scene exactly as in Image 2.',
    not_photographic: 'Style: the people did not look like a photograph. They stay a real photograph of themselves.',
    style_mixed: 'Style: the people and the background were in different styles. Draw the people in the same hand-drawn style as the painting.',
    tone_mismatch: 'Color: the skin tones were changed. The people keep the skin brightness and color they have in Image 1, on the face, neck and hands alike.',
    doubled_features: 'Position and size: a head was moved or resized. Each head stays exactly where it is in Image 1, at exactly the same size.',
    face_shifted: 'Position and size: a head was moved or resized. Each head stays exactly where it is in Image 1, at exactly the same size.',
    face_size_off: 'Position and size: a head was moved or resized. Each head stays exactly where it is in Image 1, at exactly the same size.',
    hair_differs: 'Hair: the hair was changed. Each person keeps exactly the hair they have in Image 1 and in their close-up.',
    glasses_differ: 'Glasses: only whoever wears glasses in Image 1 wears them, with the same frames.',
    face_shape_differs: 'Faces: a face was changed. Copy every face exactly from Image 1 and its close-up; do not change any feature.',
    eyes_enlarged: 'Faces: a face was changed. Copy every face exactly from Image 1 and its close-up; do not change any feature.',
    eyes_differ: 'Faces: a face was changed. Copy every face exactly from Image 1 and its close-up; do not change any feature.',
    nose_mouth_differ: 'Faces: a face was changed. Copy every face exactly from Image 1 and its close-up; do not change any feature.',
    expression_differs: 'Faces: a face was changed. Copy every face exactly from Image 1 and its close-up; do not change any feature.',
    looks_younger: 'Faces: a face was changed. Copy every face exactly from Image 1 and its close-up; do not change any feature.',
    skin_tone_differs: 'Color: the skin tones were changed. The people keep the skin brightness and color they have in Image 1, on the face, neck and hands alike.'
  };
  /* 鐘樓坡（坐著）：Image 1 只有頭和灰色假人、Image 2 是原照、Image 4 才是空的背景，所以這幾句換一種寫法。
     其餘照上面的；一樣沒有一句要求改臉、改表情。 */
  var FIXES_SIT = {
    person_moved: 'Position and size: the person was moved or resized. The head stays exactly where it is in Image 1, at the same size, and the body stays where the grey dummy is.',
    person_resized: 'Position and size: the person was moved or resized. The head stays exactly where it is in Image 1, at the same size, and the body stays where the grey dummy is.',
    pose_changed: 'Pose: the pose was wrong. The person sits on the low stone wall as described under Pose above, with the seat, the knees and the shoes where the grey dummy has them.',
    hands_wrong: 'Hands: the hands were wrong. The person has exactly two arms and two hands, each hand with five fingers and joined to its own arm through its own sleeve, as described under Pose above.',
    feet_wrong: 'Feet: the legs or feet were wrong. The person has exactly two legs and two feet, each foot at the end of its own leg, where the grey dummy has them.',
    body_reshaped: 'Proportions: the body had the wrong size or shape. It fills the place of the grey dummy and has the build the person has in Image 2.',
    clothes_changed: 'Clothes: the clothes were changed. Keep the same garments and colors as in Image 2.',
    photo_left: "Background: parts of the photo's own background or of the grey dummy were left. Around the person, show the scene exactly as in Image 4.",
    floating: 'Seat: the person did not really sit on the wall. The seat rests on top of the low stone wall, where the grey dummy sits, with a soft contact shadow on the stone.',
    light_mismatch: 'Light: the light on the person did not fit the scene. Light them the way the scene lights them, as described above; the scene stays as in Image 4, and the face, the features and the expression do not change.',
    faces_too_dark: 'Exposure: the person was too dark. Expose the picture for the person: the face is clear and about as bright as in Image 1; the scene stays as in Image 4.',
    malformed_object: 'Objects: something next to the person was malformed. Around them, show the scene exactly as in Image 4.',
    extra_figure_near: 'Nobody and nothing extra near the person: around them, show the scene exactly as in Image 4.'
  };
  // 中世紀：衣服本來就是故意換的，修正句說的是「穿對那一套」（用圖、用文字都說得通）
  var FIXES_VINTAGE = {
    clothes_changed: 'Clothes: someone wore the wrong clothes. Each person wears exactly the outfit given for them under Clothes above: the same garments, colors and trims, and nobody wears the clothes of another person.'
  };
  // 中世紀有人戴新的頭飾：頭髮、頭的輪廓本來就會多一頂，修正句不能叫它照原照的輪廓、拿掉帽子
  var FIXES_HATS = {
    missing_at_head: 'Heads: a part of a head or of the headwear was missing. Every head and every piece of headwear is whole, and the hair below the headwear has the same outline as in Image 1.',
    hair_covered: 'Headwear: it covered too much, or someone wore headwear that was not given to them. Only the headwear given under Clothes above; it sits high on the head with its front edge at the hairline, and the forehead, the bangs and the hair beside the face stay in full view, exactly as in the photo.'
  };
  // 多出來的東西：頁面上用「塗掉」就清得掉，不花錢也不用再等
  var ERASABLE = ['extra_at_head', 'leftover_near'];
  // 只標出來，不為它們重拍：前兩種是本機貼臉造成的，重拍改不了；後兩種自己塗掉就好
  var NO_RETAKE = ['edge_visible', 'sharpness_mismatch'].concat(ERASABLE);
  // 檢查員說「小」也提醒一聲的：帽子多一顆毛球看起來像帽子的一部分，會說小。12/13 考 17 張，乾淨的 10 張沒有一張報這一種；旁邊的小斑點乾淨的也會報，所以不放
  var HINTS = ['extra_at_head'];
  /* 人被移動、放大縮小：那個人的臉有貼回就不算問題，不複查、不重拍、交付時也不標。找臉會在成品裡整張找，臉照樣貼回原照的；
     12/12 的實驗裡，框裁緊時模型常把人往下移，重拍也一樣（research/composite-lab-2026-12-12/log.md）。
     第 0 位（整張）的只在每張臉都貼回時才不算；動畫不貼臉，照舊。 */
  var MOVED = ['person_moved', 'person_resized'];

  function peopleWord(n) { return n === 1 ? 'one person' : n + ' people'; }

  function fixSentences(codes, n, sit, style, hats) {
    var out = [];
    (codes || []).forEach(function (c) {
      var s = (style === 'vintage' && FIXES_VINTAGE[c]) || (style === 'vintage' && hats && FIXES_HATS[c]) || (sit && FIXES_SIT[c]) || FIXES[c];
      if (!s) return;
      s = s.split('{PEOPLE}').join(peopleWord(n));
      if (out.indexOf(s) < 0 && out.length < LIMITS.maxFixes) out.push(s);
    });
    return out;
  }

  function copyWith(obj, patch) {
    var o = {}, k;
    for (k in (obj || {})) o[k] = obj[k];
    for (k in (patch || {})) o[k] = patch[k];
    return o;
  }
  function withAttempt(state, attempt, patch) {
    var list = state.attempts.slice();
    list[attempt] = copyWith(list[attempt], patch);
    return list;
  }

  // ---------- 裁判（寫死的規則，不是模型） ----------
  function checksOf(state, attempt) {
    return state.checks.filter(function (c) { return c.attempt === attempt; });
  }
  // 有效的回答裡標成嚴重的問題；同一個代碼、同一個人只算一次
  function seriousFlags(checks, want) {
    var out = [], seen = {};
    checks.forEach(function (c) {
      if (!c.ok || !want(c)) return;
      c.answer.issues.forEach(function (it) {
        var k = it.code + '/' + it.person;
        if (it.serious && !seen[k]) { seen[k] = 1; out.push({ checker: c.checker, code: it.code, person: it.person }); }
      });
    });
    return out;
  }
  function firstPass(c) { return c.checker !== 'review' && c.first; }      // Haiku 先看的：嚴重問題要複查過才算數
  function finalWord(c) { return c.checker !== 'review' && !c.first; }     // Opus 自己看的（像不像、放大檢查）：它說嚴重就算數
  function isReview(c) { return c.checker === 'review'; }
  // 不嚴重、但值得提醒的（HINTS）：只收 Opus 自己看的，已經標成嚴重的不重複
  function smallHints(state, attempt, shown) {
    var out = [];
    checksOf(state, attempt).forEach(function (c) {
      if (!c.ok || !finalWord(c)) return;
      c.answer.issues.forEach(function (it) {
        var same = function (f) { return f.code === it.code && f.person === it.person; };
        if (!it.serious && HINTS.indexOf(it.code) >= 0 && !shown.some(same) && !out.some(same)) out.push({ checker: c.checker, code: it.code, person: it.person });
      });
    });
    return out;
  }
  function movedButPasted(state, f) {
    if (MOVED.indexOf(f.code) < 0) return false;
    var faces = (state.attempts[state.attempt] || {}).faces || [];
    if (f.person >= 1) return !!(faces[f.person - 1] && faces[f.person - 1].pasted);
    return faces.length > 0 && faces.every(function (x) { return !!(x && x.pasted); });
  }
  function keep(state, flags) {
    return flags.filter(function (f) { return !movedButPasted(state, f); });
  }
  function addFlags(list, more) {
    more.forEach(function (f) {
      if (!list.some(function (g) { return g.code === f.code && g.person === f.person; })) list.push(f);
    });
    return list;
  }

  /* 一次嘗試的分數：有效的檢查員分數（0～5）平均；確認的嚴重問題每個扣 2，塗得掉的只扣 0.5（手畫錯的那張不能贏過頭上多一點東西的）；
     沒複查過的嚴重問題每個扣 1。複查員自己的分數不算（重拍那張沒有複查，算進去兩張就不能比）。 */
  function scoreOf(state, attempt) {
    var cs = checksOf(state, attempt).filter(function (c) { return c.ok && c.checker !== 'review'; });
    if (!cs.length) return UNCHECKED_SCORE;
    var a = state.attempts[attempt] || {};
    var mean = cs.reduce(function (s, c) { return s + c.answer.score; }, 0) / cs.length;
    var off = (a.confirmed || []).reduce(function (s, f) { return s + (ERASABLE.indexOf(f.code) >= 0 ? 0.5 : 2); }, 0);
    return Math.round((mean - off - (a.unreviewed || []).length) * 1000) / 1000;
  }

  /* 五個檢查員都回來之後：
     第 1 次嘗試、先看的檢查員報了嚴重問題 → 請 Opus 複查；
     其餘 → 直接決定。重拍那張不複查：先看的檢查員報的嚴重問題記成「沒複查過」。 */
  function judge(state) {
    var cur = checksOf(state, state.attempt);
    var first = keep(state, seriousFlags(cur, firstPass));
    if (state.attempt === 0 && first.length) return { next: 'review', flags: first };
    return decide(state, keep(state, seriousFlags(cur, finalWord)), first);
  }

  /* 複查回來之後：複查確認的，加上 Opus 自己看出來的，才算數。
     複查自己失敗（逾時、被擋）就當沒確認：不為先看的檢查員報的問題重拍，但交付時照樣標出來。 */
  function afterReview(state) {
    var cur = checksOf(state, state.attempt);
    var rv = cur.filter(isReview)[0];
    var confirmed = keep(state, seriousFlags(cur, finalWord));
    if (rv && rv.ok) return decide(state, addFlags(confirmed, keep(state, seriousFlags([rv], isReview))), []);
    return decide(state, confirmed, keep(state, seriousFlags(cur, firstPass)));
  }

  function decide(state, confirmed, unreviewed) {
    var attempts = withAttempt(state, state.attempt, { confirmed: confirmed, unreviewed: unreviewed });
    var worth = confirmed.filter(function (f) { return NO_RETAKE.indexOf(f.code) < 0; });
    if (state.attempt === 0 && worth.length && LIMITS.retakes >= 1) {
      var codes = [];
      worth.forEach(function (f) { if (codes.indexOf(f.code) < 0) codes.push(f.code); });
      return { next: 'shoot', attempts: attempts, fixes: codes, flags: [] };
    }
    return { next: 'deliver', attempts: attempts, flags: [] };
  }

  /* 交付：分數最高的那張；一樣高給後拍的（它帶著修正句）。
     verdict：pass＝該看的檢查員都看了、沒有嚴重問題；partial＝只有一部分檢查員看到；unchecked＝沒檢查到；
              flagged＝有嚴重問題（旁邊要標出來）；none＝沒有照片可給。
     hints：說「小」但值得提醒的（HINTS），不影響 verdict。 */
  function pick(state) {
    var best = -1, bestScore = -Infinity, attempts = state.attempts.slice();
    for (var i = 0; i < attempts.length; i++) {
      if (!attempts[i] || !attempts[i].fitted) continue;
      var s = scoreOf(state, i);
      attempts[i] = copyWith(attempts[i], { score: s });
      if (s >= bestScore) { bestScore = s; best = i; }
    }
    if (best < 0) return { delivered: -1, verdict: 'none', shown: [], hints: [], checked: 0, expected: 0, attempts: attempts };
    var a = attempts[best];
    var ran = checksOf(state, best).filter(function (c) { return c.checker !== 'review' && !c.skipped; });
    var valid = ran.filter(function (c) { return c.ok; }).length;
    var shown = (a.confirmed || []).concat(a.unreviewed || []);
    var verdict = shown.length ? 'flagged' : !valid ? 'unchecked' : valid < ran.length ? 'partial' : 'pass';
    return { delivered: best, verdict: verdict, shown: shown, hints: smallHints(state, best, shown), checked: valid, expected: ran.length, attempts: attempts };
  }

  // ---------- 呼叫一個檢查員（Anthropic 官方 SDK） ----------
  function classify(L, e) {
    var A = L.Anthropic;
    if (A.APIConnectionTimeoutError && e instanceof A.APIConnectionTimeoutError) return { why: 'timeout', status: 0 };
    if (A.APIConnectionError && e instanceof A.APIConnectionError) return { why: 'network', status: 0 };
    if (A.APIError && e instanceof A.APIError) {
      // Supabase 的函式自己擋下的，內容是 { error: 代碼 }；Anthropic 的錯誤內容是 { type: 'error', error: { … } }
      var b = e.error, rc = b && typeof b.error === 'string' && /^[a-z_]{1,20}$/.test(b.error) ? b.error : '';
      return { why: rc ? 'relay_' + rc : 'http_' + (e.status || 0), status: e.status || 0 };
    }
    return { why: 'error', status: 0 };
  }
  function blankCheck(name, attempt) {
    return { checker: name, attempt: attempt, ok: false, skipped: false, first: false, answer: null, why: '', status: 0, model: '', usage: { input: 0, output: 0 }, cost: 0, ms: 0, fallback: false };
  }

  /* 回傳 { checker, attempt, ok, skipped, first, answer, why, status, model, usage: { input, output }, cost, ms, fallback }。
     ok 是 false 就是「沒檢查」：逾時、連不到、被擋下（refusal）、被截斷、格式不對，全部一樣處理，不丟錯。
     用 messages.create 不用 parse：SDK 的 parse 遇到被擋下或被截斷的回答會直接丟錯，拿不到結束原因。 */
  async function callChecker(run, name, attempt, ctx, imgs) {
    var d = run.deps, L = d.lib, P = d.prompts;
    var out = blankCheck(name, attempt);
    var req = P.checkerRequest(name, ctx);
    if (!req) { out.skipped = true; out.why = 'nothing_to_check'; return out; }
    out.model = req.model;
    out.first = req.model === P.HAIKU;
    if (!L || !L.Anthropic || !L.z || !L.zodOutputFormat) { out.why = 'no_lib'; return out; }
    var relay = d.antRelay ? d.antRelay() : null;
    var key = relay ? 'relay' : d.antKey ? d.antKey() : '';
    if (!key) { out.why = 'no_key'; return out; }
    var content = [];
    for (var i = 0; i < req.content.length; i++) {
      var p = req.content[i];
      if (p.type === 'image') {
        if (!imgs[p.key]) { out.why = 'no_image'; return out; }
        content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: imgs[p.key] } });
      } else content.push({ type: 'text', text: p.text });
    }
    var effort = (d.effort && d.effort[name]) || req.effort;
    var params = {
      model: req.model, max_tokens: req.maxTokens, system: req.system,
      output_config: { effort: effort, format: L.zodOutputFormat(P.answerSchema(L.z, name)) },
      messages: [{ role: 'user', content: content }]
    };
    var each = req.timeoutMs ? { timeout: req.timeoutMs, maxRetries: 0 } : {};     // 放大檢查等得比較久，逾時就算了，不再送一次
    // 經函式：帶這一次嘗試產圖時拿到的憑證（函式憑它放行，也憑它算這張照片問了幾次）
    var token = relay ? (run.heavy[attempt] || {}).token : '';
    if (token) each.headers = { 'x-shot': token };
    var t0 = d.now();
    try {
      if (!run.client) {
        var copt = { apiKey: key, dangerouslyAllowBrowser: true, timeout: LIMITS.timeoutMs, maxRetries: LIMITS.retries };
        if (relay) {
          // 經 Supabase 的函式：送到 <函式網址>/claude/v1/messages，通行碼放 x-pass（網路版沒有通行碼，就不帶）；不送 Authorization（真的金鑰在函式的 Secrets）
          copt.baseURL = String(relay.url).replace(/\/+$/, '') + '/claude';
          copt.defaultHeaders = relay.pass ? { 'x-pass': relay.pass, authorization: null } : { authorization: null };
        }
        for (var ck in (d.clientOptions || {})) copt[ck] = d.clientOptions[ck];   // 測試用（換掉 fetch）
        run.client = new L.Anthropic(copt);
      }
      var r;
      if (req.model === P.OPUS && run.shared.fallbacks) {
        // Opus：開伺服器端備援（被安全檢查擋下時改由備用模型回答）。和固定格式不能併用時（回 400）退回不帶備援，之後也不再帶。
        try {
          r = await run.client.beta.messages.create(copyWith(params, { betas: [FALLBACK_BETA], fallbacks: 'default' }), each);
        } catch (e1) {
          var c1 = classify(L, e1);
          if (c1.status !== 400 || c1.why === 'relay_max_tokens') throw e1;     // 後面那個：函式還是舊版，嫌回答的上限太大，拿掉備援也一樣
          run.shared.fallbacks = false;
          r = await run.client.messages.create(params, each);
        }
      } else r = await run.client.messages.create(params, each);
      out.ms = d.now() - t0;
      out.model = r.model || req.model;
      var u = r.usage || {};
      out.usage = { input: u.input_tokens || 0, output: u.output_tokens || 0 };
      var price = PRICE[out.model] || PRICE[req.model];
      out.cost = price ? Math.round((out.usage.input * price.input + out.usage.output * price.output) * 1e6) / 1e6 : 0;
      out.fallback = (u.iterations || []).some(function (x) { return x && x.type === 'fallback_message'; });
      // 先看結束原因，再讀內容
      if (r.stop_reason !== 'end_turn') {
        out.why = r.stop_reason === 'refusal' ? 'refusal' : r.stop_reason === 'max_tokens' ? 'max_tokens' : 'stopped';
        return out;
      }
      var blocks = r.content || [], from = 0;
      for (var j = 0; j < blocks.length; j++) if (blocks[j] && blocks[j].type === 'fallback') from = j + 1;   // 換過模型的話，只讀最後接手的那一段
      var text = blocks.slice(from).filter(function (b) { return b && b.type === 'text'; }).map(function (b) { return b.text; }).join('');
      var obj;
      try { obj = JSON.parse(text); } catch (e2) { out.why = 'bad_json'; return out; }
      var ans = P.normalizeAnswer(name, obj, ctx.n);
      if (!ans) { out.why = 'bad_format'; return out; }
      out.ok = true;
      out.answer = ans;
      return out;
    } catch (e) {
      var c = classify(L, e);
      out.ms = d.now() - t0;
      out.why = c.why;
      out.status = c.status;
      return out;
    }
  }

  // 假的檢查員（示範頁、開頁試跑）：不連網。回答照樣過同一道格式檢查。
  async function fakeChecker(run, name, attempt, ctx) {
    var d = run.deps, P = d.prompts;
    var out = blankCheck(name, attempt);
    var req = P.checkerRequest(name, ctx);
    if (!req) { out.skipped = true; out.why = 'nothing_to_check'; return out; }
    out.model = 'fake';
    out.first = req.model === P.HAIKU;
    var t0 = d.now(), obj;
    try { obj = await d.check(name, attempt, ctx); } catch (e) { out.ms = d.now() - t0; out.why = 'error'; return out; }
    out.ms = d.now() - t0;
    var ans = obj ? P.normalizeAnswer(name, obj, ctx.n) : null;
    if (!ans) { out.why = 'bad_format'; return out; }
    out.ok = true;
    out.answer = ans;
    return out;
  }
  function runChecker(run, name, attempt, ctx, imgs) {
    return run.deps.check ? fakeChecker(run, name, attempt, ctx) : callChecker(run, name, attempt, ctx, imgs);
  }

  // ---------- 節點 ----------
  // 每個節點拿到狀態，回傳要改的欄位。checks、events 是累加的；同時跑的五個檢查員只寫這兩欄。
  function makeNodes(run) {
    var d = run.deps, job = run.job, P = d.prompts;
    function step(node, attempt, phase, extra) {
      if (!d.onStep) return;
      try { d.onStep(copyWith({ node: node, attempt: attempt, phase: phase }, extra)); } catch (e) { /* 畫面的問題不影響流程 */ }
    }
    function cancelled() { return !!(job.cancelled && job.cancelled()); }
    function ctxOf(state) {
      var a = state.attempts[state.attempt] || {};
      return { style: job.style, n: job.n, place: job.place, frame: job.frame, clothes: job.clothes || [], pasted: (a.faces || []).map(function (f) { return !!f.pasted; }), zoom: job.zoom !== false, flags: state.flags || [] };
    }
    function imgsOf(state) {
      return copyWith(job.imgs, (run.heavy[state.attempt] || {}).imgs);
    }

    var nodes = {};

    nodes.shoot = async function (state) {
      var attempt = state.attempts.length;
      if (cancelled()) return { cancelled: true, next: 'deliver' };
      step('shoot', attempt, 'start');
      var t0 = d.now();
      var prompt = P.shootPrompt(job.style, job.n, { place: job.place, frame: job.frame, clothes: job.clothes, outfits: job.outfits, skin: job.skin, fixes: fixSentences(state.fixes, job.n, !!(job.frame && job.frame.sit), job.style, P.anyHat(job.clothes)) });
      var r;
      try { r = await d.shoot(job, attempt, prompt); } catch (e) { r = { ok: false, kind: 'error', status: 0, code: '' }; }
      var ms = d.now() - t0;
      if (cancelled()) return { cancelled: true, next: 'deliver' };
      if (!r || !r.ok) {
        r = r || {};
        step('shoot', attempt, 'end', { ok: false });
        // 產圖失敗不自動重送。第 2 次（重拍）失敗時，交付第 1 次的。
        return { error: { node: 'shoot', attempt: attempt, kind: r.kind || 'error', status: r.status || 0, code: r.code || '' }, next: 'deliver',
          events: [{ node: 'shoot', attempt: attempt, ms: ms, ok: false }] };
      }
      run.heavy[attempt] = { shot: r.shot, token: typeof r.token === 'string' ? r.token : '' };
      step('shoot', attempt, 'end', { ok: true });
      return { attempt: attempt, next: 'fit', attempts: withAttempt(state, attempt, { index: attempt, fixes: state.fixes.slice(), shootMs: ms, usage: r.usage || null, cost: r.cost || 0, fitted: false }),
        events: [{ node: 'shoot', attempt: attempt, ms: ms, ok: true }] };
    };

    nodes.fit = async function (state) {
      var attempt = state.attempt;
      if (cancelled()) return { cancelled: true };
      step('fit', attempt, 'start');
      var t0 = d.now(), r;
      try { r = await d.fit(job, run.heavy[attempt].shot); } catch (e) { r = null; }
      var ms = d.now() - t0;
      if (!r) {
        // 本機這一步出錯：把模型畫的那張原樣當成品，臉都算沒貼回
        var none = [];
        for (var i = 0; i < job.n; i++) none.push({ pasted: false, why: 'fit_error' });
        run.heavy[attempt].result = run.heavy[attempt].shot;
        run.heavy[attempt].imgs = {};
        step('fit', attempt, 'end', { ok: false });
        return { attempts: withAttempt(state, attempt, { faces: none, fitted: true, fitError: true }), events: [{ node: 'fit', attempt: attempt, ms: ms, ok: false }] };
      }
      run.heavy[attempt].result = r.result;
      run.heavy[attempt].imgs = r.imgs || {};
      step('fit', attempt, 'end', { ok: true });
      return { attempts: withAttempt(state, attempt, { faces: r.faces, fitted: true }), events: [{ node: 'fit', attempt: attempt, ms: ms, ok: true }] };
    };

    CHECK_NODES.forEach(function (name) {
      nodes[name] = async function (state) {
        var attempt = state.attempt;
        if (state.cancelled || cancelled()) return { checks: [], events: [] };
        step(name, attempt, 'start');
        var r = await runChecker(run, name, attempt, ctxOf(state), imgsOf(state));
        step(name, attempt, 'end', { ok: r.ok, skipped: r.skipped });
        return { checks: [r], events: [{ node: name, attempt: attempt, ms: r.ms, ok: r.ok }] };
      };
    });

    nodes.judge = async function (state) {
      if (state.cancelled || cancelled()) return { cancelled: true, next: 'deliver' };
      return judge(state);
    };

    nodes.review = async function (state) {
      var attempt = state.attempt;
      if (cancelled()) return { cancelled: true, next: 'deliver' };
      step('review', attempt, 'start');
      var r = await runChecker(run, 'review', attempt, ctxOf(state), imgsOf(state));
      step('review', attempt, 'end', { ok: r.ok });
      var dec = afterReview({ attempt: state.attempt, attempts: state.attempts, checks: state.checks.concat([r]) });
      dec.checks = [r];
      dec.events = [{ node: 'review', attempt: attempt, ms: r.ms, ok: r.ok }];
      return dec;
    };

    nodes.deliver = async function (state) {
      if (state.cancelled || cancelled()) return { cancelled: true, delivered: -1, verdict: 'cancelled' };
      var p = pick(state);
      step('deliver', p.delivered, 'end', { verdict: p.verdict });
      return p;
    };

    return nodes;
  }

  // 走法（兩種跑法共用）
  function afterShoot(state) { return state.next === 'deliver' ? 'deliver' : 'fit'; }   // 產圖失敗或取消就直接收尾
  function afterJudge(state) { return state.next; }          // review｜shoot｜deliver
  function afterReviewRoute(state) { return state.next; }    // shoot｜deliver

  function initialState() {
    return { attempt: 0, attempts: [], checks: [], events: [], fixes: [], flags: [], next: '', error: null, cancelled: false,
      delivered: -1, verdict: '', shown: [], hints: [], checked: 0, expected: 0 };
  }
  var APPEND = { checks: 1, events: 1 };
  function merge(state, patch) {
    for (var k in patch) {
      if (APPEND[k]) state[k] = state[k].concat(patch[k] || []);
      else state[k] = patch[k];
    }
    return state;
  }

  // 內建的跑法：一步一步走，同時的五個用 Promise.all
  async function runBuiltin(nodes) {
    var state = initialState(), cur = ['shoot'], guard = 0;
    while (cur.length) {
      if (++guard > 25) throw new Error('graph did not stop');
      var patches = await Promise.all(cur.map(function (n) { return nodes[n](state); }));
      patches.forEach(function (p) { merge(state, p); });
      var first = cur[0];
      if (first === 'shoot') cur = [afterShoot(state)];
      else if (first === 'fit') cur = CHECK_NODES.slice();
      else if (CHECK_NODES.indexOf(first) >= 0) cur = ['judge'];
      else if (first === 'judge') cur = [afterJudge(state)];
      else if (first === 'review') cur = [afterReviewRoute(state)];
      else cur = [];
    }
    return state;
  }

  // LangGraph 的跑法：同樣的節點、同樣的走法
  async function runLangGraph(nodes, L) {
    var A = L.Annotation, init = initialState(), spec = {};
    Object.keys(init).forEach(function (k) {
      spec[k] = APPEND[k]
        ? A({ reducer: function (a, b) { return a.concat(b || []); }, default: function () { return []; } })
        : A({ reducer: function (a, b) { return b; }, default: function () { return init[k]; } });
    });
    var g = new L.StateGraph(A.Root(spec));
    ['shoot', 'fit', 'judge', 'review', 'deliver'].concat(CHECK_NODES).forEach(function (n) { g.addNode(n, nodes[n]); });
    g.addEdge(L.START, 'shoot');
    g.addConditionalEdges('shoot', afterShoot, ['fit', 'deliver']);
    CHECK_NODES.forEach(function (n) { g.addEdge('fit', n); });
    g.addEdge(CHECK_NODES, 'judge');
    g.addConditionalEdges('judge', afterJudge, ['review', 'shoot', 'deliver']);
    g.addConditionalEdges('review', afterReviewRoute, ['shoot', 'deliver']);
    g.addEdge('deliver', L.END);
    var out = await g.compile().invoke({ attempt: 0 }, { recursionLimit: 25 });
    var state = initialState();
    for (var k in state) if (out[k] !== undefined) state[k] = out[k];
    return state;
  }

  // 比對用：同時跑的五個檢查員誰先寫進去不重要，毫秒也不比
  function canon(state) {
    var s = JSON.parse(JSON.stringify(state));
    function key(c) { return c.attempt + '/' + (c.checker || c.node); }
    function byKey(a, b) { return key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0; }
    s.checks.sort(byKey);
    s.events.sort(byKey);
    s.checks.concat(s.events).forEach(function (x) { x.ms = 0; });
    s.attempts.forEach(function (a) { if (a) a.shootMs = 0; });
    return s;
  }

  /* 建一個攝影師。shared 記著這一頁開著的期間不變的事（備援能不能用、LangGraph 能不能用、開頁試跑的結果）。
     run(job, { runner: 'auto'｜'langgraph'｜'builtin' }) → { state, heavy, runner }
       state.delivered 是交付第幾次（-1＝沒有照片可給）；heavy[i] = { shot, result, imgs }。
       auto：先試跑（只做一次）；LangGraph 可用就用它。跑到一半壞掉不重拍（免得多花一次錢），把手上有的交出去，
             runner 會是 'langgraph-recovered' 或 'builtin-recovered'。
       指定 langgraph 或 builtin：不試跑、不換跑法，出錯就丟出來（測試用）。 */
  function create(given) {
    var deps = copyWith(given, {});
    if (!deps.now) deps.now = function () { return Date.now(); };
    var shared = { fallbacks: deps.fallbacks !== false, langgraph: null, selfTest: null };
    function hasLangGraph() { var L = deps.lib; return !!(L && L.StateGraph && L.Annotation && L.START && L.END); }

    function newRun(d, job, sh) {
      var r = { deps: d, job: job, heavy: [], client: null, shared: sh, patches: [], raw: null, nodes: {} };
      r.raw = makeNodes(r);
      Object.keys(r.raw).forEach(function (n) {
        r.nodes[n] = async function (state) { var p = await r.raw[n](state); r.patches.push(p); return p; };
      });
      return r;
    }

    /* 開頁試跑：假的產圖、假的找臉、假的檢查員，整張圖每條路都走到
       （第 1 次場景被報嚴重 → 複查確認 → 重拍 → 通過）。不連網、不花錢、不用金鑰。 */
    async function selfTest() {
      var res = { ok: false, why: '', ms: 0 }, t0 = deps.now();
      function stub() {
        var tick = 0;
        var bad = { score: 2, issues: [{ code: 'photo_left', person: 0, serious: true, note: '' }], summary: '' };
        var good = { score: 5, issues: [], summary: '' };
        return newRun({
          lib: deps.lib, prompts: deps.prompts, now: function () { return ++tick; },
          check: async function (name, attempt) { return (name === 'scene' && attempt === 0) || name === 'review' ? bad : good; },
          shoot: async function () { return { ok: true, shot: {} }; },
          fit: async function () { return { result: {}, faces: [{ pasted: true }, { pasted: false }], imgs: {} }; }
        }, { style: 'real', n: 2, place: 'hall', frame: { full: true, head: 0.5, figure: 0.45, headPx: 60, edges: false }, imgs: {} }, { fallbacks: false });
      }
      if (!hasLangGraph()) res.why = 'no_lib';
      else {
        try {
          var a = await runBuiltin(stub().nodes);
          var b = await runLangGraph(stub().nodes, deps.lib);
          var right = a.attempts.length === 2 && a.delivered === 1 && a.verdict === 'pass' && a.checks.length === 11;
          var same = JSON.stringify(canon(a)) === JSON.stringify(canon(b));
          res.ok = right && same;
          res.why = res.ok ? '' : !right ? 'wrong_result' : 'different_result';
        } catch (e) { res.why = 'threw'; }
      }
      res.ms = deps.now() - t0;
      shared.langgraph = res.ok;
      shared.selfTest = res;
      return res;
    }

    async function run(job, opts) {
      var want = (opts && opts.runner) || 'auto';
      var r = newRun(deps, job, shared);
      if (want === 'langgraph') return { state: await runLangGraph(r.nodes, deps.lib), heavy: r.heavy, runner: 'langgraph' };
      if (want === 'builtin') return { state: await runBuiltin(r.nodes), heavy: r.heavy, runner: 'builtin' };
      if (shared.langgraph === null) await selfTest();
      var used = shared.langgraph ? 'langgraph' : 'builtin', state;
      try {
        state = used === 'langgraph' ? await runLangGraph(r.nodes, deps.lib) : await runBuiltin(r.nodes);
      } catch (e) {
        if (used === 'langgraph') shared.langgraph = false;
        if (used === 'langgraph' && !r.patches.length) {
          // 一個節點都還沒跑完（還沒產圖）：改用內建的從頭跑
          used = 'builtin';
          state = await runBuiltin(r.nodes);
        } else {
          // 跑到一半壞掉：已經產過圖就不重跑。照片還沒貼臉的先貼，然後把手上有的交出去。
          state = initialState();
          r.patches.forEach(function (p) { merge(state, p); });
          var a = state.attempts[state.attempt], h = r.heavy[state.attempt];
          if (a && !a.fitted && h && h.shot && !state.cancelled) merge(state, await r.raw.fit(state));
          merge(state, await r.raw.deliver(state));
          if (!state.error) state.error = { node: 'graph', attempt: state.attempt, kind: 'engine', status: 0, code: '' };
          used += '-recovered';
        }
      }
      return { state: state, heavy: r.heavy, runner: used };
    }

    return { run: run, selfTest: selfTest, shared: shared, hasLangGraph: hasLangGraph };
  }

  return {
    VERSION: VERSION, LIMITS: LIMITS, PRICE: PRICE, FIXES: FIXES, FIXES_SIT: FIXES_SIT, FIXES_VINTAGE: FIXES_VINTAGE, FIXES_HATS: FIXES_HATS, NO_RETAKE: NO_RETAKE, ERASABLE: ERASABLE, HINTS: HINTS, MOVED: MOVED, CHECK_NODES: CHECK_NODES, UNCHECKED_SCORE: UNCHECKED_SCORE,
    fixSentences: fixSentences, scoreOf: scoreOf, judge: judge, afterReview: afterReview, pick: pick,
    callChecker: callChecker, initialState: initialState, canon: canon, create: create
  };
});
