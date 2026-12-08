// EDITH live voice: listen (VoiceLab STT) → think (/api/chat voice-turn) → speak (VoiceLab TTS) while drawing on the board.
import { createBoard } from './board.js';
import { TOPICS, QUESTION_MAP, mastery, orderedTopics } from '../learning/curriculum.js';

const $ = id => document.getElementById(id);
const dialog = $('edith-live');
const statusEl = $('edith-live-status');
const captionsEl = $('edith-captions');
const timerEl = $('edith-live-timer');
const micBtn = dialog?.querySelector('[data-edith-mic]');
const board = dialog ? createBoard($('edith-board-svg')) : null;

const VAD = { start: 0.018, bargeIn: 0.05, startMs: 160, bargeMs: 260, silenceMs: 850, minSpeechMs: 320, prerollFrames: 15 };
let s = null; // live session state

function setState(state, text) {
  if (!s) return;
  s.state = state;
  dialog.dataset.state = state;
  statusEl.textContent = text || { connecting: 'Ulanmoqda…', listening: 'Tinglayapman', thinking: 'O‘ylayapman…', speaking: 'EDITH gapiryapti', muted: 'Mikrofon o‘chiq', error: 'Xatolik' }[state] || '';
}

function caption(role, text) {
  const div = document.createElement('div');
  div.className = `edith-caption is-${role}`;
  const label = document.createElement('span');
  label.textContent = role === 'user' ? 'SIZ' : 'EDITH';
  div.append(label, document.createTextNode(text));
  captionsEl.appendChild(div);
  while (captionsEl.children.length > 4) captionsEl.firstElementChild.remove();
  captionsEl.scrollTop = captionsEl.scrollHeight;
}

async function api(action, body) {
  const res = await fetch(`/api/chat?action=${action}`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.message || data.error || 'Xatolik yuz berdi.'), { status: res.status, code: data.error });
  return data;
}

// ---------- listening ----------
async function openStt() {
  const { stt } = s.sttTicket ? { stt: s.sttTicket } : await api('voice-ticket');
  s.sttTicket = null;
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(stt.url);
    ws.binaryType = 'arraybuffer';
    let ready = false;
    ws.onmessage = ev => {
      if (typeof ev.data !== 'string') return;
      let msg; try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.event === 'ready' && !ready) {
        ready = true;
        ws.send(JSON.stringify({ type: 'start', language: 'uz', audio_format: 'pcm_s16le', sample_rate: 16000, channels: 1, word_timestamps: false }));
        resolve(ws);
      } else if (msg.event === 'final') {
        onTranscript(String(msg.text || '').trim());
      } else if (msg.event === 'error') {
        console.warn('EDITH STT', msg.code, msg.message);
        if (!ready) reject(new Error(msg.message || 'STT'));
        else if (s?.state === 'thinking' && !s.turnBusy) setState('listening');
      }
    };
    ws.onerror = () => {};
    ws.onclose = ev => { if (!ready) { console.warn('EDITH STT closed', ev.code, ev.reason); reject(new Error('Nutqni tanish xizmatiga ulanib bo‘lmadi. Birozdan keyin qayta urinib ko‘ring.')); } if (s && s.stt === ws) s.stt = null; };
    setTimeout(() => { if (!ready) { try { ws.close(); } catch {} reject(new Error('STT javob bermadi')); } }, 8000);
  });
}

async function ensureStt() {
  if (s.stt && s.stt.readyState === WebSocket.OPEN) return s.stt;
  if (!s.sttOpening) s.sttOpening = openStt().then(ws => { s.stt = ws; return ws; }).finally(() => { if (s) s.sttOpening = null; });
  return s.sttOpening;
}

function onFrame({ pcm, rms }) {
  if (!s || s.muted) return;
  const now = performance.now();
  const loud = rms > (s.state === 'speaking' ? VAD.bargeIn : VAD.start);
  s.preroll.push(pcm);
  if (s.preroll.length > VAD.prerollFrames) s.preroll.shift();

  if (!s.inSpeech) {
    if (loud) { s.loudSince ??= now; } else s.loudSince = null;
    const need = s.state === 'speaking' ? VAD.bargeMs : VAD.startMs;
    if (s.loudSince && now - s.loudSince >= need && (s.state === 'listening' || s.state === 'speaking')) {
      if (s.state === 'speaking') interrupt();
      s.inSpeech = true; s.speechStart = now; s.lastLoud = now; s.loudSince = null;
      s.segment = s.preroll.splice(0);
      setState('listening', 'Eshityapman…');
      ensureStt().catch(err => fail(err));
    }
    return;
  }
  s.segment.push(pcm);
  if (loud) s.lastLoud = now;
  if (s.stt && s.stt.readyState === WebSocket.OPEN) { for (const f of s.segment.splice(0)) s.stt.send(f); }
  if (now - s.lastLoud > VAD.silenceMs) {
    s.inSpeech = false;
    if (s.lastLoud - s.speechStart < VAD.minSpeechMs) { s.segment = []; setState('listening'); return; }
    finishSegment();
  }
}

async function finishSegment() {
  setState('thinking');
  try {
    const ws = await ensureStt();
    for (const f of s.segment.splice(0)) ws.send(f);
    ws.send(JSON.stringify({ type: 'commit' }));
  } catch (err) { fail(err); }
}

function onTranscript(text) {
  if (!s) return;
  if (!text) { setState('listening'); return; }
  caption('user', text);
  turn(text);
}

// ---------- thinking ----------
async function turn(text) {
  if (!s) return;
  const mine = ++s.turnId;
  s.turnBusy = true;
  setState('thinking');
  try {
    const data = await api('voice-turn', { text, history: s.history.slice(-10), board: board.summary(), cursorY: board.cursorY() });
    if (!s || mine !== s.turnId) return;
    s.history.push({ role: 'user', text }, { role: 'edith', text: data.segments.map(x => x.say).join(' ') });
    await speak(data, mine);
  } catch (err) {
    if (!s || mine !== s.turnId) return;
    statusEl.textContent = err.message;
    setTimeout(() => s && s.state !== 'speaking' && setState('listening'), 2500);
  } finally {
    if (s && mine === s.turnId) s.turnBusy = false;
  }
}

// ---------- speaking ----------
function openTts(ticket, text, voiceId, model) {
  const chunks = [];
  const job = { chunks, done: false, failed: false, ws: null, onChunk: null };
  const ws = new WebSocket(ticket.url);
  ws.binaryType = 'arraybuffer';
  job.ws = ws;
  ws.onmessage = ev => {
    if (typeof ev.data !== 'string') { chunks.push(ev.data); job.onChunk?.(); return; }
    let msg; try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.event === 'ready') {
      const body = { text, language: 'uz', voice_id: voiceId, speed: 1 };
      if (model) body.model_id = model;
      ws.send(JSON.stringify(body));
    } else if (msg.event === 'done' || msg.event === 'interrupted') { job.done = true; job.onChunk?.(); try { ws.close(); } catch {} }
    else if (msg.event === 'error') { console.warn('EDITH TTS', msg.code, msg.message); job.failed = true; job.done = true; job.onChunk?.(); }
  };
  ws.onerror = () => { job.failed = true; job.done = true; job.onChunk?.(); };
  ws.onclose = () => { job.done = true; job.onChunk?.(); };
  return job;
}

function pcmToBuffer(ctx, data) {
  const pcm = new Int16Array(data.byteLength >> 1);
  new Uint8Array(pcm.buffer).set(new Uint8Array(data, 0, pcm.length * 2));
  const buf = ctx.createBuffer(1, pcm.length, 24000);
  const ch = buf.getChannelData(0);
  for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 0x8000;
  return buf;
}

async function speak(data, mine) {
  const ctx = s.ctx;
  // Open every segment's socket now so later segments are ready when earlier ones finish.
  const jobs = data.segments.map((seg, i) => openTts(data.tts[i], seg.say, data.voiceId, data.model));
  s.jobs = jobs;
  setState('speaking');
  let at = Math.max(ctx.currentTime + 0.05, s.playEnd || 0);
  for (let i = 0; i < jobs.length; i++) {
    if (!s || mine !== s.turnId) return;
    const job = jobs[i], seg = data.segments[i];
    let started = false, read = 0;
    caption('edith', seg.say);
    while (true) {
      while (read < job.chunks.length) {
        const buf = pcmToBuffer(ctx, job.chunks[read++]);
        if (!buf.length) continue;
        const src = ctx.createBufferSource();
        src.buffer = buf; src.connect(ctx.destination);
        at = Math.max(at, ctx.currentTime + 0.02);
        src.start(at);
        s.sources.push(src);
        if (!started) { started = true; const delay = Math.max(0, (at - ctx.currentTime) * 1000); setTimeout(() => { if (s && mine === s.turnId) board.draw(seg.draw); }, delay); }
        at += buf.duration;
      }
      if (job.done && read >= job.chunks.length) break;
      await new Promise(r => { job.onChunk = r; setTimeout(r, 400); });
      if (!s || mine !== s.turnId) return;
    }
    if (!started) board.draw(seg.draw); // no audio (TTS failed): still show the board
    if (job.failed && !started) statusEl.textContent = 'Ovoz chiqmadi, doskaga yozdim.';
  }
  s.playEnd = at;
  const waitMs = Math.max(0, (at - ctx.currentTime) * 1000);
  setTimeout(() => { if (s && mine === s.turnId && s.state === 'speaking') { s.sources = []; setState(s.muted ? 'muted' : 'listening'); } }, waitMs + 150);
}

function interrupt() {
  if (!s) return;
  s.turnId++;
  for (const src of s.sources) { try { src.stop(); } catch {} }
  s.sources = []; s.playEnd = 0;
  for (const job of s.jobs || []) { try { job.ws.send(JSON.stringify({ action: 'interrupt' })); job.ws.close(); } catch {} }
  s.jobs = [];
  board.skip();
}

// ---------- session ----------
function fail(err) {
  console.warn('EDITH voice', err);
  if (!s) return;
  setState('error', err?.message || 'Ulanishda xatolik.');
}

async function start() {
  if (!dialog || s) return;
  if (window.requireMathlvlAuth?.('generic', 'teacher') !== true) return;
  if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode) { alert('Brauzeringiz ovozli suhbatni qo‘llamaydi. Chrome yoki Safari’ning yangi versiyasidan foydalaning.'); return; }
  s = { state: 'connecting', history: [], preroll: [], segment: [], sources: [], jobs: [], turnId: 0, muted: false, startedAt: Date.now() };
  captionsEl.textContent = '';
  board.clear();
  dialog.showModal();
  setState('connecting');
  try {
    const [stream, session] = await Promise.all([
      navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }),
      api('voice-session')
    ]);
    if (!s) { stream.getTracks().forEach(t => t.stop()); return; }
    s.stream = stream;
    s.sttTicket = session.stt;
    s.ctx = new AudioContext();
    await s.ctx.audioWorklet.addModule('/assets/edith/mic-worklet.js');
    const src = s.ctx.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(s.ctx, 'edith-mic');
    node.port.onmessage = e => onFrame(e.data);
    src.connect(node);
    s.node = node;
    await ensureStt();
    s.timer = setInterval(() => {
      const sec = Math.floor((Date.now() - s.startedAt) / 1000);
      timerEl.textContent = `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
      if (sec >= 20 * 60) stop();
    }, 1000);
    setState('listening', 'Gapiring, men tinglayapman');
    caption('edith', 'Salom! Qaysi masala yoki mavzuni birga tushunamiz?');
  } catch (err) {
    const msg = err?.name === 'NotAllowedError' ? 'Mikrofonga ruxsat berilmadi. Brauzer sozlamalaridan ruxsat bering.'
      : err?.code === 'not_configured' ? 'Ovozli suhbat tez orada ishga tushadi. Hozircha yozma chatdan foydalaning.'
      : err?.message || 'Ulanib bo‘lmadi.';
    setState('error', msg);
  }
}

function stop() {
  if (!s) return;
  const cur = s; s = null;
  clearInterval(cur.timer);
  for (const src of cur.sources) { try { src.stop(); } catch {} }
  for (const job of cur.jobs || []) { try { job.ws.close(); } catch {} }
  try { cur.stt?.close(); } catch {}
  cur.stream?.getTracks().forEach(t => t.stop());
  try { cur.node?.disconnect(); } catch {}
  cur.ctx?.close().catch(() => {});
  board.skip();
  if (dialog.open) dialog.close();
  timerEl.textContent = '00:00';
}

function toggleMic() {
  if (!s) return;
  s.muted = !s.muted;
  micBtn.setAttribute('aria-pressed', String(s.muted));
  micBtn.setAttribute('aria-label', s.muted ? 'Mikrofonni yoqish' : 'Mikrofonni o‘chirish');
  if (s.muted) { s.inSpeech = false; s.segment = []; }
  if (s.state !== 'speaking' && s.state !== 'thinking') setState(s.muted ? 'muted' : 'listening');
}

document.addEventListener('click', e => {
  if (e.target.closest('[data-edith-voice-start]')) { e.preventDefault(); start(); return; }
  if (e.target.closest('[data-edith-voice-end]')) { stop(); return; }
  if (e.target.closest('[data-edith-voice-text]')) { stop(); document.getElementById('chat-input')?.focus(); return; }
  if (e.target.closest('[data-edith-mic]')) { toggleMic(); return; }
  if (e.target.closest('[data-edith-board-clear]')) { board?.clear(); }
});
dialog?.addEventListener('cancel', e => { e.preventDefault(); stop(); });
window.addEventListener('pagehide', stop);

// ---------- welcome screen: greeting and cards from the learning path ----------
function greet(user) {
  const h = $('edith-greeting');
  if (!h) return;
  const first = String(user?.name || '').trim().split(/\s+/)[0];
  h.textContent = first && !first.includes('@') ? `Salom, ${first}. Bugun nimani tushunamiz?` : 'Bugun nimani tushunamiz?';
}
window.addEventListener('mathlvl:authchange', e => greet(e.detail));
if (window.MATHLVL_AUTH_STATE?.user) greet(window.MATHLVL_AUTH_STATE.user);

function setCard(el, kicker, title, sub, prompt) {
  if (!el) return;
  el.querySelector('small').textContent = kicker;
  el.querySelector('b').textContent = title;
  el.querySelector('span').textContent = sub;
  el.dataset.prompt = prompt;
}
window.addEventListener('mathlvl:learning-state', e => {
  const track = e.detail?.state?.tracks?.sat;
  if (!track?.diagnostic) return;
  const next = orderedTopics(track)[0];
  if (next) setCard($('edith-card-topic'), 'BUGUNGI MAVZU', next.name, (mastery(track, next.id) === null ? 'Hali boshlanmagan' : `Natijangiz: ${mastery(track, next.id)}%`) + ' · qisqa tushuntirish', `Menga "${next.name}" mavzusini sodda tilda, yechilgan misol bilan tushuntir. Keyin bitta oson savol ber.`);
  const q = QUESTION_MAP.get(track.mistakes?.[0]);
  if (q) setCard($('edith-card-practice'), 'XATONI TUSHUNISH', TOPICS.find(t => t.id === q.topic)?.name || 'Xato', q.uz, `Men bu masalada xato qildim: ${q.uz}. Javobni darhol aytma, qayerda adashganimni topishga yordam ber.`);
});
