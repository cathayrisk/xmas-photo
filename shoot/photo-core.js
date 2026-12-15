/* 聖誕村攝影師：純計算（縮放、灰階、調亮、裁切與特寫、找臉、貼回、給檢查員看的圖）。
   對照實作是 tools/v8-run.py：同樣的輸入，兩邊的數字要對得上（tools/test-core.js 拿 Python 算好的結果來比）。
   - 縮放照 Pillow 的 LANCZOS 整數演算法重寫（8 位元、係數 22 位元定點、先橫後直），要和 Pillow 逐位元相同。
   - 找臉的相似度全部用整數和算，要和 Python 逐位元相同。
   - 調亮與貼回用到 pow、exp、log，兩邊可能差在最後一個位元；轉回 8 位元後應該相同，測試容許差 1 階。
   圖一律是 { w, h, d }：彩色的 d 是 RGBA（每像素 4 個位元組，透明度不看、輸出一律 255），灰階的 d 每像素 1 個位元組。
   不碰畫面、不連網、不讀檔、不碰金鑰。
   費時的函式是分段的（function*）：Node 與測試用 run() 一次跑完；頁面用 runAsync()，每隔幾十毫秒讓出主執行緒（不用 Worker）。
   一般腳本：瀏覽器裡是全域的 PhotoCore，Node 裡是 module.exports。
   版本 3（12/12，照 research/composite-lab-2026-12-12 的實驗移植，使用者同意）：
   - 找臉：原位附近找不到、或找到但相似度低於 0.85，就整張圖、縮放 0.8～1.65 倍再找（v8-run.py 一起改，測試照樣逐位元比）。
   - 送出的框：ruleCrop（整個人入框、頭頂在框高 0.30、人放三分之一）；放不下才用 autoCrop。
   - 貼回的選項（opts；沒給就和版本 2 逐位元相同）：relight 套模型畫的明暗、beauty 美顏、skin 膚色校正。
     這三個沒有 Python 對照實作，test-core.js 用性質檢查與實驗的數字驗。
   版本 5（12/14，使用者同意）：多人核對位置的規則放寬（agree）：容許的誤差放寬、跟著整群人放大的倍數算；
     至少兩位對上時，位置對、相似度差一點的臉也算。v8-run.py 一起改，測試照樣逐位元比。 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PhotoCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const VERSION = '5';
  const TARGET = 0.18;                    // 臉的亮度（線性光）要對到多少
  const GAIN_MIN = 1.0, GAIN_MAX = 8.0;
  const SAME_GAIN_RATIO = 1.6;            // 每張臉的倍數差不到這個比，就整張用同一個倍數 [推論，門檻沒資料]
  const SHOULDER = 0.7;                   // 線性 0.7 以上用柔和的肩部壓住
  const ELL = [0.60, 0.32, 0.42];         // 貼回的橢圓：中心在頭頂往下幾個頭高、左右半徑、上下半徑（以頭高為單位）
  const ELL_OCCLUDED = [0.56, 0.30, 0.37]; // 臉被擋到：橢圓收到嘴下面
  const EDGE_FADE = 0.05;                 // 臉被原照的邊切到時，貼回在那一側淡出的寬度（頭高的幾倍；和橢圓柔邊差不多寬）[推論]
  const NCC_FLOOR = 0.65;                 // 相似度的暫定下限 [推論，累積 20 張臉以上再定]
  const MARGIN_MIN = 0.10;                // 要比第二候選高多少才算數 [推論]
  const GROUP_TOL = 0.4;                  // 多人時，一張臉離整群人一起動該在的位置最多差幾個頭高（12/14 前是 0.25、照原本的頭高算，會漏掉貼得回的臉）[推論，只有一張三人照的 7 張成品]
  const FACE_VIEW = 512;                  // 給檢查員看的每張臉：邊長
  const MIN_HEAD = 8;                     // 頭高不到這麼多像素就不收（特寫的框會是空的）
  const YW = [0.2126, 0.7152, 0.0722];
  const COARSE_SCALES = [88, 92, 96, 100, 104, 108, 112];
  // 整張再找：縮放（百分比）、門檻。範圍大、誤認的機會多，門檻比原位的 0.65 高 [推論]。
  // 實驗：模型把人往下移 0～432 px、縮放 0.80～1.39，原位附近（半徑 64 px 或 0.8 個頭高）找不到；反面測試 52 組的誤認都在 0.65～0.70 倍或差距 0.04 以下 [量測]
  const WIDE_SCALES = [80, 86, 92, 100, 108, 116, 125, 135, 145, 155, 165];
  const WIDE_LO = 80, WIDE_HI = 165, WIDE_NCC_FLOOR = 0.70;
  // 原位找到但相似度低於這個也整張再找：實驗第三輪原位在天空與屋頂尖找到 0.677 的假位置，真的臉相似度在 0.87～0.99 [量測]
  const WIDE_RECHECK = 0.85;
  // 打光：模型那張臉的大範圍明暗（二次曲面）乘到原臉上，倍數夾在 1/1.6～1.6 [實驗第五、六輪]
  const RELIGHT_MAX = 1.6;
  // 美顏：引導濾波（半徑 0.03 個頭高、eps 0.003），和原圖各半 [實驗第六輪]；
  // 原照的臉比模型畫的平滑時少磨：平滑度比（原照 ÷ 模型）1 以上全量，往下照比例減到 0.5 為止 [推論]
  const BEAUTY_MIX = 0.5, BEAUTY_R = 0.03, BEAUTY_EPS = 0.003, BEAUTY_FULL = 1.0, BEAUTY_NONE = 0.5;
  // 膚色校正：拉回原照的彩度（換算到成品的亮度）、色相在原照 ±5° 內；再淡一點：彩度上限再乘 0.8 [實驗 8 張臉]
  const SKIN_SIGMA = 12.0, SKIN_HUE = 5.0, SKIN_LIGHTER = 0.8, SKIN_MIN_PX = 20;
  // 送出的框：下緣停在頭頂往下 9.5 個頭高（整個人），頭頂在框高的 0.30，最外側的臉離左右邊至少 2.5 個頭高 [實驗第三～六輪]
  const CROP_FEET = 9.5, CROP_TOP = 0.30, CROP_SIDE = 2.5;
  const BITS = 22, HALF = 1 << (BITS - 1), ONE = 1 << BITS;
  const PAIR = 67108864, PAIR_MAX = 1032;   // 2^26；1032 × 255 × 255 < 2^26

  const rnd = v => Math.floor(v + 0.5);   // 和 v8-run.py 的 rnd 相同
  const fr = Math.fround;

  // ---------- 分段的計算怎麼跑 ----------
  function run(gen) {
    let r = gen.next();
    while (!r.done) r = gen.next();
    return r.value;
  }

  function pause() {
    // 用訊息通道讓出主執行緒：分頁在背景時 setTimeout 會被放慢到一秒一次
    if (typeof MessageChannel === 'function') {
      return new Promise(res => {
        const ch = new MessageChannel();
        ch.port1.onmessage = () => { ch.port1.close(); res(); };
        ch.port2.postMessage(0);
      });
    }
    return new Promise(res => setTimeout(res, 0));
  }

  // opts：budgetMs 一段最多跑幾毫秒（預設 40）、pause 怎麼讓出、now 現在幾毫秒、cancelled() 回 true 就停（丟出 name 是 'Cancelled' 的錯）
  async function runAsync(gen, opts) {
    opts = opts || {};
    const budget = opts.budgetMs || 40, wait = opts.pause || pause;
    const now = opts.now || (typeof performance !== 'undefined' ? () => performance.now() : () => Date.now());
    let t = now();
    for (;;) {
      const r = gen.next();
      if (r.done) return r.value;
      if (now() - t >= budget) {
        await wait();
        if (opts.cancelled && opts.cancelled()) {
          gen.return();
          const e = new Error('cancelled');
          e.name = 'Cancelled';
          throw e;
        }
        t = now();
      }
    }
  }

  // ---------- 顏色 ----------
  const LIN = new Float64Array(256);      // sRGB 的 0～255 → 線性光
  for (let u = 0; u < 256; u++) {
    const a = u / 255.0;
    LIN[u] = a <= 0.04045 ? a / 12.92 : Math.pow((a + 0.055) / 1.055, 2.4);
  }

  function toSrgb8(lin) {
    const l = lin < 0.0 ? 0.0 : lin > 1.0 ? 1.0 : lin;
    const s = l <= 0.0031308 ? l * 12.92 : 1.055 * Math.pow(l, 1 / 2.4) - 0.055;
    return Math.trunc(s * 255.0 + 0.5);
  }

  function shoulder(lin) {
    const k = SHOULDER;
    return lin <= k ? lin : k + (1 - k) * (1 - Math.exp(-(lin - k) / (1 - k)));
  }

  function gray8(img) {
    // 和 PIL 的 convert('L') 相同：整數運算
    const n = img.w * img.h, d = new Uint8Array(n), s = img.d;
    for (let i = 0, p = 0; i < n; i++, p += 4) d[i] = (s[p] * 19595 + s[p + 1] * 38470 + s[p + 2] * 7471 + 0x8000) >> 16;
    return { w: img.w, h: img.h, d: d };
  }

  // ---------- 縮放（Pillow 的 Image.resize(size, LANCZOS, box)） ----------
  function sinc(x) {
    if (x === 0.0) return 1.0;
    x = x * Math.PI;
    return Math.sin(x) / x;
  }

  function lanczos(x) {
    if (-3.0 <= x && x < 3.0) return sinc(x) * sinc(x / 3);
    return 0.0;
  }

  // Pillow 的 precompute_coeffs 與 normalize_coeffs_8bpc。in0、in1 已經是單精度（Pillow 的框是 float）。
  function coeffs(inSize, in0, in1, outSize) {
    const scale = fr(in1 - in0) / outSize;          // 相減在單精度做，再轉雙精度去除
    const filterscale = scale < 1.0 ? 1.0 : scale;
    const support = 3.0 * filterscale;
    const ksize = Math.ceil(support) * 2 + 1;
    const bounds = new Int32Array(outSize * 2), kk = new Int32Array(outSize * ksize), k = new Float64Array(ksize);
    const ss = 1.0 / filterscale;
    for (let xx = 0; xx < outSize; xx++) {
      const center = in0 + (xx + 0.5) * scale;
      let xmin = Math.trunc(center - support + 0.5);
      if (xmin < 0) xmin = 0;
      let xmax = Math.trunc(center + support + 0.5);
      if (xmax > inSize) xmax = inSize;
      xmax -= xmin;
      if (xmax < 0) xmax = 0;
      let ww = 0.0;
      for (let x = 0; x < xmax; x++) {
        const w = lanczos((x + xmin - center + 0.5) * ss);
        k[x] = w;
        ww += w;
      }
      const o = xx * ksize;
      for (let x = 0; x < xmax; x++) {
        const v = ww !== 0.0 ? k[x] / ww : k[x];
        kk[o + x] = v < 0 ? Math.trunc(-0.5 + v * ONE) : Math.trunc(0.5 + v * ONE);
      }
      bounds[xx * 2] = xmin;
      bounds[xx * 2 + 1] = xmax;
    }
    return { ksize: ksize, bounds: bounds, kk: kk };
  }

  function clip8(v) {
    v >>= BITS;
    return v < 0 ? 0 : v > 255 ? 255 : v;
  }

  function pack(buf, nc, w, h) {
    // 內部用的緊密排列（每像素 nc 個位元組）→ 對外的格式
    if (nc === 1) return { w: w, h: h, d: buf };
    const d = new Uint8Array(w * h * 4);
    for (let i = 0, p = 0, q = 0; i < w * h; i++, p += 3, q += 4) {
      d[q] = buf[p]; d[q + 1] = buf[p + 1]; d[q + 2] = buf[p + 2]; d[q + 3] = 255;
    }
    return { w: w, h: h, d: d };
  }

  /* src：圖；ch：4（彩色）或 1（灰階）；ow、oh：輸出尺寸；
     box：[x0, y0, x1, y1]，可以有小數（null＝整張）；win：[x0, y0, x1, y1] 整數，先把這一塊裁下來當成整張圖再縮（等於 PIL 的 crop().resize()）。
     有 win 時 box 的座標以裁下來的那一塊為準。框超出圖就丟 RangeError（和 PIL 一樣不接受）。 */
  function* resample(src, ch, ow, oh, box, win) {
    const vx = win ? win[0] : 0, vy = win ? win[1] : 0;
    const vw = win ? win[2] - win[0] : src.w, vh = win ? win[3] - win[1] : src.h;
    if (win && (vx < 0 || vy < 0 || win[2] > src.w || win[3] > src.h || vw < 1 || vh < 1)) throw new RangeError('win');
    if (!(ow >= 1 && oh >= 1)) throw new RangeError('size');
    const b = box ? [fr(box[0]), fr(box[1]), fr(box[2]), fr(box[3])] : [0, 0, vw, vh];
    if (b[0] < 0 || b[1] < 0 || b[2] > vw || b[3] > vh || b[2] - b[0] < 0 || b[3] - b[1] < 0) throw new RangeError('box');
    const nc = ch === 1 ? 1 : 3, sd = src.d, sw = src.w;

    // 框的左上角是整數、框的大小等於輸出：Pillow 直接裁，不重新取樣
    if (b[0] - Math.trunc(b[0]) === 0 && fr(b[2] - b[0]) === ow && b[1] - Math.trunc(b[1]) === 0 && fr(b[3] - b[1]) === oh) {
      const out = new Uint8Array(ow * oh * nc);
      for (let y = 0, q = 0; y < oh; y++) {
        let p = ((y + b[1] + vy) * sw + b[0] + vx) * ch;
        for (let x = 0; x < ow; x++, p += ch) for (let c = 0; c < nc; c++) out[q++] = sd[p + c];
      }
      return pack(out, nc, ow, oh);
    }

    const needH = ow !== vw || b[0] !== 0 || b[2] !== ow;
    const needV = oh !== vh || b[1] !== 0 || b[3] !== oh;
    const Hc = coeffs(vw, b[0], b[2], ow), Vc = coeffs(vh, b[1], b[3], oh);
    const yFirst = Vc.bounds[0], yLast = Vc.bounds[oh * 2 - 2] + Vc.bounds[oh * 2 - 1];
    const rows = yLast - yFirst, rowLen = ow * nc;

    // 橫向：只做直向用得到的那幾列，結果先收成 8 位元（Pillow 也是）
    const td = new Uint8Array(Math.max(0, rows) * rowLen);
    if (needH) {
      const hb = Hc.bounds, hk = Hc.kk, ks = Hc.ksize;
      for (let yy = 0, t = 0; yy < rows; yy++) {
        const rowStart = ((yy + yFirst + vy) * sw + vx) * ch;
        if (nc === 1) {
          for (let xx = 0; xx < ow; xx++) {
            const n = hb[xx * 2 + 1], ko = xx * ks;
            let p = rowStart + hb[xx * 2], s0 = HALF;
            for (let x = 0; x < n; x++, p++) s0 = (s0 + Math.imul(sd[p], hk[ko + x])) | 0;
            td[t++] = clip8(s0);
          }
        } else {
          for (let xx = 0; xx < ow; xx++) {
            const n = hb[xx * 2 + 1], ko = xx * ks;
            let p = rowStart + hb[xx * 2] * ch, s0 = HALF, s1 = HALF, s2 = HALF;
            for (let x = 0; x < n; x++, p += ch) {
              const k = hk[ko + x];
              s0 = (s0 + Math.imul(sd[p], k)) | 0;
              s1 = (s1 + Math.imul(sd[p + 1], k)) | 0;
              s2 = (s2 + Math.imul(sd[p + 2], k)) | 0;
            }
            td[t++] = clip8(s0); td[t++] = clip8(s1); td[t++] = clip8(s2);
          }
        }
        if ((yy & 15) === 15) yield;
      }
    } else {
      for (let yy = 0, t = 0; yy < rows; yy++) {
        let p = ((yy + yFirst + vy) * sw + vx) * ch;
        for (let xx = 0; xx < ow; xx++, p += ch) for (let c = 0; c < nc; c++) td[t++] = sd[p + c];
      }
    }
    if (!needV) return pack(td, nc, ow, oh);

    // 直向
    const out = new Uint8Array(oh * rowLen), acc = new Int32Array(rowLen);
    const vb = Vc.bounds, vk = Vc.kk, vks = Vc.ksize;
    for (let yy = 0; yy < oh; yy++) {
      const ymin = vb[yy * 2] - yFirst, n = vb[yy * 2 + 1], ko = yy * vks;
      acc.fill(HALF);
      for (let y = 0; y < n; y++) {
        const k = vk[ko + y], rp = (ymin + y) * rowLen;
        for (let i = 0; i < rowLen; i++) acc[i] = (acc[i] + Math.imul(td[rp + i], k)) | 0;
      }
      const o = yy * rowLen;
      for (let i = 0; i < rowLen; i++) out[o + i] = clip8(acc[i]);
      if ((yy & 15) === 15) yield;
    }
    return pack(out, nc, ow, oh);
  }

  function* resize(src, ow, oh, box, win) { return yield* resample(src, 4, ow, oh, box || null, win || null); }
  function* resizeGray(src, ow, oh, box, win) { return yield* resample(src, 1, ow, oh, box || null, win || null); }

  // ---------- 臉 ----------
  // 頁面上圈的橢圓 [中心 x, 中心 y, 左右半徑, 上下半徑] → [臉中心 x, 頭頂 y, 下巴 y]
  function headOf(face) {
    if (face && face.ellipse) {
      const h = face.ellipse[3] / ELL[2], top = face.ellipse[1] - ELL[0] * h;
      return [face.ellipse[0], top, top + h];
    }
    return [face.cx, face.top, face.chin];
  }

  // 臉中央（頭頂下 0.42～0.72 個頭高、左右各 0.24 個頭高）的亮度：去掉最暗 30% 與最亮 5% 再平均
  function faceLevel(img, head) {
    const cx = head[0], top = head[1], h = head[2] - head[1];
    const x0 = Math.max(0, rnd(cx - 0.24 * h)), x1 = Math.min(img.w, rnd(cx + 0.24 * h));
    const y0 = Math.max(0, rnd(top + 0.42 * h)), y1 = Math.min(img.h, rnd(top + 0.72 * h));
    if (x1 - x0 < 2 || y1 - y0 < 2) return null;
    const n = (x1 - x0) * (y1 - y0), v = new Float64Array(n), d = img.d;
    let q = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0, p = (y * img.w + x0) * 4; x < x1; x++, p += 4) v[q++] = LIN[d[p]] * YW[0] + LIN[d[p + 1]] * YW[1] + LIN[d[p + 2]] * YW[2];
    }
    v.sort();
    const lo = Math.trunc(n * 0.30), hi = n - Math.trunc(n * 0.05);
    let s = 0;
    for (let i = lo; i < hi; i++) s += v[i];
    return s / (hi - lo);
  }

  function autoGains(levels) {
    let g = levels.map(v => (v === null || v === undefined) ? 1.0 : Math.min(GAIN_MAX, Math.max(GAIN_MIN, TARGET / Math.max(v, 1e-6))));
    if (g.length && Math.max.apply(null, g) / Math.min.apply(null, g) < SAME_GAIN_RATIO) {
      const m = Math.exp(g.reduce((a, v) => a + Math.log(v), 0) / g.length);
      g = g.map(() => m);
    }
    return g;
  }

  // numpy 的 np.interp（xs 不遞減）
  function interp(x, xs, ys) {
    const n = xs.length;
    if (x > xs[n - 1]) return ys[n - 1];
    if (x < xs[0]) return ys[0];
    let j = 0;
    for (let i = 1; i < n && x >= xs[i]; i++) j = i;
    if (j === n - 1 || xs[j] === x) return ys[j];
    const slope = (ys[j + 1] - ys[j]) / (xs[j + 1] - xs[j]);
    return slope * (x - xs[j]) + ys[j];
  }

  /* 每一行（x）一個倍數。每張臉一個平台（臉中心左右各 0.5 個頭高），平台內倍數相同；
     兩個平台之間在對數上線性過渡，間隔太窄時各退一點，留出 0.2 個頭高的過渡。 */
  function gainColumns(width, heads, gains) {
    const order = heads.map((_, i) => i).sort((p, q) => heads[p][0] - heads[q][0]);
    const xs = [], ys = [];
    let prevR = null;
    for (let n = 0; n < order.length; n++) {
      const i = order[n], cx = heads[i][0], h = heads[i][2] - heads[i][1];
      let left = cx - 0.5 * h, right = cx + 0.5 * h;
      if (prevR !== null) {
        const j = order[n - 1];
        const gapMin = 0.2 * Math.min(h, heads[j][2] - heads[j][1]);
        if (left - prevR < gapMin) {
          const mid = (left + prevR) / 2;
          xs[xs.length - 1] = mid - gapMin / 2;
          left = mid + gapMin / 2;
          right = Math.max(right, left + 1e-3);
        }
      }
      const lg = Math.log(gains[i]);
      xs.push(left, right);
      ys.push(lg, lg);
      prevR = right;
    }
    // 平台被擠到左右顛倒時（兩張臉幾乎同一個 x）：把點排成不遞減
    for (let k = 1; k < xs.length; k++) if (xs[k] < xs[k - 1]) xs[k] = xs[k - 1];
    const col = new Float64Array(width);
    for (let x = 0; x < width; x++) col[x] = Math.exp(interp(x, xs, ys));
    return col;
  }

  function* brighten(photo, heads, gains) {
    const W = photo.w, H = photo.h, col = gainColumns(W, heads, gains);
    // 輸入只有 256 種值、倍數每一行固定：每個倍數算一張 256 格的表，結果和逐像素算相同
    const cache = new Map(), luts = new Array(W);
    for (let x = 0; x < W; x++) {
      const g = col[x];
      let lut = cache.get(g);
      if (!lut) {
        lut = new Uint8Array(256);
        for (let u = 0; u < 256; u++) lut[u] = toSrgb8(shoulder(LIN[u] * g));
        cache.set(g, lut);
      }
      luts[x] = lut;
      if ((x & 127) === 127) yield;
    }
    const d = new Uint8Array(W * H * 4), s = photo.d;
    for (let y = 0, p = 0; y < H; y++) {
      for (let x = 0; x < W; x++, p += 4) {
        const lut = luts[x];
        d[p] = lut[s[p]]; d[p + 1] = lut[s[p + 1]]; d[p + 2] = lut[s[p + 2]]; d[p + 3] = 255;
      }
      if ((y & 63) === 63) yield;
    }
    return { w: W, h: H, d: d };
  }

  // ---------- 裁切與特寫 ----------
  // 最大的 3:2（直式 2:3）框：先放在照片正中央，再往人那邊推到每張臉周圍都在框裡；框不出照片
  function autoCrop(W, H, heads, portrait) {
    const asp = portrait ? 2 / 3 : 3 / 2;
    let bw, bh;
    if (W / H >= asp) { bh = H; bw = H * asp; } else { bw = W; bh = W / asp; }
    bw = Math.floor(bw); bh = Math.floor(bh);
    let x0 = (W - bw) / 2, y0 = (H - bh) / 2;
    let px0 = Infinity, px1 = -Infinity, py0 = Infinity, py1 = -Infinity;
    for (const hd of heads) {
      const h = hd[2] - hd[1];
      px0 = Math.min(px0, hd[0] - 1.2 * h); px1 = Math.max(px1, hd[0] + 1.2 * h);
      py0 = Math.min(py0, hd[1] - 0.8 * h); py1 = Math.max(py1, hd[2] + 1.0 * h);
    }
    if (px1 - px0 > bw) x0 = (px0 + px1) / 2 - bw / 2;
    else x0 = Math.min(Math.max(x0, px1 - bw), px0);
    if (py1 - py0 > bh) y0 = py0;                      // 放不下時以頭頂為準
    else y0 = Math.min(Math.max(y0, py1 - bh), py0);
    x0 = Math.min(Math.max(rnd(x0), 0), W - bw);
    y0 = Math.min(Math.max(rnd(y0), 0), H - bh);
    return [x0, y0, x0 + bw, y0 + bh];
  }

  /* 送出的框（12/12 實驗的規則，research/composite-lab-2026-12-12/rulecrop.js 的 --full --top 0.30 --thirds）：
     - 整個人入框：下緣停在頭頂往下 9.5～10.2 個頭高，或原照的下緣（頭高取最大的那個人）。
     - 頭頂放在框高的 0.30：頭上留空間給鐘樓，模型才不會為了放鐘樓把人縮小、往下移太多。
     - 框寬不小於輸出寬（橫 1536、直 1024），不放大；最外側的臉離左右邊至少 2.5 個頭高（貼著原照的邊例外）。
     - 整群人放在框寬的 1/3 或 2/3（人在原照偏哪邊先試哪邊），兩側留不夠再試 0.40／0.60，都不行才置中。
     - 合格的框裡挑最小的（人最大）。都不合格（例如特寫、自拍）回 null，由 sendCrop 退回 autoCrop。
     回傳 { box, gx（人在框寬的哪裡；置中時 null）, tower（置中時鐘樓該放的那一側 'left'／'right'；沒置中 null） } */
  function ruleCrop(W, H, heads, portrait) {
    if (!heads || !heads.length) return null;
    const asp = portrait ? 2 / 3 : 3 / 2, minW = portrait ? 1024 : 1536;
    let h = -Infinity, top = Infinity, left = Infinity, right = -Infinity;
    for (const hd of heads) {
      const hh = hd[2] - hd[1];
      h = Math.max(h, hh); top = Math.min(top, hd[1]);
      left = Math.min(left, hd[0] - 0.5 * hh); right = Math.max(right, hd[0] + 0.5 * hh);
    }
    const cx = (left + right) / 2, bottoms = [];
    for (let b = CROP_FEET; b <= CROP_FEET + 0.7; b += 0.1) bottoms.push(top + b * h);
    bottoms.push(H);
    bottoms.sort((p, q) => p - q);
    for (const yb of bottoms) {
      const fh = (yb - top) / (1 - CROP_TOP), y0 = yb - fh, fw = fh * asp;
      if (fw < minW || fw < (right - left) + 2 * CROP_SIDE * h || y0 < 0 || yb > H + 0.5 || fw > W) continue;
      let x0 = Math.min(Math.max(cx - fw / 2, 0), W - fw);
      const ml = left - x0, mr = x0 + fw - right;
      if ((ml < CROP_SIDE * h && x0 > 0.5) || (mr < CROP_SIDE * h && x0 + fw < W - 0.5)) continue;
      let gx = null;
      const order = cx < W / 2 ? [1 / 3, 2 / 3, 0.4, 0.6] : [2 / 3, 1 / 3, 0.6, 0.4];
      for (const t of order) {
        const xt = cx - t * fw;
        if (xt < 0 || xt + fw > W) continue;
        if (left - xt < CROP_SIDE * h || xt + fw - right < CROP_SIDE * h) continue;
        x0 = xt; gx = Math.round(t * 100) / 100; break;
      }
      const box = [Math.round(x0), Math.round(y0), Math.round(x0 + fw), Math.round(y0 + fh)];
      box[3] = box[1] + Math.round((box[2] - box[0]) / asp);         // 寬高四捨五入後保持 3:2
      if (box[3] > H) { box[1] -= box[3] - H; box[3] = H; }
      // 人放不到三分之一（置中或被原照的邊推過去）：鐘樓放在空的那一邊；置中（人的中心在框寬 0.45 以右）放左邊
    const tower = gx === null ? ((cx - box[0]) / (box[2] - box[0]) < 0.45 ? 'right' : 'left') : null;
      return { box: box, gx: gx, tower: tower };
    }
    return null;
  }

  // 送出的框：ruleCrop 放得下就用它，否則 autoCrop。回傳 { box, rule（用了 ruleCrop）, gx, tower }
  function sendCrop(W, H, heads, portrait) {
    const r = ruleCrop(W, H, heads, portrait);
    if (r && r.box[0] >= 0 && r.box[1] >= 0 && r.box[2] <= W && r.box[3] <= H) return { box: r.box, rule: true, gx: r.gx, tower: r.tower };
    return { box: autoCrop(W, H, heads, portrait), rule: false, gx: null, tower: null };
  }

  // 特寫：頭頂上留 0.35 個頭高、下巴下留 0.6 個頭高的正方形；超出照片就往內推
  function closeupBox(head, W, H) {
    const cx = head[0], top = head[1], h = head[2] - head[1];
    const s = Math.min(rnd(1.95 * h), W, H);
    const x0 = Math.min(Math.max(rnd(cx - s / 2), 0), W - s);
    const y0 = Math.min(Math.max(rnd(top - 0.35 * h), 0), H - s);
    return [x0, y0, x0 + s, y0 + s];
  }

  function toImage1(head, box, size) {
    const sx = size[0] / (box[2] - box[0]), sy = size[1] / (box[3] - box[1]);
    return [(head[0] - box[0]) * sx, (head[1] - box[1]) * sy, (head[2] - box[1]) * sy];
  }

  /* 調亮、裁切、每張臉的特寫。heads：[[臉中心 x, 頭頂 y, 下巴 y], …]（原照的座標）。
     opts：gains（由左到右，每張臉一個倍數；沒給就自動）、crop（[x0, y0, x1, y1]；沒給就自動）、portrait（直式）。
     回傳 { bright, image1, closeups, note }；臉一律由左到右排，note.order 是原本的第幾張。 */
  function* prep(photo, headsIn, opts) {
    opts = opts || {};
    const W = photo.w, H = photo.h, portrait = !!opts.portrait;
    if (!headsIn || !headsIn.length) throw new RangeError('no heads');
    headsIn.forEach(hd => { if (!(hd[2] - hd[1] >= MIN_HEAD) || !isFinite(hd[0] + hd[1] + hd[2])) throw new RangeError('head'); });
    const order = headsIn.map((_, i) => i).sort((p, q) => headsIn[p][0] - headsIn[q][0]);
    const heads = order.map(i => [Number(headsIn[i][0]), Number(headsIn[i][1]), Number(headsIn[i][2])]);
    const levels = heads.map(hd => faceLevel(photo, hd));
    const auto = autoGains(levels);
    const used = (opts.gains && opts.gains.length ? opts.gains : auto).map(Number);
    if (used.length !== heads.length || used.some(g => !(g > 0) || !isFinite(g))) throw new RangeError('gains');
    const bright = yield* brighten(photo, heads, used);
    const size = portrait ? [1024, 1536] : [1536, 1024];
    const box = (opts.crop ? opts.crop : autoCrop(W, H, heads, portrait)).map(v => Math.trunc(v));
    if (box[0] < 0 || box[1] < 0 || box[2] > W || box[3] > H || box[2] - box[0] < 1 || box[3] - box[1] < 1) throw new RangeError('crop');
    const image1 = yield* resample(bright, 4, size[0], size[1], box, null);
    const closeups = [], cboxes = heads.map(hd => closeupBox(hd, W, H));
    for (const cb of cboxes) closeups.push(yield* resample(bright, 4, 1024, 1024, null, cb));
    const after = heads.map(hd => faceLevel(bright, hd));
    const warnings = [];
    if (box[2] - box[0] < size[0]) warnings.push({ code: 'small_photo' });               // 裁切框比輸出還小
    heads.forEach((hd, n) => {
      if (used[n] > 3) warnings.push({ code: 'gain_high', person: n + 1 });               // 調亮超過 3 倍，臉可能貼不準
      if ((hd[2] - hd[1]) * size[1] / (box[3] - box[1]) < 60) warnings.push({ code: 'head_small', person: n + 1 });   // 頭在送出的圖裡不到 60 px
    });
    const note = {
      order: order, photoSize: [W, H], size: size, crop: box, levels: levels, gainsAuto: auto, gains: used, levelsAfter: after,
      facesImage1: heads.map(hd => toImage1(hd, box, size)), closeupBoxes: cboxes, warnings: warnings
    };
    return { bright: bright, image1: image1, closeups: closeups, note: note };
  }

  // ---------- 找臉 ----------
  // 整數倍縮小：每 k×k 個像素取平均（整數四捨五入）；尾端不足 k 的丟掉
  function boxdown(g, k) {
    if (k === 1) return g;
    const W2 = Math.floor(g.w / k), H2 = Math.floor(g.h / k), d = new Uint8Array(W2 * H2), kk = k * k, half = Math.floor(kk / 2), s = g.d, w = g.w;
    for (let y = 0, q = 0; y < H2; y++) {
      for (let x = 0; x < W2; x++) {
        let sum = 0;
        for (let dy = 0; dy < k; dy++) {
          const p = (y * k + dy) * w + x * k;
          for (let dx = 0; dx < k; dx++) sum += s[p + dx];
        }
        d[q++] = Math.floor((sum + half) / kk);
      }
    }
    return { w: W2, h: H2, d: d };
  }

  // 積分圖（(w+1)×(h+1)，第一列與第一行是 0）：值與平方各一張。全是整數，雙精度裝得下
  function integral(g) {
    const w = g.w, h = g.h, W1 = w + 1, I1 = new Float64Array(W1 * (h + 1)), I2 = new Float64Array(W1 * (h + 1)), d = g.d;
    for (let y = 0; y < h; y++) {
      let r1 = 0, r2 = 0;
      const p = y * w, o = (y + 1) * W1 + 1, up = y * W1 + 1;
      for (let x = 0; x < w; x++) {
        const v = d[p + x];
        r1 += v; r2 += v * v;
        I1[o + x] = I1[up + x] + r1;
        I2[o + x] = I2[up + x] + r2;
      }
    }
    return { I1: I1, I2: I2, W1: W1 };
  }

  // a × b ÷ n（都是非負整數）：和 Python 的 (a * b) / n 相同。乘積到 2^53 以上時雙精度裝不下，改用 BigInt 算到正確捨入
  function mulDiv(a, b, n) {
    const p = a * b;
    if (p < 9007199254740992) return p / n;
    const big = BigInt(a) * BigInt(b) << 64n, N = BigInt(n);
    let q = big / N;
    if (big % N !== 0n) q |= 1n;                       // 還有餘數：留一個黏住位元，轉成雙精度時才會捨入到對的那一邊
    return Number(q) / 18446744073709551616;
  }

  /* 模板（L.a 的 tb 框，縮放 s100/100）在 L.b 裡以 (ccx, ccy) 為中心、上下左右各 R 格的相似度。
     回傳 { s100, m, side, x0, y0, tw, th }；m 是 (2R+1)² 的表，框出界的位置是 -1，模板或視窗幾乎是純色記 0。 */
  function* nccMap(L, tb, s100, ccx, ccy, R) {
    const s = s100 / 100;
    const tw = rnd((tb[2] - tb[0]) * s), th = rnd((tb[3] - tb[1]) * s);
    const side = 2 * R + 1, m = new Float64Array(side * side).fill(-1.0);
    const x0 = rnd(ccx - R - tw / 2), y0 = rnd(ccy - R - th / 2);
    const res = { s100: s100, m: m, side: side, x0: x0, y0: y0, tw: tw, th: th };
    if (tw < 4 || th < 4) return res;
    const T = (yield* resample(L.a, 1, tw, th, tb, null)).d;
    const n = tw * th;
    let st = 0, stt = 0;
    for (let i = 0; i < n; i++) { st += T[i]; stt += T[i] * T[i]; }
    const vart = stt - mulDiv(st, st, n);
    const W = L.b.w, H = L.b.h;
    const j0 = Math.max(0, -x0), j1 = Math.min(2 * R, W - tw - x0);
    const i0 = Math.max(0, -y0), i1 = Math.min(2 * R, H - th - y0);
    if (j1 < j0 || i1 < i0) return res;
    if (vart / n < 4.0) {                              // 模板幾乎是純色
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) m[i * side + j] = 0.0;
      return res;
    }
    if (!L.sums) L.sums = integral(L.b);
    const I1 = L.sums.I1, I2 = L.sums.I2, W1 = L.sums.W1, bd = L.b.d;
    // 相鄰兩個位置一起算：每個像素和右邊那個併成一個數（低 26 位是自己、高位是右邊那個），一次乘加就同時累加兩個位置。
    // 全是整數；每段最多 PAIR_MAX 個像素，低位的和不會進到高位，拆開後和一個一個算完全相同
    if (!L.pair) { const e = bd.length, q = L.pair = new Float64Array(e); for (let k = 0; k < e; k++) q[k] = bd[k] + (k + 1 < e ? bd[k + 1] : 0) * PAIR; }
    const P = L.pair, F = Float64Array.from(T), rows = Math.max(1, Math.floor(PAIR_MAX / tw)), tw4 = tw - 3, wideT = tw > PAIR_MAX;
    for (let i = i0; i <= i1; i++) {
      const wy = y0 + i;
      for (let j = j0; j <= j1; j += 2) {
        const two = j < j1, wx = x0 + j, a = wy * W1 + wx, b = (wy + th) * W1 + wx;
        const sw = I1[b + tw] - I1[a + tw] - I1[b] + I1[a];
        const sww = I2[b + tw] - I2[a + tw] - I2[b] + I2[a];
        const varw = sww - (sw * sw) / n, on = !(varw / n < 4.0);       // 視窗幾乎是純色：記 0
        let sw2 = 0, varw2 = 0, on2 = false;
        if (two) {
          sw2 = I1[b + 1 + tw] - I1[a + 1 + tw] - I1[b + 1] + I1[a + 1];
          varw2 = I2[b + 1 + tw] - I2[a + 1 + tw] - I2[b + 1] + I2[a + 1] - (sw2 * sw2) / n;
          on2 = !(varw2 / n < 4.0);
        }
        let swt = 0, swt2 = 0;
        if (wideT) {                                     // 模板寬到一列就可能溢位：一個一個算
          for (let y = 0; y < th; y++) for (let x = 0, p = (wy + y) * W + wx, q = y * tw; x < tw; x++) { swt += bd[p + x] * T[q + x]; if (two) swt2 += bd[p + x + 1] * T[q + x]; }
        } else if (on || on2) {
          for (let y = 0; y < th;) {
            const ye = Math.min(th, y + rows);
            let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
            for (; y < ye; y++) {
              const p = (wy + y) * W + wx, q = y * tw;
              let x = 0;
              for (; x < tw4; x += 4) { s0 += P[p + x] * F[q + x]; s1 += P[p + x + 1] * F[q + x + 1]; s2 += P[p + x + 2] * F[q + x + 2]; s3 += P[p + x + 3] * F[q + x + 3]; }
              for (; x < tw; x++) s0 += P[p + x] * F[q + x];
            }
            const s = s0 + s1 + s2 + s3, hi = Math.floor(s / PAIR);
            swt2 += hi; swt += s - hi * PAIR;
          }
        }
        m[i * side + j] = on ? (swt - (st * sw) / n) / (Math.sqrt((varw > 0.0 ? varw : 0.0) * vart) + 1e-6) : 0.0;
        if (two) m[i * side + j + 1] = on2 ? (swt2 - (st * sw2) / n) / (Math.sqrt((varw2 > 0.0 ? varw2 : 0.0) * vart) + 1e-6) : 0.0;
      }
      yield;
    }
    return res;
  }

  // 最高的一格（縮放由小到大、由上到下、由左到右，先到的贏）
  function bestOf(maps) {
    let best = null;
    for (const mp of maps) {
      const m = mp.m;
      let bi = 0, bv = m[0];
      for (let q = 1; q < m.length; q++) if (m[q] > bv) { bv = m[q]; bi = q; }
      if (best === null || bv > best.ncc) {
        const i = Math.floor(bi / mp.side), j = bi % mp.side;
        best = { ncc: bv, s100: mp.s100, c: [mp.x0 + j + mp.tw / 2, mp.y0 + i + mp.th / 2], ij: [i, j] };
      }
    }
    return best;
  }

  function levelsOf(a, b) {
    const cache = new Map();
    return k => {
      let L = cache.get(k);
      if (!L) { L = { a: boxdown(a, k), b: boxdown(b, k), sums: null }; cache.set(k, L); }
      return L;
    };
  }

  /* 在成品裡找送出的照片（image-1）的一張臉。head1 是 image-1 的座標。
     三層：粗（頭高約 40 px）→ 中（約 100 px）→ 原尺寸。模板是眼睛到下巴，不含背景。
     why：near_border 臉太靠近照片的邊、no_match 沒有像的地方、low_ncc 相似度太低、edge 落在搜尋範圍的邊上、ambiguous 和第二個候選分不開
     wide：整張圖找（以圖的中心為中心、半徑蓋住整張圖；縮放 WIDE_SCALES；粗層的頭高約 16 px；門檻 0.70；
           第二候選要離一個頭高以上，差距用細找後的分數算；沒有「範圍的邊」） */
  function* findFace(level, head1, W, H, wide, zone) {
    const cx = head1[0], top = head1[1], chin = head1[2], h = chin - top;
    const tb = [cx - 0.33 * h, top + 0.25 * h, cx + 0.33 * h, chin];
    const tcx = (tb[0] + tb[2]) / 2, tcy = (tb[1] + tb[3]) / 2;
    const R = wide ? Math.ceil((zone ? Math.max(zone[2] - zone[0], zone[3] - zone[1]) : Math.max(W, H)) / 2) + 2 : rnd(Math.max(64.0, 0.8 * h));
    const gcx = wide ? (zone ? (zone[0] + zone[2]) / 2 : W / 2) : tcx, gcy = wide ? (zone ? (zone[1] + zone[3]) / 2 : H / 2) : tcy;
    // 整張圖找時，最小的縮放（0.8 倍）在粗層也要有約 16 px 的頭：模板太小到處都像
    const kc = wide ? Math.max(1, rnd(h * WIDE_LO / 100 / 16)) : Math.max(1, rnd(h / 40));
    let km = Math.max(1, rnd(h / 100));
    if (km >= kc) km = 1;
    const fail = why => ({ ok: false, why: why, ncc: 0.0, s: 1.0, c1: [tcx, tcy], c2: [tcx, tcy], margin: 0.0, edge: false });
    // 模板的框在任何一層超出圖：這張臉被照片的邊切到，不找
    const used = kc > 1 ? (km > 1 ? [kc, km, 1] : [kc, 1]) : [1];
    for (const k of used) {
      if (!(tb[0] >= 0 && tb[1] >= 0 && tb[2] / k <= Math.floor(W / k) && tb[3] / k <= Math.floor(H / k))) return fail('near_border');
    }

    function* search(k, scales, gx, gy, r) {
      const L = level(k), tbk = [tb[0] / k, tb[1] / k, tb[2] / k, tb[3] / k], out = [];
      for (const s of scales) out.push(yield* nccMap(L, tbk, s, gx / k, gy / k, r));
      return out;
    }

    // 粗層：7 個縮放（整張圖找時 11 個），整個範圍
    const Rc = Math.ceil(R / kc);
    const maps = yield* search(kc, wide ? WIDE_SCALES : COARSE_SCALES, gcx, gcy, Rc);
    const side = 2 * Rc + 1, N = side * side;
    const M = Float64Array.from(maps[0].m), arg = new Uint8Array(N);
    for (let si = 1; si < maps.length; si++) {
      const mm = maps[si].m;
      for (let q = 0; q < N; q++) if (mm[q] > M[q]) { M[q] = mm[q]; arg[q] = si; }
    }
    // 第二候選要離最佳位置半個頭高以上，才算「另一個地方」；整張圖找時臉可能放大到 1.65 倍，改成一個頭高
    const nms = Math.max(2, rnd((wide ? 1.0 : 0.5) * h / kc));
    const peaks = [];
    for (let t = 0; t < (wide ? 5 : 3); t++) {         // 整張圖找時多留幾個峰
      let bi = 0, bv = M[0];
      for (let q = 1; q < N; q++) if (M[q] > bv) { bv = M[q]; bi = q; }
      if (bv <= 0) break;
      const i = Math.floor(bi / side), j = bi % side, mp = maps[arg[bi]];
      peaks.push({ ncc: bv, s100: mp.s100, c: [(mp.x0 + j + mp.tw / 2) * kc, (mp.y0 + i + mp.th / 2) * kc], ij: [i, j] });
      for (let y = Math.max(0, i - nms + 1); y < Math.min(side, i + nms); y++) {
        for (let x = Math.max(0, j - nms + 1); x < Math.min(side, j + nms); x++) M[y * side + x] = -2.0;
      }
    }
    if (!peaks.length) return fail('no_match');
    const pi = peaks[0].ij;
    const edge = !wide && (pi[0] === 0 || pi[0] === 2 * Rc || pi[1] === 0 || pi[1] === 2 * Rc);   // 整張圖找時沒有「範圍的邊」
    const margin = peaks[0].ncc - (peaks.length > 1 ? peaks[1].ncc : 0.0);
    const sLo = wide ? WIDE_LO : 88, sHi = wide ? WIDE_HI : 114;

    // 在第 k 層、縮放 ±d（百分點）、位置 ±r 格裡找最高的
    function* refine(p, k, d, r) {
      const sc = [];
      for (let s = p.s100 - d; s <= p.s100 + d; s++) if (s >= sLo && s <= sHi) sc.push(s);
      const b = bestOf(yield* search(k, sc, p.c[0], p.c[1], r));
      return { ncc: b.ncc, s100: b.s100, c: [b.c[0] * k, b.c[1] * k] };
    }

    // 中層：每個峰各自把 27 個縮放全部試過，位置 ± 一個粗層格子（粗層就是原尺寸時，直接在原尺寸找）。
    // 粗層的縮放只有 7 檔又糊，估不準，所以這一層不縮小縮放的範圍。
    const cands = [];
    for (const p of peaks) cands.push(yield* refine(p, kc > 1 ? km : 1, 26, kc > 1 ? Math.ceil(kc / km) + 1 : 1));
    let best = cands[0];
    for (const c of cands) if (c.ncc > best.ncc) best = c;      // 一樣高時前面的贏
    if (kc > 1 && km > 1) best = yield* refine(best, 1, 2, km + 1);   // 原尺寸：縮放 ±2、位置 ± 一個中層格子
    const floor = wide ? WIDE_NCC_FLOOR : NCC_FLOOR;
    // 整張圖找時，粗層太糊、峰的分數分不出真假：和第二候選的差距改用細找後的分數，第二候選要離最好的一個頭高以上
    let mg = margin;
    if (wide) {
      let second = 0.0;
      for (const c of cands) if (Math.hypot(c.c[0] - best.c[0], c.c[1] - best.c[1]) >= h && c.ncc > second) second = c.ncc;
      mg = best.ncc - second;
    }
    const ok = best.ncc >= floor && !edge && mg >= MARGIN_MIN;
    const why = ok ? '' : best.ncc < floor ? 'low_ncc' : edge ? 'edge' : 'ambiguous';
    return {
      ok: ok, why: why, ncc: best.ncc, s: best.s100 / 100, c1: [tcx, tcy], c2: best.c, margin: mg, edge: edge,
      coarse: peaks.map(p => Math.round(p.ncc * 1e4) / 1e4), levels: [kc, km], radius: R, wide: !!wide
    };
  }

  function median(v) {
    const a = v.slice().sort((p, q) => p - q), n = a.length;
    return n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2;
  }

  /* 多人時位置要彼此一致：整群人一起平移（頭可以原地放大縮小），或整群人一起放大縮小。放大的倍數先試 1 和各張臉找到的縮放的中位數；
     模型常把頭畫得比身體大，人與人的距離放大的倍數就落在這兩個之間，再拿每兩張臉的距離估一次。對上的人最多的倍數算數，一樣多時取差得最少的。
     誰離這個共同的移動超過 GROUP_TOL 個頭高（照成品裡的大小算），就不算對上（inconsistent）。
     反過來，至少兩位對上時，找到的地方正好是該在的位置、只是不夠像（low_ncc）或和第二個候選分不開（ambiguous）的臉，相似度過 NCC_FLOOR 也算，帶 byGroup。
     兩張臉落在同一處不算（collision）。直接改 res 的 ok、why */
  function agree(res, heads1) {
    const good = [];
    res.forEach((r, i) => { if (r.ok) good.push(i); });
    if (good.length < 2) return res;
    const ms = median(good.map(i => res[i].s)), cands = [1.0, ms];
    for (let a = 0; a < good.length; a++) {
      for (let b = a + 1; b < good.length; b++) {
        const p = res[good[a]], q = res[good[b]], k = Math.sqrt(Math.pow(p.c2[0] - q.c2[0], 2) + Math.pow(p.c2[1] - q.c2[1], 2)) / Math.sqrt(Math.pow(p.c1[0] - q.c1[0], 2) + Math.pow(p.c1[1] - q.c1[1], 2));
        if (k > Math.min(1.0, ms) && k < Math.max(1.0, ms)) cands.push(k);
      }
    }
    // 第 i 張臉離該在的位置幾個頭高。整群人放大時，頭高照放大後的算；縮小時照原本的
    const off = (i, m) => Math.max(Math.abs(res[i].c2[0] - m.sg * res[i].c1[0] - m.tx), Math.abs(res[i].c2[1] - m.sg * res[i].c1[1] - m.ty)) / ((heads1[i][2] - heads1[i][1]) * Math.max(1.0, m.sg));
    let best = null;
    for (const sg of cands) {
      const m = { sg: sg, tx: median(good.map(i => res[i].c2[0] - sg * res[i].c1[0])), ty: median(good.map(i => res[i].c2[1] - sg * res[i].c1[1])) };
      m.keep = good.filter(i => off(i, m) <= GROUP_TOL);
      m.worst = Math.max(0.0, ...m.keep.map(i => off(i, m)));
      if (best === null || m.keep.length > best.keep.length || (m.keep.length === best.keep.length && m.worst < best.worst)) best = m;   // 完全一樣時前面的贏
    }
    for (const i of good) if (best.keep.indexOf(i) < 0) { res[i].ok = false; res[i].why = 'inconsistent'; }
    if (best.keep.length >= 2) {
      res.forEach((r, i) => { if ((r.why === 'low_ncc' || r.why === 'ambiguous') && r.ncc >= NCC_FLOOR && off(i, best) <= GROUP_TOL) { r.ok = true; r.why = ''; r.byGroup = true; } });
    }
    for (let i = 0; i < res.length; i++) {
      for (let j = i + 1; j < res.length; j++) {
        const hmin = Math.min(heads1[i][2] - heads1[i][1], heads1[j][2] - heads1[j][1]);
        const dx = res[i].c2[0] - res[j].c2[0], dy = res[i].c2[1] - res[j].c2[1];
        if (res[i].ok && res[j].ok && Math.sqrt(dx * dx + dy * dy) < 0.3 * hmin) {
          const lose = res[i].ncc < res[j].ncc ? i : j;
          res[lose].ok = false; res[lose].why = 'collision';
        }
      }
    }
    return res;
  }

  /* image1：送出的照片；out：成品（同尺寸）；heads1：image-1 座標的 [臉中心 x, 頭頂 y, 下巴 y]。
     每張臉先在原位附近找；找不到（臉貼著照片的邊除外），或找到但相似度低於 0.85，就整張圖再找一次：
     原本沒找到的，整張圖那次找到、或更像就換；原本找到的，整張圖那次也要找到而且更像才換。換了的帶 first（原位那次的 why、ncc）。
     opts.wide＝false 時不整張再找（和版本 2 相同）。 */
  function* findFaces(image1, out, heads1, opts) {
    if (image1.w !== out.w || image1.h !== out.h) throw new RangeError('size');
    const wideOn = !(opts && opts.wide === false);
    const a = gray8(image1), b = gray8(out), level = levelsOf(a, b), res = [];
    yield;
    for (const hd of heads1) {
      let r = yield* findFace(level, hd, a.w, a.h);
      const weak = r.ok && r.ncc < WIDE_RECHECK;
      if (wideOn && ((!r.ok && r.why !== 'near_border') || weak)) {
        yield;
        const w2 = yield* findFace(level, hd, a.w, a.h, true, opts && opts.where ? yield* opts.where() : null);
        if (weak ? (w2.ok && w2.ncc > r.ncc) : (w2.ok || w2.ncc > r.ncc)) { w2.first = { why: weak ? 'weak' : r.why, ncc: r.ncc }; r = w2; }
      }
      res.push(r);
      yield;
    }
    return agree(res, heads1);
  }

  // ---------- 貼回的選項（12/12 實驗移植；沒有 Python 對照實作，test-core.js 用性質檢查與實驗的數字驗） ----------
  // 解 6×6 的正規方程（部分選主元的高斯消去）
  function solve6(A, b) {
    const n = 6, M = A.map((row, i) => row.concat([b[i]]));
    for (let c = 0; c < n; c++) {
      let piv = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
      if (Math.abs(M[piv][c]) < 1e-12) return null;
      const t = M[c]; M[c] = M[piv]; M[piv] = t;
      for (let r = 0; r < n; r++) { if (r === c) continue; const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
    }
    return M.map((row, i) => row[n] / row[i]);
  }
  // 最小平方擬合 t ≈ a0 + a1·u + a2·v + a3·u² + a4·u·v + a5·v²（u、v 是橢圓座標）；不到 24 個點回 null
  function fitQuad(samples, skip) {
    const A = [], b = [0, 0, 0, 0, 0, 0];
    for (let i = 0; i < 6; i++) A.push([0, 0, 0, 0, 0, 0]);
    let n = 0;
    for (const sm of samples) {
      if (skip && skip(sm)) continue;
      const f = [1, sm.u, sm.v, sm.u * sm.u, sm.u * sm.v, sm.v * sm.v];
      for (let i = 0; i < 6; i++) { b[i] += f[i] * sm.t; for (let j = 0; j < 6; j++) A[i][j] += f[i] * f[j]; }
      n++;
    }
    return n >= 24 ? solve6(A, b) : null;
  }
  const quadAt = (a, u, v) => a[0] + a[1] * u + a[2] * v + a[3] * u * u + a[4] * u * v + a[5] * v * v;

  // 可分離的方框模糊（邊上用夾住的值）
  function boxBlur(a, w, h, r) {
    if (r < 1) return a;
    const t = new Float64Array(a.length), o = new Float64Array(a.length), n = 2 * r + 1;
    for (let y = 0; y < h; y++) {
      let acc = 0;
      for (let k = -r; k <= r; k++) acc += a[y * w + Math.min(w - 1, Math.max(0, k))];
      for (let x = 0; x < w; x++) { t[y * w + x] = acc / n; acc += a[y * w + Math.min(w - 1, x + r + 1)] - a[y * w + Math.max(0, x - r)]; }
    }
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let k = -r; k <= r; k++) acc += t[Math.min(h - 1, Math.max(0, k)) * w + x];
      for (let y = 0; y < h; y++) { o[y * w + x] = acc / n; acc += t[Math.min(h - 1, y + r + 1) * w + x] - t[Math.max(0, y - r) * w + x]; }
    }
    return o;
  }

  /* 美顏：引導濾波（He 等人 2010），每個顏色以自己當引導，再和原圖照 mix 混合。
     強邊緣（眼睛、眉毛、嘴唇、輪廓）保住，毛孔、小斑點變淡；不改形狀。P 是 RGBA（sRGB 0～255）。 */
  function beautify(P, w, h, r, eps, mix) {
    const out = new Uint8Array(P.length), n = w * h;
    for (let i = 3; i < P.length; i += 4) out[i] = P[i];
    for (let c = 0; c < 3; c++) {
      const I = new Float64Array(n), II = new Float64Array(n);
      for (let q = 0; q < n; q++) { const v = P[q * 4 + c] / 255; I[q] = v; II[q] = v * v; }
      const mI = boxBlur(I, w, h, r), mII = boxBlur(II, w, h, r), A = new Float64Array(n), B = new Float64Array(n);
      for (let q = 0; q < n; q++) { const va = Math.max(0, mII[q] - mI[q] * mI[q]); A[q] = va / (va + eps); B[q] = mI[q] - A[q] * mI[q]; }
      const mA = boxBlur(A, w, h, r), mB = boxBlur(B, w, h, r);
      for (let q = 0; q < n; q++) { const f = mA[q] * I[q] + mB[q], v = (1 - mix) * I[q] + mix * f; out[q * 4 + c] = Math.max(0, Math.min(255, Math.round(v * 255))); }
    }
    return out;
  }

  // 平滑度：mask 裡（上下左右的鄰居都在框裡）亮度的四鄰拉普拉斯絕對值平均；亮度用 sRGB 值算（同實驗的 face-metrics.py）
  function hfOf(Y, w, h, mask) {
    let s = 0, n = 0;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1, q = y * w + 1; x < w - 1; x++, q++) {
        if (!mask[q]) continue;
        s += Math.abs(4 * Y[q] - Y[q - w] - Y[q + w] - Y[q - 1] - Y[q + 1]); n++;
      }
    }
    return n ? s / n : 0;
  }

  // CIELAB（D65；和實驗的 skintone.py 相同的矩陣與白點）
  const XM = [0.4124564, 0.3575761, 0.1804375, 0.2126729, 0.7151522, 0.0721750, 0.0193339, 0.1191920, 0.9503041];
  const XW = [0.95047, 1.0, 1.08883];
  const XI = (function () {
    const m = XM, det = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
    return [(m[4] * m[8] - m[5] * m[7]) / det, (m[2] * m[7] - m[1] * m[8]) / det, (m[1] * m[5] - m[2] * m[4]) / det,
      (m[5] * m[6] - m[3] * m[8]) / det, (m[0] * m[8] - m[2] * m[6]) / det, (m[2] * m[3] - m[0] * m[5]) / det,
      (m[3] * m[7] - m[4] * m[6]) / det, (m[1] * m[6] - m[0] * m[7]) / det, (m[0] * m[4] - m[1] * m[3]) / det];
  })();
  const LAB_E = 6 / 29, LAB_D3 = Math.pow(6 / 29, 3), LAB_K = 3 * Math.pow(6 / 29, 2), LAB_F = 4 / 29;
  function labOf(r8, g8, b8) {
    const r = LIN[r8], g = LIN[g8], b = LIN[b8];
    const X = (r * XM[0] + g * XM[1] + b * XM[2]) / XW[0], Y = (r * XM[3] + g * XM[4] + b * XM[5]) / XW[1], Z = (r * XM[6] + g * XM[7] + b * XM[8]) / XW[2];
    const fx = X > LAB_D3 ? Math.cbrt(X) : X / LAB_K + LAB_F, fy = Y > LAB_D3 ? Math.cbrt(Y) : Y / LAB_K + LAB_F, fz = Z > LAB_D3 ? Math.cbrt(Z) : Z / LAB_K + LAB_F;
    return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
  }
  function labTo8(L, a, b, d, p) {
    const fy = (L + 16) / 116, fx = fy + a / 500, fz = fy - b / 200;
    const X = (fx > LAB_E ? fx * fx * fx : LAB_K * (fx - LAB_F)) * XW[0], Y = (fy > LAB_E ? fy * fy * fy : LAB_K * (fy - LAB_F)) * XW[1], Z = (fz > LAB_E ? fz * fz * fz : LAB_K * (fz - LAB_F)) * XW[2];
    d[p] = toSrgb8(X * XI[0] + Y * XI[1] + Z * XI[2]);
    d[p + 1] = toSrgb8(X * XI[3] + Y * XI[4] + Z * XI[5]);
    d[p + 2] = toSrgb8(X * XI[6] + Y * XI[7] + Z * XI[8]);
  }
  // numpy 的 quantile（linear）；s 已由小到大排好
  function quantile(s, q) {
    const n = s.length, idx = (n - 1) * q, i = Math.floor(idx), g = idx - i, a = s[i], b = s[Math.min(n - 1, i + 1)], dd = b - a;
    return g >= 0.5 ? b - dd * (1 - g) : a + dd * g;
  }

  /* 一張臉的膚色：橢圓 (cx, cy, rx, ry) 0.7 倍內、R>G>B、亮度（sRGB 值算）在 5%～95% 分位之間的像素，CIELAB 各取中位數。
     d 是 RGBA、寬 dw 高 dh，左上角在座標 (ox, oy)。皮膚像素不到 20 個回 null。回傳 { L, a, b, C, h（度）, n } */
  function skinOf(d, dw, dh, ox, oy, cx, cy, rx, ry) {
    const x0 = Math.max(0, Math.floor(cx - rx - ox)), x1 = Math.min(dw, Math.ceil(cx + rx - ox));
    const y0 = Math.max(0, Math.floor(cy - ry - oy)), y1 = Math.min(dh, Math.ceil(cy + ry - oy));
    const px = [], ys = [];
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        if (Math.hypot((ox + x + 0.5 - cx) / rx, (oy + y + 0.5 - cy) / ry) > 0.7) continue;
        const p = (y * dw + x) * 4, r = d[p], g = d[p + 1], b = d[p + 2];
        px.push(p); ys.push(0.2126 * (r / 255) + 0.7152 * (g / 255) + 0.0722 * (b / 255));
      }
    }
    if (px.length < SKIN_MIN_PX) return null;
    const sorted = Float64Array.from(ys).sort(), lo = quantile(sorted, 0.05), hi = quantile(sorted, 0.95);
    const Ls = [], As = [], Bs = [];
    for (let k = 0; k < px.length; k++) {
      const p = px[k], r = d[p], g = d[p + 1], b = d[p + 2];
      if (!(r > g && g > b && ys[k] > lo && ys[k] < hi)) continue;
      const lab = labOf(r, g, b);
      Ls.push(lab[0]); As.push(lab[1]); Bs.push(lab[2]);
    }
    if (Ls.length < SKIN_MIN_PX) return null;
    const L = median(Ls), a = median(As), b = median(Bs);
    return { L: L, a: a, b: b, C: Math.hypot(a, b), h: Math.atan2(b, a) * 180 / Math.PI, n: Ls.length };
  }

  /* 把 (a0, b0) 附近的顏色在 a*、b* 上移 (da, db)：範圍是臉左右各 2.5 個橢圓半寬、上 1.5 到下 4 個橢圓半高（臉、耳朵、脖子、靠近的手），
     邊界羽化半個半徑；權重再乘「顏色像不像這個人的皮膚」（和 (a0, b0) 的距離，高斯 σ＝12），背景幾乎不動。亮度不動。 */
  function* skinMove(d, W, H, cx, cy, rx, ry, a0, b0, da, db) {
    const xL = cx - 2.5 * rx, xR = cx + 2.5 * rx, yT = cy - 1.5 * ry, yB = cy + 4.0 * ry, s2 = 2 * SKIN_SIGMA * SKIN_SIGMA;
    const x0 = Math.max(0, Math.floor(xL)), x1 = Math.min(W - 1, Math.ceil(xR)), y0 = Math.max(0, Math.floor(yT)), y1 = Math.min(H - 1, Math.ceil(yB));
    for (let y = y0; y <= y1; y++) {
      const by = Math.min(1, Math.max(0, Math.min(y - yT, yB - y) / (0.5 * ry)));
      if (by > 0) {
        for (let x = x0; x <= x1; x++) {
          const bx = Math.min(1, Math.max(0, Math.min(x - xL, xR - x) / (0.5 * rx)));
          if (bx <= 0) continue;
          const p = (y * W + x) * 4, lab = labOf(d[p], d[p + 1], d[p + 2]);
          const w = bx * by * Math.exp(-((lab[1] - a0) * (lab[1] - a0) + (lab[2] - b0) * (lab[2] - b0)) / s2);
          labTo8(lab[0], lab[1] + w * da, lab[2] + w * db, d, p);
        }
      }
      if ((y & 31) === 31) yield;
    }
  }
  const r2 = v => Math.round(v * 100) / 100;

  // ---------- 貼回 ----------
  /* 把調亮後原照（bright）的臉，照找到的縮放與位移從原圖重新取樣，用柔邊橢圓蓋到成品（out）上；
     紅、綠、藍各乘一個倍數去對成品那張臉。依序在目前的結果上合成（先貼的不會被後貼的框洗掉）；倍數的依據取自還沒貼的成品。
     臉貼著照片的邊、模型又把人往內移時，框超出原照的那一塊不貼（留模型畫的），被原照的邊切到的那一側淡出。
     box：送出的照片在原照裡的裁切框；occluded：每張臉有沒有被擋到。回傳 { image, notes }。
     notes[k]：{ pasted, why, gain, lum, rg, bg, box, fade }；fade：被原照的邊切到、淡出的那幾側（left、top、right、bottom）；
     why：not_found 沒對上、outside 臉在畫面外、no_margin 圈的臉超出原照、too_small 臉太小、color_off 顏色差太多
     opts（都不給時和版本 2 逐位元相同）：
       relight：true 或倍數上限（例如 1.6）。橢圓 0.9 倍內「模型的臉／原臉×倍數」的亮度比取對數，擬合二次曲面（只有明暗的大趨勢，
                五官的差異被平均掉；第二次去掉差太多的點），夾在上限內乘到原臉上；橢圓外的點收回橢圓邊上算。模型沒重打光時曲面接近平的。
                notes[k].relight：{ coef, min, max }（曲面在橢圓 0.9 倍內的最小、最大倍數）
       beauty：true（原照比模型平滑時自動少磨，最多 0.5）或固定的混合比例。notes[k].beauty：{ ratio（平滑度比 原照÷模型）, mix }
       skin：'orig' 回到原照的膚色、'lighter' 再淡一點（彩度上限 × 0.8）。全部貼完後一張臉一張臉做（前一張的結果是下一張的輸入）：
             原照與成品各量一次膚色（標準橢圓 0.7 倍內），彩度上限＝原照彩度 ×（成品 L＋16）÷（原照 L＋16），色相夾在原照 ±5°，
             超出的才拉回（只動 a*、b*）；成品比原照淡的不動。notes[k].skin：{ mode, orig, before, after（[L, C, h]）, cmax, hue, move } */
  function* pasteFaces(bright, out, heads1, aligns, box, occluded, opts) {
    opts = opts || {};
    const RL = opts.relight === true ? RELIGHT_MAX : (typeof opts.relight === 'number' && opts.relight > 1 ? opts.relight : 0);
    const BT = opts.beauty === true ? 'auto' : (typeof opts.beauty === 'number' && opts.beauty > 0 ? Math.min(1, opts.beauty) : 0);
    const SK = opts.skin === 'orig' || opts.skin === 'lighter' ? opts.skin : '';
    const Ww = out.w, Hh = out.h, PW = bright.w, PH = bright.h;
    const sx = Ww / (box[2] - box[0]), sy = Hh / (box[3] - box[1]);
    const od = out.d, res = new Uint8Array(od.length);
    for (let i = 0; i < od.length; i += 4) { res[i] = od[i]; res[i + 1] = od[i + 1]; res[i + 2] = od[i + 2]; res[i + 3] = 255; }
    let lin = null;                                    // 目前結果的線性光（每像素 3 個數）；貼第一張臉時才配置
    const notes = [], skinJobs = [];
    for (let n = 0; n < heads1.length; n++) {
      const hd = heads1[n], r = aligns[n];
      const note = { pasted: false, why: r && r.ok ? '' : (r && r.why) || 'not_found' };
      notes.push(note);
      if (!r || !r.ok) continue;
      const cx = hd[0], top = hd[1], chin = hd[2], h = chin - top;
      const E = occluded && occluded[n] ? ELL_OCCLUDED : ELL, ec = E[0], ex = E[1], ey = E[2];
      const s = r.s, c1x = r.c1[0], c1y = r.c1[1], c2x = r.c2[0], c2y = r.c2[1];
      const ax0 = c2x + s * (cx - 0.6 * h - c1x), ay0 = c2y + s * (top - 0.1 * h - c1y);       // image-1 → 成品
      const ax1 = c2x + s * (cx + 0.6 * h - c1x), ay1 = c2y + s * (chin + 0.25 * h - c1y);
      let X0 = Math.max(0, Math.floor(ax0)), Y0 = Math.max(0, Math.floor(ay0));
      let X1 = Math.min(Ww, Math.ceil(ax1)), Y1 = Math.min(Hh, Math.ceil(ay1));
      if (X1 - X0 < 8 || Y1 - Y0 < 8) { note.why = 'outside'; continue; }
      const ecx = c2x + s * (cx - c1x), ecy = c2y + s * (top + ec * h - c1y);
      const rxs = ex * h * s, rys = ey * h * s;
      // 原照的四個邊落在成品的哪裡（原照 → image-1 → 成品）
      const q0x = c2x + s * ((0 - box[0]) * sx - c1x), q0y = c2y + s * ((0 - box[1]) * sy - c1y);
      const q1x = c2x + s * ((PW - box[0]) * sx - c1x), q1y = c2y + s * ((PH - box[1]) * sy - c1y);
      // 圈的臉（橢圓 1 倍以內、在畫面裡的部分）要在原照裡；多留半個 image-1 的像素給四捨五入（和頁面的檢查一樣）
      const tol = 0.5 * s;
      if (Math.max(0, ecx - rxs) < q0x - tol || Math.max(0, ecy - rys) < q0y - tol || Math.min(Ww, ecx + rxs) > q1x + tol || Math.min(Hh, ecy + rys) > q1y + tol) { note.why = 'no_margin'; continue; }
      // 框收到原照裡：超出的那一塊留模型畫的，被原照的邊切到的那一側淡出
      const fade = [];
      if (Math.ceil(q0x) > X0) { X0 = Math.ceil(q0x); fade.push('left'); }
      if (Math.ceil(q0y) > Y0) { Y0 = Math.ceil(q0y); fade.push('top'); }
      if (Math.floor(q1x) < X1) { X1 = Math.floor(q1x); fade.push('right'); }
      if (Math.floor(q1y) < Y1) { Y1 = Math.floor(q1y); fade.push('bottom'); }
      if (X1 - X0 < 8 || Y1 - Y0 < 8) { note.why = 'no_margin'; continue; }
      const p0x = c1x + (X0 - c2x) / s, p0y = c1y + (Y0 - c2y) / s, p1x = c1x + (X1 - c2x) / s, p1y = c1y + (Y1 - c2y) / s;   // 成品 → image-1
      // 換算回原照時，小數的最後一位可能讓框超出原照一點點（縮放與 Pillow 都會丟錯）：夾在原照裡
      const src = [Math.max(0, box[0] + p0x / sx), Math.max(0, box[1] + p0y / sy), Math.min(PW, box[0] + p1x / sx), Math.min(PH, box[1] + p1y / sy)];
      const bw = X1 - X0, bh = Y1 - Y0;
      const P0 = (yield* resample(bright, 4, bw, bh, src, null)).d;
      const FW = EDGE_FADE * h * s, eL = fade.indexOf('left') >= 0, eT = fade.indexOf('top') >= 0, eR = fade.indexOf('right') >= 0, eB = fade.indexOf('bottom') >= 0;
      const m = new Float64Array(bw * bh), inner = new Uint8Array(bw * bh);
      let count = 0;
      const mo = [0, 0, 0], mp = [0, 0, 0];
      for (let y = 0, q = 0; y < bh; y++) {
        const yc = Y0 + y + 0.5, vy = (yc - ecy) / rys, vy2 = vy * vy;
        for (let x = 0; x < bw; x++, q++) {
          const xc = X0 + x + 0.5, vx = (xc - ecx) / rxs;
          const rr = Math.sqrt(vx * vx + vy2);
          let w = 1;                                   // 離原照的邊不到一個淡出寬度：越靠邊貼得越淡
          if (eL) w *= Math.min(1, Math.max(0, (xc - q0x) / FW));
          if (eT) w *= Math.min(1, Math.max(0, (yc - q0y) / FW));
          if (eR) w *= Math.min(1, Math.max(0, (q1x - xc) / FW));
          if (eB) w *= Math.min(1, Math.max(0, (q1y - yc) / FW));
          m[q] = rr > 1.3 ? 0.0 : w * (1 / (1 + Math.exp((rr - 0.97) / 0.035)));
          if (rr <= 0.7) {
            inner[q] = 1; count++;
            const o = ((Y0 + y) * Ww + X0 + x) * 4, pp = q * 4;
            mo[0] += LIN[od[o]]; mo[1] += LIN[od[o + 1]]; mo[2] += LIN[od[o + 2]];
            mp[0] += LIN[P0[pp]]; mp[1] += LIN[P0[pp + 1]]; mp[2] += LIN[P0[pp + 2]];
          }
        }
      }
      if (count < 16) { note.why = 'too_small'; continue; }
      let P = P0;
      if (BT) {
        // 平滑度比：只貼回時臉中央（0.7 倍內）的平滑度 ÷ 模型畫的；原照的臉本來就比模型畫的平滑就少磨
        const g0 = [mo[0] / Math.max(mp[0], 1e-6), mo[1] / Math.max(mp[1], 1e-6), mo[2] / Math.max(mp[2], 1e-6)];
        const Yp = new Float64Array(bw * bh), Yo = new Float64Array(bw * bh);
        for (let q = 0; q < bw * bh; q++) {
          const pp = q * 4, o = ((Y0 + Math.floor(q / bw)) * Ww + X0 + q % bw) * 4;
          Yp[q] = 0.2126 * (toSrgb8(LIN[P0[pp]] * g0[0]) / 255) + 0.7152 * (toSrgb8(LIN[P0[pp + 1]] * g0[1]) / 255) + 0.0722 * (toSrgb8(LIN[P0[pp + 2]] * g0[2]) / 255);
          Yo[q] = 0.2126 * (od[o] / 255) + 0.7152 * (od[o + 1] / 255) + 0.0722 * (od[o + 2] / 255);
        }
        const hm = hfOf(Yo, bw, bh, inner), ratio = hm > 0 ? hfOf(Yp, bw, bh, inner) / hm : 1;
        const mix = BT === 'auto' ? BEAUTY_MIX * Math.min(1, Math.max(0, (ratio - BEAUTY_NONE) / (BEAUTY_FULL - BEAUTY_NONE))) : BT;
        note.beauty = { ratio: r2(ratio), mix: r2(mix) };
        if (mix > 0) {
          P = beautify(P0, bw, bh, Math.max(1, Math.round(BEAUTY_R * h * s)), BEAUTY_EPS, mix);
          mp[0] = mp[1] = mp[2] = 0;
          for (let q = 0; q < bw * bh; q++) if (inner[q]) { const pp = q * 4; mp[0] += LIN[P[pp]]; mp[1] += LIN[P[pp + 1]]; mp[2] += LIN[P[pp + 2]]; }
        }
        yield;
      }
      for (let c = 0; c < 3; c++) { mo[c] /= count; mp[c] /= count; }
      const gain = [mo[0] / Math.max(mp[0], 1e-6), mo[1] / Math.max(mp[1], 1e-6), mo[2] / Math.max(mp[2], 1e-6)];
      const lum = (mo[0] * YW[0] + mo[1] * YW[1] + mo[2] * YW[2]) / Math.max(mp[0] * YW[0] + mp[1] * YW[1] + mp[2] * YW[2], 1e-6);
      const rg = gain[0] / gain[1], bg = gain[2] / gain[1];
      note.gain = gain; note.lum = lum; note.rg = rg; note.bg = bg; note.box = [X0, Y0, X1, Y1]; note.fade = fade;
      if (!(0.5 <= lum && lum <= 2.0 && 0.6 <= rg && rg <= 1.7 && 0.6 <= bg && bg <= 1.7)) { note.why = 'color_off'; continue; }
      let rq = null;
      if (RL) {
        // 打光：擬合用的樣本是橢圓 0.9 倍內的像素
        const rs = [];
        for (let y = 0, q = 0; y < bh; y++) {
          const vy = (Y0 + y + 0.5 - ecy) / rys;
          for (let x = 0; x < bw; x++, q++) {
            const vx = (X0 + x + 0.5 - ecx) / rxs;
            if (Math.sqrt(vx * vx + vy * vy) > 0.9) continue;
            const o2 = ((Y0 + y) * Ww + X0 + x) * 4, p2 = q * 4;
            const yo = LIN[od[o2]] * YW[0] + LIN[od[o2 + 1]] * YW[1] + LIN[od[o2 + 2]] * YW[2];
            const yp = LIN[P[p2]] * gain[0] * YW[0] + LIN[P[p2 + 1]] * gain[1] * YW[1] + LIN[P[p2 + 2]] * gain[2] * YW[2];
            rs.push({ u: vx, v: vy, t: Math.log((yo + 0.004) / (yp + 0.004)) });
          }
        }
        let a = fitQuad(rs, null);
        if (a) { const a2 = fitQuad(rs, sm => Math.abs(sm.t - quadAt(a, sm.u, sm.v)) > 0.35); if (a2) a = a2; }   // 第二次去掉差太多的點（五官、頭髮）
        if (a) {
          rq = a;
          const Lc = Math.log(RL);
          let lo = 9, hi = -9;
          for (const sm of rs) { const f = Math.min(Lc, Math.max(-Lc, quadAt(a, sm.u, sm.v))); lo = Math.min(lo, f); hi = Math.max(hi, f); }
          note.relight = { coef: a.map(v => Math.round(v * 1000) / 1000), min: Math.round(Math.exp(lo) * 1000) / 1000, max: Math.round(Math.exp(hi) * 1000) / 1000 };
        }
        yield;
      }
      if (!lin) {
        lin = new Float64Array(Ww * Hh * 3);
        for (let i = 0, q = 0; i < od.length; i += 4, q += 3) { lin[q] = LIN[od[i]]; lin[q + 1] = LIN[od[i + 1]]; lin[q + 2] = LIN[od[i + 2]]; }
        yield;
      }
      const Lc = rq ? Math.log(RL) : 0;
      for (let y = 0, q = 0; y < bh; y++) {
        for (let x = 0; x < bw; x++, q++) {
          const mm = m[q];
          if (mm === 0.0) continue;                    // 橢圓 1.3 倍以外：不動
          const o = (Y0 + y) * Ww + X0 + x, l = o * 3, pp = q * 4, d = o * 4;
          if (rq) {                                    // 打光：橢圓外的點收回橢圓邊上算，曲面不外插
            let u = (X0 + x + 0.5 - ecx) / rxs, v = (Y0 + y + 0.5 - ecy) / rys;
            const rr2 = Math.sqrt(u * u + v * v);
            if (rr2 > 1) { u /= rr2; v /= rr2; }
            const S = Math.exp(Math.min(Lc, Math.max(-Lc, quadAt(rq, u, v))));
            for (let c = 0; c < 3; c++) {
              const v2 = mm * (LIN[P[pp + c]] * gain[c] * S) + (1 - mm) * lin[l + c];
              lin[l + c] = v2;
              res[d + c] = toSrgb8(v2);
            }
          } else {
            for (let c = 0; c < 3; c++) {
              const v = mm * (LIN[P[pp + c]] * gain[c]) + (1 - mm) * lin[l + c];
              lin[l + c] = v;
              res[d + c] = toSrgb8(v);
            }
          }
        }
      }
      note.pasted = true; note.why = '';
      // 膚色校正用標準橢圓（中心在頭頂下 0.6 個頭高、半徑 0.32／0.42 個頭高），和實驗的量法相同
      if (SK) skinJobs.push({ n: n, P0: P0, X0: X0, Y0: Y0, bw: bw, bh: bh, cx: ecx, cy: c2y + s * (top + ELL[0] * h - c1y), rx: ELL[1] * h * s, ry: ELL[2] * h * s });
      yield;
    }
    for (const j of skinJobs) {
      const note = notes[j.n], o = skinOf(j.P0, j.bw, j.bh, j.X0, j.Y0, j.cx, j.cy, j.rx, j.ry), m0 = skinOf(res, Ww, Hh, 0, 0, j.cx, j.cy, j.rx, j.ry);
      if (!o || !m0) { note.skin = { mode: SK, why: 'few_pixels' }; continue; }
      const cmax = o.C * (m0.L + 16) / (o.L + 16) * (SK === 'lighter' ? SKIN_LIGHTER : 1);
      const ct = Math.min(Math.max(m0.C, 0), cmax), ht = Math.min(Math.max(m0.h, o.h - SKIN_HUE), o.h + SKIN_HUE) * Math.PI / 180;
      const da = ct * Math.cos(ht) - m0.a, db = ct * Math.sin(ht) - m0.b;
      if (Math.abs(da) + Math.abs(db) > 1e-9) yield* skinMove(res, Ww, Hh, j.cx, j.cy, j.rx, j.ry, m0.a, m0.b, da, db);
      const m1 = skinOf(res, Ww, Hh, 0, 0, j.cx, j.cy, j.rx, j.ry);
      note.skin = { mode: SK, orig: [r2(o.L), r2(o.C), r2(o.h)], before: [r2(m0.L), r2(m0.C), r2(m0.h)], after: m1 ? [r2(m1.L), r2(m1.C), r2(m1.h)] : null,
        cmax: r2(cmax), hue: [r2(o.h - SKIN_HUE), r2(o.h + SKIN_HUE)], move: [r2(da), r2(db)] };
      yield;
    }
    return { image: { w: Ww, h: Hh, d: res }, notes: notes };
  }

  // ---------- 給檢查員看的圖 ----------
  // image-1 的一顆頭在成品裡的位置：找到了就照找到的位移與縮放換算，找不到就當成沒動
  function headInResult(head1, r) {
    if (!r || !r.ok) return [Number(head1[0]), Number(head1[1]), Number(head1[2])];
    const s = r.s;
    return [r.c2[0] + s * (head1[0] - r.c1[0]), r.c2[1] + s * (head1[1] - r.c1[1]), r.c2[1] + s * (head1[2] - r.c1[1])];
  }

  /* 檢查員要看的圖（像素；轉成 JPEG 由頁面做）：sent 送出的照片、result 成品、closeup:k 原照的特寫、
     face:k 成品裡那顆頭（取景和特寫相同：頭頂上 0.35、邊長 1.95 個頭高，超出就往內推；512 見方）。 */
  function* views(image1, result, closeups, heads1, aligns) {
    const heads2 = heads1.map((hd, i) => headInResult(hd, aligns ? aligns[i] : null));
    const imgs = { sent: image1, result: result };
    (closeups || []).forEach((c, k) => { imgs['closeup:' + (k + 1)] = c; });
    for (let k = 0; k < heads2.length; k++) {
      imgs['face:' + (k + 1)] = yield* resample(result, 4, FACE_VIEW, FACE_VIEW, closeupBox(heads2[k], result.w, result.h), null);
      yield;
    }
    return { imgs: imgs, headsResult: heads2 };
  }

  return {
    VERSION: VERSION,
    TARGET: TARGET, GAIN_MIN: GAIN_MIN, GAIN_MAX: GAIN_MAX, SAME_GAIN_RATIO: SAME_GAIN_RATIO, SHOULDER: SHOULDER,
    ELL: ELL, ELL_OCCLUDED: ELL_OCCLUDED, EDGE_FADE: EDGE_FADE, NCC_FLOOR: NCC_FLOOR, MARGIN_MIN: MARGIN_MIN, FACE_VIEW: FACE_VIEW, MIN_HEAD: MIN_HEAD,
    run: run, runAsync: runAsync, pause: pause,
    LIN: LIN, toSrgb8: toSrgb8, shoulder: shoulder, gray8: gray8, boxdown: boxdown, rnd: rnd, mulDiv: mulDiv,
    resize: resize, resizeGray: resizeGray,
    headOf: headOf, faceLevel: faceLevel, autoGains: autoGains, gainColumns: gainColumns, brighten: brighten,
    autoCrop: autoCrop, ruleCrop: ruleCrop, sendCrop: sendCrop, closeupBox: closeupBox, toImage1: toImage1, prep: prep,
    findFaces: findFaces, pasteFaces: pasteFaces, headInResult: headInResult, views: views,
    WIDE_SCALES: WIDE_SCALES, WIDE_NCC_FLOOR: WIDE_NCC_FLOOR, WIDE_RECHECK: WIDE_RECHECK, RELIGHT_MAX: RELIGHT_MAX, BEAUTY_MIX: BEAUTY_MIX,
    SKIN_LIGHTER: SKIN_LIGHTER, SKIN_HUE: SKIN_HUE, CROP_TOP: CROP_TOP, CROP_FEET: CROP_FEET, CROP_SIDE: CROP_SIDE,
    _internal: { coeffs: coeffs, integral: integral, nccMap: nccMap, bestOf: bestOf, levelsOf: levelsOf, findFace: findFace, agree: agree, interp: interp, median: median,
      fitQuad: fitQuad, quadAt: quadAt, beautify: beautify, hfOf: hfOf, labOf: labOf, labTo8: labTo8, quantile: quantile, skinOf: skinOf, skinMove: skinMove }
  };
});
