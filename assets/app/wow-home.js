/* MATHLVL_WOW_HOME_V1 — jonli demo, bosh sahifa tugmalari, ilova hissi, service worker */
(() => {
  const TABS = ['home', 'learning', 'sat', 'books', 'teacher', 'mocktest', 'profile'];

  function openTab(tab) {
    if (!TABS.includes(tab)) return;
    if (typeof activateTab === 'function') activateTab(tab);
    else document.querySelector('.sidebar-nav-item[data-sidebar-tab="' + tab + '"]')?.click();
  }

  function focusSolver() {
    const field = document.getElementById('solve-text');
    if (!field) return;
    field.closest('.dash-solve-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(() => field.focus({ preventScroll: true }), 450);
  }

  document.querySelectorAll('[data-wow-target]').forEach(button => {
    button.addEventListener('click', () => openTab(button.dataset.wowTarget));
  });
  document.querySelectorAll('[data-wow-action="solve"]').forEach(button => {
    button.addEventListener('click', focusSolver);
  });

  /* ---------- Jonli demo: Ustoz AI masalani qadam-baqadam yechadi ---------- */
  const DEMOS = [
    { q: '85² = ?', steps: [
      ['1', 'Oxiri <em>5</em> bo‘lgan son: oldingi raqamni keyingisiga ko‘paytiramiz → <em>8 · 9 = 72</em>'],
      ['2', 'Oxiriga <em>25</em> ni yozamiz → <em>72 | 25</em>'],
      ['💡', 'Shu usul bilan 15², 35², 95² ni ham 2 soniyada topasiz', 'tip']
    ], a: '85² = 7225' },
    { q: 'x² − 5x + 6 = 0', steps: [
      ['1', 'Viyet teoremasi: <em>x₁ + x₂ = 5</em>, <em>x₁ · x₂ = 6</em>'],
      ['2', 'Yig‘indisi 5, ko‘paytmasi 6 → <em>2</em> va <em>3</em>'],
      ['3', 'Tekshiramiz: <em>2² − 5·2 + 6 = 0</em> ✓']
    ], a: 'x₁ = 2, x₂ = 3' },
    { q: 'log₂32 + √49 = ?', steps: [
      ['1', '<em>2⁵ = 32</em>, demak <em>log₂32 = 5</em>'],
      ['2', '<em>7² = 49</em>, demak <em>√49 = 7</em>'],
      ['💡', 'Milliy sertifikatda shu turdagi savol ko‘p uchraydi', 'tip']
    ], a: '5 + 7 = 12' },
    { q: '3x + 7 = 22', steps: [
      ['1', '7 ni o‘ng tomonga o‘tkazamiz: <em>3x = 22 − 7 = 15</em>'],
      ['2', 'Ikkala tomonni 3 ga bo‘lamiz: <em>x = 15 : 3</em>'],
      ['💡', 'Xato ko‘p uchraydi: ishorani almashtirishni unutmang', 'tip']
    ], a: 'x = 5' }
  ];

  const q = document.getElementById('wow-q');
  const stepsBox = document.getElementById('wow-steps');
  const answer = document.getElementById('wow-answer');
  const state = document.getElementById('wow-demo-state');
  const home = document.getElementById('panel-home');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let index = 0;
  let timer = 0;

  const wait = ms => new Promise(resolve => { timer = setTimeout(resolve, ms); });
  const visible = () => !document.hidden && home?.classList.contains('active');

  function stepNode([badge, html, kind]) {
    const node = document.createElement('div');
    node.className = 'wow-step' + (kind === 'tip' ? ' wow-tip' : '');
    const mark = document.createElement('i');
    mark.textContent = badge;
    const text = document.createElement('span');
    text.innerHTML = html; // faqat yuqoridagi statik matn
    node.append(mark, text);
    return node;
  }

  function typing() {
    const node = document.createElement('div');
    node.className = 'wow-typing';
    node.innerHTML = '<span></span><span></span><span></span>';
    return node;
  }

  function renderStatic(demo) {
    q.textContent = demo.q;
    stepsBox.replaceChildren(...demo.steps.map(stepNode));
    answer.textContent = '✓ ' + demo.a;
    answer.classList.add('show');
    if (state) state.textContent = 'yechildi';
  }

  async function play() {
    if (!q || !stepsBox || !answer) return;
    if (reduceMotion) { renderStatic(DEMOS[0]); return; }
    for (;;) {
      while (!visible()) await wait(800);
      const demo = DEMOS[index % DEMOS.length];
      index += 1;
      stepsBox.replaceChildren();
      answer.classList.remove('show');
      q.style.animation = 'none'; void q.offsetWidth; q.style.animation = '';
      q.textContent = demo.q;
      if (state) state.textContent = 'yechyapti…';
      await wait(700);
      for (const step of demo.steps) {
        const dots = typing();
        stepsBox.append(dots);
        await wait(850);
        dots.replaceWith(stepNode(step));
        await wait(650);
      }
      answer.textContent = '✓ ' + demo.a;
      answer.classList.add('show');
      if (state) state.textContent = 'yechildi · tushunarlimi?';
      await wait(3200);
    }
  }
  play();

  /* ---------- Sahifalar o'rtasida ilova kabi silliq o'tish ---------- */
  const observer = new MutationObserver(records => {
    for (const record of records) {
      const panel = record.target;
      if (panel.classList.contains('active') && !String(record.oldValue).split(' ').includes('active')) {
        panel.classList.remove('wow-enter'); void panel.offsetWidth; panel.classList.add('wow-enter');
      }
    }
  });
  document.querySelectorAll('.panel').forEach(panel => observer.observe(panel, { attributes: true, attributeFilter: ['class'], attributeOldValue: true }));

  /* ---------- Bosh ekran yorliqlari: /?tab=teacher ---------- */
  const tab = new URLSearchParams(location.search).get('tab');
  if (tab && TABS.includes(tab) && tab !== 'home') {
    openTab(tab);
    history.replaceState({}, '', location.pathname);
  }

  /* ---------- Service worker (offline va tez ochilish) ---------- */
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}); });
  }
})();
