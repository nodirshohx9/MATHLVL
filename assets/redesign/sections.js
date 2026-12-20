/* MATHLVL redesign 2026-12: Kitoblar, SAT Math, Mock test bo'limlari */
(function(){
  'use strict';

  // Mock test: ishlash oynasida sarlavha va faktlar yashiriladi, ro'yxatda ko'rinadi.
  // Rejim #mocktest-list ichidagi tarkibga qarab o'zi belgilanadi (main.js ga bog'liq emas).
  var panel = document.getElementById('panel-mocktest');
  var list = document.getElementById('mocktest-list');
  if(panel && list){
    var sync = function(){
      var mode = list.querySelector('.rd-run') ? 'run' : 'list';
      if(panel.getAttribute('data-rd-mode') !== mode) panel.setAttribute('data-rd-mode', mode);
    };
    new MutationObserver(sync).observe(list, {childList:true});
    sync();
  }

  // Kutubxona: qidiruv maydonida Escape bosilsa tozalansin.
  var search = document.getElementById('book-search');
  if(search){
    search.addEventListener('keydown', function(e){
      if(e.key === 'Escape' && search.value){
        search.value = '';
        search.dispatchEvent(new Event('input', {bubbles:true}));
      }
    });
  }
})();
