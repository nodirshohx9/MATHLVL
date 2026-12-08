(() => {
  const authState={ready:false,loggedIn:false,user:null};
  const pendingKey='mathlvl_pending_auth_tab';
  let pendingTab='home';
  const gate=document.getElementById('mathlvl-auth-gate');
  const loginOpen=document.getElementById('mathlvl-login-open');
  const title=document.getElementById('mathlvl-auth-title');
  const copy=document.getElementById('mathlvl-auth-copy');
  const messages={
    generic:['Hisobingga kir','Progressing, suhbatlaring va natijalaring saqlanib boradi.'],
    teacher:['EDITH bilan gaplashish uchun kir','EDITH suhbatlaringni eslab qoladi va keyingi safar shu joydan davom etadi.'],
    mock:['Mock’ni boshlash uchun kir','Natijang va xatolar tahlili hisobingda saqlanadi.'],
    book:['O‘qishni boshlash uchun kir','Qaysi sahifada to‘xtaganing eslab qolinadi.'],
    solve:['Yechimni ko‘rish uchun kir','Masalang saqlab qo‘yildi — kirganingdan keyin shu yerda turadi, EDITH qadam-baqadam yechadi.'],
    plus:['Mathlvl Plus uchun hisob kerak','Obuna, xarid va sovg‘alar hisobingga bog‘lanadi.']
  };
  /* One full-screen page, five steps: login, register, verify (code after sign-up), reset, reset-confirm.
     Google, Telegram and email always show; one the server has not configured says so when used. */
  const form=document.getElementById('mathlvl-auth-form');
  const status=document.getElementById('mathlvl-auth-status');
  const submit=document.getElementById('mathlvl-auth-submit');
  let mode='login',feature='generic',emailEnabled=false,tgBotId='',busy=false,pushed=false;
  const STEPS={
    login:['Kirish','Hisobingga kir — progressing shu yerda turibdi.','Kirish'],
    register:['Ro‘yxatdan o‘tish','Bir daqiqa: ism, email va parol. Yoki Google, Telegram bilan.','Ro‘yxatdan o‘tish'],
    verify:['Emailingni tasdiqla','','Tasdiqlash'],
    reset:['Parolni tiklash','Emailingni yoz — tiklash kodini yuboramiz.','Kod yuborish'],
    'reset-confirm':['Yangi parol','Emailingga kelgan kodni va yangi parolni yoz.','Parolni saqlash']
  };
  const val=name=>form?form.elements[name].value.trim():'';
  function setStatus(text,ok){if(!status)return;status.textContent=text||'';status.classList.toggle('ok',!!ok)}
  function setMode(next){
    mode=STEPS[next]?next:'login';setStatus('');
    const [heading,lead,action]=STEPS[mode];
    const firstStep=mode==='login'||mode==='register';
    title.textContent=heading;
    copy.textContent=mode==='verify'?`Kod yuborildi: ${val('email')}. Xat kelmasa, “Spam” papkasini ham tekshiring.`
      :firstStep&&feature!=='generic'?messages[feature][1]:lead;
    if(submit)submit.textContent=action;
    gate.dataset.mode=mode;
    gate.querySelectorAll('[data-auth-part]').forEach(el=>{
      const part=el.dataset.authPart;
      el.hidden=part==='social'||part==='or'?!firstStep:false;
    });
    form?.querySelectorAll('[data-auth-show]').forEach(el=>{el.hidden=!el.dataset.authShow.split(' ').includes(mode)});
    gate.querySelectorAll('[data-auth-show-step]').forEach(el=>{el.hidden=!el.dataset.authShowStep.split(' ').includes(mode)});
    const pass=form?.elements.password;
    if(pass){pass.autocomplete=mode==='login'?'current-password':'new-password';
      const label=form.querySelector('[data-auth-pass-label]');if(label)label.textContent=mode==='reset-confirm'?'Yangi parol':'Parol';}
    gate.querySelector('.mathlvl-auth-main')?.scrollTo(0,0);
  }
  function loadTelegram(){
    if(!tgBotId||window.Telegram?.Login||document.getElementById('mathlvl-tg-widget'))return;
    const script=document.createElement('script');script.id='mathlvl-tg-widget';script.async=true;
    script.src='https://telegram.org/js/telegram-widget.js?22';document.head.appendChild(script);
  }
  function openGate(nextFeature='generic',tab='home',nextMode='login'){
    feature=nextFeature in messages?nextFeature:'generic';
    pendingTab=tab||'home';
    gate.dataset.feature=feature;
    setMode(nextMode);
    if(gate.hidden){gate.hidden=false;document.documentElement.style.overflow='hidden';
      // Browser Back closes the page instead of leaving the site.
      try{history.pushState({mlAuth:1},'');pushed=true}catch{pushed=false}}
    loadTelegram();
    setTimeout(()=>document.getElementById('mathlvl-auth-google')?.focus(),20);
  }
  function hideGate(){gate.hidden=true;document.documentElement.style.overflow=''}
  function closeGate(){if(pushed&&history.state?.mlAuth){pushed=false;history.back()}hideGate()}
  window.addEventListener('popstate',()=>{if(!gate.hidden&&!history.state?.mlAuth){pushed=false;hideGate()}});
  function telegramSignIn(){
    if(busy)return;
    if(!tgBotId){setStatus('Telegram orqali kirish hali sozlanmagan. Hozircha Google yoki email bilan davom eting.');return}
    if(!window.Telegram?.Login){loadTelegram();setStatus('Telegram yuklanmoqda… Bir soniyadan keyin yana bosing.');return}
    window.Telegram.Login.auth({bot_id:tgBotId,request_access:'write'},async user=>{
      if(!user){setStatus('Telegram oynasi yopildi. Qayta urinib ko‘ring.');return}
      busy=true;setStatus('');
      try{
        const res=await fetch('/api/auth',{method:'POST',credentials:'include',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'telegram',user})});
        const data=await res.json().catch(()=>({}));
        if(!res.ok||!data.ok){setStatus(data.message||'Telegram orqali kirib bo‘lmadi.');return}
        rememberPendingTab();window.location.assign('/?logged_in=1');
      }catch{setStatus('Internet aloqasini tekshirib, qayta urinib ko‘ring.')}
      finally{busy=false}
    });
  }
  document.getElementById('mathlvl-auth-telegram')?.addEventListener('click',telegramSignIn);
  async function emailSubmit(event){
    event.preventDefault();
    if(busy)return;
    const action={login:'login',register:'register',verify:'verify',reset:'reset-request','reset-confirm':'reset-confirm'}[mode];
    const body={action,email:val('email'),password:form.elements.password.value,name:val('name'),code:val('code')};
    if(mode==='register'&&!body.name){setStatus('Ismingizni yozing.');form.elements.name.focus();return}
    if(!/^\S+@\S+\.\S+$/.test(body.email)){setStatus('Email manzilni to‘g‘ri yozing.');form.elements.email.focus();return}
    if((mode==='register'||mode==='reset-confirm')&&body.password.length<8){setStatus('Parol kamida 8 belgidan iborat bo‘lsin.');form.elements.password.focus();return}
    if(mode==='login'&&!body.password){setStatus('Parolni yozing.');form.elements.password.focus();return}
    if((mode==='verify'||mode==='reset-confirm')&&!/^\d{6}$/.test(body.code)){setStatus('Emailga kelgan 6 xonali kodni yozing.');form.elements.code.focus();return}
    busy=true;submit.disabled=true;setStatus('');
    try{
      const res=await fetch('/api/auth',{method:'POST',credentials:'include',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      const data=await res.json().catch(()=>({}));
      if(!res.ok||!data.ok){setStatus(data.message||'Xatolik yuz berdi. Qayta urinib ko‘ring.');return}
      if(data.step==='verify'){form.elements.code.value='';setMode('verify');form.elements.code.focus();return}
      if(data.step==='reset'){form.elements.code.value='';form.elements.password.value='';setMode('reset-confirm');setStatus('Agar bu email bilan hisob bo‘lsa, kod yuborildi.',true);form.elements.code.focus();return}
      rememberPendingTab();window.location.assign('/?logged_in=1');
    }catch{setStatus('Internet aloqasini tekshirib, qayta urinib ko‘ring.')}
    finally{busy=false;submit.disabled=false}
  }
  async function resend(){
    if(busy)return;busy=true;setStatus('');
    try{
      const res=await fetch('/api/auth',{method:'POST',credentials:'include',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'resend',email:val('email')})});
      const data=await res.json().catch(()=>({}));
      setStatus(res.ok&&data.ok?'Yangi kod yuborildi.':(data.message||'Xatolik yuz berdi.'),res.ok&&data.ok);
    }catch{setStatus('Internet aloqasini tekshirib, qayta urinib ko‘ring.')}
    finally{busy=false}
  }
  form?.addEventListener('submit',emailSubmit);
  gate.addEventListener('click',event=>{
    const go=event.target.closest('[data-auth-go]');
    if(go){setMode(go.dataset.authGo==='back'?(mode==='verify'?'register':'login'):go.dataset.authGo);return}
    if(event.target.closest('[data-auth-resend]')){resend();return}
    const eye=event.target.closest('[data-auth-eye]');
    if(eye){const input=form.elements.password,show=input.type==='password';input.type=show?'text':'password';eye.setAttribute('aria-pressed',String(show));eye.setAttribute('aria-label',show?'Parolni yashirish':'Parolni ko‘rsatish');}
  });
  window.openMathlvlAuth=(nextMode='login',nextFeature='generic',tab='home')=>openGate(nextFeature,tab,nextMode);
  function rememberPendingTab(){try{localStorage.setItem(pendingKey,pendingTab||'home')}catch{}}
  function goGoogle(){rememberPendingTab();window.location.assign('/api/auth-google-start')}
  function updateLoginButton(){
    if(!authState.ready){loginOpen?.classList.remove('ready');return}
    if(authState.loggedIn){loginOpen?.classList.remove('ready');if(loginOpen)loginOpen.hidden=true;return}
    if(loginOpen){loginOpen.hidden=false;loginOpen.classList.add('ready')}
  }
  function applyAuthState(data={}){
    authState.loggedIn=!!data.loggedIn&&!data.isGuest;
    authState.user=authState.loggedIn?data:null;
    authState.ready=true;updateLoginButton();
    if(data.providers){emailEnabled=!!data.providers.email;tgBotId=data.providers.telegram?.botId||'';if(!gate.hidden){setMode(mode);loadTelegram()}}
    if(!authState.loggedIn){
      try{localStorage.removeItem('mathlvl_mock_results');localStorage.removeItem('mathlvl_mock_draft_v1')}catch{}
    }
    if(authState.loggedIn){
      let tab=null;
      try{tab=localStorage.getItem(pendingKey);localStorage.removeItem(pendingKey)}catch{}
      if(tab&&typeof window.activateTab==='function')setTimeout(()=>window.activateTab(tab),80);
    }
  }
  async function refreshAuth(){
    try{
      const res=await fetch('/api/auth',{credentials:'include',cache:'no-store'});
      applyAuthState(await res.json());
    }catch{applyAuthState({loggedIn:false,isGuest:false})}
  }
  window.addEventListener('mathlvl:authchange',event=>applyAuthState(event.detail||{}));
  window.MATHLVL_AUTH_STATE=authState;
  window.requireMathlvlAuth=function(feature='generic',tab='home',onAllowed){
    if(authState.loggedIn){if(typeof onAllowed==='function')onAllowed();return true}
    openGate(feature,tab);return false;
  };
  document.addEventListener('click',event=>{
    if(authState.loggedIn)return;
    const target=event.target.closest('button,a,[role="button"],.dash-quick-card,.sidebar-nav-item,.bottom-nav-item');
    if(!target)return;
    if(target.id==='sidebar-login-open'){
      event.preventDefault();event.stopImmediatePropagation();
      document.getElementById('sidebar-profile-menu')?.setAttribute('hidden','');
      document.getElementById('sidebar-profile-wrap')?.classList.remove('open');
      document.getElementById('sidebar-footer')?.setAttribute('aria-expanded','false');
      openGate('generic','profile');return
    }
    const solve=target.id==='solve-btn'||!!target.closest('#solve-btn');
    if(solve){event.preventDefault();event.stopImmediatePropagation();openGate('solve','home');return}
    const teacher=target.matches('[data-sidebar-tab="teacher"],[data-tab="teacher"],#dash-quick-teacher')||!!target.closest('#dash-quick-teacher');
    if(teacher){event.preventDefault();event.stopImmediatePropagation();openGate('teacher','teacher');return}
    const mock=target.matches('[data-mt-start]')||!!target.closest('[data-mt-start]');
    if(mock){event.preventDefault();event.stopImmediatePropagation();openGate('mock','mocktest');return}
    if(target.id==='dash-continue-btn'||!!target.closest('#dash-continue-btn')){event.preventDefault();event.stopImmediatePropagation();openGate('book','books')}
  },true);
  function wrapFeatureFunctions(){
    if(typeof window.startMockTest==='function'&&!window.startMockTest.__mathlvlAuthWrapped){
      const original=window.startMockTest;
      const wrapped=function(...args){if(!authState.loggedIn){openGate('mock','mocktest');return}return original.apply(this,args)};
      wrapped.__mathlvlAuthWrapped=true;window.startMockTest=wrapped;
    }
    if(typeof window.openBookInChat==='function'&&!window.openBookInChat.__mathlvlAuthWrapped){
      const original=window.openBookInChat;
      const wrapped=function(...args){if(!authState.loggedIn){openGate('book','books');return}return original.apply(this,args)};
      wrapped.__mathlvlAuthWrapped=true;window.openBookInChat=wrapped;
    }
  }
  loginOpen?.addEventListener('click',()=>openGate('generic','profile'));
  document.getElementById('mathlvl-auth-google')?.addEventListener('click',goGoogle);
  document.getElementById('mathlvl-auth-close')?.addEventListener('click',closeGate);
  gate.addEventListener('click',e=>{if(e.target===gate)closeGate()});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!gate.hidden)closeGate()});
  wrapFeatureFunctions();setTimeout(wrapFeatureFunctions,150);setTimeout(wrapFeatureFunctions,700);
  if(typeof window.refreshMathlvlAuthState==='function') window.refreshMathlvlAuthState();
  else refreshAuth();
})();
