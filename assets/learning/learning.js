import {TOPICS,TERMS,QUESTIONS,emptyState,mastery,orderedTopics,chooseQuestions,isCorrect,answerGuide,answerError,dayKey,streak} from './curriculum.js';
const root=document.getElementById('learning-dashboard');
const satRoot=document.getElementById('sat-dashboard');
const dialog=document.getElementById('learning-dialog');
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let state=emptyState(),trackId='sat',loaded=false,loading=false,loadError='',account='',epoch=0,termIndex=0,session=null,busy=false,language='uz';
const endpoint='/api/progress?action=learning';
const button=(label,action,primary=false,extra='')=>`<button type="button" class="learning-btn${primary?' primary':''}" data-learning-action="${action}" ${extra}>${label}</button>`;
const track=()=>state.tracks[trackId];
const loggedIn=()=>!!window.MATHLVL_AUTH_STATE?.loggedIn;
function authorized(){return window.requireMathlvlAuth?.('generic',document.getElementById('panel-sat').classList.contains('active')?'sat':'learning')===true;}
function ready(){if(!authorized())return false;if(!loaded){load();return false}return true;}
function statusMarkup(){
  if(loading)return '<div class="learning-notice" role="status">Rejangiz yuklanmoqda…</div>';
  if(loadError)return `<div class="learning-notice" role="alert">${esc(loadError)} ${button('Qayta urinish','reload')}</div>`;
  if(!loggedIn())return `<div class="learning-notice">Shaxsiy reja va natijalarni saqlash uchun hisobga kiring. ${button('Kirish','login')}</div>`;
  return '';
}
function weekStrip(days){
  const set=new Set(days||[]),today=new Date(`${dayKey()}T12:00:00Z`),idx=(today.getUTCDay()+6)%7;
  return ['Du','Se','Ch','Pa','Ju','Sh','Ya'].map((label,i)=>{const d=new Date(today);d.setUTCDate(today.getUTCDate()-(idx-i));return {label,done:set.has(dayKey(d)),today:i===idx};});
}
function render(){
  const t=track(),ordered=t.diagnostic?orderedTopics(t):TOPICS,next=ordered[0];
  const completed=TOPICS.filter(topic=>mastery(t,topic.id)>=80&&Object.keys(t.answers).filter(id=>id.startsWith(topic.id+'-')).length>=3).length;
  const progress=Math.round(completed/TOPICS.length*100),todaySessions=t.sessions.filter(s=>dayKey(new Date(s.at))===dayKey());
  const practiceToday=todaySessions.some(s=>s.mode==='practice'),reviewToday=todaySessions.some(s=>s.mode==='review');
  const term=TERMS[termIndex%TERMS.length];
  const goalName=trackId==='sat'?'SAT Math':'Milliy sertifikat';
  const check='<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3 3 7-7"/></svg>';
  const arrow='<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10M9 4l4 4-4 4"/></svg>';
  const week=weekStrip(t.days);
  const weekDone=week.filter(d=>d.done).length,days=streak(t.days);
  const head=`<div class="lp-head"><div><h1>Shaxsiy o‘quv yo‘lingiz</h1><p>${t.diagnostic?`${goalName}${t.settings.target?` · maqsad ${esc(t.settings.target)}`:''} · kuniga ${t.settings.minutes} daqiqa`:'Avval darajangizni bilib olamiz, keyin yo‘l sizga moslashadi.'}</p></div>
    <div class="lp-week"><div><strong>${days} kun ketma-ket</strong><small>Bu hafta ${weekDone} / 7</small></div><div class="lp-week-dots" role="img" aria-label="Bu hafta ${weekDone} kun shug‘ullangansiz">${week.map(d=>`<span class="${d.done?'is-done':''}${d.today?' is-today':''}"><i></i>${d.label}</span>`).join('')}</div></div></div>
    <div class="learning-tabs" aria-label="Tayyorgarlik yo‘nalishi"><button type="button" data-learning-action="national" aria-pressed="${trackId==='national'}">Milliy sertifikat</button><button type="button" data-learning-action="sat" aria-pressed="${trackId==='sat'}">SAT Math</button></div>${statusMarkup()}`;
  if(!t.diagnostic){
    const sample=[['Chiziqli tenglamalar',70],['Foizlar va nisbatlar',45],['Kvadrat tenglamalar',58],['Geometriya',32]];
    root.innerHTML=`${head}<div class="lp-grid lp-grid-first"><article class="lp-card lp-today"><span class="lp-eyebrow">BIRINCHI QADAM · 10 DAQIQA</span><h2>Qayerdan boshlashni bilib olamiz</h2>
      <p>16 ta qisqa savol: har mavzudan ikkitadan. Baho qo‘yilmaydi, xato qilish ham foydali: aynan shular yo‘lingizni tuzadi.</p>
      <ul class="lp-bullets"><li>${check}Kuchli va zaif mavzularingiz ko‘rinadi</li><li>${check}Har kuni nimadan boshlash kerakligi aniq bo‘ladi</li><li>${check}Natijani istalgan vaqt qayta topshirib yangilaysiz</li></ul>
      <div class="lp-actions"><button type="button" class="lp-primary" data-learning-action="diagnostic">Diagnostikani boshlash ${arrow}</button><button type="button" class="lp-link" data-learning-action="settings">Avval maqsadni belgilash</button></div></article>
      <section class="lp-card lp-preview" aria-labelledby="lp-preview-h"><h2 id="lp-preview-h">Diagnostikadan keyin ochiladi</h2><p class="learning-small">Hozircha namuna. Foizlar sizning javoblaringizdan hisoblanadi.</p>
      <ol aria-hidden="true">${sample.map(([name,w],i)=>`<li><span class="lp-preview-num">${i+1}</span><span><b>${name}</b><span class="lp-bar"><span style="width:${w}%"></span></span></span></li>`).join('')}</ol>
      <div class="lp-preview-note">Shu yerda <strong>yo‘l xaritasi</strong>, <strong>bugungi dars</strong> va <strong>maqsad foizi</strong> paydo bo‘ladi.</div></section></div>
      <p class="learning-footer-note">Boshlang‘ich mashqlar to‘plami: ${TOPICS.length} mavzu, ${QUESTIONS.length} savol. Foizlar shu mashqlardagi natijangizni bildiradi; rasmiy imtihon bali emas.</p>`;
  }else{
    const nm=mastery(t,next.id),count=chooseQuestions(t,'practice',next.id).length,after=ordered[1];
    const doneToday=practiceToday&&(reviewToday||!t.mistakes.length);
    const reason=nm===null?'Bu mavzuni hali boshlamagansiz. Qisqa dars va mashqlar bilan boshlaymiz.':`Hozirgi natijangiz shu mavzuda eng past. Qisqa dars, ${count} ta mashq${t.mistakes.length?' va eski xatolarni takrorlash':''}.`;
    const step=(label,done,active)=>`<li class="${done?'is-done':active?'is-active':''}">${done?check:'<i></i>'}${label}</li>`;
    root.innerHTML=`${head}<div class="lp-grid"><div class="lp-main">
      <article class="lp-card lp-today" aria-labelledby="lp-today-h"><div class="lp-today-top"><div><span class="lp-eyebrow">${doneToday?'BUGUN BAJARILDI':`BUGUN · ${t.settings.minutes} DAQIQA`}</span><h2 id="lp-today-h">${esc(next.name)}</h2><p>${doneToday?'Bugungi reja tugadi. Ertaga yangi mavzu bilan davom etamiz, xohlasangiz hozir yana mashq qiling.':reason}</p></div>
      ${nm===null?'':`<div class="lp-score"><small>Mavzu natijasi</small><strong>${nm}%</strong><small>maqsad 80%</small></div>`}</div>
      <ol class="lp-steps">${step('Qisqa dars',practiceToday,!practiceToday)}${step(`${count} ta mashq`,practiceToday,false)}${t.mistakes.length?step('Xatolarni takrorlash',reviewToday,practiceToday&&!reviewToday):''}</ol>
      <div class="lp-actions"><button type="button" class="lp-primary" data-learning-action="${practiceToday&&!reviewToday&&t.mistakes.length?'review':'start'}">${doneToday?'Yana mashq qilish':practiceToday?'Davom etish':'Darsni boshlash'} ${arrow}</button>${after?`<span class="learning-small">Keyingisi: ${esc(after.name)}</span>`:''}</div></article>
      <section class="lp-card" aria-labelledby="lp-map-h"><div class="learning-card-heading"><h2 id="lp-map-h">Yo‘l xaritasi</h2><span class="learning-small">${completed} / ${TOPICS.length} mavzu o‘zlashtirildi</span></div><ol class="lp-map">${ordered.map((topic,i)=>{
        const m=mastery(t,topic.id),n=Object.keys(t.answers).filter(id=>id.startsWith(topic.id+'-')).length,done=m!==null&&m>=80&&n>=3,current=i===0&&!done;
        return `<li class="${done?'is-done':''}${current?' is-current':''}"><span class="lp-node">${done?check:i+1}</span><button type="button" class="lp-topic" data-learning-topic="${topic.id}"><span class="lp-topic-copy"><strong>${esc(topic.name)}${current?'<em>HOZIR</em>':''}</strong><small>${trackId==='sat'?`${esc(topic.en)} · `:''}${esc(topic.domain)}</small></span><span class="lp-topic-state"><small>${m===null?'Hali boshlanmagan':`${n} savol · ${m}%`}</small><span class="lp-bar"><span style="width:${m??0}%"></span></span></span></button></li>`;
      }).join('')}</ol><p class="learning-small lp-map-note">Mavzu o‘zlashtirilgan hisoblanadi: kamida 3 xil savol va 80% to‘g‘ri javob. Tartib natijangizga moslashgan: zaif mavzular oldinda.</p></section>
      </div><aside class="lp-aside">
      <section class="lp-card" aria-labelledby="lp-goal-h"><h2 id="lp-goal-h">Maqsadim</h2><div class="lp-goal"><div><h3>${goalName}</h3><p class="learning-small">${t.settings.target?`Maqsad: ${esc(t.settings.target)}`:'Maqsadingizni belgilang'}</p></div><div class="lp-ring" style="--progress:${progress}%" role="img" aria-label="${TOPICS.length} ta mavzudan ${completed} tasi o‘zlashtirildi"><strong>${progress}%</strong></div></div><p class="learning-small">${completed} / ${TOPICS.length} mavzu${t.settings.date?` · imtihon ${esc(t.settings.date)}`:''} · kuniga ${t.settings.minutes} daqiqa</p><button type="button" class="lp-secondary" data-learning-action="settings">Rejani sozlash</button></section>
      <section class="lp-card lp-review" aria-labelledby="lp-review-h"><h2 id="lp-review-h">Xatolar ustida ishlash</h2><p>${t.mistakes.length?`${t.mistakes.length} ta xato takrorlashni kutyapti.`:'Hozircha takrorlash uchun xatolar yo‘q.'}</p><button type="button" class="lp-secondary" data-learning-action="review" ${t.mistakes.length?'':'disabled'}>Takrorlash</button></section>
      <section class="lp-card" aria-labelledby="lp-term-h"><h2 id="lp-term-h">Matematik ingliz tili</h2><div class="learning-term"><strong>${esc(term[0])}</strong> — ${esc(term[1])}<small>${esc(term[2])}</small></div><button type="button" class="lp-secondary" data-learning-action="term">Keyingi atama</button></section>
      </aside></div>
      <p class="learning-footer-note">Boshlang‘ich mashqlar to‘plami: ${TOPICS.length} mavzu, ${QUESTIONS.length} savol. Foizlar shu mashqlardagi natijangizni bildiradi; rasmiy imtihon bali emas.</p>`;
  }
  satRoot.innerHTML=satMarkup();
}
const SAT_WEIGHTS={'Algebra':'imtihonning ~35%','Advanced Math':'~35%','Problem-Solving and Data Analysis':'~15%','Geometry and Trigonometry':'~15%'};
const UZ_MONTHS=['yanvar','fevral','mart','aprel','may','iyun','iyul','avgust','sentyabr','oktyabr','noyabr','dekabr'];
const uzDate=iso=>{const d=new Date(iso);return Number.isNaN(d.getTime())?'':`${d.getDate()}-${UZ_MONTHS[d.getMonth()]}`;};
const SAT_PACE=95; // soniya: SAT'da bitta savolga o'rtacha 1 daqiqa 35 soniya
const paceMinutes=n=>Math.max(1,Math.round(n*SAT_PACE/60));
function satMarkup(){
  const sat=state.tracks.sat,domains=[...new Set(TOPICS.map(t=>t.domain))];
  const answered=Object.keys(sat.answers).length>0;
  const weak=orderedTopics(sat)[0],weakCount=chooseQuestions(sat,'practice',weak.id).length;
  const mistakes=Math.min(8,sat.mistakes.length);
  const arrow='<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8h10M9 4l4 4-4 4"/></svg>';
  const sets=[`<button type="button" class="sat-set is-main" data-learning-action="sat-topic" data-topic="${weak.id}"><span class="sat-set-title">${answered?'Zaif mavzudan':'Mashqni boshlash'}</span><span class="sat-set-meta">${esc(weak.name)} · ${weakCount} savol · ${paceMinutes(weakCount)} daqiqa</span><span class="sat-set-cta">Boshlash ${arrow}</span></button>`];
  if(mistakes)sets.push(`<button type="button" class="sat-set" data-learning-action="sat-review"><span class="sat-set-title">Xatolarni takrorlash</span><span class="sat-set-meta">${mistakes} savol · ${paceMinutes(mistakes)} daqiqa</span><span class="sat-set-cta">Takrorlash ${arrow}</span></button>`);
  const topicCard=t=>{
    const m=loaded?mastery(sat,t.id):null,total=QUESTIONS.filter(q=>q.topic===t.id).length;
    const tone=m===null?'':m>=80?'is-good':m>=60?'is-mid':'is-low';
    return `<button type="button" class="sat-topic ${tone}" data-learning-action="sat-topic" data-topic="${t.id}"><span class="sat-topic-row"><span class="sat-topic-name">${esc(t.name)}</span>${loaded?`<span class="sat-topic-state">${m===null?'Boshlanmagan':m+'%'}</span>`:''}</span><span class="sat-topic-en">${esc(t.en)} · ${total} savol</span>${m===null?'':`<span class="sat-bar" aria-hidden="true"><span style="width:${m}%"></span></span>`}</button>`;
  };
  const sessions=loaded?sat.sessions.slice(-4).reverse():[];
  const modeName={diagnostic:'Diagnostika',review:'Xatolarni takrorlash',practice:'Mashq'};
  const recent=loggedIn()&&loaded?`<section class="sat-panel" aria-labelledby="sat-recent-h"><h2 id="sat-recent-h">Oxirgi mashqlar</h2>${sessions.length?`<ul class="sat-recent">${sessions.map(s=>{const r=s.total?s.correct/s.total:0;return `<li><div><b>${modeName[s.mode]||'Mashq'}</b><span>${esc(uzDate(s.at))} · ${s.total} savol</span></div><strong class="${r>=.8?'is-good':r>=.5?'is-mid':'is-low'}">${s.correct} / ${s.total}</strong></li>`;}).join('')}</ul>`:'<p class="sat-empty">Hali mashq qilinmagan. Mavzuni tanlab boshlang.</p>'}</section>`:'';
  const terms=Array.from({length:5},(_,i)=>TERMS[(termIndex+i)%TERMS.length]);
  return `<div class="sat-page">
    <header class="sat-head"><div><h1>SAT Math</h1><p>${QUESTIONS.length} ta savol · inglizcha shart, o‘zbekcha tushuntirish</p></div>
    <button type="button" class="sat-link" data-learning-action="open-path"><svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M2 13l4-4 3 3 5-6"/></svg>Rejangiz O‘quv yo‘limda</button></header>
    ${statusMarkup()}
    <section class="sat-quick" aria-labelledby="sat-quick-h"><div class="sat-quick-top"><div><span class="sat-kicker">IMTIHON TEZLIGI</span><h2 id="sat-quick-h">Imtihon tezligida ishlang</h2><p>SAT’da bitta savolga o‘rtacha 1 daqiqa 35 soniya beriladi. Mashq vaqtini shu tezlik bilan solishtiring.</p></div><div class="sat-pace" aria-hidden="true"><strong>1:35</strong><span>bitta savolga</span></div></div><div class="sat-sets">${sets.join('')}</div></section>
    <div class="sat-cols">
      <section class="sat-panel sat-domains" aria-labelledby="sat-dom-h"><div class="sat-panel-head"><h2 id="sat-dom-h">Yo‘nalishlar bo‘yicha</h2><span>Mavzuni tanlang, qisqa dars va mashq ochiladi</span></div>
      ${domains.map(d=>`<div class="sat-domain"><div class="sat-domain-head"><h3>${esc(d.toUpperCase())}</h3>${SAT_WEIGHTS[d]?`<span>${SAT_WEIGHTS[d]}</span>`:''}</div><div class="sat-topics">${TOPICS.filter(t=>t.domain===d).map(topicCard).join('')}</div></div>`).join('')}</section>
      <aside class="sat-aside">${recent}
      <section class="sat-panel" aria-labelledby="sat-term-h"><h2 id="sat-term-h">Matematik ingliz tili</h2><p class="sat-panel-sub">Shartlarda uchraydigan so‘zlar</p><dl class="sat-terms">${terms.map(t=>`<div><dt>${esc(t[0])}</dt><dd>${esc(t[1])}</dd></div>`).join('')}</dl><button type="button" class="sat-link sat-link-block" data-learning-action="term">Boshqa atamalar</button></section></aside>
    </div>
    <p class="sat-note">MATHLVL yaratgan mustaqil boshlang‘ich mashqlar. Bu to‘liq adaptiv SAT sinovi emas; College Board bilan hamkorlikni anglatmaydi. <a href="https://satsuite.collegeboard.org/sat/whats-on-the-test/math/overview" target="_blank" rel="noopener noreferrer">Rasmiy SAT Math ma’lumoti</a></p>
  </div>`;
}
async function load(){
  if(!loggedIn()||loading)return;
  const version=epoch;loading=true;loadError='';render();
  try{const res=await fetch(endpoint,{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(15000)});const data=await res.json();if(!res.ok)throw new Error(data.error||'Yuklash amalga oshmadi');if(version!==epoch)return;state=data.state;loaded=true;}
  catch{if(version===epoch)loadError='Rejangizni yuklab bo‘lmadi. Qayta urinib ko‘ring.';}
  finally{if(version===epoch){loading=false;render();emit();}}
}
async function send(event){
  const version=epoch;
  const res=await fetch(endpoint,{method:'POST',credentials:'same-origin',signal:AbortSignal.timeout(15000),headers:{'Content-Type':'application/json'},body:JSON.stringify(event)});
  const data=await res.json();
  if(version!==epoch)throw new Error('Hisob o‘zgardi. Qayta kiring.');
  if(!res.ok)throw new Error(data.error||'Saqlash amalga oshmadi');
  state=data.state;loaded=true;render();emit();return data.state;
}
function showDialog(html){dialog.innerHTML=html;if(!dialog.open)dialog.showModal();}
function closeDialog(){if(busy)return;dialog.close();session=null;}
function settings(){
  if(!ready())return;
  const s=track().settings,targets=trackId==='sat'?['500+','600+','650+','700+','750+']:['C','C+','B','B+','A','A+'];
  showDialog(`<div class="learning-dialog-head"><span>SHAXSIY REJA</span>${button('Yopish','close')}</div><h2 id="learning-dialog-title">Maqsadingizni belgilang</h2><form id="learning-settings-form"><div class="learning-form-grid"><div><label for="learning-target">${trackId==='sat'?'SAT Math maqsadi':'Sertifikat maqsadi'}</label><select id="learning-target"><option value="">Tanlang</option>${targets.map(v=>`<option ${v===s.target?'selected':''}>${v}</option>`).join('')}</select></div><div><label for="learning-minutes">Kunlik vaqt</label><select id="learning-minutes">${[10,15,20,30,45,60].map(v=>`<option value="${v}" ${v===s.minutes?'selected':''}>${v} daqiqa</option>`).join('')}</select></div></div><label for="learning-date">Imtihon sanasi (ixtiyoriy)</label><input id="learning-date" type="date" min="${dayKey()}" value="${esc(s.date)}"><label for="learning-language">Yechim tili</label><select id="learning-language"><option value="uz" ${s.language==='uz'?'selected':''}>O‘zbekcha</option><option value="en" ${s.language==='en'?'selected':''}>English</option></select><p class="learning-small">Kunlik vaqt mashqlar sonini belgilaydi. Sana rejangizda ko‘rsatiladi; maqsad bali natija kafolati emas.</p><p id="learning-save-error" role="alert" class="learning-error"></p><div class="learning-dialog-actions"><button class="learning-btn primary" type="submit">Rejani saqlash</button></div></form>`);
}
function begin(mode,topic){
  if(!ready())return;
  const questions=chooseQuestions(track(),mode,topic);
  if(!questions.length)return;
  language=track().settings.language;
  session={id:crypto.randomUUID(),track:trackId,mode,topic,questions,index:0,answers:[],feedback:false,saved:false};
  if(mode==='practice') {
    const t=TOPICS.find(t=>t.id===topic);
    showDialog(`<div class="learning-dialog-head"><span>QISQA DARS</span>${button('Yopish','close')}</div><h2 id="learning-dialog-title">${esc(t.name)}</h2><p>${esc(language==='en'?t.lessonEn:t.lesson)}</p><p class="learning-small">${questions.length} ta mashq bilan mustahkamlang.</p>${button('Mashqlarga o‘tish →','questions',true)}`);
  }else questionView();
}
function questionView(){
  const s=session;if(!s)return;const q=s.questions[s.index],guide=answerGuide(q);
  showDialog(`<div class="learning-dialog-head"><span>${s.mode==='diagnostic'?'DIAGNOSTIKA':s.mode==='review'?'XATOLARNI TAKRORLASH':'MASHQ'} · ${s.index+1} / ${s.questions.length}</span>${button('Yopish','close')}</div><progress value="${s.index}" max="${s.questions.length}" aria-label="Mashq jarayoni"></progress><h2 id="learning-dialog-title">${esc(s.track==='sat'?q.en:q.uz)}</h2>${s.track==='sat'?`<details class="learning-translation" ${language==='uz'?'open':''}><summary>O‘zbekcha tarjima</summary><p lang="uz">${esc(q.uz)}</p></details>`:''}<div class="learning-answer-guide" id="learning-answer-guide"><strong>Nima kiritiladi?</strong><p>${esc(guide.instruction)}</p></div><form id="learning-answer-form" novalidate><label for="learning-answer">${esc(guide.label)}</label><input id="learning-answer" type="text" inputmode="text" autocomplete="off" maxlength="50" placeholder="${esc(guide.placeholder)}" aria-describedby="learning-answer-guide learning-answer-format learning-answer-error" required><p class="learning-small" id="learning-answer-format">${esc(guide.format)}</p><p class="learning-error" id="learning-answer-error" role="alert"></p><div class="learning-dialog-actions"><button class="learning-btn primary" type="submit">${s.mode==='diagnostic'?'Davom etish →':'Tekshirish'}</button>${button('Bilmayman','skip')}</div></form><div id="learning-answer-feedback" aria-live="polite"></div>`);
  document.getElementById('learning-answer').focus();
}
function answer(skip=false){
  const s=session;if(!s||s.feedback)return;
  const input=document.getElementById('learning-answer');const value=skip?'':input.value.trim();
  const q=s.questions[s.index],error=skip?'':answerError(q,value);
  if(error){document.getElementById('learning-answer-error').textContent=error;input.setAttribute('aria-invalid','true');input.focus();return;}
  input.removeAttribute('aria-invalid');document.getElementById('learning-answer-error').textContent='';
  s.answers.push({id:q.id,value});s.feedback=true;
  if(s.mode==='diagnostic'){next();return;}
  document.querySelectorAll('#learning-answer-form button, #learning-answer-form input').forEach(el=>el.disabled=true);
  const ok=isCorrect(q,value);
  document.getElementById('learning-answer-feedback').innerHTML=`<div class="learning-feedback ${ok?'':'wrong'}"><strong>${ok?'To‘g‘ri!':skip?'Birga tushunamiz':'Hali to‘g‘ri emas'}</strong><p>${esc(language==='en'?q.solutionEn:q.solution)}</p></div><div class="learning-dialog-actions">${button(s.index+1===s.questions.length?'Natijani ko‘rish →':'Keyingi savol →','next',true)}</div>`;
  document.querySelector('[data-learning-action="next"]').focus();
}
function next(){
  if(!session)return;
  session.index++;session.feedback=false;
  if(session.index>=session.questions.length){resultView();saveResult();}else questionView();
}
function resultView(error=''){
  const s=session;if(!s)return;const correct=s.answers.filter((a,i)=>isCorrect(s.questions[i],a.value)).length;
  showDialog(`<div class="learning-dialog-head"><span>MASHQ YAKUNLANDI</span>${button('Yopish','close',false,busy?'disabled':'')}</div><h2 id="learning-dialog-title">${s.mode==='diagnostic'?'Shaxsiy yo‘lingiz tayyor':'Bugun yana bir qadam!'}</h2><div class="learning-result-score">${correct} <span class="learning-small">/ ${s.questions.length} to‘g‘ri</span></div><p>${s.mode==='diagnostic'?'Rejangiz zaif mavzularni avval tavsiya qiladi.':'Xato savollarni keyin qayta ishlashingiz mumkin.'}</p><p class="learning-small">Bu mashq natijasi; rasmiy imtihon bali emas.</p><p role="status" class="${error?'learning-error':'learning-small'}">${error?esc(error):s.saved?'✓ Natijangiz hisobingizga saqlandi.':'Natijangiz saqlanmoqda…'}</p><div class="learning-dialog-actions">${error?button('Qayta saqlash','retry-save',true):button('O‘quv yo‘limga qaytish →','finish',true,s.saved?'':'disabled')}</div>`);
}
async function saveResult(){
  if(busy||!session||session.saved)return;
  const s=session;busy=true;resultView();
  try{await send({kind:'attempt',id:s.id,track:s.track,mode:s.mode,answers:s.answers});if(session===s)s.saved=true;}
  catch(err){if(session===s){busy=false;resultView(`Saqlanmadi: ${err.message}. Natijani yo‘qotmaslik uchun qayta saqlang.`);}return;}
  finally{busy=false;}
  if(session===s)resultView();
}
function openPath(){window.activateTab('learning');render();}
function action(name,el){
  if(busy)return;
  if(name==='close'){closeDialog();return;}
  if(name==='login'){authorized();return;}
  if(name==='reload'){load();return;}
  if(name==='sat'||name==='national'){trackId=name;render();return;}
  if(name==='term'){termIndex++;render();return;}
  if(name==='settings'){settings();return;}
  if(name==='sat-diagnostic'){trackId='sat';begin('diagnostic');return;}
  if(name==='diagnostic'){begin('diagnostic');return;}
  if(name==='start'){begin('practice',orderedTopics(track())[0].id);return;}
  if(name==='review'){begin('review');return;}
  if(name==='sat-topic'){trackId='sat';begin('practice',el.dataset.topic);return;}
  if(name==='sat-review'){trackId='sat';begin('review');return;}
  if(name==='open-path'){trackId='sat';openPath();return;}
  if(name==='questions'){questionView();return;}
  if(name==='skip'){answer(true);return;}
  if(name==='next'){next();return;}
  if(name==='retry-save'){saveResult();return;}
  if(name==='finish'){trackId=session.track;closeDialog();openPath();}
}
for(const el of [root,satRoot,dialog])el.addEventListener('click',event=>{
  const target=event.target.closest('[data-learning-action],[data-learning-topic]');if(!target)return;
  if(target.dataset.learningTopic){begin('practice',target.dataset.learningTopic);return;}
  action(target.dataset.learningAction,target);
});
dialog.addEventListener('submit',async event=>{
  event.preventDefault();if(busy)return;
  if(event.target.id==='learning-answer-form'){answer();return;}
  if(event.target.id==='learning-settings-form'){
    const form=event.target,settings={target:form.querySelector('#learning-target').value,minutes:Number(form.querySelector('#learning-minutes').value),date:form.querySelector('#learning-date').value,language:form.querySelector('#learning-language').value};
    busy=true;const submit=form.querySelector('[type=submit]');submit.disabled=true;
    try{await send({kind:'settings',track:trackId,settings});busy=false;closeDialog();}
    catch(err){if(form.isConnected){form.querySelector('#learning-save-error').textContent=err.message;submit.disabled=false;}}
    finally{busy=false;}
  }
});
dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
dialog.addEventListener('close',()=>{session=null;});
function authChanged(data){
  const identity=data?.loggedIn&&!data.isGuest?data.email||data.name||'authenticated':'';
  if(identity===account){if(identity&&!loaded&&!loading)load();return;}
  account=identity;epoch++;state=emptyState();loaded=false;loading=false;loadError='';busy=false;session=null;dialog.close();render();emit();if(identity)load();
}
window.addEventListener('mathlvl:authchange',event=>authChanged(event.detail));
render();
if(window.MATHLVL_AUTH_STATE?.ready)authChanged(window.MATHLVL_AUTH_STATE.user);
function emit(){window.dispatchEvent(new CustomEvent('mathlvl:learning-state',{detail:{state,loaded,error:loadError,account}}));}
// Small surface for the home dashboard and onboarding; everything else stays private to this module.
async function whenLoaded(){if(!loggedIn())return false;if(loaded)return true;await load();return loaded;}
window.mathlvlLearning={
  snapshot:()=>({state,loaded,loading,error:loadError,account}),
  async save(event){return send(event);},
  async open(id){if(id)trackId=id;openPath();},
  async diagnostic(id){if(!authorized()||!await whenLoaded())return;if(id)trackId=id;window.activateTab('learning');render();begin('diagnostic');},
  async start(id){if(!authorized()||!await whenLoaded())return;if(id)trackId=id;window.activateTab('learning');render();const t=track();if(!t.diagnostic){begin('diagnostic');return;}begin('practice',orderedTopics(t)[0].id);},
  async review(id){if(!authorized()||!await whenLoaded())return;if(id)trackId=id;window.activateTab('learning');render();begin('review');}
};
