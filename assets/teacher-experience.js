(() => {
  'use strict';
  try { localStorage.removeItem('mathlvl.teacher.profile'); } catch {}
  function init() {
    document.querySelectorAll('.teacher-picker').forEach(panel => panel.remove());
    const input = document.getElementById('chat-input');
    if (input) { input.setAttribute('aria-label', 'EDITH uchun savolingiz'); input.placeholder = 'Qaysi mavzuni tushunmayapsiz? Shu yerdan boshlaymiz…'; }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true }); else init();
})();
