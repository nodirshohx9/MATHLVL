/* MATHLVL redesign 2026-12 — Profil, Plus va sovg'a oynalari (xulq qatlami).
   Asosiy mantiq assets/app/main.js da; bu yerda faqat yangi markup uchun yordamchilar. */
(function(){
  'use strict';
  const $ = id => document.getElementById(id);
  const html = document.documentElement;

  // ---- Profil: "Kutubxona" havolasi ----
  $('profile-books-all')?.addEventListener('click', ()=>{
    if(typeof activateTab === 'function') activateTab('books');
  });

  // ---- Profil: sovg'a kodi formasi (mavjud faollashtirish oqimiga ulanadi) ----
  const giftForm = $('profile-gift-form');
  const giftInput = $('profile-gift-input');
  const giftStatus = $('profile-gift-status');
  giftInput?.addEventListener('input', ()=>{
    const pos = giftInput.selectionStart;
    giftInput.value = giftInput.value.toUpperCase().replace(/\s+/g, '');
    try{ giftInput.setSelectionRange(pos, pos); }catch(e){}
    if(giftStatus){ giftStatus.textContent = ''; giftStatus.classList.remove('err'); }
  });
  giftForm?.addEventListener('submit', event=>{
    event.preventDefault();
    const code = (giftInput?.value || '').trim();
    if(!code){
      if(giftStatus){ giftStatus.textContent = 'Kodni kiriting.'; giftStatus.classList.add('err'); }
      giftInput?.focus();
      return;
    }
    const manual = $('manual-redeem-input');
    if(manual) manual.value = code;
    if(typeof openRedeemScreen === 'function') openRedeemScreen();
    if(typeof redeemGift === 'function') redeemGift(code);
    if(giftInput) giftInput.value = '';
  });

  // ---- Hisob qatorlari ----
  const themeNote = $('profile-theme-note');
  function syncThemeNote(){
    if(themeNote) themeNote.textContent = html.getAttribute('data-theme') === 'light' ? 'Yoqilgan' : 'O‘chiq';
  }
  syncThemeNote();
  new MutationObserver(syncThemeNote).observe(html, { attributes:true, attributeFilter:['data-theme'] });
  $('profile-theme-row')?.addEventListener('click', ()=> $('sidebar-theme-toggle')?.click());
  $('profile-help-row')?.addEventListener('click', ()=>{
    if(typeof window.openNovaHelp === 'function') window.openNovaHelp();
  });

  // ---- Plus oynasi: yopish ----
  const planOverlay = $('plan-select-overlay');
  const redeemOverlay = $('redeem-screen-overlay');
  document.querySelectorAll('[data-ac-close-plan]').forEach(btn=>{
    btn.addEventListener('click', ()=> planOverlay?.classList.remove('open'));
  });
  document.addEventListener('keydown', event=>{
    if(event.key !== 'Escape') return;
    // Ochiq <dialog> (tabrik oynasi) o'zi yopiladi — unga tegmaymiz.
    if(document.querySelector('dialog[open]')) return;
    if(redeemOverlay?.classList.contains('open')){ $('redeem-screen-back')?.click(); return; }
    if(planOverlay?.classList.contains('open')) planOverlay.classList.remove('open');
  });

  // ---- To'lov cheki: drop-zona ----
  const fileInput = $('payment-screenshot-input');
  const drop = $('payment-drop');
  const fileName = $('payment-file-name');
  const fileTitle = $('payment-file-title');
  const defaultName = fileName ? fileName.textContent : '';
  const defaultTitle = fileTitle ? fileTitle.textContent : '';
  function fmtSize(bytes){
    if(!bytes) return '';
    return bytes < 1048576 ? Math.max(1, Math.round(bytes / 1024)) + ' KB' : (bytes / 1048576).toFixed(1) + ' MB';
  }
  function showFile(){
    const file = fileInput?.files && fileInput.files[0];
    drop?.classList.toggle('has-file', !!file);
    if(fileTitle) fileTitle.textContent = file ? 'Chek tanlandi' : defaultTitle;
    if(fileName) fileName.textContent = file ? [file.name, fmtSize(file.size)].filter(Boolean).join(' · ') : defaultName;
  }
  fileInput?.addEventListener('change', showFile);
  if(drop && fileInput){
    ['dragenter', 'dragover'].forEach(name=> drop.addEventListener(name, e=>{ e.preventDefault(); drop.classList.add('is-over'); }));
    ['dragleave', 'dragend'].forEach(name=> drop.addEventListener(name, ()=> drop.classList.remove('is-over')));
    drop.addEventListener('drop', e=>{
      e.preventDefault();
      drop.classList.remove('is-over');
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if(!file || !/^image\//.test(file.type)) return;
      try{
        const transfer = new DataTransfer();
        transfer.items.add(file);
        fileInput.files = transfer.files;
        showFile();
      }catch(err){ /* eski brauzer: oddiy tanlash ishlaydi */ }
    });
  }
})();
