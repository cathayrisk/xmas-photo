// 聖誕村攝影師：電腦這一端的「用手機傳照片」與「成品傳回手機」。
// 傳照片（start）：開時段 → 中繼回手機頁的網址與 QR code 的格子 → 頁面畫出 QR code → 每 2 秒問一次 → 照片到了就拿下來。
// 成品傳回手機（give，12/12 加）：照片是手機傳的，先交給原本那支手機；交不了（它拿過了、已經交過、超過時間）或照片不是手機傳的，
// 就開一個新的 QR code 讓手機掃。交出去之後每 2 秒問一次，手機拿走就停。
// 合照（版本 4，12/15）：照片是幾支手機各傳一張的，成品每一支各交一次（give 加 only）：交不了那一支就算了，不替它另開 QR code。
// 只用 photo-drop 的網址與通行碼（頁面從金鑰檔讀來交給這裡）；這個檔不碰 OpenAI、Anthropic 的金鑰，也不存任何東西。
// QR code 由中繼算好（Supabase 上的 qrcode-generator），這裡只檢查格子、畫出來，不用另外放畫 QR code 的程式。
// 一般腳本：瀏覽器裡是 window.PhotoDrop，Node 裡是 module.exports（tools/test-photo-drop.mjs 用）。
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PhotoDrop = api;
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const VERSION = '4';
  const TEXT = {
    net: '連不到傳照片的服務，再按一次',
    pass: '傳照片的通行碼不對，請找工作人員',
    config: '傳照片還沒設定好，請找工作人員',
    expired: '這個 QR code 過期了，再按一次',
    other: '傳照片出了問題，再按一次',
    old: '傳到手機還沒設定好，請找工作人員',   // 中繼還是 12/12 以前的版本（不認得 give、out）
    gone: '這支手機收不到了，改用 QR code',     // only：那支手機拿過了、已經交過，或時段開太久
  };
  const ID_RE = /^[0-9a-z]{6,12}-[A-Za-z0-9_-]{16}$/;

  // QR code 的格子：一列一個字串，'1' 黑、'0' 白；邊長 21～177 格、每大一號多 4 格（QR code 版本 1～40）
  function qrOk(rows) {
    if (!Array.isArray(rows)) return false;
    const n = rows.length;
    if (n < 21 || n > 177 || (n - 17) % 4 !== 0) return false;
    return rows.every(r => typeof r === 'string' && r.length === n && /^[01]+$/.test(r));
  }

  // 把 QR code 畫在 canvas 上：四周留 4 格白、每格是整數個螢幕像素（手機比較好認），黑白固定、不跟網頁配色。
  // size 是想要的邊長（CSS 像素），實際會小一點點；回傳實際邊長（CSS 像素）。格子不對就不畫、回 0。
  function paint(canvas, rows, size) {
    if (!qrOk(rows)) return 0;
    const n = rows.length, all = n + 8;
    const dpr = Math.min(3, Math.max(1, (typeof devicePixelRatio === 'number' && devicePixelRatio) || 1));
    const cell = Math.max(1, Math.floor((size || 320) * dpr / all));
    const px = all * cell;
    canvas.width = px;
    canvas.height = px;
    if (canvas.style) { canvas.style.width = px / dpr + 'px'; canvas.style.height = px / dpr + 'px'; }
    const g = canvas.getContext('2d');
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, px, px);
    g.fillStyle = '#000000';
    for (let r = 0; r < n; r++) {
      const row = rows[r];
      for (let c = 0; c < n;) {
        if (row[c] !== '1') { c++; continue; }
        let e = c + 1;
        while (e < n && row[e] === '1') e++;
        g.fillRect((c + 4) * cell, (r + 4) * cell, (e - c) * cell, cell);
        c = e;
      }
    }
    return px / dpr;
  }

  // start 與 give 共用：選項、連線、出錯、每 interval 問一次 status。
  // opt 的共用欄位：endpoint（photo-drop 的網址）、pass（通行碼）、onError(種類, 給同事看的一句, HTTP 狀態碼；沒連上或還沒送出是 0)
  //      測試用：fetchImpl、interval、maxErrors、limitMs、now、setTimer、clearTimer
  // first(c)：送出第一個請求；成功就叫 c.begin(時段編號)、回 true，不成功叫 c.fail
  // step(c, s)：每次問到的狀態 s；還要等就叫 c.later()
  function run(opt, first, step) {
    const endpoint = opt.endpoint, pass = opt.pass;
    const fetchImpl = opt.fetchImpl || ((u, i) => fetch(u, i));
    const interval = opt.interval || 2000;
    const maxErrors = opt.maxErrors || 5;
    const limitMs = opt.limitMs || (10 * 60 + 30) * 1000;
    const now = opt.now || (() => Date.now());
    const setT = opt.setTimer || ((f, ms) => setTimeout(f, ms));
    const clearT = opt.clearTimer || (t => clearTimeout(t));
    let live = true, timer = null, id = null, errors = 0, t0 = now();

    const c = {
      post: (a, extra, body) => fetchImpl(endpoint + '?a=' + a, { method: 'POST', headers: Object.assign({ 'x-pass': pass }, extra), body, cache: 'no-store' }),
      fail(kind, status) {
        if (!live) return;
        live = false;
        if (timer) { clearT(timer); timer = null; }
        if (opt.onError) opt.onError(kind, TEXT[kind], status || 0);
      },
      begin(newId) { id = newId; t0 = now(); },
      later() { if (live) timer = setT(tick, interval); },
      stop() { live = false; },
      get live() { return live; },
      get id() { return id; },
    };

    async function tick() {
      timer = null;
      if (!live) return;
      if (now() - t0 > limitMs) return c.fail('expired');
      let r;
      try { r = await c.post('status', { 'x-session': id }); } catch (e) { if (!live) return; return ++errors >= maxErrors ? c.fail('net') : c.later(); }
      if (!live) return;
      if (r.status === 403) return c.fail('pass', 403);
      if (r.status !== 200) return ++errors >= maxErrors ? c.fail('other', r.status) : c.later();
      let s;
      try { s = await r.json(); } catch (e) { return c.fail('other', 200); }
      if (!live) return;
      errors = 0;
      return step(c, s || {});
    }

    (async () => {
      if (typeof endpoint !== 'string' || !/^https:\/\/[^\s?#]+$/.test(endpoint) || typeof pass !== 'string' || !pass) return c.fail('config');
      if (await first(c)) c.later();
    })();

    return {
      cancel() { live = false; if (timer) { clearT(timer); timer = null; } },
      get id() { return id; },
      get live() { return live; },
    };
  }

  // 開時段的回應（new 與 out 一樣）：檢查編號、網址與 QR code 的格子，交給頁面畫
  async function opened(c, r, onQr) {
    let b;
    try { b = await r.json(); } catch (e) { return c.fail('other', 200); }
    if (!c.live) return false;
    if (!b || !ID_RE.test(b.id) || typeof b.url !== 'string' || !/^https:\/\//.test(b.url)) return c.fail('other', 200);
    // 沒有格子或格子不對：中繼還是舊版（要重新貼上 index.ts 部署），算設定問題
    if (!qrOk(b.qr)) return c.fail('config', 200);
    c.begin(b.id);
    if (onQr) onQr(b.qr, b.url);
    return true;
  }

  // 等手機傳照片。opt 另外有：onQr(QR code 的格子, 手機頁網址)、onPhoto(照片 Blob)
  function start(opt) {
    return run(opt, async c => {
      let r;
      try { r = await c.post('new', {}); } catch (e) { return c.fail('net'); }
      if (!c.live) return false;
      if (r.status === 403) return c.fail('pass', 403);
      if (r.status === 500) return c.fail('config', 500);
      if (r.status !== 200) return c.fail('other', r.status);
      return opened(c, r, opt.onQr);
    }, async (c, s) => {
      if (s.expired) return c.fail('expired', 200);
      if (!s.ready) return c.later();
      let t;
      try { t = await c.post('take', { 'x-session': c.id }); } catch (e) { return c.fail('net'); }
      if (!c.live) return;
      if (t.status !== 200 || !/^image\/jpeg/.test(t.headers.get('content-type') || '')) return c.fail('other', t.status);
      let blob;
      try { blob = await t.blob(); } catch (e) { return c.fail('net'); }
      if (!c.live) return;
      if (blob.size < 1024) return c.fail('other', 200);
      c.stop();
      if (opt.onPhoto) opt.onPhoto(blob);
    });
  }

  // 交成品被擋：通行碼不對、中繼舊版（不認得 give、out）、設定沒好、其他
  function refused(c, status) {
    if (status === 403) return c.fail('pass', 403);
    if (status === 404) return c.fail('old', 404);
    if (status === 500) return c.fail('config', 500);
    return c.fail('other', status);
  }

  // 成品傳回手機。opt 另外有：blob（成品，JPEG）、id（照片是手機傳的就給那個時段的編號，不是就不給）、
  //   onSent()（交給原本那支手機了，等它來拿）、onQr(格子, 網址)（改用新的 QR code）、onGot()（手機拿走了）、
  //   only（true：只交給 id 那支手機，交不了就回 onError('gone')，不開新的 QR code；合照一次交給幾支手機時用）
  function give(opt) {
    const blob = opt.blob, only = opt.only === true;
    return run(opt, async c => {
      if (!blob || typeof blob.size !== 'number' || blob.size < 1024) return c.fail('other');
      let r;
      if (typeof opt.id === 'string' && ID_RE.test(opt.id)) {
        try { r = await c.post('give', { 'x-session': opt.id }, blob); } catch (e) { return c.fail('net'); }
        if (!c.live) return false;
        if (r.status === 200) { c.begin(opt.id); if (opt.onSent) opt.onSent(); return true; }
        // 409：那支手機拿過了或已經交過；410：時段開太久。都改用新的 QR code（only：不開，算這一支交不了）
        if (r.status !== 409 && r.status !== 410) return refused(c, r.status);
        if (only) return c.fail('gone', r.status);
      } else if (only) return c.fail('gone');
      try { r = await c.post('out', {}, blob); } catch (e) { return c.fail('net'); }
      if (!c.live) return false;
      if (r.status !== 200) return refused(c, r.status);
      return opened(c, r, opt.onQr);
    }, (c, s) => {
      if (s.got) { c.stop(); if (opt.onGot) opt.onGot(); return; }
      if (!s.out) return c.fail('expired', 200);   // 成品不在雲端了（清掉了）
      c.later();
    });
  }

  return { VERSION, TEXT, qrOk, paint, start, give };
}));
