// Mathlvl home: guest start screen, personal dashboard and first-run onboarding.
// Data comes from existing endpoints only: /api/auth (via app events), learning state
// (assets/learning/learning.js), /api/progress (books, mock-history) and /api/books.
import {TOPICS,mastery,orderedTopics,streak,dayKey} from '/assets/learning/curriculum.js';

const root=document.getElementById('ml-home');
const panel=document.getElementById('panel-home');
if(root&&panel){

const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const store={
  get(area,key){try{return area.getItem(key)}catch{return null}},
  set(area,key,val){try{area.setItem(key,val)}catch{}},
  json(key){try{return JSON.parse(localStorage.getItem(key)||'null')}catch{return null}}
};
const PROBLEM_KEY='mathlvl_pending_problem';
const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- icons ---------- */
const SPRITE=`<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false"><defs>
<linearGradient id="mh-gR" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4DA3FF"/><stop offset=".6" stop-color="#8B6CFF"/><stop offset="1" stop-color="#F5C451"/></linearGradient>
<linearGradient id="mh-avaG" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#A895FF"/><stop offset="1" stop-color="#4B2FD6"/></linearGradient>
<linearGradient id="mh-area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8B6CFF" stop-opacity=".35"/><stop offset="1" stop-color="#8B6CFF" stop-opacity="0"/></linearGradient></defs>
<symbol id="mh-i-arrow" viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></symbol>
<symbol id="mh-i-up" viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6"/></symbol>
<symbol id="mh-i-back" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></symbol>
<symbol id="mh-i-chev" viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></symbol>
<symbol id="mh-i-check" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></symbol>
<symbol id="mh-i-camera" viewBox="0 0 24 24"><path d="M3.5 8.5A1.5 1.5 0 0 1 5 7h2.2l1.6-2.2h6.4L16.8 7H19a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z"/><circle cx="12" cy="12.8" r="3.4"/></symbol>
<symbol id="mh-i-timer" viewBox="0 0 24 24"><circle cx="12" cy="13.5" r="7.5"/><path d="M12 10v3.5l2.2 1.6M9.5 2.8h5M18.6 6.4l1.2-1.2"/></symbol>
<symbol id="mh-i-target" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><path d="M12 12l7-7M16 5h3v3"/></symbol>
<symbol id="mh-i-book" viewBox="0 0 24 24"><path d="M12 6.5C10.3 5.2 7.9 4.5 4.5 4.5v13c3.4 0 5.8.7 7.5 2 1.7-1.3 4.1-2 7.5-2v-13c-3.4 0-5.8.7-7.5 2zM12 6.5v13"/></symbol>
<symbol id="mh-i-pulse" viewBox="0 0 24 24"><path d="M3 12h4l2.5-6 5 12 2.5-6H21"/></symbol>
<symbol id="mh-i-chat" viewBox="0 0 24 24"><path d="M4.5 6A1.5 1.5 0 0 1 6 4.5h12A1.5 1.5 0 0 1 19.5 6v8.5A1.5 1.5 0 0 1 18 16h-7.5l-4 3.5V16H6a1.5 1.5 0 0 1-1.5-1.5z"/></symbol>
<symbol id="mh-i-flame" viewBox="0 0 24 24"><path d="M12 3c.5 3-2.5 4.5-2.5 7.5A2.5 2.5 0 0 0 12 13c0-1.6 1-2.6 2-3.5 1.9 1.6 3.5 3.8 3.5 6.5a5.5 5.5 0 0 1-11 0c0-5 4.5-7 5.5-13z"/></symbol>
<symbol id="mh-i-info" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8h.01"/></symbol>
<symbol id="mh-i-route" viewBox="0 0 24 24"><circle cx="6" cy="18" r="2.2"/><circle cx="18" cy="6" r="2.2"/><path d="M8.2 18H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.8"/></symbol>
<symbol id="mh-i-school" viewBox="0 0 24 24"><path d="M3 9l9-4.5L21 9l-9 4.5zM7 11v4.5c1.4 1.3 3 2 5 2s3.6-.7 5-2V11"/></symbol>
<symbol id="mh-i-spark" viewBox="0 0 24 24"><path d="M12 4l1.6 4.8L18.5 10.5l-4.9 1.7L12 17l-1.6-4.8-4.9-1.7 4.9-1.7z"/></symbol>
<symbol id="mh-i-repeat" viewBox="0 0 24 24"><path d="M4 11V9.5A3.5 3.5 0 0 1 7.5 6H19M16 3l3 3-3 3M20 13v1.5a3.5 3.5 0 0 1-3.5 3.5H5M8 21l-3-3 3-3"/></symbol>
<symbol id="mh-edith" viewBox="0 0 40 40"><circle cx="20" cy="20" r="20" fill="url(#mh-avaG)"/><path d="M9.5 17.2h21" stroke="#0B0820" stroke-width="1.6" stroke-linecap="round"/><rect x="10.5" y="15.6" width="8.4" height="5.6" rx="2.6" fill="#0B0820"/><rect x="21.1" y="15.6" width="8.4" height="5.6" rx="2.6" fill="#0B0820"/><path d="M15 26.2c2.8 2.2 7.2 2.2 10 0" fill="none" stroke="#0B0820" stroke-width="1.8" stroke-linecap="round"/><circle cx="13" cy="17.2" r="1" fill="#fff" opacity=".8"/></symbol>
</svg>`;
document.body.insertAdjacentHTML('afterbegin',SPRITE);
const ico=(id,cls='')=>`<svg class="mh-ico ${cls}" aria-hidden="true"><use href="#mh-i-${id}"/></svg>`;
const edith=(cls='mh-ava')=>`<svg class="${cls}" aria-hidden="true"><use href="#mh-edith"/></svg>`;

/* ---------- auth + account ---------- */
function session(){
  const s=window.MATHLVL_AUTH_STATE;
  if(s?.ready)return s.loggedIn?{loggedIn:true,...(s.user||{})}:{loggedIn:false};
  const c=window.MATHLVL_CURRENT_SESSION;
  if(c)return c.loggedIn&&!c.isGuest?{loggedIn:true,...c}:{loggedIn:false};
  return null;
}
function accountKey(s){
  const id=String(s?.email||s?.name||'').toLowerCase();
  let h=2166136261;for(let i=0;i<id.length;i++){h^=id.charCodeAt(i);h=Math.imul(h,16777619);}
  return (h>>>0).toString(36);
}
const goalKey=s=>`mathlvl_goal_v1:${accountKey(s)}`;
const firstName=s=>{const n=String(s?.name||'').trim().split(/\s+/)[0];return n||'do‘stim';};

/* ---------- time (Asia/Tashkent) ---------- */
const WEEK=['Yakshanba','Dushanba','Seshanba','Chorshanba','Payshanba','Juma','Shanba'];
const MONTH=['yanvar','fevral','mart','aprel','may','iyun','iyul','avgust','sentabr','oktabr','noyabr','dekabr'];
function tashkentNow(){
  const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Tashkent',hour:'numeric',hourCycle:'h23',weekday:'short',day:'numeric',month:'numeric'}).formatToParts(new Date()).map(x=>[x.type,x.value]));
  return {hour:+p.hour,day:+p.day,month:+p.month-1,week:['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].indexOf(p.weekday)};
}
function greeting(){
  const {hour}=tashkentNow();
  return hour<5?'Xayrli tun':hour<11?'Xayrli tong':hour<17?'Xayrli kun':hour<22?'Xayrli kech':'Xayrli tun';
}
function dateLine(){const t=tashkentNow();return `${WEEK[t.week]}, ${t.day}-${MONTH[t.month]}`;}

/* ---------- remote data ---------- */
const data={mocks:null,book:null,fetchedAt:0,account:''};
async function getJSON(url){
  const res=await fetch(url,{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(15000)});
  if(!res.ok)throw new Error(String(res.status));
  return res.json();
}
async function bookTitle(id){
  const cacheKey='mathlvl_books_titles_v1';
  let map=null;
  try{const c=JSON.parse(sessionStorage.getItem(cacheKey)||'null');if(c&&Date.now()-c.at<10*60*1000)map=c.map;}catch{}
  if(!map){
    try{const d=await getJSON('/api/books');map={};for(const b of d.books||[])map[b.id]=b.title||'';store.set(sessionStorage,cacheKey,JSON.stringify({at:Date.now(),map}));}
    catch{map={};}
  }
  return map[id]||'';
}
async function refreshRemote(force=false){
  const s=session();if(!s?.loggedIn)return;
  const acct=accountKey(s);
  if(!force&&acct===data.account&&Date.now()-data.fetchedAt<30000)return;
  data.account=acct;data.fetchedAt=Date.now();
  const [mocks,books]=await Promise.allSettled([getJSON('/api/progress?action=mock-history'),getJSON('/api/progress')]);
  if(acct!==data.account)return;
  data.mocks=mocks.status==='fulfilled'&&Array.isArray(mocks.value.results)?mocks.value.results:(data.mocks||[]);
  if(books.status==='fulfilled'){
    const list=Object.values(books.value.progress||{}).filter(p=>p&&p.bookId).sort((a,b)=>new Date(b.updatedAt||0)-new Date(a.updatedAt||0));
    const last=list[0];
    data.book=last?{...last,title:await bookTitle(last.bookId)}:null;
  }
  render();
}

/* ---------- learning model ---------- */
function learning(){
  const snap=window.mathlvlLearning?.snapshot?.();
  return snap&&snap.loaded?snap.state:null;
}
function profile(s){return store.json(goalKey(s));}
function trackFor(p){return p?.goal==='sat'?'sat':'national';}
const GOAL_LABEL={national:'Milliy sertifikat',sat:'SAT Math',school:'Maktab darslari',self:'O‘zim uchun'};
function summary(state,p){
  const id=trackFor(p),t=state.tracks[id];
  const ordered=t.diagnostic?orderedTopics(t):TOPICS,next=ordered[0];
  const today=dayKey();
  const todays=t.sessions.filter(x=>dayKey(new Date(x.at))===today);
  const done=TOPICS.filter(topic=>mastery(t,topic.id)>=80&&Object.keys(t.answers).filter(a=>a.startsWith(topic.id+'-')).length>=3).length;
  const days=[...new Set([...state.tracks.sat.days,...state.tracks.national.days])];
  return {id,t,next,todays,done,streak:streak(days),minutes:t.settings.minutes||15,
    practiced:todays.some(x=>x.mode==='practice'),reviewed:todays.some(x=>x.mode==='review'),diagToday:todays.some(x=>x.mode==='diagnostic')};
}

/* ---------- ask pill ---------- */
function askForm(size,placeholder){
  if(size==='sm'&&matchMedia('(max-width:480px)').matches)placeholder='Masala yoz…';
  return `<form class="mh-ask ${size}" data-mh-ask novalidate>
    <span class="mh-ask-tag" aria-hidden="true">x</span>
    <label class="mh-sr" for="mh-ask-${size||'lg'}" style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)">Masala</label>
    <input id="mh-ask-${size||'lg'}" name="q" autocomplete="off" enterkeyhint="send" spellcheck="false" placeholder="${esc(placeholder)}">
    <button type="button" class="mh-ask-cam" data-mh="photo" aria-label="Rasmdan yechish">${ico('camera')}</button>
    <button type="submit" class="mh-ask-go" aria-label="Yechish" disabled>${ico('up')}</button>
  </form>`;
}

/* ---------- views ---------- */
function guestView(){
  return `<section class="mh-guest mh-reveal" aria-labelledby="mh-guest-h">
    <div class="mh-guest-copy">
      <span class="mh-eyebrow"><i></i>Mehmon rejimi</span>
      <h1 class="mh-h" id="mh-guest-h">Nimadan <em class="mh-s">boshlaymiz?</em></h1>
      <p class="mh-sub">Masalani yoz yoki rasmga ol — EDITH uni qadam-baqadam tushuntiradi.</p>
      ${askForm('','2x + 4 = 10')}
      <p class="mh-note">${ico('info')}Yechim uchun Google orqali kirasan — masalang saqlanib turadi.</p>
    </div>
    <nav class="mh-rows" aria-label="Tez boshlash">
      <span class="mh-label">Tez boshlash</span>
      <button type="button" class="mh-row" data-mh="diagnostic"><span class="mh-tile v">${ico('pulse')}</span><span><b>Darajangni aniqla</b><small>16 savol · kuchli va zaif mavzular</small></span>${ico('chev','mh-chev')}</button>
      <button type="button" class="mh-row" data-mh="photo"><span class="mh-tile b">${ico('camera')}</span><span><b>Rasmdan yechish</b><small>Daftardagi masalani suratga ol</small></span>${ico('chev','mh-chev')}</button>
      <button type="button" class="mh-row" data-mh="mock"><span class="mh-tile g">${ico('timer')}</span><span><b>Mock test</b><small>Milliy sertifikat formatida</small></span>${ico('chev','mh-chev')}</button>
      <button type="button" class="mh-row" data-mh="teacher"><span class="mh-tile y">${ico('chat')}</span><span><b>EDITH bilan gaplash</b><small>Mavzuni so‘ra, tushunmaganingni qayta so‘ra</small></span>${ico('chev','mh-chev')}</button>
    </nav>
  </section>`;
}
function skeletonView(){
  return `<section class="mh-user" aria-busy="true"><div class="mh-top"><div class="mh-hello"><small>${esc(dateLine())}</small><b>${esc(greeting())}</b></div></div>
    <div class="mh-grid"><div class="mh-skel" style="height:220px"></div><div class="mh-skel" style="height:220px"></div><div class="mh-skel" style="height:220px"></div></div></section>`;
}
function ring(pct,inner){
  const c=2*Math.PI*27,off=c*(1-Math.max(0,Math.min(100,pct))/100);
  return `<div class="mh-ring" aria-hidden="true"><svg viewBox="0 0 64 64"><circle class="bg" cx="32" cy="32" r="27"/><circle class="fg" cx="32" cy="32" r="27" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${(reduced?off:c).toFixed(1)}" data-off="${off.toFixed(1)}"/></svg>${inner}</div>`;
}
function chartView(){
  const list=(data.mocks||[]).slice(0,6).reverse();
  if(data.mocks===null)return `<article class="mh-box mh-chart"><div class="mh-box-h"><b>Mock natijalari</b></div><div class="mh-skel" style="height:120px;border:0"></div></article>`;
  if(!list.length)return `<article class="mh-box mh-chart"><div class="mh-box-h"><b>Mock natijalari</b><span>hali yo‘q</span></div>
    <div class="mh-empty"><p>Birinchi mock’ni yech — natijalaring shu yerda grafikka aylanadi.</p><button type="button" class="mh-btn sm" data-mh="mock">Mock’ni boshlash${ico('arrow')}</button></div></article>`;
  const last=list[list.length-1],prev=list[list.length-2];
  const delta=prev?last.percent-prev.percent:null;
  const W=300,H=92,pad=12,n=list.length;
  const vals=list.map(r=>Math.max(0,Math.min(100,r.percent)));
  const lo=Math.max(0,Math.min(...vals)-10),hi=Math.min(100,Math.max(...vals)+10),span=Math.max(1,hi-lo);
  const pts=vals.map((v,i)=>[n===1?W/2:i*(W/(n-1)),H-pad-((v-lo)/span)*(H-pad*2)]);
  const line=pts.map((p,i)=>`${i?'L':'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
  const area=`${line} L${pts[n-1][0].toFixed(1)} ${H} L${pts[0][0].toFixed(1)} ${H}Z`;
  const [lx,ly]=pts[n-1];
  const trend=delta===null?`<span>${esc(last.correct)}/${esc(last.total)} to‘g‘ri</span>`:`<span class="${delta>0?'up':delta<0?'down':''}">${delta>0?'+':''}${delta}% oldingisiga</span>`;
  return `<article class="mh-box mh-chart"><div class="mh-box-h"><b>Mock natijalari</b><span>oxirgi ${n} ta</span></div>
    <div class="mh-num"><b>${esc(last.percent)}%</b>${trend}</div>
    <div class="mh-plot"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Mock natijalari: ${vals.map(v=>v+'%').join(', ')}">
      ${n>1?`<path d="${area}" fill="url(#mh-area)"/><path d="${line}" fill="none" stroke="#8B6CFF" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>`:''}
    </svg><i class="mh-pt" style="left:${(lx/W*100).toFixed(2)}%;top:${(ly/H*100).toFixed(2)}%"></i></div>
    <div class="mh-legend">${list.map(r=>`<span>${esc(r.percent)}%</span>`).join('')}</div></article>`;
}
function topicsView(sum){
  const rows=TOPICS.map(topic=>({topic,m:mastery(sum.t,topic.id)})).filter(r=>r.m!==null).sort((a,b)=>a.m-b.m).slice(0,5);
  const body=rows.length?`<ul class="mh-topics">${rows.map(({topic,m})=>`<li class="mh-topic"><i class="mh-lv ${m<50?'bad':m<80?'mid':'ok'}"></i>${esc(topic.name)}<small>${m}%</small></li>`).join('')}</ul>`
    :`<div class="mh-empty"><p>Diagnostikadan keyin kuchli va zaif mavzularing shu yerda ko‘rinadi.</p><button type="button" class="mh-link" data-mh="diagnostic">Diagnostikani boshlash${ico('arrow')}</button></div>`;
  return `<article class="mh-box mh-topics-box"><div class="mh-box-h"><b>Mavzular holati</b><span>mashqlar bo‘yicha</span></div>${body}</article>`;
}
function userView(s,state,p){
  const sum=summary(state,p);
  const name=firstName(s);
  const st=sum.streak;
  const cont=!sum.t.diagnostic
    ?{label:'Birinchi qadam',title:'Darajangni aniqlaymiz',text:'16 ta savol · har mavzudan 2 tadan',pct:0,inner:ico('pulse'),btn:'Diagnostikani boshlash',act:'diagnostic'}
    :{label:sum.practiced?'Bugungi dars bajarildi':'Davom ettir',title:sum.next.name,text:`${sum.minutes} daqiqa · qisqa dars va mashqlar`,pct:mastery(sum.t,sum.next.id)??0,inner:`<b>${mastery(sum.t,sum.next.id)??0}%</b>`,btn:sum.practiced?'Yana mashq qilish':'Darsni boshlash',act:'start'};
  const tasks=[];
  if(!sum.t.diagnostic)tasks.push({label:'Diagnostika — 16 savol',meta:'~10 daq',done:sum.diagToday,act:'diagnostic'});
  else tasks.push({label:`${sum.next.name} — mashq`,meta:`${Math.max(5,sum.minutes-5)} daq`,done:sum.practiced,act:'start'});
  if(sum.t.mistakes.length||sum.reviewed)tasks.push({label:sum.reviewed?'Xatolar takrorlandi':`Xatolar ustida ishlash · ${sum.t.mistakes.length} ta`,meta:'5 daq',done:sum.reviewed,act:'review'});
  tasks.push({label:'EDITH’ga bitta savol ber',meta:'2 daq',done:false,act:'teacher'});
  const doneCount=tasks.filter(t=>t.done).length;
  const remind=!sum.t.diagnostic?`Senga mos reja tuzishim uchun <b>16 ta qisqa savol</b> yetarli. Boshlaymizmi?`
    :sum.t.mistakes.length?`Takrorlash uchun <b>${sum.t.mistakes.length} ta mashq</b> to‘plandi. Bugun shulardan boshlaymiz.`
    :`Bugun <b>${esc(sum.next.name)}</b>. ${sum.minutes} daqiqa yetarli.`;
  const remindAct=!sum.t.diagnostic?'diagnostic':sum.t.mistakes.length?'review':'start';
  const isSat=sum.id==='sat';
  const bookSub=data.book?`${data.book.title?esc(data.book.title)+' · ':''}${esc(data.book.currentPage)}-bet`:'Kutubxona';
  return `<section class="mh-user" aria-labelledby="mh-hello">
    <header class="mh-top">
      <div class="mh-hello"><small>${esc(dateLine())}</small><b id="mh-hello">${esc(greeting())}, ${esc(name)}</b></div>
      ${askForm('sm','Masala yoz yoki rasm tashla…')}
      <span class="mh-streak${st?'':' zero'}" title="Ketma-ket faol kunlar">${ico('flame')}${st} kun</span>
    </header>
    <div class="mh-grid${revealed?'':' mh-reveal'}">
      <article class="mh-box mh-cont">
        <div class="mh-cont-top">
          <div><div class="mh-label">${esc(cont.label)}</div><h3>${esc(cont.title)}</h3><p>${esc(cont.text)}</p></div>
          ${ring(cont.pct,cont.inner)}
        </div>
        <button type="button" class="mh-btn" data-mh="${cont.act}" aria-label="${esc(cont.btn)}"><span class="mh-t">${esc(cont.btn)}</span>${ico('arrow')}</button>
      </article>
      <article class="mh-box mh-today">
        <div class="mh-box-h"><b>Bugungi reja</b><span>${doneCount} / ${tasks.length} · ${sum.minutes} daq</span></div>
        <div class="mh-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${tasks.length}" aria-valuenow="${doneCount}" aria-label="Bugungi reja"><i style="width:${reduced?Math.round(doneCount/tasks.length*100):0}%" data-w="${Math.round(doneCount/tasks.length*100)}%"></i></div>
        ${tasks.map(t=>`<button type="button" class="mh-task${t.done?' done':''}" data-mh="${t.act}"><span class="mh-cb">${t.done?ico('check'):''}</span><span>${esc(t.label)}</span><small>${esc(t.meta)}</small></button>`).join('')}
      </article>
      <article class="mh-box mh-remind">${edith()}<div><p><b>EDITH:</b> ${remind}</p><button type="button" class="mh-btn sm" data-mh="${remindAct}">Boshlash${ico('arrow')}</button></div></article>
      ${topicsView(sum)}
      <article class="mh-banner mh-span2${isSat?' sat':''}">
        <div>
          <div class="mh-label">${isSat?'SAT Math':'Mock test'}</div>
          <h3>${isSat?'Inglizcha savollar, tushunarli yechimlar':'Milliy sertifikat formatidagi to‘liq mock'}</h3>
          <p>${isSat?'Mavzular bo‘yicha mashq va shaxsiy reja':'Vaqt bilan, haqiqiy formatda · natija va javoblar darhol'}</p>
          <button type="button" class="mh-btn" data-mh="${isSat?'sat':'mock'}">${isSat?'SAT bo‘limini ochish':'Mock’ni boshlash'}${ico('arrow')}</button>
        </div>
        <div class="mh-orb" aria-hidden="true"><b></b><i></i><em>${isSat?'π':'∑'}</em></div>
      </article>
      ${chartView()}
    </div>
    <nav class="mh-quick" aria-label="Tez havolalar">
      <button type="button" class="mh-qk" data-mh="teacher"><span class="mh-tile v">${ico('chat')}</span><span>EDITH bilan gaplash<small>Savol ber, tushun</small></span></button>
      <button type="button" class="mh-qk" data-mh="photo"><span class="mh-tile b">${ico('camera')}</span><span>Rasmdan yechish<small>Suratga ol</small></span></button>
      <button type="button" class="mh-qk" data-mh="books"><span class="mh-tile g">${ico('book')}</span><span>Kitoblar<small>${bookSub}</small></span></button>
      <button type="button" class="mh-qk" data-mh="${isSat?'path':'sat'}"><span class="mh-tile y">${ico(isSat?'route':'target')}</span><span>${isSat?'O‘quv yo‘lim':'SAT Math'}<small>${isSat?`${sum.done}/${TOPICS.length} mavzu`:'Inglizcha mashqlar'}</small></span></button>
    </nav>
  </section>`;
}

/* ---------- render ---------- */
let lastHTML='',revealed=false,authStalled=false;
// A network failure on /api/auth is not a logout; offer a retry instead of an endless skeleton.
setTimeout(()=>{if(!session()){authStalled=true;render();}},8000);
function stalledView(){
  return `<section class="mh-user"><div class="mh-top"><div class="mh-hello"><small>${esc(dateLine())}</small><b>${esc(greeting())}</b></div></div>
    <article class="mh-box mh-empty" role="alert"><p>Hisob ma’lumotlari yuklanmadi. Internet aloqasini tekshirib, qayta urinib ko‘ring.</p><button type="button" class="mh-btn sm" data-mh="retry">Qayta urinish${ico('repeat')}</button></article></section>`;
}
function render(){
  const s=session();
  let html;
  if(!s)html=store.get(localStorage,'mathlvl_signed_in')!=='1'?guestView():authStalled?stalledView():skeletonView();
  else if(!s.loggedIn)html=guestView();
  else{const st=learning();html=st?userView(s,st,profile(s)):skeletonView();}
  if(html===lastHTML)return;
  const active=document.activeElement,keep=active&&root.contains(active)&&active.matches('input')?{id:active.id,value:active.value,pos:active.selectionStart}:null;
  root.innerHTML=html;lastHTML=html;
  if(root.querySelector('.mh-user .mh-grid'))revealed=true;
  if(keep){const el=document.getElementById(keep.id);if(el){el.value=keep.value;el.focus();try{el.setSelectionRange(keep.pos,keep.pos)}catch{};syncAsk(el.form);}}
  if(!reduced)requestAnimationFrame(()=>requestAnimationFrame(()=>{
    root.querySelectorAll('.mh-ring .fg[data-off]').forEach(c=>c.style.strokeDashoffset=c.dataset.off);
    root.querySelectorAll('.mh-bar i[data-w]').forEach(b=>b.style.width=b.dataset.w);
  }));
  maybeOnboard();
}

/* ---------- actions ---------- */
function openSolve(scroll){
  panel.classList.add('mh-solve-open');
  if(scroll)requestAnimationFrame(()=>document.querySelector('#panel-home .dash-solve-section')?.scrollIntoView({behavior:reduced?'auto':'smooth',block:'start'}));
}
function solve(text){
  const field=document.getElementById('solve-text'),btn=document.getElementById('solve-btn');
  if(!field||!btn)return;
  field.value=text;field.dispatchEvent(new Event('input',{bubbles:true}));
  openSolve(true);
  btn.click();
}
function photo(){
  const input=document.getElementById('solve-file');
  if(input)input.click();
}
const go=tab=>window.activateTab?.(tab);
const learn=(fn)=>{const p=profile(session());const api=window.mathlvlLearning;if(api)api[fn](trackFor(p));else go('learning');};
const ACTIONS={
  diagnostic:()=>learn('diagnostic'),start:()=>learn('start'),review:()=>learn('review'),path:()=>learn('open'),
  retry:()=>{authStalled=false;render();setTimeout(()=>{if(!session()){authStalled=true;render();}},8000);(window.refreshMathlvlAuthState||window.refreshAuthState)?.();},
  photo,mock:()=>go('mocktest'),sat:()=>go('sat'),books:()=>go('books'),
  teacher:()=>{if(window.requireMathlvlAuth&&window.requireMathlvlAuth('teacher','teacher')!==true)return;go('teacher');}
};
root.addEventListener('click',e=>{
  const el=e.target.closest('[data-mh]');if(!el||!root.contains(el))return;
  const fn=ACTIONS[el.dataset.mh];if(fn){e.preventDefault();fn();}
});
function syncAsk(form){if(!form)return;form.querySelector('.mh-ask-go').disabled=!form.q.value.trim();}
root.addEventListener('input',e=>{if(e.target.name==='q')syncAsk(e.target.form);});
root.addEventListener('submit',e=>{
  const form=e.target.closest('[data-mh-ask]');if(!form)return;
  e.preventDefault();
  const text=form.q.value.trim();if(!text)return;
  form.q.value='';syncAsk(form);form.q.blur();
  solve(text);
});

// The solver lives below the dashboard and only opens when it is used.
const solveSection=document.querySelector('#panel-home .dash-solve-section');
if(solveSection){
  const head=solveSection.querySelector('.solve-section-head');
  if(head&&!head.querySelector('.mh-solve-close')){
    head.insertAdjacentHTML('beforeend','<button type="button" class="mh-solve-close">Yopish</button>');
    head.querySelector('.mh-solve-close').addEventListener('click',()=>{panel.classList.remove('mh-solve-open');root.scrollIntoView({behavior:reduced?'auto':'smooth',block:'start'});});
  }
}
document.getElementById('solve-file')?.addEventListener('change',e=>{if(e.target.files?.length)openSolve(true);});
document.getElementById('solve-text')?.addEventListener('input',e=>{if(e.target.value.trim())openSolve(false);});
// Keep a guest's problem across the Google redirect; landing.js restores it into #solve-text.
window.addEventListener('click',e=>{
  if(!e.target.closest?.('#solve-btn'))return;
  if(window.MATHLVL_AUTH_STATE?.loggedIn)return;
  const text=document.getElementById('solve-text')?.value.trim();
  if(text)store.set(sessionStorage,PROBLEM_KEY,text.slice(0,2000));
},true);
if(document.getElementById('solve-text')?.value.trim())openSolve(false);

/* ---------- onboarding ---------- */
const onb={el:null,step:0,goal:'national',level:'diagnostic',minutes:20,busy:false,shownFor:''};
function untouched(state){
  return ['sat','national'].every(id=>{const t=state.tracks[id];return !t.sessions.length&&!t.diagnostic&&!t.settings.target&&!t.settings.date&&(t.settings.minutes??15)===15;});
}
function maybeOnboard(){
  const s=session();if(!s?.loggedIn)return closeOnboard();
  const state=learning();if(!state)return;
  const key=goalKey(s);
  if(store.get(localStorage,key)||onb.shownFor===key)return;
  if(!untouched(state)){
    // Existing learner: infer the goal from activity instead of interrupting them.
    const sat=state.tracks.sat,nat=state.tracks.national;
    store.set(localStorage,key,JSON.stringify({goal:sat.sessions.length>nat.sessions.length?'sat':'national',inferred:true,at:Date.now()}));
    lastHTML='';render();return;
  }
  onb.shownFor=key;openOnboard(s);
}
function stepHTML(s){
  const steps=[0,1,2].map(i=>`<i class="${i<=onb.step?'on':''}"></i>`).join('');
  const top=`<div class="mh-onb-top"><button type="button" class="mh-back" data-onb="back" aria-label="Orqaga" ${onb.step?'':'hidden'}>${ico('back')}</button><div class="mh-steps" aria-hidden="true">${steps}</div><button type="button" class="mh-skip" data-onb="skip">O‘tkazish</button></div>`;
  const opt=(val,tile,icon,title,sub,cur)=>`<button type="button" class="mh-opt" role="radio" aria-checked="${cur===val}" data-val="${val}"><span class="mh-tick">${ico('check')}</span><span class="mh-tile ${tile}">${ico(icon)}</span><b>${title}</b><small>${sub}</small></button>`;
  const radio=(val,big,unit,title,sub,cur,badge)=>`<button type="button" class="mh-radio" role="radio" aria-checked="${String(cur)===String(val)}" data-val="${val}">${big?`<span class="mh-big">${big}<small>${unit}</small></span>`:''}<span><b>${title}${badge?`<span class="mh-badge">${badge}</span>`:''}</b><span class="mh-d">${sub}</span></span><span class="mh-dot"></span></button>`;
  let body;
  if(onb.step===0)body=`<div class="mh-edith">${edith()}<p class="mh-say">Salom, <b>${esc(firstName(s))}</b>! Men <b>EDITH</b>. Senga mos reja tuzishim uchun 3 ta savol.</p></div>
    <h2 id="mh-onb-h">Nimaga <em class="mh-s">tayyorlanyapsan?</em></h2>
    <div class="mh-opts" role="radiogroup" aria-labelledby="mh-onb-h" data-group="goal">
      ${opt('national','v','timer','Milliy sertifikat','Imtihon formati, mock',onb.goal)}
      ${opt('sat','y','target','SAT Math','Xorijga tayyorlov',onb.goal)}
      ${opt('school','b','school','Maktab darslari','Mavzularni mustahkamlash',onb.goal)}
      ${opt('self','g','spark','O‘zim uchun','Mantiq va tez hisob',onb.goal)}
    </div>`;
  else if(onb.step===1)body=`<h2 id="mh-onb-h">Darajangni <em class="mh-s">qanday</em> aniqlaymiz?</h2><p class="mh-hint">Diagnostika aniqroq: reja zaif mavzulardan boshlanadi.</p>
    <div class="mh-list" role="radiogroup" aria-labelledby="mh-onb-h" data-group="level">
      ${radio('diagnostic','16','savol','Diagnostikadan o‘taman','Har mavzudan 2 ta savol · ~10 daqiqa',onb.level,'tavsiya')}
      ${radio('beginner','','','Boshlang‘ich','Asoslardan boshlayman',onb.level)}
      ${radio('mid','','','O‘rta','Asoslarni bilaman, mashq kerak',onb.level)}
      ${radio('advanced','','','Yuqori','Murakkab masalalarga tayyorman',onb.level)}
    </div>`;
  else body=`<h2 id="mh-onb-h">Kuniga qancha <em class="mh-s">vaqt</em> ajratasan?</h2><p class="mh-hint">Keyin istalgan payt o‘zgartirasan.</p>
    <div class="mh-list" role="radiogroup" aria-labelledby="mh-onb-h" data-group="minutes">
      ${radio(10,'10','daqiqa','Yengil','Kuniga bitta qisqa mavzu',onb.minutes)}
      ${radio(20,'20','daqiqa','Muvozanatli','Mavzu va mashq',onb.minutes,'tavsiya')}
      ${radio(30,'30+','daqiqa','Jadal','Imtihon yaqin bo‘lsa',onb.minutes)}
    </div>
    <div class="mh-plan">${edith('')}<span>Rejang: <b>${GOAL_LABEL[onb.goal]}</b> · ${onb.level==='diagnostic'?'daraja <b>diagnostikada</b>':`daraja <b>${{beginner:'boshlang‘ich',mid:'o‘rta',advanced:'yuqori'}[onb.level]}</b>`} · kuniga <b>${onb.minutes===30?'30+':onb.minutes} daqiqa</b></span></div>`;
  const label=onb.step<2?'Davom etish':onb.level==='diagnostic'?'Rejamni tuz va diagnostikani boshla':'Rejamni tuz';
  const fresh=onb.painted!==onb.step;onb.painted=onb.step;
  return `${top}<div class="mh-step${fresh?' mh-anim':''}">${body}</div><div class="mh-foot"><p class="mh-err" role="alert"></p><button type="button" class="mh-primary" data-onb="next" ${onb.busy?'disabled':''}>${onb.busy?'Saqlanmoqda…':label}${onb.busy?'':ico('arrow')}</button></div>`;
}
function paint(){
  const s=session();if(!onb.el||!s)return;
  onb.el.querySelector('.mh-onb-card').innerHTML=stepHTML(s);
  onb.el.querySelector('[aria-checked="true"]')?.focus({preventScroll:true});
}
function openOnboard(s){
  if(onb.el)return;
  onb.step=0;onb.painted=-1;onb.goal='national';onb.level='diagnostic';onb.minutes=20;onb.busy=false;
  onb.prevFocus=document.activeElement;
  document.body.insertAdjacentHTML('beforeend',`<div id="mh-onb" role="dialog" aria-modal="true" aria-labelledby="mh-onb-h"><div class="mh-onb-card"></div></div>`);
  onb.el=document.getElementById('mh-onb');
  document.documentElement.style.overflow='hidden';
  paint();
  onb.el.addEventListener('click',onOnbClick);
  onb.el.addEventListener('keydown',onOnbKey);
}
function closeOnboard(){
  if(!onb.el)return;
  onb.el.remove();onb.el=null;document.documentElement.style.overflow='';
  try{onb.prevFocus?.focus?.({preventScroll:true})}catch{}
}
function saveProfile(extra){
  const s=session();if(!s)return;
  store.set(localStorage,goalKey(s),JSON.stringify({goal:onb.goal,level:onb.level,minutes:onb.minutes,at:Date.now(),...extra}));
}
async function finish(){
  if(onb.busy)return;
  const api=window.mathlvlLearning,state=learning();
  const id=trackFor({goal:onb.goal});
  onb.busy=true;paint();
  try{
    if(api&&state){
      const cur=state.tracks[id].settings;
      await api.save({kind:'settings',track:id,settings:{minutes:onb.minutes,language:cur.language||'uz',date:cur.date||'',target:cur.target||''}});
    }
  }catch(err){
    onb.busy=false;paint();
    const e=onb.el?.querySelector('.mh-err');if(e)e.textContent=`Saqlanmadi: ${err.message}. Qayta urinib ko‘ring.`;
    return;
  }
  saveProfile();
  onb.busy=false;closeOnboard();lastHTML='';render();
  if(onb.level==='diagnostic')api?.diagnostic(id);
}
function onOnbClick(e){
  const pick=e.target.closest('[role="radio"]');
  if(pick){const g=pick.parentElement.dataset.group;onb[g]=g==='minutes'?Number(pick.dataset.val):pick.dataset.val;paint();return;}
  const a=e.target.closest('[data-onb]')?.dataset.onb;
  if(a==='skip'){saveProfile({skipped:true});closeOnboard();lastHTML='';render();}
  else if(a==='back'&&onb.step>0){onb.step--;paint();}
  else if(a==='next'){if(onb.step<2){onb.step++;paint();}else finish();}
}
function onOnbKey(e){
  if(e.key==='Escape'&&!onb.busy){e.preventDefault();saveProfile({skipped:true});closeOnboard();lastHTML='';render();return;}
  const radio=e.target.closest?.('[role="radio"]');
  if(radio&&['ArrowDown','ArrowRight','ArrowUp','ArrowLeft'].includes(e.key)){
    e.preventDefault();
    const all=[...radio.parentElement.querySelectorAll('[role="radio"]')];
    const i=(all.indexOf(radio)+(['ArrowDown','ArrowRight'].includes(e.key)?1:-1)+all.length)%all.length;
    all[i].click();
  }
  if(e.key==='Tab'){
    const f=[...onb.el.querySelectorAll('button:not([disabled]):not([hidden])')];if(!f.length)return;
    const first=f[0],last=f[f.length-1];
    if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
    else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
  }
}

/* ---------- wiring ---------- */
panel.classList.add('mh-on');
window.addEventListener('mathlvl:authchange',()=>{lastHTML='';data.mocks=null;data.book=null;data.account='';render();refreshRemote(true);});
window.addEventListener('mathlvl:learning-state',()=>render());
// Refresh after the user comes back to the home tab (e.g. after finishing a mock).
new MutationObserver(()=>{if(panel.classList.contains('active')){refreshRemote();render();}}).observe(panel,{attributes:true,attributeFilter:['class']});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&panel.classList.contains('active'))refreshRemote();});
setInterval(()=>{if(!document.hidden&&panel.classList.contains('active'))render();},60000);
render();
refreshRemote(true);
}
