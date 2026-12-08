/* MATHLVL landing — public front page for signed-out visitors.
   Visibility is decided before first paint by the inline script in <head>
   (html.ml-landing-on). This file wires the page to the real app:
   tabs, solver, photo upload, Google sign-in gate and PWA install. */
(() => {
  const root = document.getElementById('ml-landing');
  if (!root) return;

  const doc = document.documentElement;
  const $ = id => document.getElementById(id);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const KEY_SIGNED_IN = 'mathlvl_signed_in';
  const KEY_PROBLEM = 'mathlvl_pending_problem';
  const forced = doc.dataset.ml === 'force';   // ?landing — preview even when signed in

  const store = {
    get: (s, k) => { try { return s.getItem(k); } catch { return null; } },
    set: (s, k, v) => { try { v == null ? s.removeItem(k) : s.setItem(k, v); } catch { /* private mode */ } }
  };
  const isOn = () => doc.classList.contains('ml-landing-on');
  let signedIn = false;
  let navId = 0; // newest transition wins (e.g. Back pressed mid-curtain)

  /* ------------------------------------------------------------ enter / leave */
  function curtain(swap) {
    let el = $('ml-curtain');
    if (!el) { el = document.createElement('div'); el.id = 'ml-curtain'; el.setAttribute('aria-hidden', 'true'); document.body.appendChild(el); }
    const ease = 'cubic-bezier(.65,0,.15,1)';
    el.animate([{ transform: 'scaleX(0)', transformOrigin: 'left' }, { transform: 'scaleX(1)', transformOrigin: 'left' }], { duration: 420, easing: ease, fill: 'forwards' })
      .finished.then(() => {
        swap();
        return el.animate([{ transform: 'scaleX(1)', transformOrigin: 'right' }, { transform: 'scaleX(0)', transformOrigin: 'right' }], { duration: 480, delay: 60, easing: ease, fill: 'forwards' }).finished;
      })
      .catch(swap);
  }

  function openTab(tab) {
    if (typeof window.activateTab === 'function') window.activateTab(tab);
  }

  function leave(tab = 'home', { instant = false, then } = {}) {
    const id = ++navId;
    const swap = () => {
      if (id !== navId) return;
      doc.classList.remove('ml-landing-on');
      motion.stop();
      window.scrollTo(0, 0);
      openTab(tab);
      if (then) then();
    };
    if (!isOn()) { swap(); return; }
    history.pushState({ mlApp: 1 }, '');
    instant || reduce ? swap() : curtain(swap);
  }

  function show() {
    navId++;
    doc.classList.add('ml-landing-on');
    window.scrollTo(0, 0);
    motion.start();
  }

  /* Back from the app returns to the landing once signed out. */
  addEventListener('popstate', event => {
    if (event.state && event.state.mlApp) { navId++; if (isOn()) { doc.classList.remove('ml-landing-on'); motion.stop(); } return; }
    if (!signedIn && !isOn()) show();
  });

  /* ------------------------------------------------------------ auth */
  function onAuth(data) {
    signedIn = !!(data && data.loggedIn && !data.isGuest);
    store.set(localStorage, KEY_SIGNED_IN, signedIn ? '1' : null);
    if (forced) return;
    if (signedIn && isOn()) { doc.classList.remove('ml-landing-on'); motion.stop(); }
    // No guest mode: a stale "signed in" hint or a sign-out brings the landing back.
    if (!signedIn && !isOn()) show();
  }
  addEventListener('mathlvl:authchange', event => onAuth(event.detail));

  /* ------------------------------------------------------------ actions */
  /* Signed-out visitors stay on the landing: every feature button opens the sign-in sheet over it,
     and part-05 opens the requested tab after sign-in. */
  const GATE = { teacher: 'teacher', mocktest: 'mock', books: 'book', sat: 'generic', learning: 'generic' };
  function gate(feature, tab) {
    if (typeof window.requireMathlvlAuth === 'function') return window.requireMathlvlAuth(feature, tab) === true;
    $('mathlvl-login-open')?.click();
    return false;
  }

  function solve(text) {
    if (!signedIn) {
      store.set(sessionStorage, KEY_PROBLEM, text); // survives the Google sign-in round trip
      gate('solve', 'home');
      return;
    }
    leave('home', {
      then() {
        const field = $('solve-text');
        if (!field) return;
        field.value = text;
        field.dispatchEvent(new Event('input', { bubbles: true }));
        $('solve-btn')?.click();
      }
    });
  }

  function photo() {
    if (!signedIn) { gate('solve', 'home'); return; }
    // The file picker needs the click's user activation: no curtain delay.
    leave('home', { instant: true, then: () => $('solve-file')?.click() });
  }

  function account(mode) {
    if (typeof window.openMathlvlAuth === 'function') window.openMathlvlAuth(mode, 'generic', 'home');
    else $('mathlvl-login-open')?.click();
  }

  const platform = (() => {
    const ua = navigator.userAgent;
    if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
    if (/Android/i.test(ua)) return 'android';
    return 'desktop';
  })();

  const sheet = $('l-sheet');
  let sheetReturn = null;
  function openSheet(os) {
    sheet.querySelectorAll('[data-os]').forEach(li => li.classList.toggle('l-cur', li.dataset.os === os));
    sheetReturn = document.activeElement;
    sheet.hidden = false;
    sheet.querySelector('[data-l-close]').focus();
  }
  function closeSheet() {
    sheet.hidden = true;
    sheetReturn?.focus?.();
  }
  sheet.addEventListener('click', event => { if (event.target === sheet || event.target.closest('[data-l-close]')) closeSheet(); });
  addEventListener('keydown', event => { if (event.key === 'Escape' && !sheet.hidden) closeSheet(); });

  function install(kind) {
    const os = kind === 'auto' ? platform : kind;
    const native = $('install-android'); // install.js exposes the browser's install prompt here
    if (os !== 'ios' && native && !native.hidden) { native.click(); return; }
    openSheet(os);
  }

  root.addEventListener('click', event => {
    const el = event.target.closest('[data-l-go],[data-l-photo],[data-l-login],[data-l-signup],[data-l-install]');
    if (!el) return;
    event.preventDefault();
    if (el.hasAttribute('data-l-go')) {
      const tab = el.dataset.lGo;
      if (signedIn) leave(tab);
      else if (tab === 'home') account('register');
      else gate(GATE[tab] || 'generic', tab);
    } else if (el.hasAttribute('data-l-photo')) photo();
    else if (el.hasAttribute('data-l-login')) account('login');
    else if (el.hasAttribute('data-l-signup')) signedIn ? leave('home') : account('register');
    else install(el.dataset.lInstall);
  });

  /* "+ Masala yoz" — a real input; the typed examples are only a placeholder. */
  const form = root.querySelector('[data-l-solve]');
  const input = $('l-ask');
  const label = input.closest('label');
  const send = form.querySelector('button[type="submit"]');
  const syncInput = () => { const filled = input.value.trim().length > 0; label.classList.toggle('l-filled', filled); send.disabled = !filled; };
  input.addEventListener('input', syncInput);
  syncInput();
  form.addEventListener('submit', event => {
    event.preventDefault();
    const text = input.value.trim();
    if (text) solve(text); else input.focus();
  });

  /* Restore a problem typed before the Google sign-in redirect. */
  const pending = store.get(sessionStorage, KEY_PROBLEM);
  if (pending && !isOn()) {
    const field = $('solve-text');
    if (field && !field.value) { field.value = pending; field.dispatchEvent(new Event('input', { bubbles: true })); }
    store.set(sessionStorage, KEY_PROBLEM, null);
  }

  /* A failed Google round trip lands here with ?login_error: reopen the sheet and say so. */
  if (store.get(sessionStorage, 'mathlvl_login_error') === '1') {
    store.set(sessionStorage, 'mathlvl_login_error', null);
    addEventListener('load', () => {
      account('login');
      const status = $('mathlvl-auth-status');
      if (status) status.textContent = 'Google bilan kirib bo‘lmadi. Qayta urinib ko‘ring.';
    }, { once: true });
  }

  /* ------------------------------------------------------------ static wiring */
  const nav = $('l-nav');
  addEventListener('scroll', () => { if (isOn()) nav.classList.toggle('l-stuck', scrollY > 8); }, { passive: true });

  const cells = $('l-cells');
  const wrong = new Set([4, 11, 17, 23, 26, 30, 38, 41, 44]);
  for (let n = 0; n < 50; n++) {
    const c = document.createElement('i');
    if (n >= 45) c.className = 'l-e'; else if (wrong.has(n)) c.className = 'l-x';
    cells.appendChild(c);
  }

  const panes = [...root.querySelectorAll('.l-acc .l-pane')];
  const openPane = p => panes.forEach(x => { const on = x === p; x.classList.toggle('l-on', on); x.setAttribute('aria-expanded', on); });
  const hover = matchMedia('(hover: hover) and (min-width: 961px)');
  panes.forEach((p, i) => {
    p.addEventListener('click', event => { if (!event.target.closest('button,a')) openPane(p); });
    p.addEventListener('focus', () => openPane(p));
    p.addEventListener('mouseenter', () => { if (hover.matches) openPane(p); });
    p.addEventListener('keydown', event => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
      if (step && event.target === p) { event.preventDefault(); panes[(i + step + panes.length) % panes.length].focus(); }
    });
  });

  const revealer = new IntersectionObserver(entries => entries.forEach(e => {
    if (e.isIntersecting) { e.target.classList.add('l-in'); revealer.unobserve(e.target); }
  }), { rootMargin: '0px 0px -12% 0px' });
  root.querySelectorAll('.l-reveal').forEach(n => revealer.observe(n));

  /* ------------------------------------------------------------ motion (runs only while the landing is visible) */
  const motion = (() => {
    let running = false;

    // typed placeholder
    const typed = $('l-typed');
    const prompts = ['3x + 7 = 22', '85² ni og‘zaki hisobla', 'Diskriminant nima?', 'sin 30° + cos 60°'];
    let ti = 0, tj = 0, back = false, typeTimer = 0;
    function type() {
      if (!running) return;
      const s = prompts[ti];
      typed.textContent = s.slice(0, tj);
      let delay = back ? 28 : 70 + Math.random() * 60;
      if (!back && tj < s.length) tj++;
      else if (!back) { back = true; delay = 1800; }
      else if (tj > 0) tj--;
      else { back = false; ti = (ti + 1) % prompts.length; }
      typeTimer = setTimeout(type, delay);
    }

    // chat demo
    const items = [...$('l-chat').children];
    let k = 0, chatTimer = 0, chatVisible = false;
    function chat() {
      if (!running || !chatVisible) return;
      if (k < items.length) { items[k++].classList.add('l-in'); chatTimer = setTimeout(chat, k === 3 ? 1300 : 1000); }
      else chatTimer = setTimeout(() => { items.forEach(n => n.classList.remove('l-in')); k = 0; chatTimer = setTimeout(chat, 700); }, 4500);
    }
    new IntersectionObserver(([e]) => { chatVisible = e.isIntersecting; clearTimeout(chatTimer); chat(); }).observe($('l-chat'));

    // particle field: starfield that settles into π, √, ∑, ∞ per section
    const cv = $('l-field'), cx = cv.getContext('2d');
    let W = 0, H = 0, mobile = false, N = 0, P = [], shapes = [], cur = 0, raf = 0;
    function sample(ch) {
      const s = 400, c = document.createElement('canvas'); c.width = c.height = s;
      const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.font = `400 ${s * .86}px "Instrument Serif", Georgia, serif`;
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(ch, s / 2, s / 2 + 8);
      const d = g.getImageData(0, 0, s, s).data;
      const A = (x, y) => (x < 0 || y < 0 || x >= s || y >= s) ? 0 : d[(y * s + x) * 4 + 3];
      const pts = [];
      for (let y = 0; y < s; y += 2) for (let x = 0; x < s; x += 2) {
        if (A(x, y) < 128) continue;
        if (A(x - 3, y) < 128 || A(x + 3, y) < 128 || A(x, y - 3) < 128 || A(x, y + 3) < 128 || Math.random() < .02) pts.push([x / s - .5, y / s - .5]);
      }
      for (let i = pts.length - 1; i > 0; i--) { const r = Math.random() * (i + 1) | 0; [pts[i], pts[r]] = [pts[r], pts[i]]; }
      return pts;
    }
    function size() {
      const dpr = Math.min(devicePixelRatio || 1, 2);
      W = innerWidth; H = innerHeight; mobile = W < 961;
      cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px'; cv.style.height = H + 'px';
      cx.setTransform(dpr, 0, 0, dpr, 0, 0);
      N = mobile ? 480 : 1500;
      while (P.length < N) P.push({ x: Math.random() * W, y: Math.random() * H, vx: 0, vy: 0, s: Math.random(), t: Math.random() * 6.28 });
      P.length = N;
    }
    function target(i) {
      const pts = shapes[cur];
      if (!pts || i >= N * .82) return null;
      const p = pts[i % pts.length], sc = mobile ? Math.min(W, H) * .9 : Math.min(H * .85, 760);
      return [(mobile ? .5 : .76) * W + p[0] * sc, H * .52 + p[1] * sc];
    }
    function frame(t) {
      cx.clearRect(0, 0, W, H);
      for (let i = 0; i < N; i++) {
        const p = P[i], tg = target(i);
        if (tg) { p.vx = (p.vx + (tg[0] - p.x) * .012) * .86; p.vy = (p.vy + (tg[1] - p.y) * .012) * .86; }
        else { p.vx *= .98; p.vy = p.vy * .98 - .015 * p.s; if (p.y < -4) { p.y = H + 4; p.x = Math.random() * W; } }
        p.x += p.vx; p.y += p.vy;
        const a = (tg ? (mobile ? .35 : .6) : .28) * (.65 + .35 * Math.sin(t * .0018 + p.t));
        cx.fillStyle = i % 11 === 0 ? `rgba(245,196,81,${a})` : i % 3 === 0 ? `rgba(120,175,255,${a})` : `rgba(180,165,255,${a})`;
        const r = tg ? 1.5 : .5 + p.s * .9;
        cx.fillRect(p.x, p.y, r, r);
      }
      raf = running && !document.hidden && !reduce ? requestAnimationFrame(frame) : 0;
    }
    const glyphWatch = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) cur = +e.target.dataset.glyph; }), { threshold: .35 });
    root.querySelectorAll('[data-glyph]').forEach(s => glyphWatch.observe(s));
    addEventListener('resize', () => { if (running) size(); });
    document.addEventListener('visibilitychange', () => { if (running && !document.hidden && !raf && !reduce) raf = requestAnimationFrame(frame); });
    const fontsReady = (document.fonts ? document.fonts.ready : Promise.resolve()).then(() => { shapes = ['π', '√', '∑', '∞'].map(sample); });

    return {
      start() {
        if (running) return;
        running = true;
        if (reduce) { typed.textContent = prompts[0]; items.forEach(n => n.classList.add('l-in')); }
        else { type(); chat(); }
        size();
        fontsReady.then(() => { if (running && !raf) frame(0); });
      },
      stop() {
        running = false;
        clearTimeout(typeTimer); clearTimeout(chatTimer);
        cancelAnimationFrame(raf); raf = 0;
      }
    };
  })();

  if (isOn()) motion.start();
  if (window.MATHLVL_CURRENT_SESSION) onAuth(window.MATHLVL_CURRENT_SESSION);
})();
