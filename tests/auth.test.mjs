import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

// The email sign-in flow against an in-memory Redis and a captured mailbox.
process.env.UPSTASH_REDIS_REST_URL = 'https://redis.test';
process.env.UPSTASH_REDIS_REST_TOKEN = 't';
process.env.RESEND_API_KEY = 'k';
process.env.SESSION_SECRET = 's'.repeat(32);
process.env.TELEGRAM_BOT_TOKEN = '123456:TEST-token';

const db = new Map();
const mail = [];
globalThis.fetch = async (url, opts) => {
  if (url === 'https://api.resend.com/emails') { mail.push(JSON.parse(opts.body)); return { ok: true, text: async () => '' }; }
  const [cmd, key, ...rest] = JSON.parse(opts.body);
  let result = null;
  if (cmd === 'HGETALL') result = Object.entries(db.get(key) || {}).flat();
  else if (cmd === 'HSET') { const h = db.get(key) || {}; for (let i = 0; i < rest.length; i += 2) h[rest[i]] = rest[i + 1]; db.set(key, h); result = 1; }
  else if (cmd === 'INCR') { result = (db.get(key) || 0) + 1; db.set(key, result); }
  else if (cmd === 'EXPIRE') result = 1;
  else if (cmd === 'SET') { db.set(key, rest[0]); result = 'OK'; }
  else if (cmd === 'GET') result = db.get(key) ?? null;
  else if (cmd === 'DEL') { db.delete(key); result = 1; }
  return { json: async () => ({ result }) };
};
const { default: handler } = await import('../api/auth.js');

async function call(body) {
  const res = { headers: {}, code: 0, data: null,
    setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(d) { this.data = d; return this; } };
  await handler({ method: 'POST', body, headers: { 'x-forwarded-for': '1.2.3.4' } }, res);
  return res;
}
const lastCode = () => mail.at(-1).text.match(/\d{6}/)[0];
const cookie = res => String(res.headers['Set-Cookie'] || '');

test('register needs the emailed code before a session exists', async () => {
  let r = await call({ action: 'register', name: 'Ali', email: 'Ali@Mail.uz', password: 'parol1234' });
  assert.equal(r.data.step, 'verify');
  assert.equal(cookie(r), '');
  assert.equal(mail.at(-1).to[0], 'ali@mail.uz');
  r = await call({ action: 'login', email: 'ali@mail.uz', password: 'parol1234' });
  assert.equal(r.data.step, 'verify', 'unconfirmed account cannot sign in');
  assert.equal(cookie(r), '');
  r = await call({ action: 'verify', email: 'ali@mail.uz', code: '000000' === lastCode() ? '111111' : '000000' });
  assert.equal(r.data.error, 'wrong_code');
  r = await call({ action: 'verify', email: 'ali@mail.uz', code: lastCode() });
  assert.equal(r.data.ok, true);
  assert.match(cookie(r), /^nova_session=/);
});

test('login checks the password and blocks re-registration', async () => {
  let r = await call({ action: 'login', email: 'ali@mail.uz', password: 'xato-parol' });
  assert.equal(r.code, 401);
  r = await call({ action: 'login', email: 'ali@mail.uz', password: 'parol1234' });
  assert.equal(r.data.ok, true);
  assert.match(cookie(r), /^nova_session=/);
  r = await call({ action: 'register', name: 'X', email: 'ali@mail.uz', password: 'boshqa1234' });
  assert.equal(r.data.error, 'exists');
});

test('password reset works only with the code', async () => {
  let r = await call({ action: 'reset-request', email: 'yoq@mail.uz' });
  assert.equal(r.data.ok, true, 'unknown address gets the same answer');
  const sent = mail.length;
  r = await call({ action: 'reset-request', email: 'ali@mail.uz' });
  assert.equal(mail.length, sent + 1);
  r = await call({ action: 'reset-confirm', email: 'ali@mail.uz', code: lastCode(), password: 'yangi-parol' });
  assert.equal(r.data.ok, true);
  r = await call({ action: 'login', email: 'ali@mail.uz', password: 'yangi-parol' });
  assert.equal(r.data.ok, true);
});

test('input is validated', async () => {
  assert.equal((await call({ action: 'register', name: 'A', email: 'yaroqsiz', password: 'parol1234' })).data.error, 'bad_email');
  assert.equal((await call({ action: 'register', name: 'A', email: 'a@b.uz', password: 'qisqa' })).data.error, 'bad_password');
  assert.equal((await call({ action: 'register', name: ' ', email: 'a@b.uz', password: 'parol1234' })).data.error, 'bad_name');
});

test('telegram sign-in accepts only records signed with the bot token', async () => {
  const user = { id: 99, first_name: 'Ali', username: 'ali_uz', auth_date: Math.floor(Date.now() / 1000) };
  const check = Object.keys(user).sort().map(k => `${k}=${user[k]}`).join('\n');
  const secret = crypto.createHash('sha256').update('123456:TEST-token').digest();
  const hash = crypto.createHmac('sha256', secret).update(check).digest('hex');
  let r = await call({ action: 'telegram', user: { ...user, hash } });
  assert.equal(r.data.ok, true);
  const payload = JSON.parse(Buffer.from(cookie(r).split('=')[1].split('.')[0], 'base64url').toString());
  assert.equal(payload.email, 'tg99@telegram.mathlvl.com');
  assert.equal(payload.handle, '@ali_uz');
  r = await call({ action: 'telegram', user: { ...user, first_name: 'Boshqa', hash } });
  assert.equal(r.code, 401, 'tampered record is rejected');
  const old = { ...user, auth_date: 1000 };
  const oldHash = crypto.createHmac('sha256', secret).update(Object.keys(old).sort().map(k => `${k}=${old[k]}`).join('\n')).digest('hex');
  assert.equal((await call({ action: 'telegram', user: { ...old, hash: oldHash } })).code, 401, 'stale record is rejected');
});
