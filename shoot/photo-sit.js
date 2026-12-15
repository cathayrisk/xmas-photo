/* 聖誕村攝影師：鐘樓坡的獨照（純計算）。不管照片怎麼拍，成品都是坐在矮石牆上。
   頭用原照、放在固定的位置與大小 → 身體由模型照灰色假人的坐姿畫 → 矮牆拉回標準的高度 → 換回標準背景 → 貼回原照的臉 → 收尾。
   移植自 research/sit-lab-2026-12-13（sit.js、wall-align.js、dummy.py）。座標是標準背景 hill-*（1536×1024）的像素，三種風格相同。
   圖一律是 { w, h, d }（RGBA，透明度不看、輸出一律 255）。不碰畫面、不連網、不讀檔、不碰金鑰。
   費時的函式是分段的（function*），用 PhotoCore.run() 或 PhotoCore.runAsync() 跑。
   一般腳本：瀏覽器裡是全域的 PhotoSit（要先載 photo-core.js、photo-bg.js），Node 裡是 module.exports。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./photo-core.js'), require('./photo-bg.js'));
  else root.PhotoSit = factory(root.PhotoCore, root.PhotoBg);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Core, Bg) {
  'use strict';

  const VERSION = '1', PLACE = 'hill', POSES = ['side', 'front'];
  const BW = Bg.W, BH = Bg.H, LIN = Core.LIN, In = Bg._internal;
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const r2 = v => Math.round(v * 100) / 100, r4 = v => Math.round(v * 1e4) / 1e4;

  // ---------- 擺位 ----------
  /* 頭的位置固定：臉中心 x 依坐法、頭頂 y。坐著的人一律照全身 582 px 畫（從頭頂到座面 312 px），假人才不用跟著人改。
     頭多大看這個人全身是幾個頭高：圈出來的頭高每個人不一樣（量過 8.1、9.1 個頭高）。半身照不知道，當成 7.75（頭高 75 px）：
     原本用 8.5，面向鏡頭的兩張模型都畫成 78 px [量測：12/13]。 */
  const SEAT = { cx: { side: 382, front: 420 }, top: 364 }, STATURE = 582, RATIO = 7.75, HEAD_PX = [58, 78];
  // 頭的剪裁：橢圓（單位：頭高；中心在臉中心、頭頂往下 cy）。要裝得下帽子、歪著的頭
  const OVAL = { cy: 0.5, rx: 0.75, ry: 0.82 };
  // 臉被手擋到：再加一個橢圓，裝肩膀到手肘。只給頭的話，手臂要模型自己補，會接錯手
  const ARMS = { cy: 1.85, rx: 1.5, ry: 1.2 };
  const BODY = [1024, 1536];                                // 送出去的「原照裡的人」：直式
  const REACH = [240, 297, 700, BH];                        // 坐著的人可以出現的範圍（側坐的衣襬會到 x 258）
  const HAIR = 0.45;                                        // 臉中心到頭髮外緣大約幾個頭高：照片的邊比這個近，就是切到頭髮

  /* hd：[臉中心 x, 頭頂 y, 下巴 y]（原照座標）；box：使用者拉過的框（沒拉過給 null，大小就照半身照算）；
     arms：臉被手擋到，原照的肩膀和手臂也放上去；那塊是面向鏡頭的，接不上側坐的身體，所以一律改成面向鏡頭。
     回傳的格式和 PhotoBg.place 相同，多 pose、arms、photoHead；edges 是照片的哪幾邊切到頭髮 */
  function place(W, H, hd, box, pose, style, arms) {
    if (POSES.indexOf(pose) < 0 || Bg.STYLES.indexOf(style) < 0) throw new RangeError('place');
    if (!hd) throw new RangeError('no heads');
    if (arms) pose = 'front';
    const h = hd[2] - hd[1], guess = Bg.bodyBox(W, H, [hd]), b = box || guess, full = !!box && Bg.isFull(H, box) && Math.abs(box[3] - guess[3]) > 0.5;   // 下緣還是預設的＝使用者沒拉過鞋底，不拿來算身高
    const px = clamp(STATURE / (full ? 0.98 * (box[3] - hd[1]) / h : RATIO), HEAD_PX[0], HEAD_PX[1]);   // 框的下緣比鞋底低一點，和 PhotoBg.place 同一個算法
    const s = px / h, cx = SEAT.cx[pose], ox = cx - hd[0] * s, oy = SEAT.top - hd[1] * s;
    const edges = [['left', hd[0] - HAIR * h < 0], ['top', hd[1] < 0], ['right', hd[0] + HAIR * h > W]].filter(v => v[1]).map(v => v[0]);
    return {
      ok: true, why: '', mode: 'sit', place: PLACE, style: style, pose: pose, arms: !!arms, box: b, photoHead: hd.slice(), s: s, ox: ox, oy: oy,
      region: REACH.slice(), api: REACH.slice(), heads1: [[cx, SEAT.top, SEAT.top + px]], vbox: [-ox / s, -oy / s, (BW - ox) / s, (BH - oy) / s],
      headPx: px, headTop: SEAT.top, slot: r4(cx / BW), top: null, feet: null, edges: edges, warnings: s > 1.15 ? [{ code: 'small_photo' }] : []
    };
  }
  const frameOf = pl => ({ full: true, sit: true, pose: pl.pose, arms: pl.arms, head: r4((pl.heads1[0][1] + pl.heads1[0][2]) / 2 / BH), figure: null, headPx: r2(pl.headPx), edges: pl.edges.length > 0 });

  // ---------- 灰色假人 ----------
  /* 沒有頭，告訴模型人坐在哪裡、多大、手腳怎麼放。由遠到近：[灰階, [[x, y, 半徑], …], 手臂]；相鄰兩點之間用圓連起來。
     side 背靠紅牆側坐，膝蓋立起；front 面向鏡頭坐，小腿垂在牆前，兩手放大腿上。 */
  const FAR = 122, MID = 146, NEAR = 168, HAND = 190, SHOE = 96, ARM = true;
  const DUMMY = {
    side: [
      [FAR, [[425, 632, 27], [527, 552, 20], [553, 640, 14]]],                  // 遠的腿
      [SHOE, [[556, 664, 15], [584, 670, 13], [610, 675, 9]]],
      [FAR, [[446, 482, 18], [512, 505, 15], [536, 528, 11]], ARM],             // 遠的手臂
      [MID, [[388, 442, 16], [392, 462, 19]]],                                  // 脖子
      [MID, [[345, 484, 26], [445, 484, 25]]],                                  // 肩膀
      [MID, [[394, 500, 50], [372, 575, 50], [362, 628, 48]]],                  // 身體
      [NEAR, [[378, 641, 35], [470, 558, 24], [504, 645, 15]]],                 // 近的腿
      [SHOE, [[500, 671, 17], [535, 674, 15], [575, 678, 11]]],
      [NEAR, [[343, 488, 22], [362, 532, 18], [484, 527, 14]], ARM],            // 近的手臂
      [HAND, [[497, 524, 13], [515, 532, 15], [530, 536, 11]], ARM]             // 兩手交握，放在膝蓋上
    ],
    front: [
      [MID, [[420, 442, 16], [420, 462, 19]]],                                  // 脖子
      [MID, [[366, 486, 25], [474, 486, 25]]],                                  // 肩膀
      [MID, [[420, 505, 56], [420, 580, 52], [420, 628, 55]]],                  // 身體
      [NEAR, [[398, 650, 30], [388, 676, 29]]],                                 // 大腿（朝鏡頭，看起來很短）
      [NEAR, [[442, 650, 30], [454, 676, 29]]],
      [FAR, [[388, 692, 25], [392, 752, 20], [394, 796, 15]]],                  // 小腿垂在牆前
      [FAR, [[454, 692, 25], [450, 752, 20], [448, 796, 15]]],
      [SHOE, [[394, 808, 16], [392, 821, 17]]],
      [SHOE, [[448, 808, 16], [450, 821, 17]]],
      [NEAR, [[352, 490, 22], [338, 565, 18], [376, 634, 14]], ARM],
      [NEAR, [[488, 490, 22], [502, 565, 18], [464, 634, 14]], ARM],
      [HAND, [[380, 641, 12], [391, 652, 12]], ARM],                            // 手放大腿上
      [HAND, [[460, 641, 12], [449, 652, 12]], ARM]
    ]
  };
  const RIM = 1.325, SKIN = -0.475, DARK = 0.62;            // 每一段先畫大一點、深一點的底，再蓋上本色：重疊的手腳才分得開。數字是對著實驗用的 dummy.py 調的

  // 點到「一串圓連起來的形狀」的距離（裡面是負的）：圓心與半徑沿線段等速變化，最近的那個圓有公式
  function reach(pts, x, y) {
    let best = Infinity;
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i], b = pts[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy), k = (b[2] - a[2]) / len;
      const u = ((x - a[0]) * dx + (y - a[1]) * dy) / len, v = Math.abs((x - a[0]) * dy - (y - a[1]) * dx) / len;
      const z = Math.abs(k) >= 1 ? (k > 0 ? len : 0) : clamp(u + v * k / Math.sqrt(1 - k * k), 0, len);
      best = Math.min(best, Math.hypot(u - z, v) - a[2] - z * k);
    }
    return best;
  }
  // 把假人畫到 d（RGBA）上；arms：不畫手臂（手臂用原照的）
  function drawDummy(d, pose, arms) {
    const f = new Float64Array(BW * BH * 3), hit = new Uint8Array(BW * BH);
    for (const part of DUMMY[pose]) {
      if (part[2] && arms) continue;
      const pts = part[1], m = Math.max.apply(null, pts.map(p => p[2])) + RIM + 1, edge = Math.trunc(part[0] * DARK);
      const x0 = Math.floor(Math.min.apply(null, pts.map(p => p[0])) - m), x1 = Math.ceil(Math.max.apply(null, pts.map(p => p[0])) + m);
      const y0 = Math.floor(Math.min.apply(null, pts.map(p => p[1])) - m), y1 = Math.ceil(Math.max.apply(null, pts.map(p => p[1])) + m);
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const t = reach(pts, x + 0.5, y + 0.5), a = clamp(0.5 - t + RIM, 0, 1), b = clamp(0.5 - t + SKIN, 0, 1), q = y * BW + x;
        if (!a) continue;
        for (let c = 0; c < 3; c++) { const v = hit[q] ? f[q * 3 + c] : d[q * 4 + c]; f[q * 3 + c] = (v + (edge - v) * a) * (1 - b) + part[0] * b; }
        hit[q] = 1;
      }
    }
    for (let q = 0; q < hit.length; q++) if (hit[q]) for (let c = 0; c < 3; c++) d[q * 4 + c] = Math.round(f[q * 3 + c]);
  }

  // ---------- 送出的圖 ----------
  // 原照要剪哪幾塊：[中心 x, 中心 y, 半寬, 半高]
  function ovalsOf(pl) {
    const h = pl.headPx, hd = pl.heads1[0], L = [[hd[0], hd[1] + OVAL.cy * h, OVAL.rx * h, OVAL.ry * h]];
    if (pl.arms) L.push([hd[0], hd[1] + ARMS.cy * h, ARMS.rx * h, ARMS.ry * h]);
    return L;
  }
  // 頁面的預覽：標準背景＋假人；原照的頭由頁面照 ovals 剪下來貼（不用先調亮整張照片）
  function sketch(bg, pl) {
    const d = new Uint8Array(bg.d);
    drawDummy(d, pl.pose, pl.arms);
    return { image: { w: BW, h: BH, d: d }, ovals: ovalsOf(pl) };
  }
  // 標準背景＋假人＋原照的頭（橢圓，邊緣 1.5 px 漸變）；臉被手擋到時，肩膀和手臂也放
  function* compose(bright, bg, pl) {
    const d = new Uint8Array(bg.d), L = ovalsOf(pl);
    for (let p = 3; p < d.length; p += 4) d[p] = 255;
    drawDummy(d, pl.pose, pl.arms);
    const lo = (k, r) => Math.min.apply(null, L.map(e => Math.floor(e[k] - e[r]) - 2)), hi = (k, r) => Math.max.apply(null, L.map(e => Math.ceil(e[k] + e[r]) + 2));
    const C = [Math.max(0, (lo(0, 2) - pl.ox) / pl.s), Math.max(0, (lo(1, 3) - pl.oy) / pl.s), Math.min(bright.w, (hi(0, 2) - pl.ox) / pl.s), Math.min(bright.h, (hi(1, 3) - pl.oy) / pl.s)];
    const X0 = Math.ceil(pl.ox + C[0] * pl.s - 1e-6), Y0 = Math.ceil(pl.oy + C[1] * pl.s - 1e-6), X1 = Math.floor(pl.ox + C[2] * pl.s + 1e-6), Y1 = Math.floor(pl.oy + C[3] * pl.s + 1e-6);
    const im = yield* Core.resize(bright, X1 - X0, Y1 - Y0, [(X0 - pl.ox) / pl.s, (Y0 - pl.oy) / pl.s, (X1 - pl.ox) / pl.s, (Y1 - pl.oy) / pl.s]);
    for (let y = 0; y < im.h; y++) for (let x = 0; x < im.w; x++) {
      let a = 0;
      for (const e of L) { const r = Math.hypot((x + X0 + 0.5 - e[0]) / e[2], (y + Y0 + 0.5 - e[1]) / e[3]); a = Math.max(a, Math.min(1, (1 - r) * Math.min(e[2], e[3]) / 1.5 + 0.5)); }
      if (!a) continue;
      const p = ((y + Y0) * BW + x + X0) * 4, q = (y * im.w + x) * 4;
      for (let c = 0; c < 3; c++) d[p + c] = Math.round(a * im.d[q + c] + (1 - a) * d[p + c]);
    }
    return { w: BW, h: BH, d: d };
  }

  // 原照裡的人要裁哪一塊：身體的框放大成 2:3，裝不下就貼著照片的邊
  function bodyCrop(W, H, hd, b) {
    const h = hd[2] - hd[1], t = Math.max(0, b[1] - 0.2 * h), lo = Math.min(H, b[3]);
    let ch = lo - t, cw = Math.max(b[2] - b[0], ch * BODY[0] / BODY[1]);
    ch = Math.max(ch, cw * BODY[1] / BODY[0]);
    const k = Math.min(1, W / cw, H / ch); cw *= k; ch *= k;
    const x = Math.max(0, Math.min(W - cw, (b[0] + b[2]) / 2 - cw / 2)), y = Math.max(0, Math.min(H - ch, t));
    return [x, y, x + cw, y + ch];
  }
  const person = (bright, pl) => Core.resize(bright, BODY[0], BODY[1], bodyCrop(bright.w, bright.h, pl.photoHead, pl.box));

  // ---------- 矮牆拉回標準的高度 ----------
  /* 模型有時把矮牆畫低，人才坐得下。量牆頂後緣往下移了幾個像素，再把成品往上拉：
     頭不動；脖子到牆頂按比例縮短；牆面按比例拉長；牆腳和地面不動；人後面露出來的地方補標準背景。 */
  // 標準背景的矮牆：牆頂後緣、牆頂前緣、牆腳
  const TOP = [[91, 673], [130, 665], [180, 660], [280, 661], [330, 664], [430, 670], [600, 682], [750, 685], [850, 694], [950, 707], [1120, 729], [1220, 741], [1320, 755], [1420, 770], [1536, 784]];
  const LIP = [[91, 682], [150, 688], [250, 696], [330, 700], [450, 707], [530, 714], [600, 724], [700, 744], [750, 758], [1000, 790], [1536, 885]];
  const BASE = [[91, 858], [330, 888], [530, 921], [700, 1000], [750, 1023], [1536, 1023]];
  const at = (L, x) => { if (x <= L[0][0]) return L[0][1]; for (let i = 1; i < L.length; i++) if (x <= L[i][0]) return L[i - 1][1] + (L[i][1] - L[i - 1][1]) * (x - L[i - 1][0]) / (L[i][0] - L[i - 1][0]); return L[L.length - 1][1]; };
  // 量的地方：人擋不到的 x 範圍（側坐的人佔 x 255～645；再靠近 40 px，人的影子會把位置量偏）
  const PARTS = [[100, 138], [138, 178], [178, 216], [660, 705], [705, 755], [755, 820], [820, 900], [900, 990], [990, 1090], [1090, 1200], [1200, 1320], [1320, 1450]];
  const RED = 320;                                          // 紅牆的右緣。紅牆上有人的影子，整片照模型的一起拉，不拆成人和背景
  const FADE = 40;                                          // 脖子往下 40 px 之內，從模型的背景漸漸換成標準背景，不然天空會有一條橫線
  const SPAN = 13, UP = 20, DOWN = 75, GOOD = 0.6;          // 後緣上下各看 13 px；往上最多找 20、往下 75；相似度 0.6 以上才算
  const LIFT_MIN = 8;                                       // 矮牆差 8 px 以上才拉

  // 沿著牆頂後緣平均：離後緣 t（−100～100）那一條線的三個顏色，再取上下方向的變化
  function profile(img, x0, x1) {
    const R = 100, n = 2 * R + 1, o = [new Float64Array(n), new Float64Array(n), new Float64Array(n)], d = img.d;
    for (let x = x0; x < x1; x++) {
      const y0 = at(TOP, x + 0.5);
      for (let t = -R; t <= R; t++) {
        const fy = clamp(y0 + t, 0, BH - 1.001), y = Math.floor(fy), f = fy - y, p = (y * BW + x) * 4;
        for (let c = 0; c < 3; c++) o[c][t + R] += (d[p + c] * (1 - f) + d[p + BW * 4 + c] * f) / (x1 - x0);
      }
    }
    const K = [0.06, 0.24, 0.4, 0.24, 0.06];
    return o.map(v => { const s = new Float64Array(n), g = new Float64Array(n); for (let i = 0; i < n; i++) for (let k = -2; k <= 2; k++) s[i] += K[k + 2] * v[clamp(i + k, 0, n - 1)]; for (let i = 1; i < n - 1; i++) g[i] = s[i + 1] - s[i - 1]; return g; });
  }
  // 移 s 個像素（−UP～DOWN）各有多像；再找最像的位置，頂點左右各一點配拋物線取次像素
  function score(A, B) {
    const R = 100, sc = [];
    for (let s = -UP; s <= DOWN; s++) {
      let ab = 0, aa = 0, bb = 0;
      for (let c = 0; c < 3; c++) for (let t = -SPAN; t <= SPAN; t++) { const a = A[c][R + t], b = B[c][R + t + s]; ab += a * b; aa += a * a; bb += b * b; }
      sc.push(ab / Math.sqrt(aa * bb + 1e-9));
    }
    return sc;
  }
  function peak(sc, lo, hi) {
    let i = Math.max(0, lo + UP); for (let k = i; k <= Math.min(sc.length - 1, hi + UP); k++) if (sc[k] > sc[i]) i = k;
    const l = sc[i - 1], m = sc[i], r = sc[i + 1], sub = l !== undefined && r !== undefined && l - 2 * m + r < 0 ? clamp(0.5 * (l - r) / (l - 2 * m + r), -0.5, 0.5) : 0;
    return { i: i, d: i - UP + sub, v: m };
  }

  /* 每一段往下移幾個像素（正的是往下）。回傳 { parts: [{ x, d, ncc, ok }], used（量得準的段）, enough（左右兩邊都量到）, at(x)（各段之間內插）, size（人附近移了多少：左段、右段各取中位數，留大的）}
     紅牆旁邊三段合起來找一次，再各自在附近 5 px 內微調：真實版的牆頂和紅牆顏色很近，一段一段找會找錯（2.5、18.8 px，放大看是 22、24）。 */
  function measure(bg, shot) {
    const P = PARTS.map(([x0, x1]) => ({ x: (x0 + x1) / 2, sc: score(profile(bg, x0, x1), profile(shot, x0, x1)) })), red = P.filter(p => p.x < RED);
    const sum = red[0].sc.map((v, i) => red.reduce((t, p) => t + p.sc[i], 0) / red.length), g = peak(sum, -UP, DOWN);
    const sure = g.v >= 0.4 && sum.every((v, i) => Math.abs(i - g.i) <= 6 || g.v - v >= 0.1);          // 第二像的位置要差 0.1 以上
    const parts = P.map(p => {
      if (p.x > RED) { const k = peak(p.sc, -UP, DOWN); return { x: p.x, d: r2(k.d), ncc: r2(k.v), ok: k.v >= GOOD }; }
      const k = peak(p.sc, g.i - UP - 5, g.i - UP + 5); return k.v >= GOOD ? { x: p.x, d: r2(k.d), ncc: r2(k.v), ok: sure } : { x: p.x, d: r2(g.d), ncc: r2(g.v), ok: sure };
    });
    // 右邊：和左右鄰居的中位數差太多的段不用（雪掃掉、樹枝）
    const ok = parts.filter(p => p.x > RED && p.ok), use = parts.filter(p => p.x < RED && p.ok).concat(ok.filter((p, i) => { const nb = [ok[i - 1], p, ok[i + 1]].filter(Boolean).map(v => v.d).sort((a, b) => a - b), med = nb[nb.length >> 1]; return Math.abs(p.d - med) <= 8; }));
    const L = use.map(p => [p.x, p.d]), side = (a, b) => L.filter(p => p[0] > a && p[0] < b).map(p => p[1]).sort((p, q) => p - q), l = side(0, RED), r = side(650, 900), mid = v => v.length ? v[v.length >> 1] : 0;
    return { parts: parts, used: L, enough: l.length >= 2 && r.length >= 2, at: x => L.length ? at(L, x) : 0, size: Math.abs(mid(l)) > Math.abs(mid(r)) ? mid(l) : mid(r) };
  }

  const cub = t => { const a = Math.abs(t); return a < 1 ? (1.5 * a - 2.5) * a * a + 1 : a < 2 ? ((-0.5 * a + 2.5) * a - 4) * a + 2 : 0; };

  /* 把成品往上拉回標準的牆高。F：findFigure(bg, shot) 的結果；M：measure 的結果；neck：脖子的 y（這裡以上不動）。
     回傳新的圖（模型的色調）。做法和縮頭一樣：先把人分出來，搬完以後人的後面補標準背景。 */
  function* lift(bg, shot, F, M, neck) {
    const N = BW * BH, sd = shot.d, bd = bg.d, out = new Uint8Array(sd);
    // 標準背景換成模型那張的色調
    const enc = l => l <= 0.0031308 ? l * 12.92 : 1.055 * Math.pow(l, 1 / 2.4) - 0.055;
    const BL = F.gain.map(g => { const t = new Float64Array(256); for (let u = 0; u < 256; u++) t[u] = 255 * enc(clamp(LIN[u] / g, 0, 1)); return t; });
    // 每一欄：拉多少、牆頂、牆面
    const D = new Float64Array(BW), T = new Float64Array(BW), LP = new Float64Array(BW), BS = new Float64Array(BW);
    for (let x = 0; x < BW; x++) { D[x] = x < TOP[0][0] - 8 ? 0 : M.at(x + 0.5); T[x] = at(TOP, x + 0.5); LP[x] = at(LIP, x + 0.5) + 6; BS[x] = at(BASE, x + 0.5); }
    const shiftAt = (x, y) => { const d = D[x]; return y <= neck ? 0 : y < T[x] - 6 ? d * (y - neck) / (T[x] - 6 - neck) : y <= LP[x] ? d : y < BS[x] ? d * (BS[x] - y) / (BS[x] - LP[x]) : 0; };
    // 人：可以出現的範圍裡的遮罩；輪廓往內 2 px、往外 1 px 依和標準背景差多少算半透明
    const fig = new Uint8Array(N);
    for (let y = REACH[1]; y < REACH[3]; y++) for (let x = REACH[0]; x < REACH[2]; x++) { const q = y * BW + x; if (F.fig[q]) fig[q] = 1; }
    const inner = In.not(In.grow4(In.not(fig), BW, BH, 2)), outer = In.grow4(fig, BW, BH, 1), al = new Float32Array(N);
    for (let q = 0; q < N; q++) al[q] = inner[q] ? 1 : outer[q] ? clamp((F.diff[q] - 8) / 27, 0, 1) : 0;
    yield;
    // 拉動時人的左右會多出或少掉幾個像素，所以在這個範圍裡整塊重組（人＋標準背景）；再外面照抄
    const zone = In.grow4(fig, BW, BH, 30), wy = [0, 0, 0, 0];
    for (let x = 0; x < BW; x++) {
      if (Math.abs(D[x]) < 0.25) continue;
      const cut = x < RED ? neck - 9 : T[x] + 3;                               // 這條線以上是人＋標準背景，以下整塊是拉過的成品
      for (let y = Math.max(0, Math.floor(neck)); y < Math.min(BH, Math.ceil(BS[x])); y++) {
        const q = y * BW + x, p = q * 4, up = y + 0.5 < cut;
        if (up && !zone[q] && y < T[x] - 34) continue;                         // 離人很遠的天空和城景：模型沒動，照抄（換回標準背景時會處理）
        const fy = y + shiftAt(x, y + 0.5), iy = Math.floor(fy), f = fy - iy;
        for (let n = 0; n < 4; n++) wy[n] = cub(f - (n - 1));
        let A = 0; const c = [0, 0, 0], s = [0, 0, 0];
        for (let n = 0; n < 4; n++) {
          const o = clamp(iy - 1 + n, 0, BH - 1) * BW + x, k = wy[n], a = al[o];
          A += k * a;
          for (let i = 0; i < 3; i++) { c[i] += k * a * sd[o * 4 + i]; s[i] += k * sd[o * 4 + i]; }
        }
        A = clamp(A, 0, 1);
        const t = clamp((y + 0.5 - neck) / FADE, 0, 1), mix = Math.max(clamp((y + 0.5 - cut) / 3 + 0.5, 0, 1), 1 - t * t * (3 - 2 * t));  // 分界線上下 1.5 px 漸變
        for (let i = 0; i < 3; i++) out[p + i] = clamp(Math.round(mix * s[i] + (1 - mix) * (c[i] + (1 - A) * BL[i][bd[p + i]])), 0, 255);
      }
      if ((x & 63) === 63) yield;
    }
    return { w: BW, h: BH, d: out };
  }

  // ---------- 換回標準背景 ----------
  /* 矮牆以下（折線 EDGE 以下：紅牆下緣、矮牆、地面）整塊用模型的，折線上方只有人（框 FIG 裡面）用模型的，天空、城景、路燈都換回標準背景。
     折線畫在矮牆後緣上方 30 px 以上，兩邊的圖在那裡是對得上的。紅牆（x 320 以左）從路燈下面就用模型的：
     人的影子落在紅牆上，只取一半會留下一條硬邊。 */
  const EDGE = [[0, 430], [319, 430], [320, 628], [660, 639], [900, 662], [1200, 702], [1536, 749]], FIG = [286, 297, 700, BH];
  function* restore(bg, shot, F) {
    const keep = new Uint8Array(BW * BH), up = new Uint8Array(BW * BH);
    for (let x = 0, i = 0; x < BW; x++) {
      while (i < EDGE.length - 2 && x > EDGE[i + 1][0]) i++;
      const a = EDGE[i], b = EDGE[i + 1], y0 = Math.round(a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]));
      for (let y = y0; y < BH; y++) keep[y * BW + x] = 1;
    }
    for (let y = FIG[1]; y < FIG[3]; y++) for (let x = FIG[0]; x < FIG[2]; x++) up[y * BW + x] = F.fig[y * BW + x];
    const big = In.grow4(up, BW, BH, 12);
    for (let q = 0; q < keep.length; q++) if (big[q]) keep[q] = 1;
    const k = In.fillHoles(keep, BW, BH);
    let n = 0; for (let q = 0; q < k.length; q++) n += k[q];
    return { image: yield* Bg.rectcc(bg, shot, k, F.gain, F.diff), keep: k, info: { keep: r4(n / k.length), gain: F.gain.map(r4) } };
  }

  // ---------- 模型的成品回來以後 ----------
  /* 全部做完。o 和回傳的格式都和 PhotoBg.finish 相同；info 多 wall：{ before（矮牆低幾 px）, enough, lifted, after }。
     頭不縮：頭的大小是自己定的，模型照著畫（11 張都在 1.07 倍以內 [量測：12/13]），站著的縮頭規則在這裡反而比較差。 */
  function* finish(o) {
    const pl = o.pl, H1 = pl.heads1, hd = H1[0], h = hd[2] - hd[1];
    let img = o.shot, F = null;
    const find = function* () { return F || (F = yield* Bg.findFigure(o.bg, img, H1)); };
    const al = yield* Core.findFaces(o.image1, img, H1, { where: function* () { return Bg.zoneOf((yield* find()).fig); } });
    yield* find();
    // 脖子＝模型畫的下巴再往下 0.2 個頭高，這裡以上不動
    const M = measure(o.bg, img), a = al[0], neck = hd[1] + (a.ok ? 1.2 * h * a.s + a.c2[1] - a.c1[1] : 1.35 * h), wall = { before: M.size, enough: M.enough, lifted: false };
    if (M.enough && Math.abs(M.size) >= LIFT_MIN) {
      img = yield* lift(o.bg, img, F, M, neck); F = null; yield* find();
      wall.lifted = true; wall.after = measure(o.bg, img).size;
    }
    const rf = yield* restore(o.bg, img, F), info = Object.assign({ wall: wall, moved: null }, rf.info);
    // 頭畫成多大（只記下來）；動畫的臉是重畫的，找臉常對不上，檢查員裁圖改用頭的位置
    const m = yield* In.headScale(Core._internal.levelsOf(Core.gray8(o.image1), Core.gray8(o.shot)), hd), heads = [{ ok: m.ok, r: r2(m.r), ncc: r2(m.ncc), done: false }];
    if (o.style === 'anime') {
      const c1 = [hd[0], hd[1] + 0.625 * h], spot = { ok: m.ok, why: m.ok ? '' : 'low_ncc', ncc: m.ncc, s: m.ok ? m.r : 1, c1: c1, c2: m.ok ? m.c : c1, margin: m.ok ? 1 : 0, edge: false };
      return { image: rf.image, plain: rf.image, aligns: [spot], notes: [{ pasted: false, why: 'redrawn' }], heads: heads, info: info };
    }
    const pb = yield* Bg.pasteBack(o.bright, rf.image, H1, al, pl.vbox, o.occluded, { beauty: o.beauty, skin: o.skin, light: o.light });
    return { image: o.style === 'vintage' ? yield* Bg.filmLook(pb.image, 1) : pb.image, plain: pb.image, aligns: al, notes: pb.notes, heads: heads, info: info };
  }

  return {
    VERSION: VERSION, PLACE: PLACE, POSES: POSES, BODY: BODY,
    place: place, frameOf: frameOf, sketch: sketch, compose: compose, person: person, finish: finish,
    _internal: { SEAT: SEAT, RATIO: RATIO, HEAD_PX: HEAD_PX, TOP: TOP, LIP: LIP, BASE: BASE, PARTS: PARTS, REACH: REACH, at: at, reach: reach, drawDummy: drawDummy, bodyCrop: bodyCrop, measure: measure, lift: lift, restore: restore }
  };
});
