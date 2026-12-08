import {memoryRequest} from '../lib/memory.js';
import { validateChat, outputLimit } from '../lib/chat-limits.js';
import { consumeAiUsage, getAiUsage, hasPlus } from '../lib/ai-usage.js';
import { teacherSystem } from '../lib/teacher.js';
import crypto from 'crypto';
import { requestGeminiWithFallback } from '../lib/gemini-request.js';
import { VOICE_SYSTEM, VOICE_SESSIONS_PER_DAY, validateTurnInput, sanitizeTurn, turnContents, mintTicket, resolveVoice, probeWebSocket, dayKey as voiceDayKey } from '../lib/voice.js';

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
  const voiceKey = process.env.VOICELAB_API_KEY;
  if(!voiceKey) return res.status(503).json({error:'not_configured', message:'Ovozli suhbat hali sozlanmagan.'});
  try{
    if(action === 'voice-diag'){
      const out = {};
      for(const service of ['stt','tts']){
        try{
          const t = await mintTicket(voiceKey, service);
          out[service] = { ticket: 'ok', host: new URL(t.url).host, path: new URL(t.url).pathname, probes: await Promise.all([probeWebSocket(t.url, null), probeWebSocket((await mintTicket(voiceKey, service)).url, `https://${req.headers.host}`)]) };
        }catch(e){ out[service] = { ticket: 'failed', status: e.status || null, code: e.code || null, message: String(e.message || '').slice(0,200) }; }
      }
      try{ const v = await resolveVoice(voiceKey, { preferredId: process.env.VOICELAB_VOICE_ID || '' }); out.voice = { found: true, name: v.name }; }
      catch(e){ out.voice = { found: false, message: String(e.message || '').slice(0,200) }; }
      return res.status(200).json(out);
    }
    if(action === 'voice-ticket'){
      const id = crypto.createHash('sha256').update(String(session.email).toLowerCase()).digest('hex').slice(0,32);
      const used = Number(await redisCommand(['GET', `mathlvl:voice:sess:${id}:${voiceDayKey()}`])) || 0;
      if(used < 1 || used > VOICE_SESSIONS_PER_DAY) return res.status(429).json({error:'Avval ovozli suhbatni boshlang.'});
      return res.status(200).json({ stt: await mintTicket(voiceKey, 'stt') });
    }
    if(action === 'voice-session'){
      const id = crypto.createHash('sha256').update(String(session.email).toLowerCase()).digest('hex').slice(0,32);
      const key = `mathlvl:voice:sess:${id}:${voiceDayKey()}`;
      const count = Number(await redisCommand(['INCR', key])) || 0;
      if(count === 1) await redisCommand(['EXPIRE', key, 172800]);
      if(count > VOICE_SESSIONS_PER_DAY) return res.status(429).json({error:'Bugungi ovozli suhbatlar soni tugadi. Ertaga davom etamiz yoki yozma chatdan foydalaning.'});
      const stt = await mintTicket(voiceKey, 'stt');
      return res.status(200).json({ stt });
    }
    const input = validateTurnInput(req.body);
    if(input.error) return res.status(400).json({error:input.error});
    const apiKey = process.env.GEMINI_API_KEY;
    if(!apiKey) return res.status(500).json({error:'Server sozlanmagan.'});
    let usage;
    try { usage = await consumeAiUsage(session.email); }
    catch { return res.status(503).json({error:'AI limiti vaqtincha olinmadi.'}); }
    if(!usage.ok) return res.status(usage.status).json({error:usage.message});
    const [upstream, voice] = await Promise.all([
      requestGeminiWithFallback(apiKey, {
        contents: turnContents(input),
        systemInstruction: { parts: [{ text: VOICE_SYSTEM }] },
        generationConfig: { maxOutputTokens: 3000, temperature: 0.5, responseMimeType: 'application/json', thinkingConfig: { thinkingLevel: 'low' } }
      }),
      resolveVoice(voiceKey, { preferredId: process.env.VOICELAB_VOICE_ID || '' })
    ]);
    if(!upstream?.response?.ok) return res.status(503).json({error:'EDITH hozir band. Bir oz kutib qayta ayting.'});
    const text = (upstream.data?.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
    const segments = sanitizeTurn(text);
    if(!segments.length) return res.status(502).json({error:'EDITH javobini tushunib bo‘lmadi. Qayta ayting.'});
    const tts = await Promise.all(segments.map(() => mintTicket(voiceKey, 'tts')));
    return res.status(200).json({ segments, voiceId: voice.id, model: process.env.VOICELAB_MODEL || '', tts });
  }catch(error){
    console.error('VOICE_ERROR', action, error?.status || '', error?.code || '', error?.message || error);
    return res.status(503).json({error:'Ovozli xizmat bilan ulanib bo‘lmadi. Qayta urinib ko‘ring.'});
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

  if(['voice-session','voice-turn','voice-ticket','voice-diag'].includes(req.query?.action)){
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
    try { usage = await consumeAiUsage(session.email); }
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


