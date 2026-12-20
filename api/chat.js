import {memoryRequest} from '../lib/memory.js';
import { validateChat, outputLimit } from '../lib/chat-limits.js';
import { aiCost, consumeAiUsage, getAiUsage, hasPlus } from '../lib/ai-usage.js';
import { teacherSystem } from '../lib/teacher.js';
import crypto from 'crypto';
import { requestGeminiWithFallback, requestGeminiStreamWithFallback } from '../lib/gemini-request.js';
import { VOICE_SYSTEM, VOICE_SESSIONS_PER_DAY, validateTurnInput, sanitizeTurn, turnContents, resolveVoice, transcribePcm, synthesize, synthesizeOnce, listVoices, parseSegmentLine, parseVoiceLine, takeJsonObjects, setWorkingModel, getWorkingModel, speakable, streamSpeech, isOutOfCredit, pcmToWav, audioTurnContents, MAX_UTTERANCE_BYTES, dayKey as voiceDayKey } from '../lib/voice.js';

export const config = { maxDuration: 60 };

const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL;
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;

function parseCookies(header) {
  const cookies = {};
  (header || '').split(';').forEach(pair => {
    const idx = pair.indexOf('=');
    if (idx === -1) return;
    try { try { cookies[pair.slice(0, idx).trim()] = decodeURIComponent(pair.slice(idx + 1).trim()); } catch {} } catch {}
  });
  return cookies;
}

function verifySession(req) {
  const token = parseCookies(req.headers.cookie).nova_session;
  const secret = process.env.SESSION_SECRET;
  if (!token || !secret) return null;
  const [data, sig] = token.split('.');
  if (!data || !sig) return null;
  const expected = crypto.createHmac('sha256', secret).update(data).digest('hex');
  if (!/^[a-f0-9]{64}$/i.test(sig)) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const payload = JSON.parse(Buffer.from(data, 'base64url').toString());
    if (!payload.email || !payload.exp || payload.exp < Date.now() || payload.guest) return null;
    return payload;
  } catch {
    return null;
  }
}

async function redisCommand(command) {
  if (!REDIS_URL || !REDIS_TOKEN) return null;
  const r = await fetch(REDIS_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${REDIS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(command)
  });
  const data = await r.json();
  if (data.error) throw new Error(data.error);
  return data.result;
}

async function readUsage(req, session) {
  return getAiUsage(session.email);
}
function toGeminiParts(content) {
  if (typeof content === 'string') return [{ text: content }];
  if (Array.isArray(content)) {
    return content.map(block => block.type === 'image'
      ? { inline_data: { mime_type: block.source.media_type, data: block.source.data } }
      : { text: block.text || '' });
  }
  return [{ text: String(content || '') }];
}

async function voiceHandler(req, res, action){
  res.setHeader('Cache-Control','private, no-store');
  if(req.method !== 'POST' && !(req.method === 'GET' && action === 'voice-diag')) return res.status(405).json({error:'Faqat POST so‘rovi qabul qilinadi'});
  if(req.headers.origin && req.headers.origin !== `https://${req.headers.host}`) return res.status(403).json({error:'Forbidden'});
  const session = verifySession(req);
  if(!session) return res.status(401).json({error:'Ovozli suhbat uchun hisobingizga kiring.'});
  // Ovozli suhbat vaqtincha yopiq ("Tez orada"). Qayta ochish uchun Vercel'da EDITH_VOICE_ENABLED=1 qo'ying.
  if(action !== 'voice-diag' && process.env.EDITH_VOICE_ENABLED !== '1') return res.status(503).json({error:'voice_soon', message:'Ovozli suhbat tez orada ochiladi. Hozircha yozib so‘rang.'});
  const voiceKey = process.env.VOICELAB_API_KEY;
  if(!voiceKey) return res.status(503).json({error:'not_configured', message:'Ovozli suhbat hali sozlanmagan.'});
  try{
    const userId = crypto.createHash('sha256').update(String(session.email).toLowerCase()).digest('hex').slice(0,32);
    const dayCounter = `mathlvl:voice:sess:${userId}:${voiceDayKey()}`;
    const voiceAllowed = async () => { const used = Number(await redisCommand(['GET', dayCounter])) || 0; return !REDIS_URL || (used >= 1 && used <= VOICE_SESSIONS_PER_DAY); };
    if(action === 'voice-diag'){
      const out = { node: process.version, websocket: typeof globalThis.WebSocket === 'function' };
      try { const lt = await redisCommand(['GET', `mathlvl:voice:timing:${userId}`]); out.lastTurnMs = lt ? JSON.parse(lt) : null; } catch {}
      try{ const v = await resolveVoice(voiceKey, { preferredId: process.env.VOICELAB_VOICE_ID || '' }); out.voice = { found: true, name: v.name }; }
      catch(e){ out.voice = { found: false, message: String(e.message || '').slice(0,200) }; }
      try{ const silence = new Uint8Array(16000); out.stt = { ok: true, text: await transcribePcm(voiceKey, silence) }; }
      catch(e){ out.stt = { ok: false, code: e.code || null, message: String(e.message || '').slice(0,200) }; }
      const fail = e => ({ ok: false, status: e.status || null, code: e.code || null, requestId: e.requestId || null, message: String(e.message || '').slice(0,140) });
      try{
        const all = await listVoices(voiceKey, {});
        const v2 = await listVoices(voiceKey, { model: 'lison-v2' }).catch(() => []);
        out.voices = { uz: all.map(v => `${v.name} [${v.kind}]`), lisonV2: v2.map(v => v.name) };
        const tries = [];
        const sardor = all.find(v => v.name.toLowerCase().includes('sardor'));
        if(sardor) for(const model of ['', 'lison']) tries.push([sardor, model]);
        for(const v of v2.filter(v => v.id !== sardor?.id).slice(0, 2)) tries.push([v, 'lison-v2']);
        for(const v of all.filter(v => v.id !== sardor?.id && !v2.some(x => x.id === v.id)).slice(0, 2)) tries.push([v, '']);
        out.tts = [];
        for(const [v, model] of tries){
          try{ const wav = await synthesizeOnce(voiceKey, 'Salom! Bugun nimani tushunamiz?', v.id, { model }); out.tts.push({ voice: v.name, model: model || 'default', ok: true, bytes: wav.length }); }
          catch(e){ out.tts.push({ voice: v.name, model: model || 'default', ...fail(e) }); }
        }
      }catch(e){ out.tts = [fail(e)]; }
      // Credit topped up: let speech come back at once instead of after the ten-minute pause.
      if(Array.isArray(out.tts) && out.tts.some(t => t.ok)) await redisCommand(['DEL', 'mathlvl:voice:nocredit']).catch(() => {});
      return res.status(200).json(out);
    }
    if(action === 'voice-session'){
      const count = Number(await redisCommand(['INCR', dayCounter])) || 0;
      if(count === 1) await redisCommand(['EXPIRE', dayCounter, 172800]);
      if(count > VOICE_SESSIONS_PER_DAY) return res.status(429).json({error:'Bugungi ovozli suhbatlar soni tugadi. Ertaga davom etamiz yoki yozma chatdan foydalaning.'});
      const voice = await resolveVoice(voiceKey, { preferredId: process.env.VOICELAB_VOICE_ID || '' });
      return res.status(200).json({ ok: true, voice: voice.name || null });
    }
    if(action === 'voice-reply'){
      // One request per spoken turn. Gemini listens to the audio itself (it knows the context, names and
      // math words), writes what it heard, then EDITH's sentences one per line. Each sentence is spoken
      // through VoiceLab realtime TTS and streamed to the browser chunk by chunk.
      const t0 = Date.now();
      const timing = {};
      if(!(await voiceAllowed())) return res.status(429).json({error:'Avval ovozli suhbatni boshlang.'});
      const apiKey = process.env.GEMINI_API_KEY;
      if(!apiKey) return res.status(500).json({error:'Server sozlanmagan.'});
      const pcm = Buffer.from(typeof req.body?.audio === 'string' ? req.body.audio : '', 'base64');
      if(!pcm.length || pcm.length > MAX_UTTERANCE_BYTES) return res.status(400).json({error:'Ovoz yozuvi juda uzun yoki bo‘sh.'});
      const ctx = validateTurnInput({ ...req.body, text: '.' });
      let usage;
      try { usage = await consumeAiUsage(session.email, aiCost({ kind: 'voice' })); } catch { usage = { ok: false, message: 'AI limiti vaqtincha olinmadi.' }; }
      if(!usage.ok) return res.status(usage.status || 429).json({error: usage.message});
      const modelKey = 'mathlvl:voice:ttsmodel';
      const [voice, savedModel] = await Promise.all([
        resolveVoice(voiceKey, { preferredId: process.env.VOICELAB_VOICE_ID || '' }),
        redisCommand(['GET', modelKey]).catch(() => null)
      ]);
      if(typeof savedModel === 'string') setWorkingModel(savedModel);
      res.setHeader('Content-Type','application/x-ndjson; charset=utf-8');
      res.setHeader('X-Accel-Buffering','no');
      res.status(200);
      // The browser drops the request when the student talks over EDITH; stop spending speech on it then.
      let clientGone = false;
      // res, not req: a request "closes" as soon as its body is read, the response only when the socket goes.
      res.on?.('close', () => { if(!res.writableEnded) clientGone = true; });
      const send = obj => { if(clientGone) return; try { res.write(JSON.stringify(obj) + '\n'); } catch {} };
      const before = getWorkingModel();
      let index = 0, heard = null, stopped = false;
      let ttsChain = Promise.resolve();
      // When VoiceLab is out of credit, every sentence would fail after several slow attempts. Remember it
      // for ten minutes, skip speech entirely and show the reply as text at once.
      const noCreditKey = 'mathlvl:voice:nocredit';
      let noCredit = Boolean(await redisCommand(['GET', noCreditKey]).catch(() => null));
      let creditNoted = false;
      const noteNoCredit = () => {
        if(creditNoted) return;
        creditNoted = true;
        send({ type: 'error', message: 'EDITH ovozi vaqtincha o‘chiq, javob yozuvda ko‘rsatildi' });
      };
      const markNoCredit = err => {
        if(!isOutOfCredit(err)) return false;
        if(!noCredit){ noCredit = true; console.error('VOICELAB_NO_CREDIT', err?.requestId || ''); redisCommand(['SET', noCreditKey, '1', 'EX', 600]).catch(() => {}); }
        return true;
      };
      const speakSegment = (i, say) => {
        // Sequential per turn (VoiceLab limits concurrent sockets), but generation runs ahead of playback.
        ttsChain = ttsChain.then(async () => {
          if(clientGone) return;
          if(noCredit){ noteNoCredit(); send({ type: 'audio', i, error: true }); return; }
          let first = true;
          try {
            await streamSpeech(voiceKey, speakable(say), voice.id, { model: process.env.VOICELAB_MODEL || '', onChunk: chunk => {
              if(first){ first = false; if(timing.firstAudio == null) timing.firstAudio = Date.now() - t0; }
              send({ type: 'pcm', i, data: chunk.toString('base64') });
            } });
            send({ type: 'audio', i, end: true });
          } catch(err) {
            console.warn('VOICE_TTS_STREAM_FAIL', err?.code || '', err?.message || '');
            if(!first){ send({ type: 'audio', i, end: true }); return; }
            if(markNoCredit(err)){ noteNoCredit(); send({ type: 'audio', i, error: true }); return; }
            try { const wav = await synthesize(voiceKey, speakable(say), voice.id, { model: process.env.VOICELAB_MODEL || '' }); if(timing.firstAudio == null) timing.firstAudio = Date.now() - t0; send({ type: 'audio', i, wav: wav.toString('base64') }); }
            catch(e2) { if(markNoCredit(e2)) noteNoCredit(); console.warn('VOICE_TTS_FAIL', e2?.status || '', e2?.code || '', e2?.requestId || ''); send({ type: 'audio', i, error: true }); }
          }
        });
      };
      const onLine = parsed => {
        if(!parsed || stopped) return;
        if('heard' in parsed){
          if(heard !== null) return;
          heard = parsed.heard;
          timing.heard = Date.now() - t0;
          if(!heard){ stopped = true; send({ type: 'empty' }); return; }
          send({ type: 'heard', text: heard });
          return;
        }
        for(const seg of parsed.segments){
          if(index >= 6) return;
          const i = index++;
          if(timing.firstSentence == null) timing.firstSentence = Date.now() - t0;
          send({ type: 'segment', i, say: seg.say, draw: seg.draw });
          speakSegment(i, seg.say);
        }
      };
      const runGemini = async contents => {
        const g = await requestGeminiStreamWithFallback(apiKey, {
          contents,
          systemInstruction: { parts: [{ text: VOICE_SYSTEM }] },
          generationConfig: { maxOutputTokens: 2500, temperature: 0.4, thinkingConfig: { thinkingLevel: 'minimal' } }
        }, { models: [process.env.GEMINI_VOICE_MODEL || 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', process.env.GEMINI_MODEL || 'gemini-3.8-flash'] });
        if(!g?.ok || !g.body) throw new Error('gemini ' + (g?.status || ''));
        const reader = g.body.getReader();
        const decoder = new TextDecoder();
        let sse = '', text = '';
        const flush = final => {
          // Objects, not lines: the model sometimes puts two objects on one line or spreads one over several.
          const r = takeJsonObjects(text);
          text = final ? '' : r.rest;
          for(const obj of r.objects) onLine(parseVoiceLine(obj));
        };
        while(true){
          const { value, done } = await reader.read();
          if(done) break;
          sse += decoder.decode(value, { stream: true });
          let cut;
          while((cut = sse.indexOf('\n')) !== -1){
            const line = sse.slice(0, cut).trim(); sse = sse.slice(cut + 1);
            if(!line.startsWith('data: ')) continue;
            try{ const parsed = JSON.parse(line.slice(6)); text += (parsed.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join(''); }catch{}
          }
          flush(false);
        }
        flush(true);
      };
      let audioErr = null;
      try{
        await runGemini(audioTurnContents({ wavBase64: pcmToWav(pcm.subarray(0, pcm.length - (pcm.length % 2))).toString('base64'), history: ctx.history, board: ctx.board, cursorY: ctx.cursorY }));
      }catch(err){
        audioErr = err;
        console.error('VOICE_REPLY_AUDIO_GEMINI', err?.message || err);
      }
      // The student was heard but EDITH has nothing to say yet (Gemini failed, or wrote no usable sentence).
      // Never leave the turn silent: recognise the speech if needed, answer the text once more, and if that
      // still yields nothing, say so plainly.
      if(!index && !stopped && !clientGone){
        try{
          if(heard === null && audioErr){
            const text = await transcribePcm(voiceKey, new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.length - (pcm.length % 2)));
            if(!text){ send({ type: 'empty' }); stopped = true; }
            else { heard = text; timing.heard = Date.now() - t0; send({ type: 'heard', text }); }
          }
          if(heard && !index && !stopped){
            console.warn('VOICE_REPLY_RETRY', audioErr ? 'gemini-error' : 'no-segments');
            timing.retry = true;
            await runGemini(turnContents({ ...ctx, text: heard }));
          }
        }catch(e2){ console.error('VOICE_REPLY_FALLBACK', e2?.message || e2); }
        if(!index && !stopped && (heard || audioErr)){ stopped = true; send({ type: 'error', message: 'EDITH javob bera olmadi. Bir oz kutib qayta ayting.' }); }
      }
      if(heard === null && !index && !stopped) send({ type: 'empty' });
      await ttsChain;
      timing.total = Date.now() - t0;
      send({ type: 'timing', ...timing });
      redisCommand(['SET', `mathlvl:voice:timing:${userId}`, JSON.stringify({ ...timing, at: new Date().toISOString() }), 'EX', 86400]).catch(() => {});
      const after = getWorkingModel();
      if(after !== null && after !== before) redisCommand(['SET', modelKey, after, 'EX', 604800]).catch(() => {});
      send({ type: 'done' });
      return res.end();
    }
    if(action === 'voice-stt'){
      if(!(await voiceAllowed())) return res.status(429).json({error:'Avval ovozli suhbatni boshlang.'});
      const b64 = typeof req.body?.audio === 'string' ? req.body.audio : '';
      const pcm = Buffer.from(b64, 'base64');
      if(!pcm.length || pcm.length > MAX_UTTERANCE_BYTES) return res.status(400).json({error:'Ovoz yozuvi juda uzun yoki bo‘sh.'});
      const text = await transcribePcm(voiceKey, new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.length - (pcm.length % 2)));
      return res.status(200).json({ text });
    }
    if(action === 'voice-tts'){
      if(!(await voiceAllowed())) return res.status(429).json({error:'Avval ovozli suhbatni boshlang.'});
      const say = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 600) : '';
      if(!say) return res.status(400).json({error:'Matn yo‘q.'});
      const voice = await resolveVoice(voiceKey, { preferredId: process.env.VOICELAB_VOICE_ID || '' });
      const wav = await synthesize(voiceKey, speakable(say), voice.id, { model: process.env.VOICELAB_MODEL || '' });
      res.setHeader('Content-Type', 'audio/wav');
      res.setHeader('Content-Length', String(wav.length));
      res.status(200);
      return res.end(wav);
    }
    const input = validateTurnInput(req.body);
    if(input.error) return res.status(400).json({error:input.error});
    const apiKey = process.env.GEMINI_API_KEY;
    if(!apiKey) return res.status(500).json({error:'Server sozlanmagan.'});
    let usage;
    try { usage = await consumeAiUsage(session.email, aiCost({ kind: 'voice' })); }
    catch { return res.status(503).json({error:'AI limiti vaqtincha olinmadi.'}); }
    if(!usage.ok) return res.status(usage.status).json({error:usage.message});
    const upstream = await requestGeminiWithFallback(apiKey, {
      contents: turnContents(input),
      systemInstruction: { parts: [{ text: VOICE_SYSTEM }] },
      generationConfig: { maxOutputTokens: 3000, temperature: 0.5, thinkingConfig: { thinkingLevel: 'low' } }
    });
    if(!upstream?.response?.ok) return res.status(503).json({error:'EDITH hozir band. Bir oz kutib qayta ayting.'});
    const text = (upstream.data?.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
    const segments = text.split(/\r?\n/).flatMap(line => parseSegmentLine(line) || []).slice(0, 6);
    if(!segments.length) return res.status(502).json({error:'EDITH javobini tushunib bo‘lmadi. Qayta ayting.'});
    return res.status(200).json({ segments });
  }catch(error){
    console.error('VOICE_ERROR', action, error?.status || '', error?.code || '', error?.message || error);
    const code = typeof error?.code === 'string' ? error.code.replace(/[^a-z_]/gi,'').slice(0,40) : '';
    return res.status(503).json({error:`Ovozli xizmat bilan ulanib bo‘lmadi${code ? ` (${code})` : ''}. Qayta urinib ko‘ring.`});
  }
}

export default async function handler(req, res) {
  if(req.query?.action === 'usage'){
    res.setHeader('Cache-Control','private, no-store, max-age=0');
    res.setHeader('Pragma','no-cache');
    if(req.method !== 'GET') return res.status(405).json({error:'Faqat GET so‘rovi qabul qilinadi'});
    const session = verifySession(req);
    if(!session) return res.status(401).json({error:'Hisob sessiyasi topilmadi.'});
    try { return res.status(200).json(await readUsage(req,session)); }
    catch(error) { console.error('CHAT_USAGE_ERROR:',error); return res.status(503).json({error:'Limit ma’lumoti vaqtincha olinmadi.'}); }
  }
  if(req.query?.action === 'memory'){
    res.setHeader('Cache-Control','private, no-store');
    if(!['GET','DELETE'].includes(req.method))return res.status(405).json({error:'Method not allowed'});
    const session=verifySession(req);
    if(!session)return res.status(401).json({error:'Hisobingizga kiring.'});
    if(req.method==='DELETE'&&req.headers.origin&&req.headers.origin!==`https://${req.headers.host}`)return res.status(403).json({error:'Forbidden'});
    if(session.guest)return res.status(200).json({messages:[],isGuest:true});
    try{return res.status(200).json(await memoryRequest(req.headers.cookie,req.method==='GET'?'read':'clear'));}
    catch{return res.status(503).json({error:'Suhbat xotirasi hozir mavjud emas.'});}
  }

  if(['voice-session','voice-turn','voice-reply','voice-stt','voice-tts','voice-diag'].includes(req.query?.action)){
    return voiceHandler(req, res, req.query.action);
  }

  if (req.method !== 'POST') return res.status(405).json({ error: "Faqat POST so'rovlar qabul qilinadi" });

  const session = verifySession(req);
  if (!session) return res.status(401).json({ error: 'EDITH uchun avval tizimga kiring.' });

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return res.status(500).json({ error: 'Server sozlanmagan: GEMINI_API_KEY topilmadi' });

  try {
    const invalid = validateChat(req.body);
    if(invalid) return res.status(400).json({error:invalid});
    if(req.body?.mode === 'mock-review' && !(await hasPlus(session.email))) return res.status(403).json({error:'Mock tahlili MATHLVL Plus tarifida mavjud.'});
    let usage;
    try { usage = await consumeAiUsage(session.email, req.body?.mode === 'mock-review' ? aiCost({ kind: 'analysis' }) : aiCost({ messages: req.body?.messages })); }
    catch { return res.status(503).json({error:'AI limiti vaqtincha olinmadi. Qayta urinib ko‘ring.'}); }
    if (!usage.ok) return res.status(usage.status).json({error:usage.message});
    const { system, messages = [], tools, max_tokens, mode } = req.body || {};
    const contents = messages.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: toGeminiParts(m.content) }));
    const isSolve = mode === 'solve';

    const generationConfig = {
      maxOutputTokens: outputLimit(max_tokens, isSolve),
      temperature: isSolve ? 0.1 : 0.35,
      thinkingConfig: {
        // Solver gets real reasoning budget; ordinary non-stream calls stay fast.
        thinkingLevel: isSolve ? 'high' : 'low'
      }
    };

    if (isSolve) {
      // Gemini JSON mode prevents LaTeX backslashes/newlines from breaking JSON.
      generationConfig.responseMimeType = 'application/json';
    }

    const geminiBody = {
      contents,
      generationConfig
    };
    const effectiveSystem = isSolve ? system : teacherSystem(system);
    if (effectiveSystem) geminiBody.systemInstruction = { parts: [{ text: effectiveSystem }] };
    if (Array.isArray(tools) && tools.some(t => t.type === 'web_search_20250305')) geminiBody.tools = [{ google_search: {} }];

    const upstream = await requestGeminiWithFallback(apiKey, geminiBody);
    if (!upstream?.response?.ok) {
      const status = upstream?.response?.status || 503;
      const raw = upstream?.data?.error?.message || '';

      if (status === 429) {
        return res.status(429).json({ error: 'AI hozir band. Bir necha soniyadan keyin qayta urinib ko‘ring.' });
      }
      if (status >= 500) {
        return res.status(503).json({ error: 'AI serveri vaqtincha band. Qayta urinib ko‘ring.' });
      }
      return res.status(status).json({ error: raw || 'AI xizmatida xatolik yuz berdi.' });
    }

    const data = upstream.data;
    const candidate = data.candidates?.[0];
    const text = (candidate?.content?.parts || []).map(p => p.text || '').join('');
    if (!text) {
      return res.status(502).json({ error: 'AI bo‘sh javob qaytardi' });
    }

    const finishReason = candidate?.finishReason || '';
    if (isSolve && finishReason === 'MAX_TOKENS') {
      return res.status(502).json({ error: 'Masala yechimi juda uzun bo‘lib ketdi. Qayta urinib ko‘ring.' });
    }

    return res.status(200).json({
      content: [{ type: 'text', text }],
      finishReason,
      model: upstream.model
    });
  } catch (err) {
    console.error('CHAT_API_ERROR:', err);
    return res.status(500).json({ error: 'EDITH vaqtincha javob bera olmadi. Qayta urinib ko‘ring.' });
  }
}


