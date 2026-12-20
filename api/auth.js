import crypto from 'crypto';

function parseCookies(header) {
  const cookies = {};
  (header || '').split(';').forEach(pair => {
    const idx = pair.indexOf('=');
    if (idx === -1) return;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    try { cookies[key] = decodeURIComponent(val); } catch {}
  });
  return cookies;
}

function verifySession(cookieVal, secret) {
  if (!cookieVal || !secret) return null;
  const parts = cookieVal.split('.');
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', secret).update(data).digest('hex');
  if (!/^[a-f0-9]{64}$/i.test(sig)) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) return null;
  try {
    const payload = JSON.parse(Buffer.from(data, 'base64url').toString());
    if (!payload.exp || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

/* ---------- email + password accounts ----------
   Accounts live in Redis, keyed by a hash of the email. A password account becomes
   usable only after its email is confirmed with a 6-digit code: the session is keyed
   by email, so an unconfirmed address must never reach data that belongs to the
   Google account with the same email. Codes are mailed through Resend. */
const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL;
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;
const MAIL_KEY = process.env.RESEND_API_KEY;
const MAIL_FROM = process.env.MAIL_FROM || 'Mathlvl <noreply@mathlvl.com>';
const TG_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const TG_BOT_ID = /^\d+:/.test(TG_TOKEN) ? TG_TOKEN.split(':')[0] : '';
const SESSION_DAYS = 30;
const CODE_TTL = 10 * 60;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,24}$/i;

async function redis(command) {
  const response = await fetch(REDIS_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${REDIS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(command)
  });
  const data = await response.json();
  if (data.error) throw new Error(data.error);
  return data.result;
}
const idOf = email => crypto.createHash('sha256').update(email).digest('hex').slice(0, 40);
const userKey = email => `mathlvl:user:${idOf(email)}`;
const codeKey = (purpose, email) => `mathlvl:authcode:${purpose}:${idOf(email)}`;

async function readUser(email) {
  const flat = await redis(['HGETALL', userKey(email)]);
  if (!flat || !flat.length) return null;
  const user = {};
  for (let i = 0; i < flat.length; i += 2) user[flat[i]] = flat[i + 1];
  return user;
}
function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `s1:${salt.toString('hex')}:${hash.toString('hex')}`;
}
function checkPassword(password, stored) {
  const [version, saltHex, hashHex] = String(stored || '').split(':');
  if (version !== 's1' || !saltHex || !hashHex) return false;
  const hash = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), 64, { N: 16384, r: 8, p: 1 });
  const expected = Buffer.from(hashHex, 'hex');
  return expected.length === hash.length && crypto.timingSafeEqual(expected, hash);
}
const sha = value => crypto.createHash('sha256').update(String(value)).digest('hex');

/* Fixed-window counter; true while under the limit. */
async function allow(key, limit, seconds) {
  const count = await redis(['INCR', key]);
  if (count === 1) await redis(['EXPIRE', key, seconds]);
  return count <= limit;
}

async function sendCode(email, purpose) {
  if (!(await allow(`mathlvl:authsend:${idOf(email)}`, 5, 3600))) return 'too_many';
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  await redis(['SET', codeKey(purpose, email), JSON.stringify({ code: sha(code), tries: 0 }), 'EX', CODE_TTL]);
  const subject = purpose === 'reset' ? 'Mathlvl: parolni tiklash kodi' : 'Mathlvl: email tasdiqlash kodi';
  const lead = purpose === 'reset' ? 'Parolni tiklash uchun kodingiz:' : 'Ro‘yxatdan o‘tishni yakunlash uchun kodingiz:';
  const html = `<div style="font-family:Arial,sans-serif;max-width:460px;margin:0 auto;padding:28px;color:#111">
<p style="margin:0 0 6px;font-weight:700;letter-spacing:.08em">MATHLVL</p>
<p style="margin:18px 0 10px">${lead}</p>
<p style="margin:0 0 18px;font-size:34px;font-weight:700;letter-spacing:.3em">${code}</p>
<p style="margin:0;color:#555;font-size:13px">Kod 10 daqiqa amal qiladi. Agar bu so‘rovni siz yubormagan bo‘lsangiz, xatni e’tiborsiz qoldiring.</p></div>`;
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${MAIL_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: MAIL_FROM, to: [email], subject, html, text: `${lead} ${code}\nKod 10 daqiqa amal qiladi.` })
  });
  if (!response.ok) {
    console.error('Resend xatosi:', response.status, await response.text().catch(() => ''));
    return 'mail_failed';
  }
  return 'sent';
}

async function takeCode(email, purpose, code) {
  const key = codeKey(purpose, email);
  const raw = await redis(['GET', key]);
  if (!raw) return 'expired';
  const entry = JSON.parse(raw);
  if (entry.tries >= 5) { await redis(['DEL', key]); return 'expired'; }
  if (sha(code) !== entry.code) {
    entry.tries += 1;
    await redis(['SET', key, JSON.stringify(entry), 'KEEPTTL']);
    return 'wrong';
  }
  await redis(['DEL', key]);
  return 'ok';
}

/* Count signed-in people for the admin report: only a one-way hash of the email is stored (the same
   hash the progress keys use), the first day seen, and per-day sets that expire after 40 days. */
const seenId = email => crypto.createHash('sha256').update(String(email).toLowerCase()).digest('hex').slice(0, 32);
async function recordSeen(email, provider) {
  if (!email || !REDIS_URL || !REDIS_TOKEN) return;
  const id = seenId(email);
  const day = new Date().toISOString().slice(0, 10);
  const dayKey = `mathlvl:users:active:${day}`;
  try {
    await Promise.all([
      redis(['SADD', 'mathlvl:users:seen', id]),
      redis(['HSETNX', 'mathlvl:users:first', id, day]),
      redis(['HSETNX', 'mathlvl:users:provider', id, ['google', 'telegram', 'email'].includes(provider) ? provider : 'other']),
      redis(['SADD', dayKey, id]).then(() => redis(['EXPIRE', dayKey, 40 * 86400]))
    ]);
  } catch (err) { console.warn('USER_SEEN', err?.message || err); }
}

function startSession(res, user, extra = {}) {
  const session = { email: user.email, name: user.name || user.email, picture: '', provider: 'email', ...extra, exp: Date.now() + SESSION_DAYS * 86400000 };
  res.setHeader('Set-Cookie', `nova_session=${signSession(session, process.env.SESSION_SECRET)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}`);
}

const MESSAGES = {
  bad_email: 'Email manzilni to‘g‘ri yozing.',
  bad_password: 'Parol kamida 8 belgidan iborat bo‘lsin.',
  bad_name: 'Ismingizni yozing.',
  exists: 'Bu email bilan hisob bor. “Kirish” bo‘limidan kiring.',
  wrong_login: 'Email yoki parol noto‘g‘ri.',
  wrong_code: 'Kod noto‘g‘ri. Qayta tekshiring.',
  expired: 'Kod eskirgan. Yangi kod so‘rang.',
  too_many: 'Juda ko‘p urinish. Birozdan keyin qayta urinib ko‘ring.',
  mail_failed: 'Xat yuborilmadi. Birozdan keyin qayta urinib ko‘ring.',
  not_configured: 'Email orqali kirish hali sozlanmagan. Hozircha Google bilan kiring.',
  telegram_failed: 'Telegram orqali kirib bo‘lmadi. Qayta urinib ko‘ring.'
};
const fail = (res, code, status = 400) => res.status(status).json({ ok: false, error: code, message: MESSAGES[code] || 'Xatolik yuz berdi.' });

/* Telegram Login: the widget hands the browser a signed user record; the signature is an
   HMAC keyed with SHA-256(bot token), so only Telegram could have produced it. Telegram gives
   no email, so the account id is a stable address built from the Telegram user id. */
function telegramUser(data) {
  if (!TG_TOKEN || !data || typeof data !== 'object') return null;
  const { hash, ...fields } = data;
  if (!/^[a-f0-9]{64}$/i.test(String(hash || '')) || !/^\d{1,20}$/.test(String(fields.id || ''))) return null;
  const check = Object.keys(fields).filter(k => fields[k] != null && fields[k] !== '').sort().map(k => `${k}=${fields[k]}`).join('\n');
  const secret = crypto.createHash('sha256').update(TG_TOKEN).digest();
  const expected = crypto.createHmac('sha256', secret).update(check).digest('hex');
  if (!crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(String(hash).toLowerCase()))) return null;
  if (!(Number(fields.auth_date) * 1000 > Date.now() - 86400000)) return null;
  const name = [fields.first_name, fields.last_name].filter(Boolean).join(' ').slice(0, 60);
  return { id: String(fields.id), name: name || (fields.username ? '@' + fields.username : 'Telegram'), username: fields.username ? String(fields.username).slice(0, 40) : '', photo: /^https:\/\/t\.me\//.test(fields.photo_url || '') ? fields.photo_url : '' };
}

async function emailAuth(req, res, action, body) {
  if (action === 'telegram') {
    const tg = telegramUser(body.user);
    if (!tg) return fail(res, 'telegram_failed', 401);
    startSession(res, { email: `tg${tg.id}@telegram.mathlvl.com`, name: tg.name }, { provider: 'telegram', picture: tg.photo, handle: tg.username ? '@' + tg.username : 'Telegram' });
    return res.status(200).json({ ok: true });
  }
  if (!MAIL_KEY || !REDIS_URL || !REDIS_TOKEN || !process.env.SESSION_SECRET) return fail(res, 'not_configured', 503);
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  if (!(await allow(`mathlvl:authrl:${sha(ip).slice(0, 24)}`, 30, 900))) return fail(res, 'too_many', 429);

  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  const code = String(body.code || '').replace(/\D/g, '');
  if (!EMAIL_RE.test(email)) return fail(res, 'bad_email');

  if (action === 'register') {
    const name = String(body.name || '').trim().replace(/\s+/g, ' ').slice(0, 60);
    if (!name) return fail(res, 'bad_name');
    if (password.length < 8 || password.length > 200) return fail(res, 'bad_password');
    const existing = await readUser(email);
    if (existing && existing.verified === '1') return fail(res, 'exists', 409);
    await redis(['HSET', userKey(email), 'email', email, 'name', name, 'pass', hashPassword(password), 'verified', '0', 'created', String(Date.now())]);
    const sent = await sendCode(email, 'verify');
    if (sent !== 'sent') return fail(res, sent, sent === 'too_many' ? 429 : 502);
    return res.status(200).json({ ok: true, step: 'verify' });
  }

  if (action === 'verify') {
    const user = await readUser(email);
    if (!user) return fail(res, 'expired');
    const result = await takeCode(email, 'verify', code);
    if (result !== 'ok') return fail(res, result === 'wrong' ? 'wrong_code' : 'expired');
    await redis(['HSET', userKey(email), 'verified', '1']);
    startSession(res, user);
    return res.status(200).json({ ok: true });
  }

  if (action === 'resend') {
    const user = await readUser(email);
    if (user && user.verified !== '1') {
      const sent = await sendCode(email, 'verify');
      if (sent !== 'sent') return fail(res, sent, sent === 'too_many' ? 429 : 502);
    }
    return res.status(200).json({ ok: true, step: 'verify' });
  }

  if (action === 'login') {
    if (!(await allow(`mathlvl:authlogin:${idOf(email)}`, 10, 900))) return fail(res, 'too_many', 429);
    const user = await readUser(email);
    if (!user || !checkPassword(password, user.pass)) return fail(res, 'wrong_login', 401);
    if (user.verified !== '1') {
      const sent = await sendCode(email, 'verify');
      if (sent !== 'sent') return fail(res, sent, sent === 'too_many' ? 429 : 502);
      return res.status(200).json({ ok: true, step: 'verify' });
    }
    startSession(res, user);
    return res.status(200).json({ ok: true });
  }

  if (action === 'reset-request') {
    // Same answer whether or not the account exists, so addresses cannot be probed.
    const user = await readUser(email);
    if (user) {
      const sent = await sendCode(email, 'reset');
      if (sent === 'too_many') return fail(res, sent, 429);
    }
    return res.status(200).json({ ok: true, step: 'reset' });
  }

  if (action === 'reset-confirm') {
    if (password.length < 8 || password.length > 200) return fail(res, 'bad_password');
    const user = await readUser(email);
    if (!user) return fail(res, 'expired');
    const result = await takeCode(email, 'reset', code);
    if (result !== 'ok') return fail(res, result === 'wrong' ? 'wrong_code' : 'expired');
    await redis(['HSET', userKey(email), 'pass', hashPassword(password), 'verified', '1']);
    startSession(res, user);
    return res.status(200).json({ ok: true });
  }

  return fail(res, 'unknown_action');
}

function signSession(payload, secret) {
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(data).digest('hex');
  return `${data}.${sig}`;
}

// GET /api/auth -> return current account session
// POST /api/auth {action, ...} -> email + password sign-in (see emailAuth)
// POST /api/auth -> log out
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('Pragma', 'no-cache');

  if (req.method === 'GET') {
    const cookies = parseCookies(req.headers.cookie);
    const session = verifySession(cookies.nova_session, process.env.SESSION_SECRET);
    if (!session || session.guest) {
      if (session?.guest) {
        res.setHeader('Set-Cookie', 'nova_session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0');
      }
      return res.status(200).json({ loggedIn: false, providers: { google: true, email: !!MAIL_KEY, telegram: TG_BOT_ID ? { botId: TG_BOT_ID } : null } });
    }

    await recordSeen(session.email, session.provider || 'google');
    return res.status(200).json({
      loggedIn: true,
      email: session.email,
      name: session.name,
      picture: session.picture,
      handle: session.handle || '',
      provider: session.provider || 'google',
      isGuest: false
    });
  }

  if (req.method === 'POST') {
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
    const action = body && typeof body === 'object' ? String(body.action || '') : '';
    if (action) {
      try { return await emailAuth(req, res, action, body); }
      catch (err) { console.error('Email auth xatosi:', err); return res.status(500).json({ ok: false, error: 'server', message: 'Xatolik yuz berdi. Qayta urinib ko‘ring.' }); }
    }
    res.setHeader('Set-Cookie', 'nova_session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0');
    return res.status(200).json({ ok: true });
  }

  return res.status(405).json({ error: "Bu metod qo'llab-quvvatlanmaydi" });
}
