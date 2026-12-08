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
// VoiceLab refuses realtime sockets from browsers on our origin, so each utterance goes to our server.
const MAX_FRAMES = 50 * 30; // 20 ms frames, 30 s cap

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
    }
    return;
  }
  s.segment.push(pcm);
  if (loud) s.lastLoud = now;
  if (now - s.lastLoud > VAD.silenceMs || s.segment.length >= MAX_FRAMES) {
    s.inSpeech = false;
    if (s.lastLoud - s.speechStart < VAD.minSpeechMs) { s.segment = []; setState('listening'); return; }
    const frames = s.segment.splice(0);
    transcribe(frames);
  }
}

function toBase64(frames) {
  let total = 0;
  for (const f of frames) total += f.byteLength;
  const bytes = new Uint8Array(total);
  let off = 0;
  for (const f of frames) { bytes.set(new Uint8Array(f), off); off += f.byteLength; }
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function transcribe(frames) {
  const mine = ++s.heardId;
  setState('thinking', 'Tushunyapman…');
  try {
    const { text } = await api('voice-stt', { audio: toBase64(frames) });
    if (!s || mine !== s.heardId) return;
    if (!text) { setState('listening', 'Eshitmadim, qayta ayting'); return; }
    caption('user', text);
    turn(text);
  } catch (err) {
    if (!s || mine !== s.heardId) return;
    statusEl.textContent = err.message;
    setTimeout(() => s && s.state === 'thinking' && setState('listening'), 2500);
  }
}

// ---------- thinking ----------
async function turn(text) {
  if (!s) return;
  const mine = ++s.turnId;
  setState('thinking');
  try {
    const data = await api('voice-turn', { text, history: s.history.slice(-10), board: board.summary(), cursorY: board.cursorY() });
    if (!s || mine !== s.turnId) return;
    s.history.push({ role: 'user', text }, { role: 'edith', text: data.segments.map(x => x.say).join(' ') });
    await speak(data.segments, mine);
  } catch (err) {
    if (!s || mine !== s.turnId) return;
    statusEl.textContent = err.message;
    setTimeout(() => s && s.state !== 'speaking' && setState('listening'), 2500);
  }
}

// ---------- speaking ----------
async function fetchAudio(text, signal) {
  const res = await fetch('/api/chat?action=voice-tts', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }), signal });
  if (!res.ok) throw new Error('tts');
  return s.ctx.decodeAudioData(await res.arrayBuffer());
}

async function speak(segments, mine) {
  const ctx = s.ctx;
  const abort = new AbortController();
  s.abort = abort;
  // Request every segment's audio at once so later sentences are ready when earlier ones end.
  const audios = segments.map(seg => fetchAudio(seg.say, abort.signal).catch(() => null));
  setState('speaking');
  let at = Math.max(ctx.currentTime + 0.05, s.playEnd || 0);
  for (let i = 0; i < segments.length; i++) {
    const buf = await audios[i];
    if (!s || mine !== s.turnId) return;
    const seg = segments[i];
    caption('edith', seg.say);
    if (!buf) { board.draw(seg.draw); statusEl.textContent = 'Ovoz chiqmadi, doskaga yozdim.'; continue; }
    const src = ctx.createBufferSource();
    src.buffer = buf; src.connect(ctx.destination);
    at = Math.max(at, ctx.currentTime + 0.03);
    src.start(at);
    s.sources.push(src);
    const delay = Math.max(0, (at - ctx.currentTime) * 1000);
    setTimeout(() => { if (s && mine === s.turnId) board.draw(seg.draw); }, delay);
    at += buf.duration + 0.15;
  }
  s.playEnd = at;
  const waitMs = Math.max(0, (at - ctx.currentTime) * 1000);
  setTimeout(() => { if (s && mine === s.turnId && s.state === 'speaking') { s.sources = []; setState(s.muted ? 'muted' : 'listening'); } }, waitMs + 100);
}

function interrupt() {
  if (!s) return;
  s.turnId++;
  for (const src of s.sources) { try { src.stop(); } catch {} }
  s.sources = []; s.playEnd = 0;
  try { s.abort?.abort(); } catch {}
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
  s = { state: 'connecting', history: [], preroll: [], segment: [], sources: [], turnId: 0, heardId: 0, muted: false, startedAt: Date.now() };
  captionsEl.textContent = '';
  board.clear();
  dialog.showModal();
  setState('connecting');
  try {
    const [stream] = await Promise.all([
      navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }),
      api('voice-session')
    ]);
    if (!s) { stream.getTracks().forEach(t => t.stop()); return; }
    s.stream = stream;
    s.ctx = new AudioContext();
    await s.ctx.audioWorklet.addModule('/assets/edith/mic-worklet.js');
    const src = s.ctx.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(s.ctx, 'edith-mic');
    node.port.onmessage = e => onFrame(e.data);
    src.connect(node);
    s.node = node;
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
  try { cur.abort?.abort(); } catch {}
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
