/* 聖誕村攝影師：固定背景（五個站著拍的地點 × 三種風格）的純計算。坐著拍的鐘樓坡在 photo-sit.js。
   照片擺到標準背景上 → 模型把人融進去 → 換回標準背景 → 把畫大的頭縮回照片的比例 → 貼回原照的臉 → 收尾。
   成品上多出來的東西，使用者可以塗掉（版本 3，12/13）：塗到的地方換回標準背景，見 eraser。
   放大檢查要看的圖（版本 4，12/13）：頭、上半身、腳各切一塊放大，見 closer。
   家門口站著的全身照只留到大腿（12/15）：見 place 與 STREET 的 thigh。那一次版本號沒有動（6）：頁面用的函式與回傳的欄位都沒變，只多一個 thigh，
   所以只換這一個檔就生效；要分辨有沒有這一條，看 PLACES.street.real.thigh 有沒有值。
   幾張照片拼成一張合照（版本 7，12/15 晚上）：見 merge。頁面第 24 版起要用它，所以版本號加了一號。
   移植自 research/fixed-bg-lab-2026-12-12（fixbg.js、fixbg-post.py、head-fit.py、face-finish.py、soften-highlights.py）；
   實驗裡用手讀的數字（脖子、頭頂、要不要重打光）這裡都由程式決定。
   圖一律是 { w, h, d }（RGBA，透明度不看、輸出一律 255）。不碰畫面、不連網、不讀檔、不碰金鑰。
   費時的函式是分段的（function*），用 PhotoCore.run() 或 PhotoCore.runAsync() 跑。
   一般腳本：瀏覽器裡是全域的 PhotoBg（要先載 photo-core.js），Node 裡是 module.exports。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./photo-core.js'));
  else root.PhotoBg = factory(root.PhotoCore);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Core) {
  'use strict';

  const VERSION = '7';
  const BW = 1536, BH = 1024;             // 標準背景與成品的尺寸
  const LIN = Core.LIN, toSrgb8 = Core.toSrgb8, YW = [0.2126, 0.7152, 0.0722];

  // ---------- 地點 ----------
  /* 每個地點的擺位資料（單位 px，1536×1024 的畫面；量法與依據在 research/fixed-bg-lab-2026-12-12/bg-*.json）。
     horizon 地平線；camera 鏡頭離地幾公尺；k 頭頂在地平線上方幾個頭高（站在和路人同一片地上的大人）；
     avoid 頭不放在這個框前面；landmarks 換回背景時不往外延伸進去的框；slots 單人放畫面寬的哪裡（先試人在原照偏的那一邊）；group 合照放哪裡；
     塔下巷、城門街的量法在 research/spot-layout-2026-12-13/readme.md。
     head 全身照的頭大約多高；eye 照片只拍到腰、照實際比例放不下時：眼睛對齊地平線、照片下緣對齊畫面下緣。
     thigh（只有家門口有，12/15 使用者定）：站著的全身照不擺全身，只留頭頂到鞋底的這個比例（到大腿），人比全身大約 1.6 倍。
       家門口的全身是五個地點裡最小的（頭 40～50 px、人佔畫面高的三成多），背景裡又沒有路人可以比，看起來人和房子不成比例。
       量法與依據在 research/framing-2026-12-15/readme.md。 */
  const PERSON_H = 1.7, LOW_Y = 1008;     // 平均身高（公尺）；鞋底最低點放在畫面的哪個 y
  const HALL = { horizon: 613, camera: 1.47, k: 1.0, avoid: [1150, 30, 1240, 634], landmarks: [[1150, 30, 1240, 634], [1150, 310, 1536, 636], [505, 345, 648, 655]],
    slots: [0.27, 0.64], group: 0.55, head: 62, eye: { slot: 0.585 } };
  const STREET = { horizon: 641, camera: 1.67, k: 0.13, avoid: [445, 575, 590, 712], landmarks: [[445, 230, 650, 712], [1108, 65, 1420, 708]],
    slots: [0.2, 0.4785], group: 0.57, head: 50, eye: { slot: 0.57 }, thigh: 0.68 };
  const ROOM = { horizon: 418, camera: 1.29, k: 1.78, avoid: [948, 350, 1360, 632], landmarks: [[200, 150, 475, 652], [948, 150, 1360, 632]],
    slots: [0.4, 0.5], group: 0.46, head: 100, eye: { slot: 0.553 } };
  const LANE = { horizon: 650, camera: 1.42, k: 1.22, avoid: [380, 200, 430, 500], landmarks: [[380, 200, 430, 500], [990, 258, 1138, 490]],
    slots: [0.55, 0.55], group: 0.55, head: 58, eye: { slot: 0.55 } };
  // 城門街的 avoid 只算遠處鐘樓的尖頂（到 y 460）：算到塔底 522 的話，5、6 個人會被推到右邊、蓋住右塔
  const GATE = { horizon: 668, camera: 1.36, k: 1.48, avoid: [680, 325, 718, 460], landmarks: [[680, 325, 718, 522], [298, 0, 552, 745], [1048, 0, 1306, 745]],
    slots: [0.55, 0.55], group: 0.55, head: 58, eye: { slot: 0.55 } };
  const PLACES = {
    hall: {
      real: HALL, anime: HALL,
      vintage: Object.assign({}, HALL, { horizon: 630, camera: 1.31, k: 1.7, avoid: [1270, 25, 1336, 652], landmarks: [[1270, 25, 1336, 652], [1152, 310, 1536, 654], [500, 345, 650, 675]], head: 66 })
    },
    street: {
      real: STREET, anime: STREET,
      vintage: Object.assign({}, STREET, { horizon: 650, avoid: [445, 568, 590, 731], landmarks: [[445, 235, 650, 731], [1108, 65, 1420, 722]], head: 49 })
    },
    room: { real: ROOM, vintage: ROOM, anime: ROOM },
    lane: { real: LANE, vintage: LANE, anime: LANE },
    gate: { real: GATE, vintage: GATE, anime: GATE }
  };
  // 一張照片最多幾個人：再多就放不下或臉太小 [量測：spot-layout 的試排；使用者 12/13 確認]。鐘樓坡是專屬獨照
  const PEOPLE = { hall: 6, street: 6, room: 4, lane: 6, gate: 6, hill: 1 };
  const STYLES = ['real', 'vintage', 'anime'];

  // 擺位的共同規則（單位：頭高）
  const HEAD_MAX = 175, HEAD_MIN = 40, GROUP_HEAD_MIN = 36, EYE_HEAD_MAX = 560, EYE_HEAD_TOP = 0.46;   // 自拍的頭可以佔到畫面高的一半多一點 [推論，實驗只到 236]
  const SIDE = 2.8, GROUP_SIDE = 2.6, EYE_SIDE = 1.7, TOP = 0.6, TOP_MIN = 0.35;
  const HAT_TOP = 0.7;                    // 有人要戴頭飾：頭頂上面再多留幾個頭高（最高的頭飾約 0.6）。原照上面沒有畫面就留到原照的邊，有地標就留到地標的下緣
  const API_PAD = 16;                     // 照片框往外幾 px 也當成模型可以改的地方
  const NO_AVOID = [-9, -9, -8, -8];      // 不避開任何東西（畫面外的框）

  const median = a => { const s = a.slice().sort((p, q) => p - q), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
  const mean = a => a.reduce((p, q) => p + q, 0) / a.length;
  const minOf = a => Math.min.apply(null, a), maxOf = a => Math.max.apply(null, a);
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const r2 = v => Math.round(v * 100) / 100, r4 = v => Math.round(v * 1e4) / 1e4;

  // ---------- 擺位 ----------
  /* 整群人一個縮放、一個平移（彼此的位置與大小照原照）。邏輯和實驗的 fixbg.js plan() 相同：
     頭高 info.head（照片要蓋到畫面下緣，不夠就放大，上限 info.headMax）；這群人頭頂的平均放在地平線上方 info.k 個頭高；
     人放在 slots，頭不放在 avoid 那個寬度底下；照片框＝最外側的臉往外 side 個頭高、頭頂往上 top 個頭高（擺好以後，有頭飾再往上留 hat）、到畫面下緣，不蓋到 avoid；
     都不行就把頭高乘 0.92 再試。 */
  function plan(W, H, heads, info) {
    const hRef = median(heads.map(hd => hd[2] - hd[1]));
    const tops = heads.map(hd => hd[1]), topMean = mean(tops), topMin = minOf(tops);
    const cxs = heads.map(hd => hd[0]), cxMean = mean(cxs), group = heads.length > 1;
    const yh = info.horizon, K = info.k, ML = info.side[0], MR = info.side[1], tw = info.avoid;
    const den = (H - topMean) - K * hRef;
    const sCover = den > 0 ? (BH - yh) / den * 1.02 : Infinity;
    const prefRight = cxMean / W >= 0.5;
    const hits = R => R[1] < tw[3] && R[0] < tw[2] && R[2] > tw[0];
    let ht = info.head;
    for (let tries = 0; tries < 12; tries++) {
      let s = Math.max(ht / hRef, sCover), short = false;
      if (s * hRef > info.headMax) { s = info.headMax / hRef; short = true; }
      const hpx = s * hRef, half = 0.5 * hpx;
      const yt = yh - K * hpx, oy = yt - topMean * s;
      const rel = cxs.map(x => (x - cxMean) * s);
      const slots = prefRight ? [info.slots[1], info.slots[0]] : [info.slots[0], info.slots[1]];
      for (const slot of slots) {
        let c = slot * BW;
        const hx = () => rel.map(r => c + r);
        const goRight = slot * BW > (tw[0] + tw[2]) / 2;
        if (goRight) { const mn = minOf(hx()); if (mn - half <= tw[2]) c += tw[2] - (mn - half) + 1; }
        else { const mx = maxOf(hx()); if (mx + half >= tw[0]) c -= (mx + half) - tw[0] + 1; }
        const regionOf = T => {
          const xs = hx(), ox = c - cxMean * s;
          const x0 = minOf(xs) - ML * hpx, x1 = maxOf(xs) + MR * hpx, y0 = yt + (topMin - topMean) * s - T * hpx;
          return { R: [Math.max(0, x0, ox), Math.max(0, y0, oy), Math.min(BW, x1, ox + W * s), Math.min(BH, oy + H * s)], want: [x0, y0, x1, BH], ox: ox };
        };
        let T = info.top, g = regionOf(T);
        if (hits(g.R) && info.topMin < T) { T = info.topMin; g = regionOf(T); }
        if (hits(g.R)) { if (goRight) c += tw[2] - g.R[0] + 1; else c -= g.R[2] - tw[0] + 1; g = regionOf(T); }
        if (group) {
          // 整群人往旁邊挪，兩側要留的寬度都進到畫面裡；留不滿時，至少原照的那一塊不要被畫面的邊切到
          const lo = () => Math.max(g.want[0], g.ox), hi = () => Math.min(g.want[2], g.ox + W * s);
          const move = d => { if (d) { c += d; g = regionOf(T); } };
          if (g.want[2] - g.want[0] <= BW) move(g.want[0] < 0 ? -g.want[0] : g.want[2] > BW ? BW - g.want[2] : 0);
          else if (hi() - lo() <= BW) move(lo() < 0 ? -lo() : hi() > BW ? BW - hi() : 0);
          if (lo() < -0.5 || hi() > BW + 0.5) continue;
        }
        const xs = hx();
        if (!xs.every(x => x - half >= -1e-6 && x + half <= BW + 1e-6) || hits(g.R)) continue;
        const edges = [];
        ['left', 'top', 'right'].forEach((side, k) => {                            // 照片框被原照的邊切到（不是被畫面的邊）
          const i = [0, 1, 2][k], frame = [0, 0, BW][k];
          if (Math.abs(g.R[i] - g.want[i]) > 0.5 && Math.abs(g.R[i] - frame) > 0.5) edges.push(side);
        });
        // 有人戴頭飾：都擺好了才把照片框的上緣往上多留，到原照的上緣、畫面的上緣、地標的下緣為止。人的大小和位置和不戴時一樣
        if (info.hat) { const y = Math.max(0, oy, g.R[1] - info.hat * hpx); g.R[1] = hits([g.R[0], y, g.R[2], g.R[3]]) ? Math.max(y, tw[3]) : y; }
        return { s: s, ox: g.ox, oy: oy, R: g.R, want: g.want, c: c, slot: slot, T: T, headPx: hpx, headTop: yt, short: short || g.R[3] < BH - 0.5, edges: edges };
      }
      if (s > ht / hRef + 1e-9) break;                 // 被「蓋到下緣」綁住的，縮頭高也沒用
      ht *= 0.92;
      if (ht < info.headMin) break;
    }
    return null;
  }

  const BODY_RATIO = 9.0;                 // 圈臉的頭高推全身：量過 4 個人是 8.2～11.5 倍，只拿來放預設的框（和不知道腳在哪裡時推「到大腿」）
  const FULL_EDGE = 0.012;                // 人框的下緣離照片下緣不到照片高的這個比例：當成沒拍到腳
  const THIGH_LEVEL = 1.5;                // 只留到大腿：合照裡每個人的頭頂要差不多高（差在這麼多個頭高以內）；有人蹲著、帶小孩的照原本的擺法

  /* 框住整群人的框（原照座標 [x0, y0, x1, y1]）的預設值：照圈臉推，使用者再拉。
     拍得到腳（下緣可能在照片裡）時下緣放在頭頂往下 9 個頭高，否則到照片下緣。 */
  function bodyBox(W, H, heads) {
    const one = heads.length === 1, m = one ? 2.4 : 2.2;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const hd of heads) {
      const h = hd[2] - hd[1];
      x0 = Math.min(x0, hd[0] - m * h); x1 = Math.max(x1, hd[0] + m * h);
      y0 = Math.min(y0, hd[1] - 0.3 * h); y1 = Math.max(y1, hd[1] + BODY_RATIO * h);
    }
    if (y1 > H * (1 - FULL_EDGE)) y1 = H;
    return [Math.max(0, x0), Math.max(0, y0), Math.min(W, x1), y1];
  }
  const isFull = (H, box) => box[3] < H * (1 - FULL_EDGE);

  /* 把照片擺到某個地點。heads：[[臉中心 x, 頭頂 y, 下巴 y], …]（原照座標，由左到右）；box：框住整群人的框（沒給就用預設）；hat：有人要戴頭飾，頭頂上面多留一點。
     回傳 { ok, why, mode（'full' 全身、'half' 照實際比例、'eye' 眼睛對齊地平線）, thigh（true：拍到腳的照片只留到大腿，mode 是 'half'；見地點資料的 thigh）,
            s, ox, oy, region（照片框，整數）,
            api（模型可以改的地方：照片框往外 16 px；原照的邊切到人的那一側，放寬到本來要留的寬度，讓模型把肩膀、手臂補完）,
            heads1（臉在畫面上的位置）, vbox（畫面換回原照的框，可以超出原照）, headPx, headTop, top（人框上緣在畫面的 y）, feet（鞋底的 y，全身才有）, edges（原照的邊切到的那幾側）, warnings }
     why：too_close 拍得太近，照片下緣蓋不到畫面下緣；no_room 放不下（人太多或靠得太開） */
  function place(W, H, heads, box, where, style, hat) {
    const base = PLACES[where] && PLACES[where][style];
    if (!base) throw new RangeError('place');
    if (!heads || !heads.length) throw new RangeError('no heads');
    const user = !!box, b = box || bodyBox(W, H, heads), one = heads.length === 1;
    const hRef = median(heads.map(hd => hd[2] - hd[1])), topMean = mean(heads.map(hd => hd[1])), topMin = minOf(heads.map(hd => hd[1]));
    const cxMin = minOf(heads.map(hd => hd[0])), cxMax = maxOf(heads.map(hd => hd[0]));
    // 照片框要留多寬：使用者拉過框就照框（外側再留 0.35 個頭高給接縫），沒拉過用實驗的預設
    const sideOf = def => user ? [Math.max(0.6, (cxMin - b[0]) / hRef + 0.35), Math.max(0.6, (b[2] - cxMax) / hRef + 0.35)] : [def, def];
    const topOf = user ? Math.max(TOP_MIN, (topMin - b[1]) / hRef + 0.35) : TOP;
    const com = { horizon: base.horizon, avoid: base.avoid, top: topOf, topMin: user ? topOf : TOP_MIN, hat: hat ? HAT_TOP : 0 };
    const slots = one ? base.slots : [base.group, base.group];
    // 合照避不開地標時，寧可擋到地標，也不要把人縮得比實際小。h：把照片當成只到這個高度（只留到大腿時用）；沒給就是整張
    const tryAt = (o, h) => plan(W, h || H, heads, Object.assign({}, com, o)) || (one ? null : plan(W, h || H, heads, Object.assign({}, com, o, { avoid: NO_AVOID })));
    // 照實際比例擺（半身）：頭頂的平均放在地平線上方 k 個頭高，照片的下緣蓋到畫面下緣
    const halfAt = h => tryAt({ slots: slots, side: sideOf(one ? SIDE : GROUP_SIDE), k: base.k, head: base.head, headMax: HEAD_MAX, headMin: one ? HEAD_MIN : GROUP_HEAD_MIN }, h);
    const full = isFull(H, b);
    let mode = full ? 'full' : 'half', pl = null, thigh = false;
    // 鞋底在框的下緣往上 2%；身高＝圈臉推的頭頂（頭髮、帽子再多 3%）到鞋底。沒拍到腳的照片不知道腳在哪裡，照預設的框推（頭頂往下 9 個頭高）
    const low = full ? b[3] : topMean + BODY_RATIO * hRef, feet = low - 0.02 * (low - topMean), tall = (feet - topMean) * 1.03;
    // 全身的縮放：平均身高算 1.70 m、鞋底放在 LOW_Y；蹲著、坐著的人身高不到一個大人，改用頭的大小定
    const sTall = (LOW_Y - base.horizon) / (base.camera * tall / PERSON_H + low - feet), sHead = 1.1 * base.head / hRef;
    if (base.thigh && sTall <= sHead && maxOf(heads.map(hd => hd[1])) - topMin <= THIGH_LEVEL * hRef) {
      // 只留到大腿：站著的大人（縮放是身高定的）、頭頂差不多高才做。把照片當成只到頭頂往下「thigh × 頭頂到鞋底」的地方，照半身的規則擺；
      // 照片本來就沒拍到那麼下面、或這樣放不下，就照原本的擺法
      const cutY = topMean + base.thigh * (feet - topMean), t = cutY < H - 0.5 ? halfAt(cutY) : null;
      if (t && !t.short) { pl = t; mode = 'half'; thigh = true; }
    }
    if (!pl && full) {
      const s = Math.min(sTall, sHead), hpx = s * hRef, oy = LOW_Y - s * low;
      pl = tryAt({ slots: slots, side: sideOf(one ? SIDE : GROUP_SIDE), k: (base.horizon - (oy + topMean * s)) / hpx,
        head: hpx, headMax: hpx * 1.0001, headMin: hpx * 0.99 });
      if (pl && pl.short) pl = null;                   // 鞋底下面照片就沒了：照片下緣蓋不到畫面下緣
      if (!pl) mode = 'half';
    }
    if (!pl) {
      pl = halfAt();
      if (!pl || pl.short) {
        const e = plan(W, H, heads, Object.assign({}, com, { slots: [base.eye.slot, base.eye.slot], side: sideOf(one ? EYE_SIDE : GROUP_SIDE), k: EYE_HEAD_TOP,
          avoid: NO_AVOID, head: 40, headMax: EYE_HEAD_MAX, headMin: 30 }));
        if (e && !e.short) { pl = e; mode = 'eye'; }
        else return { ok: false, why: pl || e ? 'too_close' : 'no_room', mode: mode, box: b };
      }
    }
    const s = pl.s, ox = pl.ox, oy = pl.oy;
    const R = [Math.ceil(pl.R[0] - 1e-6), Math.ceil(pl.R[1] - 1e-6), Math.floor(pl.R[2] + 1e-6), Math.floor(pl.R[3] + 1e-6)];
    const warnings = [], cut = v => pl.edges.indexOf(v) >= 0, api = [R[0] - API_PAD, R[1] - API_PAD, R[2] + API_PAD, R[3] + API_PAD];
    if (cut('left')) api[0] = Math.min(api[0], Math.floor(pl.want[0]));
    if (cut('top')) api[1] = Math.min(api[1], Math.floor(pl.want[1]));
    if (cut('right')) api[2] = Math.max(api[2], Math.ceil(pl.want[2]));
    if (s > 1.15) warnings.push({ code: 'small_photo' });                           // 照片比畫面上的小，放大超過 1.15 倍會糊
    return {
      ok: true, why: '', mode: mode, thigh: thigh, place: where, style: style, box: b, s: s, ox: ox, oy: oy, region: R,
      api: [Math.max(0, api[0]), Math.max(0, api[1]), Math.min(BW, api[2]), Math.min(BH, api[3])],
      heads1: heads.map(hd => [ox + hd[0] * s, oy + hd[1] * s, oy + hd[2] * s]),
      vbox: [-ox / s, -oy / s, (BW - ox) / s, (BH - oy) / s],
      headPx: pl.headPx, headTop: pl.headTop, slot: pl.slot, top: user ? oy + b[1] * s : null, feet: mode === 'full' ? oy + b[3] * s : null,
      edges: pl.edges, warnings: warnings
    };
  }

  /* 給提示詞用的構圖：full 全身（否則下緣切到人）、head 頭的中心在畫面高的哪裡（0 是上緣）、figure 人佔畫面高的比例（全身才有）、
     headPx 頭高、edges 原照的邊有沒有切到人。只有數字，換成哪一句由 photo-prompts.js 決定。 */
  function frameOf(pl, holes) {
    const tops = pl.heads1.map(hd => hd[1]), mid = mean(pl.heads1.map(hd => (hd[1] + hd[2]) / 2));
    // 合照（holes：merge 給的）：有一張照片的上緣落在照片框裡，頭頂上面沒有照片。和原照的邊切到人一樣算，模型才會把切到的頭髮補完。
    // 只看不戴頭飾時的照片框（人框上緣往上 0.35 個頭高，和 place 的 topOf 相同）：為了頭飾多留的那一段本來就是空的，不算切到
    const base = pl.top == null ? pl.region[1] : Math.max(pl.region[1], pl.top - 0.35 * pl.headPx);
    const cut = (holes || []).some(q => q[1] <= 0 && pl.oy + q[3] * pl.s > base + 0.5 && pl.ox + q[2] * pl.s > pl.region[0] + 0.5 && pl.ox + q[0] * pl.s < pl.region[2] - 0.5);
    return { full: pl.mode === 'full', head: r4(mid / BH), figure: pl.mode === 'full' ? r4((pl.feet - mean(tops)) / BH) : null, headPx: r2(pl.headPx), edges: pl.edges.length > 0 || cut };
  }

  // ---------- 合照：幾張照片拼成一張 ----------
  /* 幾張各自拍的照片左右相接拼成一張，之後照一張照片的合照走（版本 7，12/15；試拍與依據在 research/merge-lab-2026-12-15/readme.md）。
     這裡只算位置與大小、不碰像素：頁面照 parts 把每張照片的那一塊畫上去，沒有照片的地方留灰色。
     members：由左到右，每張 { W, H, heads：[[臉中心 x, 頭頂 y, 下巴 y], …], box：框住這張照片裡的人的框 [x0, y0, x1, y1] }，都是各自原照的座標。
     每張照片一個縮放（頭高用中位數、頭頂用平均，和 plan 相同）；人框左右相接、不重疊，接縫不處理（模型會把人框裡原照的背景重畫掉）。
       full  每張都拍到腳（isFull）：鞋底（框的下緣）對齊；大小取「一樣高」與「頭一樣大」的幾何平均。
             只對齊身高，從高處拍的人頭會大一截；只對齊頭，他會矮一截 [量測：試拍的三張，各讓一半時兩邊各差 8% 左右]
       half  有人沒拍到腳：頭一樣大、頭頂對齊，下緣切在拍得最短的那一張
     只縮小不放大（倍數最大的那一張是 1）；拼好的照片超過 limit（{ maxPixels, maxSide }）就整張再縮。
     回傳 { mode, W, H, parts：每張 { s, ax, ay（拼好的座標 ＝ a ＋ 原照座標 × s）, src：原照的哪一塊 [x0, y0, x1, y1], dst：畫到哪裡（整數）, gap：這一條的上面、下面各有幾列沒有照片 },
            heads：每張臉在拼好的照片上的位置, from：每張臉是第幾張照片的, holes：沒有照片的地方 [[x0, y0, x1, y1], …]（交給 compose、frameOf）,
            box：框住所有人的框（下緣：full 是鞋底，half 是照片的下緣）} */
  const MERGE_TOP = 1.0, MERGE_GROUND = 0.6, MERGE_SIDE = 0.6;   // 最高的頭頂上面、鞋底下面、最外側兩個人框的外面，各多留幾個頭高的照片
  function merge(members, limit) {
    if (!members || members.length < 2) throw new RangeError('merge');
    const ms = members.map(m => {
      if (!m || !m.heads || !m.heads.length || !m.box) throw new RangeError('merge');
      const tops = m.heads.map(hd => hd[1]);
      const o = { W: m.W, H: m.H, heads: m.heads, box: m.box, h: median(m.heads.map(hd => hd[2] - hd[1])), top: mean(tops), topMin: minOf(tops), full: isFull(m.H, m.box) };
      if (!(o.h > 0) || !(m.box[2] > m.box[0]) || !(m.box[3] > o.top)) throw new RangeError('merge');
      return o;
    });
    const n = ms.length, full = ms.every(m => m.full);
    const raw = ms.map(m => full ? 1 / Math.sqrt((m.box[3] - m.top) * m.h) : 1 / m.h), rawMax = maxOf(raw);
    const lay = g => {
      ms.forEach((m, i) => { m.s = raw[i] / rawMax * g; });
      const hmax = maxOf(ms.map(m => m.h * m.s));
      // line：對齊的那一條線在拼好的照片的哪個 y（full 是鞋底，half 是頭頂）；最高的頭頂上面留 MERGE_TOP 個頭高
      const line = maxOf(ms.map(m => ((full ? m.box[3] : m.top) - m.topMin) * m.s)) + MERGE_TOP * hmax;
      const H = Math.max(1, Math.round(full ? line + MERGE_GROUND * hmax : line + minOf(ms.map(m => (m.H - m.top) * m.s))));
      let x = 0;
      ms.forEach((m, i) => {
        m.ay = line - (full ? m.box[3] : m.top) * m.s;
        m.l = Math.max(0, m.box[0] - (i === 0 ? MERGE_SIDE * m.h : 0));
        m.r = Math.min(m.W, m.box[2] + (i === n - 1 ? MERGE_SIDE * m.h : 0));
        m.x0 = x; m.w = Math.max(1, Math.round((m.r - m.l) * m.s)); m.ax = x - m.l * m.s;
        x += m.w;
      });
      return { W: x, H: H, line: line };
    };
    const cap = limit || {}, big = L => Math.max(L.W, L.H) > (cap.maxSide || Infinity) || L.W * L.H > (cap.maxPixels || Infinity);
    let L = lay(1), g = 1;
    // 四捨五入可能讓縮完還多一兩個像素：再縮一點，到進得去為止
    for (let tries = 0; big(L) && tries < 8; tries++) {
      g *= Math.min((cap.maxSide || Infinity) / Math.max(L.W, L.H), Math.sqrt((cap.maxPixels || Infinity) / (L.W * L.H)), 0.999);
      L = lay(g);
    }
    const heads = [], from = [];
    const parts = ms.map((m, i) => {
      const y0 = -m.ay / m.s, y1 = (L.H - m.ay) / m.s, c0 = Math.max(0, y0), c1 = Math.min(m.H, y1);   // 這一條要的是原照的 y0～y1，原照只有 c0～c1
      const d0 = Math.round((c0 - y0) * m.s), dh = Math.max(0, Math.min(L.H - d0, Math.round((c1 - c0) * m.s)));
      m.heads.forEach(hd => { heads.push([m.ax + hd[0] * m.s, m.ay + hd[1] * m.s, m.ay + hd[2] * m.s]); from.push(i); });
      return { s: m.s, ax: m.ax, ay: m.ay, src: [m.l, c0, m.r, Math.max(c0, c1)], dst: [m.x0, d0, m.x0 + m.w, d0 + dh], gap: [d0, L.H - d0 - dh] };
    });
    // 沒有照片的地方（拼好的照片的座標）：頁面畫成灰色，送出前換成背景（compose）
    const holes = [];
    parts.forEach(p => {
      if (p.gap[0] > 0) holes.push([p.dst[0], 0, p.dst[2], p.dst[1]]);
      if (p.gap[1] > 0) holes.push([p.dst[0], p.dst[3], p.dst[2], L.H]);
    });
    const a = ms[0], z = ms[n - 1];
    return {
      mode: full ? 'full' : 'half', W: L.W, H: L.H, parts: parts, heads: heads, from: from, holes: holes,
      box: [a.ax + a.box[0] * a.s, Math.max(0, minOf(ms.map(m => m.ay + m.box[1] * m.s))), Math.min(L.W, z.ax + z.box[2] * z.s), full ? L.line : L.H]
    };
  }

  /* 備料：調亮整張原照、每張臉的特寫（PhotoCore.prep）。heads 由左到右；gains 每張臉一個倍數（沒給就自動）。
     回傳 { bright, closeups, heads, note：{ order, photoSize, levels, gainsAuto, gains, levelsAfter, warnings } } */
  function* prep(photo, headsIn, gains) {
    const P = yield* Core.prep(photo, headsIn, { gains: gains, crop: [0, 0, photo.w, photo.h] }), n = P.note;
    return { bright: P.bright, closeups: P.closeups, heads: n.order.map(i => headsIn[i].map(Number)),
      note: { order: n.order, photoSize: n.photoSize, levels: n.levels, gainsAuto: n.gainsAuto, gains: n.gains, levelsAfter: n.levelsAfter, warnings: n.warnings.filter(w => w.code === 'gain_high') } };
  }

  /* 給檢查員看的人的周圍，放大（同一塊、同一個倍數）：sent 合成圖、people 成品、empty 空的場景。
     moved：換回背景時模型把人移過去的框（restoreMoved 的 info.moved），也要裝得下。回傳 { box, sent, people, empty } */
  function* around(image1, plain, bg, pl, moved) {
    const m = 0.8 * pl.headPx, A = pl.api, U = moved ? [Math.min(A[0], moved[0]), Math.min(A[1], moved[1]), Math.max(A[2], moved[2]), Math.max(A[3], moved[3])] : A;
    const box = [Math.max(0, Math.floor(U[0] - m)), Math.max(0, Math.floor(U[1] - m)), Math.min(BW, Math.ceil(U[2] + m)), Math.min(BH, Math.ceil(U[3] + m))];
    const w = box[2] - box[0], h = box[3] - box[1], k = clamp(1280 / Math.max(w, h), 1, 3), ow = Math.round(w * k), oh = Math.round(h * k), o = { box: box };
    o.sent = yield* Core.resize(image1, ow, oh, box);
    o.people = yield* Core.resize(plain, ow, oh, box);
    o.empty = yield* Core.resize(bg, ow, oh, box);
    return o;
  }

  /* 放大檢查要看的圖：同一塊地方各切一張，sent 合成圖、people 成品、empty 空的場景。鍵就是 photo-prompts.js 的 zoom 要的代號：
       zhead:k:*  第 k 位的頭，長邊 720
       ztop:*     每個人的上半身（頭頂到大腿）；下緣切到人的照片一路到畫面下緣
       zlow:*     腿和腳；拍到全身、坐在矮牆上的才有，沒有 sent
     上半身和腳放大到頭大約 160 px 高（本來就比較大的照原尺寸），長邊最多 2000：一次送超過 20 張圖時，Anthropic 每張只收到這麼大。
     每個人看兩個位置：送出時的、成品裡的（aligns，模型可能移了一點）；moved 同 around；hat：有人戴頭飾，上半身那張往上多留一點。
     取景照試過的那一版（research/page-rehearsal-2026-12-13/exam-zoom.py），左右改成整個照片框都裝得下：伸出去的手原本會被切到。 */
  const CLOSE_HEAD = 720, CLOSE_PX = 160, CLOSE_MAX = 2000;
  function* closer(image1, plain, bg, pl, aligns, moved, hat) {
    const from = { sent: image1, people: plain, empty: bg }, o = {}, A = pl.api, M = moved || A, low = pl.mode === 'full' || pl.mode === 'sit';
    const spots = pl.heads1.map((hd, i) => [hd, Core.headInResult(hd, aligns ? aligns[i] : null)]), all = spots[0].concat.apply([], spots);
    // 這幾顆頭往左、上、右、下各多少個頭高
    const reach = (list, l, t, r, b) => {
      const e = v => v[2] - v[1];
      return [minOf(list.map(v => v[0] - l * e(v))), minOf(list.map(v => v[1] - t * e(v))), maxOf(list.map(v => v[0] + r * e(v))), maxOf(list.map(v => v[1] + b * e(v)))];
    };
    function* put(name, R, scale, keys) {
      const b = [Math.max(0, Math.round(R[0])), Math.max(0, Math.round(R[1])), Math.min(BW, Math.round(R[2])), Math.min(BH, Math.round(R[3]))];
      const w = b[2] - b[0], h = b[3] - b[1], k = scale(Math.max(w, h));
      for (const key of keys) { o[name + ':' + key] = yield* Core.resize(from[key], Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)), b); yield; }
    }
    for (let i = 0; i < spots.length; i++) yield* put('zhead:' + (i + 1), reach(spots[i], 1.3, 1, 1.3, 1.6), L => CLOSE_HEAD / L, ['sent', 'people', 'empty']);
    const T = reach(all, 3.4, hat ? 1 : 0.4, 3.4, 5), F = reach(all, 0, -4.2, 0, 9.6), wide = L => clamp(CLOSE_PX / pl.headPx, 1, CLOSE_MAX / L);
    T[0] = Math.min(T[0], A[0], M[0]); T[2] = Math.max(T[2], A[2], M[2]);
    yield* put('ztop', [T[0], T[1], T[2], low ? T[3] : BH], wide, ['sent', 'people', 'empty']);
    if (low) yield* put('zlow', [T[0], Math.min(F[1], BH - 3 * pl.headPx), T[2], F[3]], wide, ['people', 'empty']);   // 蹲著的人：至少留三個頭高
    return o;
  }

  /* 合照拼好的照片裡沒有照片的地方（merge 的 holes）落在畫面的哪裡：只算落在照片框裡的部分，回畫面座標的整數框。
     pad：往外多算幾 px（負的就是往內縮）。 */
  function holesIn(pl, holes, pad) {
    const R = pl.region, out = [];
    for (const q of holes || []) {
      const b = [Math.max(R[0], Math.floor(pl.ox + q[0] * pl.s - pad)), Math.max(R[1], Math.floor(pl.oy + q[1] * pl.s - pad)),
        Math.min(R[2], Math.ceil(pl.ox + q[2] * pl.s + pad)), Math.min(R[3], Math.ceil(pl.oy + q[3] * pl.s + pad))];
      if (b[2] > b[0] && b[3] > b[1]) out.push(b);
    }
    return out;
  }
  const HOLE_PAD = 3;                     // 縮放用 Lanczos，一個點會看到左右各 3 px：緊鄰灰色的那幾列也混到灰色，一起留背景

  // 合成：標準背景上疊照片框那一塊（調亮後的原照）。holes：合照才有，拼好的照片裡沒有照片的地方（灰色），那裡留背景、不送灰色
  function* compose(bright, bg, pl, holes) {
    const R = pl.region, s = pl.s;
    const box = [Math.max(0, (R[0] - pl.ox) / s), Math.max(0, (R[1] - pl.oy) / s), Math.min(bright.w, (R[2] - pl.ox) / s), Math.min(bright.h, (R[3] - pl.oy) / s)];
    const layer = yield* Core.resize(bright, R[2] - R[0], R[3] - R[1], box);
    const d = new Uint8Array(bg.d);
    for (let y = 0; y < layer.h; y++) { const p = y * layer.w * 4; d.set(layer.d.subarray(p, p + layer.w * 4), ((R[1] + y) * BW + R[0]) * 4); }
    for (const b of holesIn(pl, holes, Math.ceil(HOLE_PAD * Math.max(1, s)))) {
      for (let y = b[1]; y < b[3]; y++) { const p = (y * BW + b[0]) * 4; d.set(bg.d.subarray(p, p + (b[2] - b[0]) * 4), p); }
    }
    for (let i = 3; i < d.length; i += 4) d[i] = 255;
    return { w: BW, h: BH, d: d };
  }

  // ---------- 遮罩與模糊（語意照 scipy.ndimage 的預設） ----------
  // 到最近的遮罩內像素的距離平方（遮罩內是 0；沒有遮罩內的像素時是很大的數）。Meijster 等人 2000，整數、線性時間
  function* edt2(mask, w, h) {
    const INF = w + h, g = new Int32Array(w * h), out = new Int32Array(w * h);
    for (let x = 0; x < w; x++) g[x] = mask[x] ? 0 : INF;
    for (let y = 1, q = w; y < h; y++) for (let x = 0; x < w; x++, q++) g[q] = mask[q] ? 0 : Math.min(INF, g[q - w] + 1);
    yield;
    for (let y = h - 2; y >= 0; y--) for (let x = 0, q = y * w; x < w; x++, q++) if (g[q + w] < g[q]) g[q] = g[q + w] + 1;
    yield;
    const s = new Int32Array(w), t = new Int32Array(w);
    for (let y = 0; y < h; y++) {
      const o = y * w;
      let q = 0;
      s[0] = 0; t[0] = 0;
      for (let u = 1; u < w; u++) {
        const gu = g[o + u] * g[o + u];
        while (q >= 0) {
          const a = t[q] - s[q], b = t[q] - u, gs = g[o + s[q]];
          if (a * a + gs * gs > b * b + gu) q--; else break;
        }
        if (q < 0) { q = 0; s[0] = u; t[0] = 0; } else {
          const i = s[q], gi = g[o + i], v = 1 + Math.floor((u * u - i * i + gu - gi * gi) / (2 * (u - i)));
          if (v < w) { q++; s[q] = u; t[q] = v; }
        }
      }
      for (let u = w - 1; u >= 0; u--) {
        const a = u - s[q], gs = g[o + s[q]];
        out[o + u] = a * a + gs * gs;
        if (u === t[q]) q--;
      }
      if ((y & 63) === 63) yield;
    }
    return out;
  }
  const not = m => { const o = new Uint8Array(m.length); for (let i = 0; i < m.length; i++) o[i] = m[i] ? 0 : 1; return o; };

  // 十字形（4 鄰）膨脹 n 次＝城市街區距離 n 以內
  function grow4(mask, w, h, n) {
    const INF = 1 << 20, d = new Int32Array(w * h), o = new Uint8Array(w * h);
    for (let y = 0, q = 0; y < h; y++) for (let x = 0; x < w; x++, q++) {
      let v = mask[q] ? 0 : INF;
      if (v) { if (x && d[q - 1] + 1 < v) v = d[q - 1] + 1; if (y && d[q - w] + 1 < v) v = d[q - w] + 1; }
      d[q] = v;
    }
    for (let y = h - 1; y >= 0; y--) for (let x = w - 1, q = y * w + x; x >= 0; x--, q--) {
      let v = d[q];
      if (x < w - 1 && d[q + 1] + 1 < v) v = d[q + 1] + 1;
      if (y < h - 1 && d[q + w] + 1 < v) v = d[q + w] + 1;
      d[q] = v; o[q] = v <= n ? 1 : 0;
    }
    return o;
  }

  // 正方形（邊長 2r+1）的膨脹或侵蝕；侵蝕時圖外當 0（scipy 的 border_value 預設）
  function box01(mask, w, h, r, erode) {
    const t = new Uint8Array(w * h), o = new Uint8Array(w * h), n = 2 * r + 1, acc = new Int32Array(Math.max(w, h) + 1);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) acc[x + 1] = acc[x] + (mask[y * w + x] ? 1 : 0);
      for (let x = 0; x < w; x++) { const c = acc[Math.min(w, x + r + 1)] - acc[Math.max(0, x - r)]; t[y * w + x] = erode ? (c === n ? 1 : 0) : (c ? 1 : 0); }
    }
    for (let x = 0; x < w; x++) {
      for (let y = 0; y < h; y++) acc[y + 1] = acc[y] + t[y * w + x];
      for (let y = 0; y < h; y++) { const c = acc[Math.min(h, y + r + 1)] - acc[Math.max(0, y - r)]; o[y * w + x] = erode ? (c === n ? 1 : 0) : (c ? 1 : 0); }
    }
    return o;
  }
  // binary_closing(5×5, iterations=2)：膨脹 9×9 再侵蝕 9×9
  const close9 = (mask, w, h) => box01(box01(mask, w, h, 4, false), w, h, 4, true);

  // 4 鄰連通的標記；回傳 { lab（0 是背景）, size（每塊幾個像素，size[0] 不用） }
  function label4(mask, w, h) {
    const lab = new Int32Array(w * h), size = [0], st = new Int32Array(w * h);
    for (let q0 = 0; q0 < w * h; q0++) {
      if (!mask[q0] || lab[q0]) continue;
      const id = size.length;
      let n = 0, sp = 0;
      st[sp++] = q0; lab[q0] = id;
      while (sp) {
        const q = st[--sp], x = q % w;
        n++;
        if (x && mask[q - 1] && !lab[q - 1]) { lab[q - 1] = id; st[sp++] = q - 1; }
        if (x < w - 1 && mask[q + 1] && !lab[q + 1]) { lab[q + 1] = id; st[sp++] = q + 1; }
        if (q >= w && mask[q - w] && !lab[q - w]) { lab[q - w] = id; st[sp++] = q - w; }
        if (q < w * (h - 1) && mask[q + w] && !lab[q + w]) { lab[q + w] = id; st[sp++] = q + w; }
      }
      size.push(n);
    }
    return { lab: lab, size: size };
  }

  // 補洞：從圖邊走不到的背景都算進來
  function fillHoles(mask, w, h) {
    const out = new Uint8Array(w * h).fill(1), st = new Int32Array(w * h);
    let sp = 0;
    const push = q => { if (!mask[q] && out[q]) { out[q] = 0; st[sp++] = q; } };
    for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
    while (sp) {
      const q = st[--sp], x = q % w;
      if (x) push(q - 1);
      if (x < w - 1) push(q + 1);
      if (q >= w) push(q - w);
      if (q < w * (h - 1)) push(q + w);
    }
    return out;
  }

  // 高斯模糊（reflect 邊界、truncate 預設 4），一個通道
  function* blur(a, w, h, sigma, trunc) {
    const r = Math.trunc((trunc || 4) * sigma + 0.5), k = new Float64Array(2 * r + 1);
    let sum = 0;
    for (let i = -r; i <= r; i++) { k[i + r] = Math.exp(-0.5 * i * i / (sigma * sigma)); sum += k[i + r]; }
    for (let i = 0; i <= 2 * r; i++) k[i] /= sum;
    const refl = (i, n) => { const p = 2 * n; i = ((i % p) + p) % p; return i < n ? i : p - 1 - i; };
    const t = new Float32Array(w * h), o = new Float32Array(w * h);
    const pad = new Float64Array(Math.max(w, h) + 2 * r);
    const ix = new Int32Array(w + 2 * r), iy = new Int32Array(h + 2 * r);
    for (let i = 0; i < ix.length; i++) ix[i] = refl(i - r, w);
    for (let i = 0; i < iy.length; i++) iy[i] = refl(i - r, h) * w;
    for (let y = 0; y < h; y++) {
      const oy = y * w;
      for (let i = 0; i < ix.length; i++) pad[i] = a[oy + ix[i]];
      for (let x = 0; x < w; x++) { let s = 0; for (let i = 0; i <= 2 * r; i++) s += pad[x + i] * k[i]; t[oy + x] = s; }
      if ((y & 63) === 63) yield;
    }
    for (let x = 0; x < w; x++) {
      for (let i = 0; i < iy.length; i++) pad[i] = t[iy[i] + x];
      for (let y = 0; y < h; y++) { let s = 0; for (let i = 0; i <= 2 * r; i++) s += pad[y + i] * k[i]; o[y * w + x] = s; }
      if ((x & 63) === 63) yield;
    }
    return o;
  }

  // ---------- 換回標準背景 ----------
  const FEATHER = 16, CELL = 8, ODD = 40;           // 接縫漸變的寬度；顏色倍數圖在 1/8 的格子上算（它很平滑）
  const GW = BW / CELL, GH = BH / CELL;

  // 線性光加總成 1/8 的格子（只加 use 裡的像素），三個通道
  function* cells(img, use) {
    const o = [new Float64Array(GW * GH), new Float64Array(GW * GH), new Float64Array(GW * GH)], d = img.d;
    for (let y = 0, q = 0, p = 0; y < BH; y++) {
      const gy = (y >> 3) * GW;
      for (let x = 0; x < BW; x++, q++, p += 4) if (use[q]) { const g = gy + (x >> 3); o[0][g] += LIN[d[p]]; o[1][g] += LIN[d[p + 1]]; o[2][g] += LIN[d[p + 2]]; }
      if ((y & 127) === 127) yield;
    }
    return o;
  }

  // 整張一組的顏色倍數（標準背景 ÷ 模型，只看 skip 以外的像素）
  function globalGain(bg, shot, skip) {
    const a = [0, 0, 0], b = [0, 0, 0], bd = bg.d, sd = shot.d;
    for (let q = 0, p = 0; q < BW * BH; q++, p += 4) {
      if (skip && skip[q]) continue;
      for (let c = 0; c < 3; c++) { a[c] += LIN[bd[p + c]]; b[c] += LIN[sd[p + c]]; }
    }
    return a.map((v, c) => v / Math.max(b[c], 1e-9));
  }
  const gainLuts = g => g.map(k => { const t = new Uint8Array(256); for (let u = 0; u < 256; u++) t[u] = toSrgb8(LIN[u] * k); return t; });

  // 乘上整張倍數後，和標準背景差多少（三個顏色取最大，再模糊 σ 1.5）
  function* diffMap(bg, shot, g) {
    const L = gainLuts(g), e = new Float32Array(BW * BH), bd = bg.d, sd = shot.d;
    for (let q = 0, p = 0; q < BW * BH; q++, p += 4) e[q] = Math.max(Math.abs(L[0][sd[p]] - bd[p]), Math.abs(L[1][sd[p + 1]] - bd[p + 1]), Math.abs(L[2][sd[p + 2]] - bd[p + 2]));
    yield;
    return yield* blur(e, BW, BH, 1.5);
  }

  /* keep 裡用模型的、外面用標準背景，接縫漸變 16 px。模型那一塊先乘一張平滑的顏色倍數圖，接縫兩邊的顏色才對得上：
     keep 外 8～96 px 那一圈算「標準背景 ÷ 模型」（各自模糊 σ 24、夾在 0.5～2 倍），用 σ 64 推進 keep 裡；離那一圈越遠越退回整張倍數 prior。
     diff：diffMap 的結果。差超過 ODD 的像素（人、模型多畫或搬走的東西）不算，不然接縫裡面會染上那個東西的相反色。 */
  function* rectcc(bg, shot, keep, prior, diff) {
    const d2 = yield* edt2(keep, BW, BH), wr = new Float64Array(GW * GH), use = new Uint8Array(BW * BH);
    for (let y = 0, q = 0; y < BH; y++) { const gy = (y >> 3) * GW; for (let x = 0; x < BW; x++, q++) if (diff[q] <= ODD) { use[q] = 1; if (d2[q] > 64 && d2[q] <= 9216) wr[gy + (x >> 3)] += 1 / 64; } }
    const B = yield* cells(bg, use), S = yield* cells(shot, use), eps = 1e-3;
    const den = yield* blur(wr, GW, GH, 64 / CELL, 8), lg = [];
    for (let c = 0; c < 3; c++) {
      const b = yield* blur(B[c], GW, GH, 24 / CELL), s = yield* blur(S[c], GW, GH, 24 / CELL), num = new Float64Array(GW * GH);
      for (let i = 0; i < num.length; i++) num[i] = wr[i] ? Math.log(clamp(b[i] / Math.max(s[i], 1e-4), 0.5, 2)) * wr[i] : 0;
      const n2 = yield* blur(num, GW, GH, 64 / CELL, 8), v = new Float64Array(GW * GH);
      for (let i = 0; i < v.length; i++) v[i] = (n2[i] + eps * Math.log(prior[c])) / (den[i] + eps);
      lg.push(v);
    }
    const out = new Uint8Array(BW * BH * 4), bd = bg.d, sd = shot.d;
    for (let y = 0, q = 0, p = 0; y < BH; y++) {
      const fy = clamp((y + 0.5) / CELL - 0.5, 0, GH - 1), y0 = Math.min(GH - 2, Math.floor(fy)), ty = fy - y0;
      for (let x = 0; x < BW; x++, q++, p += 4) {
        out[p + 3] = 255;
        if (d2[q] >= FEATHER * FEATHER) { out[p] = bd[p]; out[p + 1] = bd[p + 1]; out[p + 2] = bd[p + 2]; continue; }
        const a = d2[q] ? 1 - Math.sqrt(d2[q]) / FEATHER : 1;
        const fx = clamp((x + 0.5) / CELL - 0.5, 0, GW - 1), x0 = Math.min(GW - 2, Math.floor(fx)), tx = fx - x0, i = y0 * GW + x0;
        for (let c = 0; c < 3; c++) {
          const v = lg[c], g = Math.exp((v[i] * (1 - tx) + v[i + 1] * tx) * (1 - ty) + (v[i + GW] * (1 - tx) + v[i + GW + 1] * tx) * ty);
          out[p + c] = toSrgb8(a * LIN[sd[p + c]] * g + (1 - a) * LIN[bd[p + c]]);
        }
      }
      if ((y & 31) === 31) yield;
    }
    return { w: BW, h: BH, d: out };
  }

  const rectMask = (m, R) => { for (let y = Math.max(0, R[1]); y < Math.min(BH, R[3]); y++) m.fill(1, y * BW + Math.max(0, R[0]), y * BW + Math.min(BW, R[2])); return m; };
  const fracOf = m => { let n = 0; for (let i = 0; i < m.length; i++) if (m[i]) n++; return n / m.length; };

  /* 真實、中世紀：照片框（往外 16 px）用模型的，依找臉結果加上移過去的框，再加上框外連著的身體（模型補畫的手臂）。
     aligns：在模型原圖上找臉的結果（只用對上的）。 */
  function* restoreMoved(bg, shot, pl, aligns, landmarks) {
    const inA = rectMask(new Uint8Array(BW * BH), pl.api), A = pl.api, info = { moved: null };
    const ok = pl.heads1.map((hd, i) => ({ hd: hd, r: aligns[i] })).filter(v => v.r && v.r.ok);
    let gs = 1;
    if (ok.length) {
      gs = median(ok.map(v => v.r.s));
      const m1 = [0, 0], m2 = [0, 0];
      for (const v of ok) {
        const hd = v.hd, cx = hd[0], cy = hd[1] + 0.6 * (hd[2] - hd[1]);
        m1[0] += cx / ok.length; m1[1] += cy / ok.length;
        m2[0] += (cx + v.r.c2[0] - v.r.c1[0]) / ok.length; m2[1] += (cy + v.r.c2[1] - v.r.c1[1]) / ok.length;
      }
      const mv = [Math.max(0, Math.floor(gs * (A[0] - m1[0]) + m2[0])), Math.max(0, Math.floor(gs * (A[1] - m1[1]) + m2[1])),
        Math.min(BW, Math.ceil(gs * (A[2] - m1[0]) + m2[0])), Math.min(BH, Math.ceil(gs * (A[3] - m1[1]) + m2[1]))];
      if (mv[2] > mv[0] && mv[3] > mv[1]) { rectMask(inA, mv); info.moved = mv; }
    }
    const g = globalGain(bg, shot, grow4(inA, BW, BH, 8));
    const dsm = yield* diffMap(bg, shot, g), hard = new Uint8Array(BW * BH);
    for (let q = 0; q < hard.length; q++) hard[q] = dsm[q] > 23 ? 1 : 0;
    const cl = close9(hard, BW, BH), d2 = yield* edt2(inA, BW, BH), lim = Math.pow(1.5 * pl.headPx * gs, 2);
    for (let q = 0; q < cl.length; q++) if (inA[q] || d2[q] > lim) cl[q] = 0;
    const L = label4(cl, BW, BH), near = grow4(inA, BW, BH, 2), touch = new Uint8Array(L.size.length);
    for (let q = 0; q < near.length; q++) if (near[q] && L.lab[q]) touch[L.lab[q]] = 1;
    const ext = new Uint8Array(BW * BH);
    for (let q = 0; q < ext.length; q++) ext[q] = L.lab[q] && touch[L.lab[q]] ? 1 : 0;
    for (const b of landmarks) for (let y = b[1]; y < b[3]; y++) ext.fill(0, y * BW + b[0], y * BW + Math.min(BW, b[2]));
    yield;
    for (let q = 0; q < ext.length; q++) if (inA[q]) ext[q] = 1;
    const keep = fillHoles(grow4(ext, BW, BH, 3), BW, BH);
    info.keep = r4(fracOf(keep)); info.gain = g.map(r4);
    return { image: yield* rectcc(bg, shot, keep, g, dsm), info: info, keep: keep };
  }

  // ---------- 找出人 ----------
  const FIG_T = 40, FIG_LOW = 18, FIG_BRIDGE = 60, FIG_GROW = 12;
  // 邊上補 p 圈（複製最外圈的值）
  function padEdge(m, w, h, p) {
    const W = w + 2 * p, H = h + 2 * p, o = new Uint8Array(W * H);
    for (let y = 0, q = 0; y < H; y++) { const sy = clamp(y - p, 0, h - 1) * w; for (let x = 0; x < W; x++, q++) o[q] = m[sy + clamp(x - p, 0, w - 1)]; }
    return o;
  }
  function unpad(m, w, h, p) {
    const W = w + 2 * p, o = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) o.set(m.subarray((y + p) * W + p, (y + p) * W + p + w), y * w);
    return o;
  }

  // 閉合（半徑 r 的圓盤，先脹後縮；圖外當成和最外圈一樣）
  function* closeDisc(m, w, h, r) {
    const p = r + 2, W2 = w + 2 * p, H2 = h + 2 * p, W3 = W2 + 2, H3 = H2 + 2, r2 = r * r, dq = yield* edt2(padEdge(m, w, h, p), W2, H2);
    const out = new Uint8Array(W3 * H3).fill(1);                            // 距離 r 以外；外圈補一圈「在裡面」
    for (let y = 0; y < H3; y++) for (let x = 0; x < W3; x++) { const i = y * W3 + x; out[i] = x && y && x < W3 - 1 && y < H3 - 1 && dq[(y - 1) * W2 + x - 1] > r2 ? 1 : 0; }
    const dn = yield* edt2(out, W3, H3), o = new Uint8Array(w * h);
    for (let y = 0, q = 0; y < h; y++) for (let x = 0; x < w; x++, q++) o[q] = dn[(y + p + 1) * W3 + x + p + 1] > r2 ? 1 : 0;
    return o;
  }

  // 頭的周圍看多大：左右、上、下（頭高），外面再加幾 px
  const HZ = [1.1, 0.45, 1.4, 24];
  // 背景畫偏：挪 ±2 格（一格 2 px）對對看，一小塊 5×5 格。原位差超過 20、挪過去差 16 以下又不到原位的 0.45 倍，那一塊就是畫偏的背景；自己也要差 24 以下
  // 附近至少要有一塊連在一起的 1200 px 才算數 [量測：真的畫偏的窗框、窗簾邊 2832 與 3216，其他 23 顆頭湊巧對上的最多 600]
  const SH_R = 2, SH_BOX = 2, SH_MIN = 20, SH_OK = 16, SH_PART = 0.45, SH_ONE = 24, SH_SIZE = 1200;
  // 補頭髮：帶正負號的差先模糊（σ 4），超過門檻就是人。門檻看離「頭的橢圓」多遠：1.1 倍內 11，到 1.55 倍升到 26
  const SG_SIG = 4, SG_T = [11, 26], SG_R = [1.1, 1.55], HZ_CLOSE = 0.12;

  /* 量得到頭在哪裡時，頭的周圍再看細一點（頭要縮、要留，邊上差一塊就看得出來）[量測：12/13 的 21 張、33 顆頭]：
     1. 模型把窗框、蠟燭畫偏幾 px，會被當成人、跟著頭一起縮，就多出一支蠟燭。挪幾 px 就和標準背景對得上的，不是人。
     2. 黑髮疊在深色窗簾上，差不到門檻，頭頂會缺一塊。頭髮整片比窗簾暗，帶正負號的差模糊後還在；紋理畫得不一樣的地方一正一負，會抵消。
     3. 頭頂到眉毛、臉的中間一定是人；頭頂的小凹口照輪廓補平（頭髮和窗簾的陰影一樣黑，怎麼看都沒有差）。
     spot：{ c: [臉中心 x, y（頭頂下 0.625 個頭高）], h: 頭高 }。結果記在 add（一定算人）、del（不算人） */
  function* nearHead(bg, shot, L, fig, wide, diff, spot, add, del) {
    const h = spot.h, cx = spot.c[0], top = spot.c[1] - 0.625 * h, ev = v => 2 * Math.floor(v / 2);
    const X0 = Math.max(0, ev(cx - HZ[0] * h - HZ[3])), X1 = Math.min(BW, ev(cx + HZ[0] * h + HZ[3])), Y0 = Math.max(0, ev(top - HZ[1] * h - HZ[3])), Y1 = Math.min(BH, ev(top + HZ[2] * h + HZ[3]));
    const w = X1 - X0, ht = Y1 - Y0, N = w * ht, w2 = w >> 1, h2 = ht >> 1, N2 = w2 * h2, sd = shot.d, bd = bg.d, at = (x, y) => (y + Y0) * BW + x + X0;
    if (w < 16 || ht < 16) return;
    const half = (d, luts, m) => {                                          // 2×2 平均，外面多 m 格（超出畫面用最邊上的）
      const W2 = w2 + 2 * m, H2 = h2 + 2 * m, o = [0, 1, 2].map(() => new Float32Array(W2 * H2));
      for (let y = 0, q = 0; y < H2; y++) {
        const a = clamp(Y0 + 2 * (y - m), 0, BH - 2) * BW;
        for (let x = 0; x < W2; x++, q++) {
          const p = (a + clamp(X0 + 2 * (x - m), 0, BW - 2)) * 4, r = p + BW * 4;
          for (let c = 0; c < 3; c++) o[c][q] = luts ? (luts[c][d[p + c]] + luts[c][d[p + 4 + c]] + luts[c][d[r + c]] + luts[c][d[r + 4 + c]]) / 4 : (d[p + c] + d[p + 4 + c] + d[r + c] + d[r + 4 + c]) / 4;
        }
      }
      return o;
    };
    const A = half(sd, L, 0), B = half(bd, null, SH_R), WB = w2 + 2 * SH_R, e = new Float32Array(N2), one = new Float32Array(N2), sum = new Float32Array(N2), k = 2 * SH_BOX + 1;
    yield;
    const shifted = (i, j) => {                                             // 挪 (i, j) 格以後：每格差多少（e）、一小塊平均差多少（sum；邊上用最外圈的值）
      for (let y = 0, q = 0; y < h2; y++) { let o = (y + SH_R + j) * WB + SH_R + i; for (let x = 0; x < w2; x++, q++, o++) e[q] = Math.max(Math.abs(A[0][q] - B[0][o]), Math.abs(A[1][q] - B[1][o]), Math.abs(A[2][q] - B[2][o])); }
      for (let y = 0; y < h2; y++) { const r = y * w2; let s = 0; for (let n = -SH_BOX; n <= SH_BOX; n++) s += e[r + clamp(n, 0, w2 - 1)]; for (let x = 0; x < w2; x++) { one[r + x] = s; s += e[r + Math.min(w2 - 1, x + SH_BOX + 1)] - e[r + Math.max(0, x - SH_BOX)]; } }
      for (let x = 0; x < w2; x++) { let s = 0; for (let n = -SH_BOX; n <= SH_BOX; n++) s += one[clamp(n, 0, h2 - 1) * w2 + x]; for (let y = 0; y < h2; y++) { sum[y * w2 + x] = s / (k * k); s += one[Math.min(h2 - 1, y + SH_BOX + 1) * w2 + x] - one[Math.max(0, y - SH_BOX) * w2 + x]; } }
    };
    shifted(0, 0);
    const zero = Float32Array.from(sum), off2 = new Uint8Array(N2);
    for (let j = -SH_R; j <= SH_R; j++) {
      for (let i = -SH_R; i <= SH_R; i++) {
        if (!i && !j) continue;
        shifted(i, j);
        const good = new Uint8Array(N2);
        let n = 0;
        for (let q = 0; q < N2; q++) if (zero[q] > SH_MIN && sum[q] < SH_OK && sum[q] < SH_PART * zero[q]) { good[q] = 1; n++; }
        if (!n) continue;
        const g = box01(good, w2, h2, SH_BOX, false);
        for (let q = 0; q < N2; q++) if (g[q] && e[q] < SH_ONE) off2[q] = 1;
      }
      yield;
    }
    // 頭的橢圓：頭頂那個（中心 0.42、半徑 0.33×0.40 個頭高）與臉那個（0.6、0.32×0.42）取近的
    const rho = new Float32Array(N), core = new Uint8Array(N), far = new Uint8Array(N), gone = new Uint8Array(N), sure = new Uint8Array(N);
    for (let y = 0, q = 0; y < ht; y++) for (let x = 0; x < w; x++, q++) {
      const u = (x + X0 + 0.5 - cx) / h, v = (y + Y0 + 0.5 - top) / h, face = Math.hypot(u / 0.32, (v - 0.6) / 0.42);
      rho[q] = Math.min(Math.hypot(u / 0.33, (v - 0.42) / 0.40), face);
      core[q] = (v < 0.45 && Math.hypot(u / 0.26, (v - 0.42) / 0.36) <= 1) || face <= 0.8 ? 1 : 0;
      far[q] = Math.abs(u) >= 0.95 || v <= -0.45 || v >= 1.05 ? 2 : v >= 0.45 || rho[q] >= 1.4 ? 1 : 0;     // 2：不補頭髮；1：不補凹口
      gone[q] = off2[(y >> 1) * w2 + (x >> 1)] && !core[q] ? 1 : 0;
    }
    if (maxOf(label4(gone, w, ht).size) < SH_SIZE) gone.fill(0);
    for (let y = 0, q = 0; y < ht; y++) for (let x = 0; x < w; x++, q++) sure[q] = core[q] || (fig[at(x, y)] && !gone[q]) ? 1 : 0;
    const skip = grow4(sure, w, ht, 1), wt = new Float32Array(N), D = [0, 1, 2].map(() => new Float32Array(N)), m = new Float32Array(N), f = new Uint8Array(N);
    for (let y = 0, q = 0; y < ht; y++) for (let x = 0; x < w; x++, q++) if (!skip[q] && !gone[q]) { const p = at(x, y) * 4; wt[q] = 1; for (let c = 0; c < 3; c++) D[c][q] = L[c][sd[p + c]] - bd[p + c]; }
    const n = yield* blur(wt, w, ht, SG_SIG);
    for (let c = 0; c < 3; c++) { const b = yield* blur(D[c], w, ht, SG_SIG); for (let q = 0; q < N; q++) if (n[q] > 0.02) m[q] = Math.max(m[q], Math.abs(b[q] / n[q])); }
    for (let y = 0, q = 0; y < ht; y++) for (let x = 0; x < w; x++, q++) {
      const i = at(x, y), hair = far[q] < 2 && !gone[q] && m[q] > SG_T[0] + (SG_T[1] - SG_T[0]) * clamp((rho[q] - SG_R[0]) / (SG_R[1] - SG_R[0]), 0, 1);
      f[q] = sure[q] || hair || (!gone[q] && wide[i] && diff[i] > FIG_LOW) ? 1 : 0;
      if (gone[q]) del[i] = 1;
      if (core[q] || hair) add[i] = 1;
    }
    // 頭頂的凹口：先去掉 6 px 以內的細條、留碰到臉的那一塊，再用 0.12 個頭高的圓補平
    const P = 8, w8 = w + 2 * P, h8 = ht + 2 * P, thin = yield* edt2(not(padEdge(f, w, ht, P)), w8, h8), thick = new Uint8Array(w8 * h8);
    for (let q = 0; q < thick.length; q++) thick[q] = thin[q] > 9 ? 1 : 0;
    const back = yield* edt2(thick, w8, h8), op = new Uint8Array(w8 * h8);
    for (let q = 0; q < op.length; q++) op[q] = back[q] <= 9 ? 1 : 0;
    const LB = label4(unpad(op, w, ht, P), w, ht), head = new Uint8Array(N), cnt = new Int32Array(LB.size.length);
    for (let q = 0; q < N; q++) if (core[q] && LB.lab[q]) cnt[LB.lab[q]]++;
    let id = 0;
    for (let i = 1; i < cnt.length; i++) if (cnt[i] > (id ? cnt[id] : 0)) id = i;
    if (!id) return;
    for (let q = 0; q < N; q++) head[q] = LB.lab[q] === id ? 1 : 0;
    const cl = yield* closeDisc(head, w, ht, Math.max(4, Math.round(HZ_CLOSE * h)));
    for (let y = 0, q = 0; y < ht; y++) for (let x = 0; x < w; x++, q++) if (cl[q] && !far[q]) add[at(x, y)] = 1;
  }

  /* 和標準背景差很多的地方就是人（含腳下的影子）。heads1：每個人的臉在畫面的大概位置；spots：量得到的頭現在在哪裡、多大（[{ c, h }]），頭的周圍看細一點（nearHead）。
     一塊一塊看：最大的一塊一定算；其他塊要碰到某張臉附近（左右 1.2、上 0.6、下 1 個頭高內）才算（人站得開時各是一塊）。
     bridge：人身上和背景顏色很近的地方會漏掉。只在「輪廓閉合後多出來的凹處」把門檻從 40 降到 18 再找一次。
     回傳 { fig, gain（整張一組的顏色倍數）, diff } */
  function* findFigure(bg, shot, heads1, spots) {
    const N = BW * BH;
    let fig = new Uint8Array(N), g = null, d = null;
    const pick = (mask) => {
      const L = label4(mask, BW, BH), use = new Uint8Array(L.size.length);
      let bi = 0, bv = 0;
      for (let i = 1; i < L.size.length; i++) if (L.size[i] > bv) { bv = L.size[i]; bi = i; }
      if (bi) use[bi] = 1;
      for (const hd of heads1 || []) {
        const h = hd[2] - hd[1], hit = new Map();
        for (let y = Math.max(0, Math.round(hd[1] - 0.6 * h)); y < Math.min(BH, hd[2] + h); y++) {
          for (let x = Math.max(0, Math.round(hd[0] - 1.2 * h)); x < Math.min(BW, hd[0] + 1.2 * h); x++) { const i = L.lab[y * BW + x]; if (i) hit.set(i, (hit.get(i) || 0) + 1); }
        }
        hit.forEach((n, i) => { if (n > 0.15 * h * h) use[i] = 1; });      // 碰到的面積太小（燈、招牌的一角）不算
      }
      const o = new Uint8Array(N);
      for (let q = 0; q < N; q++) o[q] = L.lab[q] && use[L.lab[q]] ? 1 : 0;
      return o;
    };
    for (let pass = 0; pass < 2; pass++) {                                  // 第二次把人排除再算整張的顏色倍數
      g = globalGain(bg, shot, pass ? grow4(fig, BW, BH, 24) : null);
      d = yield* diffMap(bg, shot, g);
      const hard = new Uint8Array(N);
      for (let q = 0; q < N; q++) hard[q] = d[q] > FIG_T ? 1 : 0;
      const cl = close9(hard, BW, BH);
      yield;
      fig = fillHoles(pick(cl), BW, BH);
      yield;
    }
    const wide = yield* closeDisc(fig, BW, BH, FIG_BRIDGE), more = new Uint8Array(N);
    for (let q = 0; q < N; q++) more[q] = fig[q] || (wide[q] && d[q] > FIG_LOW) ? 1 : 0;
    if (spots && spots.length) {
      const add = new Uint8Array(N), del = new Uint8Array(N), L = gainLuts(g);
      for (const s of spots) yield* nearHead(bg, shot, L, fig, wide, d, s, add, del);
      for (let q = 0; q < N; q++) more[q] = add[q] || (more[q] && !del[q]) ? 1 : 0;
    }
    const cl2 = unpad(close9(padEdge(more, BW, BH, 8), BW + 16, BH + 16), BW, BH, 8), L2 = label4(cl2, BW, BH), hit = new Uint8Array(L2.size.length);
    for (let q = 0; q < N; q++) if (fig[q] && more[q] && L2.lab[q]) hit[L2.lab[q]] = 1;
    const o = new Uint8Array(N);
    for (let q = 0; q < N; q++) o[q] = L2.lab[q] && hit[L2.lab[q]] ? 1 : 0;
    yield;
    return { fig: fillHoles(o, BW, BH), gain: g, diff: d };
  }

  // ---------- 把畫大的頭縮回照片的比例 ----------
  // 全身照的頭只有 40～60 px 高，模型常畫大 1.06～1.35 倍，提示詞壓不住 [量測：12/12 的 9 張]
  const HF_NCC = 0.6, HF_LO = 86, HF_HI = 150, HF_STEP = 2, HF_REACH = 0.35;
  const HF_MIN = 1.06, HF_BIG = 90, HF_MIN_BIG = 1.12;      // 大於這個倍數才縮；頭高 90 px 以上（半身照）差一點看不出來，門檻放寬
  const HF_WRONG = 0.9;                   // 縮完再找一次臉，比照片小這麼多就是縮錯；比縮不了的人小這麼多，就都不縮
  const HF_STILL = 0.5;                   // 位移不到半個像素的地方照抄，不重畫
  const HF_TEMPL = [[0.33, 0.25, 1.0, 20], [0.33, 0.25, 1.0, 36], [0.5, -0.05, 1.05, 20], [0.5, -0.05, 1.05, 36]];  // 左右、上、下（頭高）、縮到頭高約幾 px 再比

  /* 一顆頭被畫大幾倍：在原位附近找最像的縮放與位置。臉、整顆頭各用兩種解析度，相似度到 0.6 的才算；
     至少兩個、而且彼此說法一致才算量到。lv：PhotoCore 的 levelsOf(送出的灰階, 成品的灰階)。
     回傳 { ok, r, c（成品裡臉的中心：頭頂下 0.625 個頭高）, ncc, n } */
  function* headScale(lv, hd) {
    const h = hd[2] - hd[1], cx = hd[0], top = hd[1], fy = top + 0.625 * h, got = [];
    for (const t of HF_TEMPL) {
      const tb = [cx - t[0] * h, top + t[1] * h, cx + t[0] * h, top + t[2] * h], k = Math.max(1, Math.round(h / t[3]));
      if (tb[0] < 0 || tb[1] < 0 || tb[2] / k > Math.floor(BW / k) || tb[3] / k > Math.floor(BH / k)) continue;
      const L = lv(k), R = Math.ceil(HF_REACH * h / k), tx = (tb[0] + tb[2]) / 2, ty = (tb[1] + tb[3]) / 2, tk = tb.map(v => v / k);
      let b = null;
      for (let s = HF_LO; s <= HF_HI; s += HF_STEP) {
        const m = yield* Core._internal.nccMap(L, tk, s, tx / k, ty / k, R), side = 2 * R + 1;
        for (let q = 0; q < m.m.length; q++) {
          if (b && m.m[q] <= b.v) continue;
          const i = q % side, j = Math.floor(q / side);
          b = { v: m.m[q], r: s / 100, x: (m.x0 + i + m.tw / 2) * k, y: (m.y0 + j + m.th / 2) * k, edge: !i || !j || i === side - 1 || j === side - 1 || s === HF_HI };
        }
      }
      if (b && b.v >= HF_NCC && !b.edge) got.push({ v: b.v, r: b.r, x: b.x + b.r * (cx - tx), y: b.y + b.r * (fy - ty) });
    }
    const bad = { ok: false, r: 1, c: [cx, fy], ncc: got.length ? r4(maxOf(got.map(g => g.v))) : 0, n: got.length };
    if (got.length < 2) return bad;
    const mr = median(got.map(g => g.r)), mx = median(got.map(g => g.x)), my = median(got.map(g => g.y));
    const same = got.filter(g => Math.abs(g.r - mr) <= 0.09 && Math.hypot(g.x - mx, g.y - my) <= 0.2 * h);
    if (same.length < 2 || same.length < got.length - 1) return bad;
    return { ok: true, r: median(same.map(g => g.r)), c: [median(same.map(g => g.x)), median(same.map(g => g.y))], ncc: r4(maxOf(same.map(g => g.v))), n: same.length };
  }

  const smooth = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
  // sRGB（0～1）的標準背景換成模型那張的色調（除以整張倍數）
  const backLuts = g => g.map(k => { const t = new Float64Array(256); for (let u = 0; u < 256; u++) { const l = clamp(LIN[u] / k, 0, 1); t[u] = l <= 0.0031308 ? l * 12.92 : 1.055 * Math.pow(l, 1 / 2.4) - 0.055; } return t; });

  // 縮頭的支點（高度），與縮完以後臉的中心。支點讓臉回到照片裡的高度，限制在臉中心到下巴下 0.35 個頭高之間
  const pivotY = (hd, m) => { const h = hd[2] - hd[1], fy = hd[1] + 0.625 * h; return clamp(fy + (fy - m.c[1]) / (m.r - 1), m.c[1], m.c[1] + 0.725 * m.r * h); };
  const shrunkAt = (hd, m) => { const py = pivotY(hd, m); return [m.c[0], py + (m.c[1] - py) / m.r]; };

  /* 縮一顆頭。標準背景已知，所以能把人分出來：只縮頭，後面補標準背景（模型的色調），之後再照常換回標準背景。
     m：headScale 的結果；hd：送出時臉的位置；F：findFigure 的結果。
     下巴線抓在臉中心下 0.495 個頭高（比下巴尖再低 0.12，不然下巴只縮到一半、看起來變尖），往下 0.25 個頭高內漸漸減到不動；左右從臉中心 0.6 個頭高（下巴那裡 0.42）起，再 0.35 個頭高減到不動，領口、肩膀才接得上。
     回傳新的圖（沒動的地方和輸入相同）；找不到這個人的遮罩時回 null。 */
  function* shrinkHead(bg, shot, F, hd, m) {
    const h = hd[2] - hd[1], r = m.r, K = 1 / r, hh = r * h, mx = m.c[0], my = m.c[1], chin = my + 0.495 * hh;
    const px = mx, py = pivotY(hd, m);
    const wOf = (x, y) => (1 - smooth((y - chin) / hh / 0.25)) * (1 - smooth((Math.abs(x - mx) / hh - 0.6 + 0.18 * smooth((y - my) / hh / 0.3 + 0.3)) / 0.35));
    // 頭頂：臉中心左右 0.6 個頭高內，人的遮罩連續往上到哪裡
    let yt = Math.round(my);
    for (let gap = 0, y = yt; y >= 0 && gap < 3; y--) { let n = 0; for (let x = Math.max(0, Math.round(mx - 0.6 * hh)); x < Math.min(BW, mx + 0.6 * hh); x++) n += F.fig[y * BW + x]; if (n) { yt = y; gap = 0; } else gap++; }
    const X0 = Math.max(0, Math.floor(mx - hh) - 24), X1 = Math.min(BW, Math.ceil(mx + hh) + 24), Y0 = Math.max(0, yt - 28), Y1 = Math.min(BH, Math.ceil(chin + 0.25 * hh) + 24);
    const w = X1 - X0, ht = Y1 - Y0, N = w * ht, at = (x, y) => (y + Y0) * BW + x + X0;
    const L = gainLuts(F.gain), BL = backLuts(F.gain), sd = shot.d, bd = bg.d;
    // 和標準背景差多少：背景容許偏 1 px（模型常把窗台、門框畫偏一點）
    const dt = new Float32Array(N), fig = new Uint8Array(N);
    for (let y = 0, q = 0; y < ht; y++) for (let x = 0; x < w; x++, q++) {
      const p = at(x, y) * 4;
      let best = 999;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const X = clamp(x + X0 + i, 0, BW - 1), Y = clamp(y + Y0 + j, 0, BH - 1), o = (Y * BW + X) * 4;
        best = Math.min(best, Math.max(Math.abs(L[0][sd[p]] - bd[o]), Math.abs(L[1][sd[p + 1]] - bd[o + 1]), Math.abs(L[2][sd[p + 2]] - bd[o + 2])));
      }
      dt[q] = best; fig[q] = F.fig[p >> 2];
    }
    yield;
    // 人的遮罩：去掉 6 px 以內的細條，留碰到臉的那一塊；輪廓往內 3 px、往外 1 px 依差多少算半透明
    const P = 8, w8 = w + 2 * P, h8 = ht + 2 * P, din = yield* edt2(not(padEdge(fig, w, ht, P)), w8, h8), core = new Uint8Array(w8 * h8);
    for (let q = 0; q < core.length; q++) core[q] = din[q] > 9 ? 1 : 0;
    const dc = yield* edt2(core, w8, h8), op = new Uint8Array(w8 * h8);
    for (let q = 0; q < op.length; q++) op[q] = dc[q] <= 9 ? 1 : 0;
    let body = unpad(op, w, ht, P);
    const LB = label4(body, w, ht), cnt = new Map();
    for (let y = Math.max(0, Math.round(my - 0.3 * hh) - Y0); y < Math.min(ht, my + 0.3 * hh - Y0); y++) for (let x = Math.max(0, Math.round(mx - 0.25 * hh) - X0); x < Math.min(w, mx + 0.25 * hh - X0); x++) { const i = LB.lab[y * w + x]; if (i) cnt.set(i, (cnt.get(i) || 0) + 1); }
    let id = 0, bn = 0;
    cnt.forEach((n, i) => { if (n > bn) { bn = n; id = i; } });
    if (!id) return null;
    for (let q = 0; q < N; q++) body[q] = LB.lab[q] === id ? 1 : 0;
    body = fillHoles(body, w, ht);
    const inner = not(grow4(not(body), w, ht, 3)), outer = grow4(body, w, ht, 1);
    let al = new Float32Array(N);
    for (let q = 0; q < N; q++) al[q] = inner[q] ? 1 : outer[q] ? clamp((dt[q] - 8) / 27, 0, 1) : 0;
    const as = yield* blur(al, w, ht, 0.6);
    for (let q = 0; q < N; q++) { al[q] = inner[q] ? 1 : as[q]; if (al[q] < 0.04) al[q] = 0; }
    // 已乘透明度的人；半透明的地方用附近（5 px 內）最近的實色，舊背景才不會跟著搬
    const ly = [new Float32Array(N), new Float32Array(N), new Float32Array(N)];
    for (let y = 0, q = 0; y < ht; y++) for (let x = 0; x < w; x++, q++) {
      if (!al[q]) continue;
      let o = q;
      if (al[q] < 0.95) {
        let bd2 = 1e9;
        for (let j = -5; j <= 5; j++) for (let i = -5; i <= 5; i++) { const X = x + i, Y = y + j, e = i * i + j * j; if (X >= 0 && Y >= 0 && X < w && Y < ht && e < bd2 && al[Y * w + X] >= 0.95) { bd2 = e; o = Y * w + X; } }
      }
      const p = at(o % w, Math.floor(o / w)) * 4;
      for (let c = 0; c < 3; c++) ly[c][q] = sd[p + c] / 255 * al[q];
    }
    yield;
    // 每個輸出點往回找來源（每次只走六成五，漸變的地方才不會來回跳），3×3 取樣、雙三次內插
    const cub = t => { const a = Math.abs(t); return a < 1 ? (1.5 * a - 2.5) * a * a + 1 : a < 2 ? ((-0.5 * a + 2.5) * a - 4) * a + 2 : 0; };
    const na = new Float32Array(N), nl = [new Float32Array(N), new Float32Array(N), new Float32Array(N)], hot = new Uint8Array(N), still = new Uint8Array(N);
    const wx = [0, 0, 0, 0], wy = [0, 0, 0, 0];
    for (let y = 0, q = 0; y < ht; y++) {
      for (let x = 0; x < w; x++, q++) {
        const xc = x + X0 + 0.5, yc = y + Y0 + 0.5, u0 = wOf(xc, yc) * (K - 1), mv = Math.hypot(u0 * (xc - px), u0 * (yc - py));
        if (mv > HF_STILL && al[q] > 0.02) hot[q] = 1;
        if (mv <= HF_STILL && outer[q]) still[q] = 1;
        let A = 0, c0 = 0, c1 = 0, c2 = 0;
        for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) {
          const gx = x + X0 + (i + 0.5) / 3, gy = y + Y0 + (j + 0.5) / 3;
          let sx = gx, sy = gy;
          for (let n = 0; n < 40; n++) { const k = wOf(sx, sy) * (K - 1), dx = gx - k * (sx - px) - sx, dy = gy - k * (sy - py) - sy; sx += 0.65 * dx; sy += 0.65 * dy; if (Math.abs(dx) + Math.abs(dy) < 1e-3) break; }
          const fx = sx - X0 - 0.5, fyy = sy - Y0 - 0.5, ix = Math.floor(fx), iy = Math.floor(fyy);
          for (let n = 0; n < 4; n++) { wx[n] = cub(fx - (ix - 1 + n)); wy[n] = cub(fyy - (iy - 1 + n)); }
          for (let v = 0; v < 4; v++) {
            const Y = clamp(iy - 1 + v, 0, ht - 1) * w;
            for (let n = 0; n < 4; n++) { const o = Y + clamp(ix - 1 + n, 0, w - 1), k = wx[n] * wy[v]; A += k * al[o]; c0 += k * ly[0][o]; c1 += k * ly[1][o]; c2 += k * ly[2][o]; }
          }
        }
        na[q] = clamp(A / 9, 0, 1); nl[0][q] = c0 / 9; nl[1][q] = c1 / 9; nl[2][q] = c2 / 9;
      }
      if ((y & 7) === 7) yield;
    }
    // 縮完補一點銳利度；動過的地方往外 3 px 全套、再 4 px 漸變，身體沒動的地方照抄
    const near = grow4(hot, w, ht, 3), z = new Uint8Array(N);
    for (let q = 0; q < N; q++) z[q] = hot[q] || (na[q] > 0.02 && near[q]) ? 1 : 0;
    const dz = yield* edt2(z, w, ht), out = new Uint8Array(shot.d);
    for (let c = 0; c < 3; c++) {
      const bl = yield* blur(nl[c], w, ht, 0.8);
      for (let q = 0; q < N; q++) {
        if (still[q]) continue;
        const k = clamp(1.75 - Math.sqrt(dz[q]) / 4, 0, 1);
        if (!k) continue;
        const p = at(q % w, Math.floor(q / w)) * 4 + c;
        const v = clamp(nl[c][q] + (na[q] > 0.98 ? 0.6 * (nl[c][q] - bl[q]) : 0), 0, na[q]) + (1 - na[q]) * BL[c][bd[p]];
        out[p] = clamp(Math.round((k * v + (1 - k) * sd[p] / 255) * 255), 0, 255);
      }
    }
    return { w: BW, h: BH, d: out };
  }

  // 量得到的頭：現在在哪裡、多大（給 findFigure）。places 的格式和 PhotoCore.findFaces 的結果相同
  const spotsOf = (heads1, places) => places.map((v, i) => v.ok ? { c: v.c2, h: (heads1[i][2] - heads1[i][1]) * v.s } : null).filter(Boolean);

  /* 每顆頭量一次，畫大的縮回去。image1：送出的合成圖；回傳 { image, notes（每個人 { r, ncc, done }）, figure（縮頭前找到的人，沒縮就可以接著用） } */
  function* fitHeads(bg, image1, shot, heads1, skip) {
    const lv = Core._internal.levelsOf(Core.gray8(image1), Core.gray8(shot)), ms = [];
    for (const hd of heads1) { ms.push(yield* headScale(lv, hd)); yield; }
    const todo = ms.map((m, i) => !(skip && skip[i]) && m.ok && m.r >= (heads1[i][2] - heads1[i][1] > HF_BIG ? HF_MIN_BIG : HF_MIN) ? i : -1).filter(i => i >= 0);
    const notes = ms.map(m => ({ ok: m.ok, r: r2(m.r), ncc: r2(m.ncc), done: false }));
    let img = shot, F = null;
    if (todo.length) {
      F = yield* findFigure(bg, shot, heads1, spotsOf(heads1, ms.map(m => ({ ok: m.ok, c2: m.c, s: m.r }))));
      for (const i of todo) {
        const o = yield* shrinkHead(bg, img, F, heads1[i], ms[i]);
        if (o) { img = o; notes[i].done = true; }
      }
    }
    // 每顆頭現在在哪裡（給檢查員裁圖用，格式和 PhotoCore.findFaces 的結果相同；縮過的就是縮完的位置）
    const places = ms.map((m, i) => {
      const hd = heads1[i], h = hd[2] - hd[1], c1 = [hd[0], hd[1] + 0.625 * h];
      if (!m.ok) return { ok: false, why: 'low_ncc', ncc: m.ncc, s: 1, c1: c1, c2: c1, margin: 0, edge: false };
      return notes[i].done ? { ok: true, why: '', ncc: m.ncc, s: 1, c1: c1, c2: shrunkAt(hd, m), margin: 1, edge: false } : { ok: true, why: '', ncc: m.ncc, s: m.r, c1: c1, c2: m.c, margin: 1, edge: false };
    });
    return { image: img, notes: notes, places: places, figure: img === shot ? F : null };
  }

  /* 模型把整群人放大又移開時，fitHeads 只在原位附近量，量不到就不縮，頭會比身體多大一截（塔下巷三個人：臉 1.41 倍、身體 1.15 倍 [量測：12/13]）。
     這裡拿找到的臉當頭的倍數、模型畫的下巴到鞋底當身體的倍數，把頭縮回身體的倍數，下巴不動。臉的新位置直接算，不重找（縮過再找，有一張會對不上）。
     只做全身照，而且每張臉都要先找到、腳在畫面裡；fitHeads 量得到的頭不動。notes 是 fitHeads 的（量不到的那幾個會補上）。回傳 { image, aligns } */
  function* groupHeads(bg, shot, pl, al, notes) {
    if (pl.mode !== 'full' || al.some(a => !a.ok) || notes.every(v => v.ok)) return { image: shot, aligns: al };
    const H = pl.heads1, hs = H.map((hd, i) => { const k = (hd[2] - hd[1]) * al[i].s, c = al[i].c2; return [c[0], c[1] - 0.625 * k, c[1] + 0.375 * k]; });
    const F = yield* findFigure(bg, shot, hs, spotsOf(H, al));
    let foot = 0, img = shot;
    for (let q = F.fig.length - 1; q >= 0 && !foot; q--) if (F.fig[q]) foot = Math.floor(q / BW);
    if (foot >= BH - 6) return { image: shot, aligns: al };                 // 腳被畫面切掉（遮罩在畫面的邊上少 4 列）：不知道身體多大
    const body = median(H.map((hd, i) => (foot - hs[i][2]) / (pl.feet - hd[2]))), out = al.slice();
    for (let i = 0; i < H.length; i++) {
      if (notes[i].ok) continue;
      const a = al[i], r = a.s / body, hh = hs[i][2] - hs[i][1], k = hh / r, cy = a.c2[1], chin = hs[i][2];
      Object.assign(notes[i], { ok: true, r: r2(r), ncc: r2(a.ncc), body: r2(body) });
      if (!(r >= (k > HF_BIG ? HF_MIN_BIG : HF_MIN) && r <= HF_HI / 100)) continue;
      const fy = cy + (chin - cy) * (r - 1) / r;                            // 臉放在這個高度，支點就落在下巴
      const o = yield* shrinkHead(bg, img, F, [a.c2[0], fy - 0.625 * k, fy + 0.375 * k], { ok: true, r: r, c: a.c2, ncc: a.ncc, n: 4 });
      if (!o) continue;
      img = o; notes[i].done = true;
      out[i] = Object.assign({}, a, { s: a.s / r, c2: [a.c2[0], chin + (cy - chin) / r] });
    }
    return { image: img, aligns: out };
  }

  // 人在畫面的哪一塊（往外 16 px）；沒有人就是整張
  function zoneOf(fig) {
    let x0 = BW, y0 = BH, x1 = 0, y1 = 0;
    for (let y = 0, q = 0; y < BH; y++) for (let x = 0; x < BW; x++, q++) if (fig[q]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    return x1 > x0 ? [Math.max(0, x0 - 16), Math.max(0, y0 - 16), Math.min(BW, x1 + 17), Math.min(BH, y1 + 17)] : [0, 0, BW, BH];
  }

  // 動畫：臉是模型重畫的，不貼回；人（往外擴 12 px）用模型的，其餘換回標準背景
  function* restoreFigure(bg, shot, heads1, found, places) {
    const F = found || (yield* findFigure(bg, shot, heads1, places && spotsOf(heads1, places)));
    const keep = fillHoles(grow4(F.fig, BW, BH, FIG_GROW), BW, BH);
    return { image: yield* rectcc(bg, shot, keep, F.gain, F.diff), keep: keep, info: { figure: r4(fracOf(F.fig)), keep: r4(fracOf(keep)), gain: F.gain.map(r4) } };
  }

  // ---------- 貼回原照的臉 ----------
  // numpy 的 percentile（linear）；a 會被排序
  function pct(a, p) {
    if (!a.length) return NaN;
    const s = Float64Array.from(a).sort(), t = (s.length - 1) * p / 100, i = Math.floor(t), f = t - i;
    return s[i] + (s[Math.min(s.length - 1, i + 1)] - s[i]) * f;
  }

  // 貼回的橢圓（和 PhotoCore 的 pasteFaces 相同）。r：aligns 的一項；回傳成品座標的中心與半徑
  function ellipseOf(hd, r, occluded) {
    const E = occluded ? Core.ELL_OCCLUDED : Core.ELL, h = hd[2] - hd[1], s = r.s;
    return { ex: r.c2[0] + s * (hd[0] - r.c1[0]), ey: r.c2[1] + s * (hd[1] + E[0] * h - r.c1[1]), rx: E[1] * h * s, ry: E[2] * h * s, h: h * s, e: E };
  }
  // 橢圓 t 倍內的亮度（線性光）
  function lumIn(img, cx, cy, rx, ry, t) {
    const o = [], d = img.d;
    for (let y = Math.max(0, Math.trunc(cy - ry)); y < Math.min(img.h, Math.trunc(cy + ry) + 1); y++) {
      for (let x = Math.max(0, Math.trunc(cx - rx)); x < Math.min(img.w, Math.trunc(cx + rx) + 1); x++) {
        const u = (x + 0.5 - cx) / rx, v = (y + 0.5 - cy) / ry;
        if (u * u + v * v > t * t) continue;
        const p = (y * img.w + x) * 4;
        o.push(LIN[d[p]] * YW[0] + LIN[d[p + 1]] * YW[1] + LIN[d[p + 2]] * YW[2]);
      }
    }
    return o;
  }

  /* 貼回前先壓原照臉上的亮部。逆光、對比強的原照，臉最亮處是中位亮度的 3.6～5.6 倍，模型畫的柔光臉只有 2.3～3.5 倍，
     整張臉乘同一組倍數後，鼻子和臉頰會變成偏白的亮斑 [量測：12/12]。比中位亮度亮的地方，依模型那張臉的對比往中位收；
     中位以下（眼睛、眉毛、陰影）不動，三個顏色乘同一個數，不動形狀。photo 會被改（給的是裁下來的複本）。回傳收的比例 g（1＝沒動） */
  function soften(photo, ox, oy, oh, e, model, E) {
    const Yo = lumIn(photo, ox, oy, e[1] * oh, e[2] * oh, 0.7), Ym = lumIn(model, E.ex, E.ey, E.rx, E.ry, 0.7);
    if (Yo.length < 16 || Ym.length < 16) return 1;
    const med = pct(Yo, 50), so = Math.log(pct(Yo, 95) / med), sm = Math.log(pct(Ym, 95) / pct(Ym, 50)), g = Math.min(1, sm / so);
    if (!(g < 1) || !(med > 0)) return 1;
    const fall = (Y, w) => { const t = Math.log(Math.max(Y, 1e-5) / med); return t > 0 ? Math.exp(-w * (1 - g) * t * t / (t + 0.35)) : 1; };
    // 亮部收了，臉的平均會變暗：整塊乘回去，貼回時「倍數合不合理」的檢查才和沒壓亮點時一樣
    const back = mean(Yo) / mean(Yo.map(Y => Y * fall(Y, 1)));
    const d = photo.d, rx = e[1] * oh, ry = e[2] * oh;
    for (let y = 0, p = 0; y < photo.h; y++) {
      for (let x = 0; x < photo.w; x++, p += 4) {
        const w = clamp((1.9 - Math.hypot((x - ox) / rx, (y - oy) / ry)) / 0.4, 0, 1);     // 橢圓 1.5 倍內全套、1.9 倍外不壓
        const a = LIN[d[p]], b = LIN[d[p + 1]], c = LIN[d[p + 2]], k = back * (w ? fall(a * YW[0] + b * YW[1] + c * YW[2], w) : 1);
        d[p] = toSrgb8(a * k); d[p + 1] = toSrgb8(b * k); d[p + 2] = toSrgb8(c * k);
      }
    }
    return g;
  }

  const FF_EPS = 0.004, FF_CAP = Math.log(1.8), FF_SIG = 0.08, FF_REG = 0.02, FF_T = 34;
  // 3×3 中位數（reflect 邊界）
  function median3(a, w, h) {
    const o = new Float32Array(w * h), v = new Float64Array(9), rf = (i, n) => i < 0 ? -i - 1 : i >= n ? 2 * n - 1 - i : i;
    for (let y = 0, q = 0; y < h; y++) for (let x = 0; x < w; x++, q++) {
      let k = 0;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) v[k++] = a[rf(y + j, h) * w + rf(x + i, w)];
      v.sort(); o[q] = v[4];
    }
    return o;
  }

  /* 貼好一張臉以後收尾。cur：貼這張臉之前的圖；res：貼完的圖；E：ellipseOf；fade：每個像素的淡出（原照的邊切到臉時，給 pasteFaces 同一套）。
     1. 清圈邊：貼臉的圈往外淡出，臉貼著輪廓的地方會帶進一點原照的背景。從圈的外緣往內找「和模型那張差很多、而且連著外緣」的像素，
        改用 cur 的；碰到臉（差很少）就停，圈中央 0.6 倍內不找。
     2. 重打光：陰影邊界照原照、深淺照模型（引導濾波，導引＝原照自己的亮度）。貼回時的打光是一張平滑曲面，蓋不掉鼻影這種硬邊。
        只乘倍數，不搬像素、不換五官；倍數夾在 1/1.8～1.8、三個顏色一起縮；比皮膚陰影還暗的地方（眼睛、頭髮）越暗越少調，最少四成。
        light：要做幾成（0～1，或 'auto' 依「平滑曲面補完還差多少」決定）。
     回傳 { image, spill（換掉幾個像素）, need（還差多少，自然對數的標準差）, light } */
  function* finishFace(cur, res, E, fadeAt, light) {
    const W = cur.w, H = cur.h, ex = E.ex, ey = E.ey, rx = E.rx, ry = E.ry, h = E.h;
    const x0 = Math.max(0, Math.trunc(ex - rx * 1.5)), y0 = Math.max(0, Math.trunc(ey - ry * 1.5)), x1 = Math.min(W, Math.trunc(ex + rx * 1.5)), y1 = Math.min(H, Math.trunc(ey + ry * 1.5));
    const w = x1 - x0, ht = y1 - y0, N = w * ht, no = { image: res, spill: 0, need: 0, light: 0 };
    if (w < 8 || ht < 8) return no;
    const m = new Float64Array(N), r = new Float64Array(N), cd = cur.d, rd = res.d;
    const M = [0, 1, 2].map(() => new Float64Array(N)), lO = [0, 1, 2].map(() => new Float64Array(N)), D = [0, 1, 2].map(() => new Float64Array(N));
    const I = new Float64Array(N), Y = new Float64Array(N), dY = new Float64Array(N), skin = [];
    for (let y = 0, q = 0; y < ht; y++) for (let x = 0; x < w; x++, q++) {
      const p = ((y + y0) * W + x + x0) * 4;
      r[q] = Math.hypot((x + x0 + 0.5 - ex) / rx, (y + y0 + 0.5 - ey) / ry);
      m[q] = r[q] > 1.3 ? 0 : fadeAt(x + x0 + 0.5, y + y0 + 0.5) / (1 + Math.exp((r[q] - 0.97) / 0.035));
      for (let c = 0; c < 3; c++) {
        const a = LIN[cd[p + c]], O = m[q] > 0.02 ? (LIN[rd[p + c]] - (1 - m[q]) * a) / m[q] : a;   // 還原出滿版的原照（已乘倍數與明暗）
        M[c][q] = a; lO[c][q] = Math.log(clamp(O, 1e-4, 1) + FF_EPS); D[c][q] = Math.log(a + FF_EPS) - lO[c][q];
        I[q] += lO[c][q] * YW[c]; dY[q] += D[c][q] * YW[c];
      }
      Y[q] = Math.exp(I[q]) - FF_EPS;
      if (r[q] < 0.8 && Y[q] > 0.02) skin.push(Y[q]);
    }
    if (skin.length < 16) return no;
    yield;
    const shade = pct(skin, 5), lo = Math.log(shade + FF_EPS), dark = new Float64Array(N);       // 皮膚陰影的亮度
    for (let q = 0; q < N; q++) { I[q] = Math.max(I[q], lo); dark[q] = 0.4 + 0.6 * smooth((Y[q] / Math.max(shade, 1e-4) - 0.3) / 0.7); }
    const g = a => blur(a, w, ht, FF_SIG * h), mul = (a, b) => { const o = new Float64Array(N); for (let q = 0; q < N; q++) o[q] = a[q] * b[q]; return o; };
    function* field(wt) {
      const w0 = yield* g(wt), mI = yield* g(mul(I, wt)), vI = yield* g(mul(mul(I, I), wt)), out = [];
      for (let q = 0; q < N; q++) { const k = w0[q] + 1e-6; mI[q] /= k; vI[q] = vI[q] / k - mI[q] * mI[q]; }
      for (let c = 0; c < 3; c++) {
        const mq = yield* g(mul(D[c], wt)), iq = yield* g(mul(mul(I, D[c]), wt)), A = new Float64Array(N), B = new Float64Array(N);
        for (let q = 0; q < N; q++) { const k = w0[q] + 1e-6, v = mq[q] / k; A[q] = (iq[q] / k - mI[q] * v) / (vI[q] + FF_REG); B[q] = v - A[q] * mI[q]; }
        const a2 = yield* g(mul(A, wt)), b2 = yield* g(mul(B, wt)), v = new Float64Array(N);
        for (let q = 0; q < N; q++) v[q] = (a2[q] * I[q] + b2[q]) / (w0[q] + 1e-6);
        out.push(v);
      }
      for (let q = 0; q < N; q++) { const k = Math.min(1, FF_CAP / Math.max(Math.abs(out[0][q]), Math.abs(out[1][q]), Math.abs(out[2][q]), 1e-9)) * dark[q]; for (let c = 0; c < 3; c++) out[c][q] *= k; }
      return out;
    }
    const wt = new Float64Array(N);
    for (let q = 0; q < N; q++) wt[q] = r[q] < 0.9 && Math.abs(dY[q]) < 0.9 && Y[q] > 0.02 ? 1 : 0;
    let G = yield* field(wt);                                                                    // 先把深淺對齊再找背景，陰影側的臉才不會被當成背景
    const dif = new Float32Array(N);
    for (let q = 0; q < N; q++) { let v = 0; for (let c = 0; c < 3; c++) v = Math.max(v, Math.abs(toSrgb8(Math.exp(lO[c][q] + G[c][q])) - toSrgb8(M[c][q]))); dif[q] = v; }
    const E3 = median3(dif, w, ht), c0 = new Uint8Array(N);
    for (let q = 0; q < N; q++) c0[q] = E3[q] > FF_T && m[q] > 0.02 && r[q] > 0.6 ? 1 : 0;
    // 開運算（十字形，圖外當 0），再只留連著外緣的
    const er = new Uint8Array(N);
    for (let y = 1; y < ht - 1; y++) for (let x = 1, q = y * w + 1; x < w - 1; x++, q++) er[q] = c0[q] && c0[q - 1] && c0[q + 1] && c0[q - w] && c0[q + w] ? 1 : 0;
    const op = grow4(er, w, ht, 1), L = label4(op, w, ht), rim = new Uint8Array(L.size.length), sp = new Uint8Array(N);
    for (let q = 0; q < N; q++) if (op[q] && m[q] < 0.12) rim[L.lab[q]] = 1;
    let spill = 0;
    for (let q = 0; q < N; q++) { sp[q] = op[q] && rim[L.lab[q]] ? 1 : 0; if (sp[q] && m[q] > 0.1) spill++; }
    const wide = grow4(sp, w, ht, 2), ks = yield* blur(Float32Array.from(wide), w, ht, 1.2);
    // 平滑曲面補完，陰影的深淺還差多少
    let n = 0, s1 = 0, s2 = 0;
    for (let q = 0; q < N; q++) if (r[q] < 0.87 && !wide[q]) { const v = G[0][q] * YW[0] + G[1][q] * YW[1] + G[2][q] * YW[2]; n++; s1 += v; s2 += v * v; }
    const need = n ? Math.sqrt(Math.max(0, s2 / n - s1 / n * (s1 / n))) : 0, k = light === 'auto' ? smooth((need - FF_NEED[0]) / (FF_NEED[1] - FF_NEED[0])) : light;
    if (k > 0) { for (let q = 0; q < N; q++) if (wide[q]) wt[q] = 0; G = yield* field(wt); }
    const out = new Uint8Array(rd);
    for (let y = 0, q = 0; y < ht; y++) for (let x = 0; x < w; x++, q++) {
      if (m[q] <= 0.0005) continue;
      const p = ((y + y0) * W + x + x0) * 4, a = m[q] * (1 - clamp(ks[q] * 1.4, 0, 1));
      if (!(k > 0) && a === m[q]) continue;                                                      // 什麼都沒改的像素照抄
      for (let c = 0; c < 3; c++) out[p + c] = toSrgb8(a * clamp(Math.exp(lO[c][q] + (k > 0 ? k * G[c][q] : 0)) - FF_EPS, 0, 1) + (1 - a) * M[c][q]);
    }
    return { image: { w: W, h: H, d: out }, spill: spill, need: need, light: k };
  }
  const FF_NEED = [0.08, 0.16];           // 還差這麼多（標準差）才開始重打光、到這麼多全套

  /* 把原照的臉貼回換好背景的圖上，一張臉一張臉做：壓亮點 → PhotoCore.pasteFaces（打光、美顏）→ 收尾；最後膚色校正。
     bright：調亮後的原照；vbox：畫面換回原照的框；opts：{ beauty, skin, light }。回傳 { image, notes }，notes 的格式和 pasteFaces 相同，
     多 notes[k].soft（壓亮點的比例）、spill、need、light。 */
  function* pasteBack(bright, img, heads1, aligns, vbox, occluded, opts) {
    const notes = [], jobs = [], sx = img.w / (vbox[2] - vbox[0]), sy = img.h / (vbox[3] - vbox[1]);
    let cur = img;
    for (let k = 0; k < heads1.length; k++) {
      const hd = heads1[k], r = aligns[k], occ = !!(occluded && occluded[k]);
      if (!r || !r.ok) { notes.push({ pasted: false, why: (r && r.why) || 'not_found' }); continue; }
      const e = occ ? Core.ELL_OCCLUDED : Core.ELL, E = ellipseOf(hd, r, occ);
      // 只裁下這張臉附近的原照來做（原照可能有兩千多萬像素）
      const ph = [vbox[0] + hd[0] / sx, vbox[1] + hd[1] / sy, vbox[1] + hd[2] / sy], oh = ph[2] - ph[1], pad = 1.2 * oh + 8;
      const C = [Math.max(0, Math.floor(ph[0] - oh - pad)), Math.max(0, Math.floor(ph[1] - pad)), Math.min(bright.w, Math.ceil(ph[0] + oh + pad)), Math.min(bright.h, Math.ceil(ph[2] + pad))];
      if (C[2] - C[0] < 8 || C[3] - C[1] < 8) { notes.push({ pasted: false, why: 'no_margin' }); continue; }
      const face = { w: C[2] - C[0], h: C[3] - C[1], d: new Uint8Array((C[2] - C[0]) * (C[3] - C[1]) * 4) };
      for (let y = 0; y < face.h; y++) { const p = ((y + C[1]) * bright.w + C[0]) * 4; face.d.set(bright.d.subarray(p, p + face.w * 4), y * face.w * 4); }
      const g = soften(face, ph[0] - C[0], ph[1] + e[0] * oh - C[1], oh, e, cur, E), box = [vbox[0] - C[0], vbox[1] - C[1], vbox[2] - C[0], vbox[3] - C[1]];
      yield;
      const o = yield* Core.pasteFaces(face, cur, [hd], [r], box, [occ], { relight: true, beauty: opts.beauty }), nt = o.notes[0];
      nt.soft = r2(g);
      notes.push(nt);
      if (!nt.pasted) continue;
      // 原照的邊切到臉：和 pasteFaces 同一套淡出
      const q0x = r.c2[0] + r.s * ((0 - box[0]) * sx - r.c1[0]), q0y = r.c2[1] + r.s * ((0 - box[1]) * sy - r.c1[1]), q1x = r.c2[0] + r.s * ((face.w - box[0]) * sx - r.c1[0]), q1y = r.c2[1] + r.s * ((face.h - box[1]) * sy - r.c1[1]);
      const FW = Core.EDGE_FADE * E.h, f = nt.fade || [], has = v => f.indexOf(v) >= 0, u = v => clamp(v / FW, 0, 1), eL = has('left'), eT = has('top'), eR = has('right'), eB = has('bottom');
      const fadeAt = (x, y) => (eL ? u(x - q0x) : 1) * (eT ? u(y - q0y) : 1) * (eR ? u(q1x - x) : 1) * (eB ? u(q1y - y) : 1);
      const fin = yield* finishFace(cur, o.image, E, fadeAt, opts.light === undefined ? 'auto' : opts.light);
      cur = fin.image; nt.spill = fin.spill; nt.need = r2(fin.need); nt.light = r2(fin.light);
      if (opts.skin === 'orig' || opts.skin === 'lighter') {
        const b = nt.box, sq = [Math.max(0, box[0] + (r.c1[0] + (b[0] - r.c2[0]) / r.s) / sx), Math.max(0, box[1] + (r.c1[1] + (b[1] - r.c2[1]) / r.s) / sy),
          Math.min(face.w, box[0] + (r.c1[0] + (b[2] - r.c2[0]) / r.s) / sx), Math.min(face.h, box[1] + (r.c1[1] + (b[3] - r.c2[1]) / r.s) / sy)];
        jobs.push({ nt: nt, S: ellipseOf(hd, r, false), P: yield* Core.resize(face, b[2] - b[0], b[3] - b[1], sq) });
      }
      yield;
    }
    // 膚色校正：和 pasteFaces 的 opts.skin 同一套（全部貼完、收完尾才做，前一張的結果是下一張的輸入）
    const In = Core._internal;
    for (const j of jobs) {
      const S = j.S, b = j.nt.box, o = In.skinOf(j.P.d, j.P.w, j.P.h, b[0], b[1], S.ex, S.ey, S.rx, S.ry), m0 = In.skinOf(cur.d, cur.w, cur.h, 0, 0, S.ex, S.ey, S.rx, S.ry);
      if (!o || !m0) { j.nt.skin = { mode: opts.skin, why: 'few_pixels' }; continue; }
      const cmax = o.C * (m0.L + 16) / (o.L + 16) * (opts.skin === 'lighter' ? Core.SKIN_LIGHTER : 1);
      const ct = clamp(m0.C, 0, cmax), ta = clamp(m0.h, o.h - Core.SKIN_HUE, o.h + Core.SKIN_HUE) * Math.PI / 180, da = ct * Math.cos(ta) - m0.a, db = ct * Math.sin(ta) - m0.b;
      if (Math.abs(da) + Math.abs(db) > 1e-9) { cur = { w: cur.w, h: cur.h, d: new Uint8Array(cur.d) }; yield* In.skinMove(cur.d, cur.w, cur.h, S.ex, S.ey, S.rx, S.ry, m0.a, m0.b, da, db); }
      const m1 = In.skinOf(cur.d, cur.w, cur.h, 0, 0, S.ex, S.ey, S.rx, S.ry);
      j.nt.skin = { mode: opts.skin, orig: [r2(o.L), r2(o.C), r2(o.h)], before: [r2(m0.L), r2(m0.C), r2(m0.h)], after: m1 ? [r2(m1.L), r2(m1.C), r2(m1.h)] : null,
        cmax: r2(cmax), hue: [r2(o.h - Core.SKIN_HUE), r2(o.h + Core.SKIN_HUE)], move: [r2(da), r2(db)] };
      yield;
    }
    return { image: cur, notes: notes };
  }

  // ---------- 舊底片色調（中世紀） ----------
  const GRAIN = 0.01;                     // 全身照的臉只有 40～60 px 高，0.02 會讓臉斑駁 [我看圖：12/12]
  // 固定種子的常態亂數（mulberry32＋Box–Muller）：同一張圖每次結果相同
  function* filmLook(img, seed, grain) {
    const W = img.w, H = img.h, N = W * H, d = img.d, a = [new Float32Array(N), new Float32Array(N), new Float32Array(N)], K = [1.05, 1, 0.92];
    let s = (seed || 1) >>> 0, spare = null;
    const rnd = () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const nrm = () => { if (spare !== null) { const v = spare; spare = null; return v; } const u = Math.sqrt(-2 * Math.log(1 - rnd())), v = 2 * Math.PI * rnd(); spare = u * Math.sin(v); return u * Math.cos(v); };
    // 光暈：很亮的地方（亮度 0.85 以上）模糊後加回 0.25 倍；σ 是畫面寬的 0.5%，在 1/4 的格子上算
    const w4 = Math.ceil(W / 4), h4 = Math.ceil(H / 4), hi = [new Float64Array(w4 * h4), new Float64Array(w4 * h4), new Float64Array(w4 * h4)];
    for (let q = 0, p = 0; q < N; q++, p += 4) {
      const v = [0.05 + 0.95 * d[p] / 255, 0.05 + 0.95 * d[p + 1] / 255, 0.05 + 0.95 * d[p + 2] / 255];   // 黑色提起
      const l = YW[0] * v[0] + YW[1] * v[1] + YW[2] * v[2], gr = (grain === undefined ? GRAIN : grain) * nrm();
      for (let c = 0; c < 3; c++) { v[c] = (l + 0.85 * (v[c] - l)) * K[c] + gr; a[c][q] = v[c]; }          // 彩度降 15%、偏暖、顆粒
      if (YW[0] * v[0] + YW[1] * v[1] + YW[2] * v[2] > 0.85) { const i = ((q / W | 0) >> 2) * w4 + ((q % W) >> 2); for (let c = 0; c < 3; c++) hi[c][i] += v[c] / 16; }
      if ((q & 0x3ffff) === 0x3ffff) yield;
    }
    const gl = [];
    for (let c = 0; c < 3; c++) gl.push(yield* blur(hi[c], w4, h4, 0.005 * W / 4));
    const out = new Uint8Array(N * 4), mx = (W - 1) / 2, my = (H - 1) / 2, R2 = mx * mx + my * my;
    for (let y = 0, q = 0, p = 0; y < H; y++) {
      const fy = clamp((y + 0.5) / 4 - 0.5, 0, h4 - 1), y0 = Math.min(h4 - 2, Math.floor(fy)), ty = fy - y0;
      for (let x = 0; x < W; x++, q++, p += 4) {
        const fx = clamp((x + 0.5) / 4 - 0.5, 0, w4 - 1), x0 = Math.min(w4 - 2, Math.floor(fx)), tx = fx - x0, i = y0 * w4 + x0;
        const vg = 1 - 0.2 * ((x - mx) * (x - mx) + (y - my) * (y - my)) / R2;                            // 暗角
        for (let c = 0; c < 3; c++) { const t = gl[c], b = (t[i] * (1 - tx) + t[i + 1] * tx) * (1 - ty) + (t[i + w4] * (1 - tx) + t[i + w4 + 1] * tx) * ty; out[p + c] = Math.floor(clamp((a[c][q] + 0.25 * b) * vg, 0, 1) * 255 + 0.5); }
        out[p + 3] = 255;
      }
      if ((y & 127) === 127) yield;
    }
    return { w: W, h: H, d: out };
  }

  // ---------- 模型的成品回來以後 ----------
  /* 全部做完。o：{ style, bg（標準背景）, image1（送出的合成圖）, shot（模型的成品，1536×1024）, bright（調亮後的原照）, pl（place 的結果）,
       occluded（每張臉有沒有被擋到）, beauty, skin }
     真實、中世紀：縮頭 → 換回標準背景 → 貼回原照的臉、收尾（中世紀再套舊底片色調）。動畫：縮頭 → 找出人、其餘換回標準背景，臉不貼。
     回傳 { image（成品）, plain（還沒套舊底片色調的，給檢查員看；沒套時和 image 同一張）, aligns, notes（每張臉，格式和 pasteFaces 相同）, heads（縮頭：[{ ok, r, done }]，整群人一起量的多 body）, info } */
  function* finish(o) {
    const pl = o.pl, heads1 = pl.heads1;
    let fh = yield* fitHeads(o.bg, o.image1, o.shot, heads1);
    if (o.style === 'anime') {
      const f = yield* restoreFigure(o.bg, fh.image, heads1, fh.figure, fh.places);
      return { image: f.image, plain: f.image, aligns: fh.places, notes: heads1.map(() => ({ pasted: false, why: 'redrawn' })), heads: fh.notes, info: f.info };
    }
    // 原位找不到臉、要整張再找時，只找人在的那一塊；那一塊用到才算
    let zone = null, al = null;
    const where = function* () { return zone || (zone = zoneOf((fh.figure || (yield* findFigure(o.bg, fh.image, heads1))).fig)); };
    const look = function* () { zone = null; al = yield* Core.findFaces(o.image1, fh.image, heads1, { where: where }); };
    const again = function* (skip) { fh = yield* fitHeads(o.bg, o.image1, o.shot, heads1, skip); yield* look(); };   // skip 的頭不縮，其他照做
    yield* look();
    // 縮對了，臉會回到照片的大小；縮完反而比照片小一成以上、或找不到臉，就是量錯：那顆頭不縮，重來
    const wrong = fh.notes.map((v, i) => v.done && (!al[i].ok || al[i].s < HF_WRONG));
    if (wrong.some(v => v)) yield* again(wrong);
    yield;
    let gh = yield* groupHeads(o.bg, fh.image, pl, al, fh.notes);
    /* 有人的臉找到了，頭卻量不到、也縮不了（例如腳貼著畫面的下緣，不知道身體多大）：別人縮完比他們小一成以上，就都照模型畫的大小，
       不然同一張照片裡有人頭大、有人頭小（塔下巷三個人：1.22、1.03、1.27 倍 [量測：12/14]） */
    const left = gh.aligns.filter((a, i) => a.ok && !fh.notes[i].ok).map(a => a.s), odd = fh.notes.map((v, i) => wrong[i] || (v.done && left.length > 0 && al[i].s < HF_WRONG * median(left)));
    if (odd.some((v, i) => v && !wrong[i])) { yield* again(odd); gh = { image: fh.image, aligns: al }; }
    al = gh.aligns;
    const rm = yield* restoreMoved(o.bg, gh.image, pl, al, PLACES[pl.place][pl.style].landmarks);
    const pb = yield* pasteBack(o.bright, rm.image, heads1, al, pl.vbox, o.occluded, { beauty: o.beauty, skin: o.skin, light: o.light });
    return { image: o.style === 'vintage' ? yield* filmLook(pb.image, 1) : pb.image, plain: pb.image, aligns: al, notes: pb.notes, heads: fh.notes, info: rm.info };
  }

  // ---------- 成品上塗掉多出來的東西 ----------
  /* 使用者塗過的地方換回標準背景（同一個地點的背景每張照片都一樣，同一個像素換回去就接得起來）。臉（貼回的橢圓）不能塗。
     人旁邊那一圈是模型畫的，顏色和標準背景差幾階（真實風格中位 4～8 階、最多十幾階 [量測：12/13]），直接換會看得出一塊；
     所以換上去的背景先加上「旁邊沒塗到、又像背景的像素」差的那幾階，離那些像素越遠加得越少。
     加總全用整數，所以結果只看塗了哪些地方，和分幾筆塗、從哪裡開始算都無關（復原靠這個）。 */
  const WIPE_SOFT = 3, WIPE_LIKE = 40;     // 筆的邊緣漸變幾 px；3×3 平均和標準背景差不到幾階算「像背景」（試過 24：矮牆上塗完的色差九成在 7.9 階以內，40 是 6.4 [量測]）
  const WIPE_R = 6, WIPE_PAD = 3 * WIPE_R; // 連做三次 13 格的加總，很接近 σ 6.5 的高斯；最遠看到 18 px
  const WIPE_EPS = 0.02 * Math.pow(2 * WIPE_R + 1, 6), WIPE_FACE = 0.1;   // 臉的橢圓往外這麼多倍以內漸變成可以塗

  // 每張臉在成品裡的橢圓；沒對上的當成沒動。heads1、aligns、occluded 和 finish 用的、回傳的相同
  const ovals = (heads1, aligns, occluded) => heads1.map((hd, i) => {
    const r = aligns && aligns[i], c = [hd[0], hd[1]];
    return ellipseOf(hd, r && r.ok ? r : { c1: c, c2: c, s: 1 }, !!(occluded && occluded[i]));
  });

  // 橫、直各三次「前後 r 格加起來」，原地改；圖外當 0
  function sum3(a, w, h, r) {
    const t = new Float64Array(Math.max(w, h) + 1);
    const line = (q0, step, n) => {
      for (let i = 0; i < n; i++) t[i + 1] = t[i] + a[q0 + i * step];
      for (let i = 0; i < n; i++) a[q0 + i * step] = t[Math.min(n, i + r + 1)] - t[Math.max(0, i - r)];
    };
    for (let k = 0; k < 3; k++) { for (let y = 0; y < h; y++) line(y * w, 1, w); for (let x = 0; x < w; x++) line(x, w, h); }
    return a;
  }

  /* img：成品；back：換上去的背景（中世紀要先套過同一套舊底片色調）；faces：ovals 的結果。
     stroke（一筆）：{ r: 半徑, pts: [[x, y], …] }，單位都是成品的 px。回傳的物件：
       image          塗完的圖（原地改）
       line(p, q, r)  從 p 塗到 q（同一點就是點一下）；回傳改到的框 [x0, y0, x1, y1]，什麼都沒改回傳 null
       redo(strokes)  還原成沒塗過，再把這幾筆重塗一遍；回傳改到的框或 null
       isFace(p)      這一點是不是臉（不能塗）
       count()        塗到幾個像素 */
  function* eraser(img, back, faces) {
    const W = img.w, H = img.h, N = W * H, a = img.d, b = back.d;
    const mask = new Uint8Array(N), odd = new Uint8Array(N), keep = new Uint8Array(N), out = new Uint8Array(a);
    for (let y = 0, q = 0; y < H; y++) {
      const y0 = Math.max(0, y - 1), y1 = Math.min(H, y + 2);
      for (let x = 0; x < W; x++, q++) {
        const x0 = Math.max(0, x - 1), x1 = Math.min(W, x + 2), lim = WIPE_LIKE * (y1 - y0) * (x1 - x0);
        let s0 = 0, s1 = 0, s2 = 0;
        for (let j = y0; j < y1; j++) for (let p = (j * W + x0) * 4, e = (j * W + x1) * 4; p < e; p += 4) { s0 += a[p] - b[p]; s1 += a[p + 1] - b[p + 1]; s2 += a[p + 2] - b[p + 2]; }
        odd[q] = Math.abs(s0) > lim || Math.abs(s1) > lim || Math.abs(s2) > lim ? 1 : 0;
      }
      if ((y & 31) === 31) yield;
    }
    const like = not(grow4(odd, W, H, 1));                                       // 上下左右也要像：人的邊上那一格平均起來不算差很多，顏色會染進來
    const cut = (x0, y0, x1, y1) => [Math.max(0, Math.floor(x0)), Math.max(0, Math.floor(y0)), Math.min(W, Math.ceil(x1)), Math.min(H, Math.ceil(y1))];
    const wider = (R, m) => cut(R[0] - m, R[1] - m, R[2] + m, R[3] + m);
    const both = (R, S) => !R ? S : !S ? R : [Math.min(R[0], S[0]), Math.min(R[1], S[1]), Math.max(R[2], S[2]), Math.max(R[3], S[3])];
    for (const E of faces) {
      const k = 1 + WIPE_FACE, R = cut(E.ex - k * E.rx, E.ey - k * E.ry, E.ex + k * E.rx, E.ey + k * E.ry);
      for (let y = R[1]; y < R[3]; y++) for (let x = R[0]; x < R[2]; x++) {
        const v = Math.round(255 * clamp((k - Math.hypot((x + 0.5 - E.ex) / E.rx, (y + 0.5 - E.ey) / E.ry)) / WIPE_FACE, 0, 1));
        if (v > keep[y * W + x]) keep[y * W + x] = v;
      }
    }
    let all = null;                                                              // 塗過的範圍
    // 在遮罩上畫一段；回傳遮罩變大的框
    function stamp(p, q, r) {
      const R = wider(cut(Math.min(p[0], q[0]) - r, Math.min(p[1], q[1]) - r, Math.max(p[0], q[0]) + r, Math.max(p[1], q[1]) + r), WIPE_SOFT);
      const dx = q[0] - p[0], dy = q[1] - p[1], L = dx * dx + dy * dy;
      let box = null;
      for (let y = R[1]; y < R[3]; y++) for (let x = R[0]; x < R[2]; x++) {
        const ux = x + 0.5 - p[0], uy = y + 0.5 - p[1], t = L ? clamp((ux * dx + uy * dy) / L, 0, 1) : 0, i = y * W + x;
        const v = Math.min(255 - keep[i], Math.round(255 * clamp((r - Math.hypot(ux - t * dx, uy - t * dy)) / WIPE_SOFT + 0.5, 0, 1)));
        if (v > mask[i]) { mask[i] = v; box = both(box, [x, y, x + 1, y + 1]); }
      }
      all = both(all, box);
      return box;
    }
    // 遮罩在框 R 裡變了：附近塗到的像素重算
    function mix(R) {
      const o = wider(R, WIPE_PAD), n = wider(o, WIPE_PAD), w = n[2] - n[0], h = n[3] - n[1], S = [0, 1, 2, 3].map(() => new Float64Array(w * h));
      for (let y = n[1], j = 0; y < n[3]; y++) for (let x = n[0], i = y * W + x; x < n[2]; x++, i++, j++) {
        if (mask[i] || !like[i]) continue;
        S[3][j] = 1;
        for (let c = 0; c < 3; c++) S[c][j] = a[i * 4 + c] - b[i * 4 + c];
      }
      for (const s of S) sum3(s, w, h, WIPE_R);
      for (let y = o[1]; y < o[3]; y++) for (let x = o[0], i = y * W + x, j = (y - n[1]) * w + x - n[0]; x < o[2]; x++, i++, j++) {
        const m = mask[i];
        if (!m) continue;
        for (let c = 0, p = i * 4; c < 3; c++) out[p + c] = Math.round((a[p + c] * (255 - m) + clamp(b[p + c] + S[c][j] / (S[3][j] + WIPE_EPS), 0, 255) * m) / 255);
      }
      return o;
    }
    return {
      image: { w: W, h: H, d: out },
      line: (p, q, r) => { const R = stamp(p, q, r); return R && mix(R); },
      redo: strokes => {
        const was = all;
        if (was) for (let y = was[1]; y < was[3]; y++) { const q0 = y * W + was[0], q1 = y * W + was[2]; mask.fill(0, q0, q1); out.set(a.subarray(q0 * 4, q1 * 4), q0 * 4); }
        all = null;
        for (const s of strokes) for (let i = 0; i < s.pts.length; i++) stamp(s.pts[Math.max(0, i - 1)], s.pts[i], s.r);
        return both(was, all && mix(all));
      },
      isFace: p => { const x = Math.floor(p[0]), y = Math.floor(p[1]); return x >= 0 && y >= 0 && x < W && y < H && keep[y * W + x] === 255; },
      count: () => { let n = 0; for (let q = 0; q < N; q++) if (mask[q]) n++; return n; }
    };
  }

  return {
    VERSION: VERSION, W: BW, H: BH, PLACES: PLACES, STYLES: STYLES, PEOPLE: PEOPLE,
    bodyBox: bodyBox, isFull: isFull, place: place, merge: merge, holesIn: holesIn, frameOf: frameOf, prep: prep, compose: compose, finish: finish, around: around, closer: closer,
    restoreMoved: restoreMoved, rectcc: rectcc, findFigure: findFigure, restoreFigure: restoreFigure, fitHeads: fitHeads, groupHeads: groupHeads, zoneOf: zoneOf, pasteBack: pasteBack, filmLook: filmLook, ovals: ovals, eraser: eraser,
    _internal: { plan: plan, edt2: edt2, not: not, grow4: grow4, box01: box01, close9: close9, label4: label4, fillHoles: fillHoles, blur: blur, nearHead: nearHead, closeDisc: closeDisc, globalGain: globalGain, diffMap: diffMap, headScale: headScale, shrinkHead: shrinkHead, ellipseOf: ellipseOf, soften: soften, finishFace: finishFace, pct: pct, sum3: sum3 }
  };
});
