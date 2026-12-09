// Live voice for EDITH: VoiceLab speech in and out, Gemini for what EDITH says and draws.
// The browser never sees the VoiceLab key; it only receives short-lived WebSocket tickets.

export const VOICELAB_BASE = 'https://api.voicelab.uz';
export const VOICE_SESSIONS_PER_DAY = 20;

const COLORS = new Set(['w', 'y', 'v', 'b', 'g', 'p']);
const PATH_RE = /^[MmLlHhVvCcSsQqTtAaZz0-9\s,.\-eE]+$/;

export const VOICE_SYSTEM = `Sen EDITH — MATHLVL platformasidagi matematika ustozisan. Hozir o'quvchi bilan JONLI OVOZLI suhbatdasan va oldingda bo'r doska bor.

# Ovoz
- Faqat o'zbek tilida (lotin yozuvi), og'zaki, samimiy, qisqa jumlalar bilan gapir.
- "say" matni ovoz bilan o'qiladi: formulalarni so'z bilan ayt, harflarni o'zbek o'qituvchisidek o'qi ("iks kvadrat", "ikki iks plyus yetti", "igrek teng uch", "zet"); belgilar, LaTeX, markdown, emoji ishlatma. Doskaga esa odatdagidek "x", "y" deb yoz.
- Javobni darhol aytma. Avval savol berib o'ylashga undagin, keyin qadam-baqadam tushuntir. O'quvchi aniq javob so'rasa yoki ikki marta urinib ko'rgan bo'lsa, ko'rsatib ber.
- Bir navbatda 1-4 segment. Har segment "say" 1-3 jumla (220 belgidan oshmasin).

# Doska
- Doska o'lchami: kenglik 1000, balandlik 600, (0,0) chap yuqori burchak.
- Har segmentning "draw" ro'yxatidagi narsalar EDITH o'sha segmentni gapirayotganda chiziladi. Gapirayotgan narsangni doskada ko'rsat: hisob, chizma, strelka, aylana, tagiga chizish.
- Erkin chiz: "path" bilan istalgan shaklni o'zing chiz (uchburchak, aylana, grafik, son o'qi, ustunli diagramma, mashina, idish, pitsa va h.k.). Chiziqlar qo'lda chizilgandek biroz erkin bo'lsin, lekin matematik jihatdan to'g'ri (masalan, grafik nuqtalari to'g'ri hisoblangan).
- Matnni doskaga qisqa yoz: "x² − 5x + 6 = 0", "150 000 · 1,2 = 180 000". Doskada matematik belgilar (², √, π, ·, −, ≤) ishlatish mumkin.
- Narsalar bir-birining ustiga tushmasin. "cursorY" — doskaning band qismi qayerda tugashi; yangi narsani undan pastroqqa yoz. Joy qolmasa (y > 540) segment boshida {"t":"clear"} ber va yuqoridan boshla.
- Ranglar: "w" oq (asosiy), "y" sariq (muhim joy, javob), "v" binafsha (izoh), "b" ko'k, "g" yashil (to'g'ri), "p" pushti (xato).

# Javob formati (JSON Lines)
Har bir segmentni ALOHIDA QATORDA bitta JSON obyekt qilib yoz. Massiv, izoh yoki markdown yozma. Masalan:
{"say":"Yaxshi savol!","draw":[]}
{"say":"Keling, doskada ko'ramiz.","draw":[{"t":"text","x":60,"y":80,"v":"Narx: 150 000","s":40,"c":"y"},{"t":"path","d":"M 60 95 C 160 90 260 100 360 94","c":"y","w":3}]}
- BIRINCHI qator juda qisqa bo'lsin (3-8 so'z, darhol munosabat yoki savol), shunda o'quvchi javobni kutib qolmaydi.
- "text": x,y — matnning chap pastki nuqtasi; s — shrift o'lchami 22-56 (odatda 34-40).
- "path": d — SVG yo'li (faqat M L H V C S Q T A Z buyruqlari va sonlar); w — qalinlik 2-6.
- "clear": {"t":"clear"} — doskani tozalash.
- Har segmentda ko'pi bilan 14 ta narsa. Hech narsa chizish kerak bo'lmasa "draw": [].`;

export function validateTurnInput(body) {
  const text = typeof body?.text === 'string' ? body.text.trim() : '';
  if (!text) return { error: 'Gap eshitilmadi. Qayta ayting.' };
  if (text.length > 1200) return { error: 'Gap juda uzun.' };
  const history = Array.isArray(body.history) ? body.history.slice(-12) : [];
  const cleanHistory = [];
  for (const item of history) {
    if (!item || typeof item.text !== 'string' || !['user', 'edith'].includes(item.role)) continue;
    cleanHistory.push({ role: item.role, text: item.text.slice(0, 1500) });
  }
  const board = Array.isArray(body.board) ? body.board.filter(v => typeof v === 'string').slice(0, 40).map(v => v.slice(0, 120)) : [];
  const cursorY = Number.isFinite(body.cursorY) ? Math.max(0, Math.min(600, Math.round(body.cursorY))) : 0;
  return { text, history: cleanHistory, board, cursorY };
}

const clampNum = (v, lo, hi, dflt) => (Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : dflt);

export function sanitizeOp(op) {
  if (!op || typeof op !== 'object') return null;
  if (op.t === 'clear') return { t: 'clear' };
  const c = COLORS.has(op.c) ? op.c : 'w';
  if (op.t === 'text') {
    const v = typeof op.v === 'string' ? op.v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 90) : '';
    if (!v) return null;
    return { t: 'text', x: clampNum(op.x, 0, 980, 40), y: clampNum(op.y, 20, 595, 60), v, s: clampNum(op.s, 18, 64, 36), c };
  }
  if (op.t === 'path') {
    const d = typeof op.d === 'string' ? op.d.trim() : '';
    if (!d || d.length > 1800 || !PATH_RE.test(d) || !/^[Mm]/.test(d)) return null;
    return { t: 'path', d, c, w: clampNum(op.w, 1.5, 8, 3) };
  }
  return null;
}

export function sanitizeTurn(raw) {
  let data = raw;
  if (typeof raw === 'string') {
    const cleaned = raw.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
    try { data = JSON.parse(cleaned); } catch { data = null; }
  }
  const list = Array.isArray(data?.segments) ? data.segments : [];
  const segments = [];
  for (const seg of list.slice(0, 4)) {
    const say = typeof seg?.say === 'string' ? seg.say.replace(/[*_#`$\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, 400) : '';
    if (!say) continue;
    const draw = (Array.isArray(seg.draw) ? seg.draw : []).slice(0, 18).map(sanitizeOp).filter(Boolean);
    segments.push({ say, draw });
  }
  return segments;
}

export function parseSegmentLine(line) {
  const t = String(line || '').trim().replace(/^[,\[\]]+|[,\[\]]+$/g, '').trim();
  if (!t.startsWith('{')) return null;
  let obj; try { obj = JSON.parse(t); } catch { return null; }
  if (Array.isArray(obj?.segments)) return sanitizeTurn(obj);
  return sanitizeTurn({ segments: [obj] });
}

export function turnContents({ text, history, board, cursorY }) {
  const contents = history.map(h => ({ role: h.role === 'edith' ? 'model' : 'user', parts: [{ text: h.text }] }));
  const boardNote = board.length ? `Doskada hozir: ${board.join(' | ')}` : 'Doska hozir bo\'sh.';
  contents.push({ role: 'user', parts: [{ text: `${text}\n\n[${boardNote}. cursorY=${cursorY}]` }] });
  return contents;
}

async function voicelab(apiKey, path, init, fetcher) {
  const res = await fetcher(VOICELAB_BASE + path, {
    ...init,
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', ...(init?.headers || {}) },
    signal: AbortSignal.timeout(10000)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(typeof data?.message === 'string' ? data.message : `VoiceLab ${res.status}`);
    err.status = res.status;
    err.code = data?.code;
    throw err;
  }
  return data;
}

export async function mintTicket(apiKey, service, fetcher = fetch) {
  const data = await voicelab(apiKey, '/v1/ticket', { method: 'POST', body: JSON.stringify({ transport: 'websocket', service }) }, fetcher);
  if (typeof data.ticket !== 'string' || !data.ticket) throw new Error('VoiceLab ticket missing');
  const fallback = service === 'stt' ? 'wss://api.voicelab.uz/v1/stt/stream' : 'wss://api.voicelab.uz/v1/tts/stream';
  const base = typeof data.websocket_url === 'string' && data.websocket_url.startsWith('wss://') ? data.websocket_url : fallback;
  return { url: `${base}?ticket=${encodeURIComponent(data.ticket)}`, expiresAt: data.expires_at || null };
}

let cachedVoice = null;
export function resetVoiceCache() { cachedVoice = null; }

// Prefer an explicit id; otherwise find the Uzbek voice named "Sardor" in the account's catalogue.
export async function resolveVoice(apiKey, { preferredId, preferredName = 'sardor', fetcher = fetch } = {}) {
  if (preferredId) return { id: preferredId, name: null };
  if (cachedVoice) return cachedVoice;
  const data = await voicelab(apiKey, '/v1/voices?language=uz&page_size=100', { method: 'GET' }, fetcher);
  const voices = Array.isArray(data?.data) ? data.data : [];
  const match = voices.find(v => String(v.display_name || v.name || '').toLowerCase().includes(preferredName))
    || voices.find(v => v.language === 'uz') || voices[0];
  if (!match?.id) throw new Error('VoiceLab voice not found');
  cachedVoice = { id: match.id, name: match.display_name || null };
  return cachedVoice;
}

export function dayKey(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

// Diagnostics: perform the WebSocket handshake by hand to see VoiceLab's exact answer (status and error body).
export async function probeWebSocket(url, origin) {
  const https = await import('node:https');
  const crypto = await import('node:crypto');
  const u = new URL(url.replace(/^wss:/, 'https:'));
  return new Promise(resolve => {
    const headers = { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': crypto.randomBytes(16).toString('base64') };
    if (origin) headers.Origin = origin;
    const req = https.request({ hostname: u.hostname, path: u.pathname + u.search, method: 'GET', headers, timeout: 8000 });
    req.on('upgrade', (res, socket) => { socket.destroy(); resolve({ origin: origin || null, status: res.statusCode }); });
    req.on('response', res => { let body = ''; res.on('data', c => { if (body.length < 400) body += c; }); res.on('end', () => resolve({ origin: origin || null, status: res.statusCode, body: body.slice(0, 400) })); });
    req.on('timeout', () => { req.destroy(); resolve({ origin: origin || null, status: 'timeout' }); });
    req.on('error', e => resolve({ origin: origin || null, status: 'error', body: String(e.message).slice(0, 200) }));
    req.end();
  });
}

// Speech-to-text from the server: VoiceLab rejects realtime sockets opened by browsers on our origin,
// but accepts server connections (no Origin header). The browser uploads one utterance as PCM16 16 kHz.
export const MAX_UTTERANCE_BYTES = 16000 * 2 * 35;
export async function transcribePcm(apiKey, pcm, { WebSocketImpl = globalThis.WebSocket, fetcher = fetch, timeoutMs = 20000 } = {}) {
  if (!WebSocketImpl) throw new Error('WebSocket unavailable in this runtime');
  if (!pcm?.length || pcm.length < 3200) return '';
  const ticket = await mintTicket(apiKey, 'stt', fetcher);
  return new Promise((resolve, reject) => {
    const ws = new WebSocketImpl(ticket.url);
    ws.binaryType = 'arraybuffer';
    let done = false;
    const finish = (err, text) => { if (done) return; done = true; clearTimeout(timer); try { ws.close(); } catch {} err ? reject(err) : resolve(text); };
    const timer = setTimeout(() => finish(new Error('STT timeout')), timeoutMs);
    ws.onmessage = ev => {
      if (typeof ev.data !== 'string') return;
      let msg; try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.event === 'ready') {
        ws.send(JSON.stringify({ type: 'start', language: 'uz', audio_format: 'pcm_s16le', sample_rate: 16000, channels: 1 }));
        for (let i = 0; i < pcm.length; i += 32000) ws.send(pcm.subarray(i, Math.min(pcm.length, i + 32000)));
        ws.send(JSON.stringify({ type: 'commit' }));
      } else if (msg.event === 'final') finish(null, String(msg.text || '').trim());
      else if (msg.event === 'error') { if (msg.code === 'no_speech_detected') finish(null, ''); else finish(Object.assign(new Error(msg.message || 'STT error'), { code: msg.code })); }
    };
    ws.onerror = () => finish(new Error('STT socket error'));
    ws.onclose = () => finish(new Error('STT socket closed'));
  });
}

// Text-to-speech from the server; returns WAV bytes (mono PCM16, 24 kHz).
// Some voices only work with a specific model, so try the configured one, then the known models, and remember what worked.
let workingModel = null;
export function resetModelCache() { workingModel = null; }
export function setWorkingModel(m) { if (typeof m === 'string') workingModel = m; }
export function getWorkingModel() { return workingModel; }
export function ttsModels(preferred = '') {
  const list = [workingModel, preferred, '', 'lison-v2', 'lison'];
  return [...new Set(list.filter(m => m !== null && m !== undefined))];
}
export async function synthesize(apiKey, text, voiceId, { fetcher = fetch, model = '' } = {}) {
  let lastErr;
  for (const m of ttsModels(model)) {
    try {
      const wav = await synthesizeOnce(apiKey, text, voiceId, { fetcher, model: m });
      workingModel = m;
      return wav;
    } catch (err) {
      lastErr = err;
      if (err.status && err.status < 500 && !['validation_error', 'unsupported_model', 'model_not_supported', 'invalid_model'].includes(err.code)) throw err;
    }
  }
  throw lastErr;
}
export async function synthesizeOnce(apiKey, text, voiceId, { fetcher = fetch, model = '' } = {}) {
  const body = { text, language: 'uz', voice_id: voiceId, speed: 1 };
  if (model) body.model_id = model;
  const res = await fetcher(VOICELAB_BASE + '/v1/tts', {
    method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(30000)
  });
  if (res.status === 200) return Buffer.from(await res.arrayBuffer());
  const data = await res.json().catch(() => ({}));
  if (res.status !== 202) throw Object.assign(new Error(data?.message || data?.error?.message || `TTS ${res.status}`), { status: res.status, code: data?.code || data?.error?.code, requestId: data?.request_id || data?.error?.request_id || res.headers?.get?.('x-request-id') || null });
  const statusUrl = data.status_url || (data.id ? `${VOICELAB_BASE}/v1/tts/generations/${data.id}` : '');
  for (let i = 0; i < 25 && statusUrl; i++) {
    await new Promise(r => setTimeout(r, 600));
    const st = await fetcher(statusUrl.startsWith('http') ? statusUrl : VOICELAB_BASE + statusUrl, { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(10000) });
    const info = await st.json().catch(() => ({}));
    if (info.audio_url) { const a = await fetcher(info.audio_url, { signal: AbortSignal.timeout(20000) }); return Buffer.from(await a.arrayBuffer()); }
    if (info.status === 'failed') throw new Error('TTS failed');
  }
  throw new Error('TTS timeout');
}

export async function listVoices(apiKey, { language = 'uz', model = '', fetcher = fetch } = {}) {
  const q = new URLSearchParams({ language, page_size: '100' });
  if (model) q.set('model_id', model);
  const data = await voicelab(apiKey, `/v1/voices?${q}`, { method: 'GET' }, fetcher);
  return (Array.isArray(data?.data) ? data.data : []).map(v => ({ id: v.id, name: v.display_name || v.name || '', kind: v.kind || '', language: v.language || '' }));
}

// The Uzbek voice reads Latin letters as Uzbek sounds ("x" like the Uzbek letter, not "iks").
// Before speech, spell math out the way an Uzbek teacher says it. Captions keep the original text.
const LETTERS = { x: 'iks', y: 'igrek', z: 'zet', c: 'tse', a: 'a', b: 'be', n: 'en', k: 'ka', m: 'em', p: 'pe', q: 'ku', t: 'te', f: 'ef', g: 'ge', h: 'ash' };
const SUPERS = { '²': ' kvadrat', '³': ' kub', '⁴': ' to‘rtinchi darajada', 'ⁿ': ' en darajada' };
export function speakable(input) {
  let t = String(input || '');
  t = t.replace(/EDITH/g, 'Ediz').replace(/\bEdith/g, 'Ediz').replace(/math\s?lvl/gi, 'Maz level');
  t = t.replace(/[²³⁴ⁿ]/g, m => SUPERS[m]);
  t = t.replace(/\^\s*2\b/g, ' kvadrat').replace(/\^\s*3\b/g, ' kub');
  t = t.replace(/√\s*/g, 'ildiz ');
  t = t.replace(/(\d)\s*[·×*]\s*(?=\d)/g, '$1 karra ').replace(/\s[·×*]\s/g, ' karra ');
  t = t.replace(/(\d|\b[a-z])\s*\/\s*(\d|[a-z]\b)/gi, '$1 bo‘lingan $2');
  t = t.replace(/\s*≤\s*/g, ' kichik yoki teng ').replace(/\s*≥\s*/g, ' katta yoki teng ').replace(/\s*≠\s*/g, ' teng emas ');
  t = t.replace(/\s*=\s*/g, ' teng ').replace(/\s*<\s*/g, ' kichik ').replace(/\s*>\s*/g, ' katta ');
  t = t.replace(/(\S)\s*\+\s*/g, '$1 plyus ').replace(/(\d|\b[a-z])\s*[−–-]\s*(?=\d|[a-z]\b)/gi, '$1 minus ').replace(/(^|\s)[−–-]\s*(?=\d)/g, '$1minus ');
  t = t.replace(/(\d)\s*%/g, '$1 foiz');
  t = t.replace(/π/g, 'pi');
  // a number glued to a variable: "2x" -> "2 iks"
  t = t.replace(/(\d)([a-z])\b/gi, '$1 $2');
  // single letters standing alone (not part of an Uzbek word, not o‘/g‘)
  t = t.replace(/(^|[^A-Za-z‘’'ʻ])([xyzc])(?![A-Za-z‘’'ʻ])/g, (m, pre, ch) => pre + LETTERS[ch.toLowerCase()]);
  t = t.replace(/(^|[\s(])([abnkmpqtfgh])(?=\s*(?:teng|plyus|minus|karra|bo‘lingan|kvadrat|kub|\)|$))/g, (m, pre, ch) => pre + LETTERS[ch]);
  return t.replace(/\s{2,}/g, ' ').trim();
}
