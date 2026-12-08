/* Mathlvl app shell: Plus card in the sidebar and initials avatar. Visual rules live in shell.css. */
(() => {
  const card = document.getElementById('ml-plus-card');
  const more = document.getElementById('ml-plus-more');
  const planText = document.getElementById('sidebar-footer-plan');
  const avatar = document.getElementById('sidebar-footer-avatar');
  const nameEl = document.getElementById('sidebar-footer-name');

  more?.addEventListener('click', () => {
    if (window.MATHLVL_AUTH_STATE?.loggedIn) {
      document.getElementById('sidebar-plan-open')?.click();
      return;
    }
    window.requireMathlvlAuth?.('plus', 'profile');
  });

  // Plus members don't need the upsell; the footer plan label is the app's source of truth.
  function sync() {
    const plus = /plus/i.test(planText?.textContent || '');
    if (card) card.hidden = plus;
    const name = (nameEl?.textContent || '').trim();
    const signedIn = !!window.MATHLVL_AUTH_STATE?.loggedIn;
    if (avatar && !avatar.querySelector('img')) {
      const letter = signedIn && name ? name[0].toUpperCase() : '';
      if (avatar.textContent !== letter) avatar.textContent = letter;
      avatar.classList.toggle('is-guest', !letter);
    }
  }
  const observer = new MutationObserver(sync);
  [planText, nameEl, avatar].forEach(el => el && observer.observe(el, { childList: true, characterData: true, subtree: true }));
  window.addEventListener('mathlvl:authchange', () => setTimeout(sync, 0));
  sync();
})();
