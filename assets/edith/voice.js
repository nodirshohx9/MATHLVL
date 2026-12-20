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

const VAD = { start: 0.018, bargeIn: 0.06, startMs: 160, bargeMs: 340, bargeGraceMs: 700, silenceMs: 650, minSpeechMs: 320, prerollFrames: 15 };
let s = null; // live session state

function setState(state, text) {
  if (!s) return;
  if (state === 'speaking' && s.state !== 'speaking') s.speakingSince = performance.now();
  s.state = state;
  dialog.dataset.state = state;
  if (s.needsTap && !text) { statusEl.textContent = 'Ovozni yoqish uchun oynaga bir marta bosing'; return; }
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
    // Right after EDITH starts talking the echo canceller is still adjusting and her own voice can
    // leak into the microphone; ignore it then, or she cuts herself off and the reply is lost.
    if (s.state === 'speaking' && now - (s.speakingSince || 0) < VAD.bargeGraceMs) { s.loudSince = null; return; }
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

function pcmChunk(ctx, b64) {
  const bin = atob(b64), n = bin.length >> 1;
  const buf = ctx.createBuffer(1, n, 24000), ch = buf.getChannelData(0);
  for (let i = 0; i < n; i++) { let v = bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8); if (v & 0x8000) v -= 0x10000; ch[i] = v / 0x8000; }
  return buf;
}

async function transcribe(frames) {
  // One streaming request per turn: the server listens, then streams EDITH's sentences and their audio.
  const mine = ++s.turnId;
  s.heardId = mine;
  const tSent = performance.now();
  setState('thinking', 'O‘ylayapman…');
  const abort = new AbortController();
  s.abort = abort;
  // If the server never answers (network drop, function time limit), give the turn back instead of
  // leaving EDITH "thinking" with the microphone ignored.
  let timedOut = false;
  const watchdog = setTimeout(() => { timedOut = true; abort.abort(); }, 75000);
  const segs = []; // { say, draw, chunks: AudioBuffer[], ended, started, failed }
  let cur = 0, heard = '', said = [], firstPlay = 0, errMsg = '', silent = 0;
  const pump = () => {
    if (!s || mine !== s.turnId) return;
    const ctx = s.ctx;
    if (ctx.state !== 'running') unlockAudio();
    while (cur < segs.length && segs[cur]) {
      const seg = segs[cur];
      if (!seg.captioned) { seg.captioned = true; caption('edith', seg.say); said.push(seg.say); }
      while (seg.chunks.length) {
        const buf = seg.chunks.shift();
        const at = Math.max(s.playEnd || 0, ctx.currentTime + 0.03);
        const src = ctx.createBufferSource();
        src.buffer = buf; src.connect(ctx.destination); src.start(at);
        s.sources.push(src);
        if (!seg.started) {
          seg.started = true;
          if (!firstPlay) { firstPlay = performance.now(); console.info('EDITH: first audio after', Math.round(firstPlay - tSent), 'ms'); }
          if (s.state !== 'speaking') setState('speaking');
          const draw = seg.draw;
          setTimeout(() => { if (s && mine === s.turnId) board.draw(draw); }, Math.max(0, (at - ctx.currentTime) * 1000));
        }
        s.playEnd = at + buf.duration;
      }
      if (seg.failed && !seg.started) { seg.started = true; silent++; board.draw(seg.draw); }
      if (!seg.ended) return;
      if (seg.started) s.playEnd = (s.playEnd || 0) + 0.1;
      cur++;
    }
  };
  try {
    const res = await fetch('/api/chat?action=voice-reply', {
      method: 'POST', credentials: 'same-origin', signal: abort.signal, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ audio: toBase64(frames), history: s.history.slice(-10), board: board.summary(), cursorY: board.cursorY() })
    });
    if (!res.ok || !res.body) { const d = await res.json().catch(() => ({})); throw new Error(d.message || d.error || 'Xatolik yuz berdi.'); }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
        if (!line.trim() || !s || mine !== s.turnId) continue;
        let ev; try { ev = JSON.parse(line); } catch { continue; }
        if (ev.type === 'empty') { clearTimeout(watchdog); setState('listening', 'Eshitmadim, qayta ayting'); return; }
        if (ev.type === 'heard') { heard = ev.text; caption('user', ev.text); }
        else if (ev.type === 'segment') segs[ev.i] = { say: ev.say, draw: ev.draw, chunks: [], ended: false, started: false, failed: false };
        else if (ev.type === 'pcm' && segs[ev.i]) { segs[ev.i].chunks.push(pcmChunk(s.ctx, ev.data)); pump(); }
        else if (ev.type === 'audio' && segs[ev.i]) {
          const seg = segs[ev.i];
          if (ev.wav) { try { const bin = atob(ev.wav), bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i); seg.chunks.push(await s.ctx.decodeAudioData(bytes.buffer)); } catch { seg.failed = true; } }
          if (ev.error) seg.failed = true;
          seg.ended = true;
          pump();
        } else if (ev.type === 'timing') { s.lastTiming = ev; console.info('EDITH timing (ms):', ev); }
        else if (ev.type === 'error') { errMsg = ev.message || 'Xatolik yuz berdi.'; statusEl.textContent = errMsg; }
      }
    }
    clearTimeout(watchdog);
    if (!s || mine !== s.turnId) return;
    for (const seg of segs) if (seg && !seg.ended) { seg.ended = true; if (!seg.started) seg.failed = true; }
    pump();
    if (heard && said.length) s.history.push({ role: 'user', text: heard }, { role: 'edith', text: said.join(' ') });
    // Say why there was no voice, and keep the reason on screen until the student speaks again.
    const note = errMsg
      || (heard && !said.length ? 'EDITH javob bera olmadi. Qayta ayting.' : '')
      || (silent ? 'Ovoz chiqmadi, javob yozuvda ko‘rsatildi' : '');
    const waitMs = Math.max(0, ((s.playEnd || 0) - s.ctx.currentTime) * 1000);
    setTimeout(() => {
      if (s && mine === s.turnId && (s.state === 'speaking' || s.state === 'thinking')) { s.sources = []; setState(s.muted ? 'muted' : 'listening', note || undefined); }
    }, waitMs + 100);
  } catch (err) {
    clearTimeout(watchdog);
    if (!s || mine !== s.turnId) return;
    if (err?.name === 'AbortError' && !timedOut) return; // the student talked over EDITH
    for (const src of s.sources) { try { src.stop(); } catch {} }
    s.sources = []; s.playEnd = 0;
    setState(s.muted ? 'muted' : 'listening', timedOut ? 'Javob kechikdi. Qayta ayting.' : (err instanceof TypeError || !err?.message) ? 'Aloqa uzildi. Qayta ayting.' : err.message);
  }
}

function interrupt() {
  if (!s) return;
  s.turnId++;
  for (const src of s.sources) { try { src.stop(); } catch {} }
  s.sources = []; s.playEnd = 0;
  try { s.abort?.abort(); } catch {}
  board.skip();
}

// The audio output can stop on its own (another app took the sound, a call, the tab was hidden).
// Try to wake it; if the browser wants a tap first, ask for one instead of speaking into silence.
function unlockAudio() {
  if (!s?.ctx || s.ctx.state === 'running' || s.ctx.state === 'closed') return Promise.resolve(true);
  if (s.unlocking) return s.unlocking;
  const cur = s;
  // resume() can stay pending until the next tap, so do not wait on it for long.
  const waited = new Promise(r => setTimeout(r, 800));
  cur.unlocking = Promise.race([cur.ctx.resume().catch(() => {}), waited]).then(() => cur.ctx.state === 'running').then(ok => {
    cur.unlocking = null;
    if (!ok && s === cur) { cur.needsTap = true; statusEl.textContent = 'Ovozni yoqish uchun oynaga bir marta bosing'; }
    return ok;
  });
  return cur.unlocking;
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
  // Create and unlock the audio output inside the click itself: browsers (Safari above all) keep an
  // AudioContext made later, after an await, suspended, and EDITH's replies would then play silently.
  try { s.ctx = new AudioContext(); } catch { s = null; alert('Brauzeringiz ovozli suhbatni qo‘llamaydi.'); return; }
  s.ctx.resume().catch(() => {});
  s.ctx.onstatechange = () => { if (s && s.ctx.state !== 'running' && s.ctx.state !== 'closed') unlockAudio(); };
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
// Any tap inside the call window counts as the gesture a suspended audio output needs.
dialog?.addEventListener('pointerdown', () => {
  if (!s?.ctx || s.ctx.state === 'running') return;
  s.ctx.resume().then(() => { if (s?.needsTap) { s.needsTap = false; setState(s.state); } }).catch(() => {});
});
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
