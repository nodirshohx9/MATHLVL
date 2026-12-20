import crypto from 'crypto';
import { Readable } from 'stream';
import { checkGuestRateLimit } from '../lib/guest-limits.js';

export const config = { maxDuration: 30 };

const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL;
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;
const HASH_KEY = 'nova:books';
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash';

function parseCookies(header) {
  const cookies = {};
  (header || '').split(';').forEach(pair => {
    const idx = pair.indexOf('=');
    if (idx === -1) return;
    try { cookies[pair.slice(0, idx).trim()] = decodeURIComponent(pair.slice(idx + 1).trim()); } catch {}
  });
  return cookies;
}

function verifySignedCookie(token, secret) {
  if (!token || !secret) return null;
  const [data, sig] = token.split('.');
  if (!data || !sig) return null;
  const expected = crypto.createHmac('sha256', secret).update(data).digest('hex');
  if (!/^[a-f0-9]{64}$/i.test(sig)) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const payload = JSON.parse(Buffer.from(data, 'base64url').toString());
    if (!payload.exp || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

function getAuth(req) {
  const cookies = parseCookies(req.headers.cookie);
  const secret = process.env.SESSION_SECRET;
  const admin = verifySignedCookie(cookies.mathlvl_admin, secret);
  const user = verifySignedCookie(cookies.nova_session, secret);
  return {
    isAdmin: admin?.role === 'admin',
    user: user?.email ? user : null
  };
}

function verifyAdmin(req) {
  return getAuth(req).isAdmin;
}

async function redisCommand(command) {
  const res = await fetch(REDIS_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${REDIS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(command)
  });
  const data = await res.json();
  if (data.error) throw new Error(data.error);
  return data.result;
}

function publicBook(book, includeFile = false) {
  const safe = { ...book };
  if (!includeFile) delete safe.fileUrl;
  return safe;
}

function aiSafeBook(book) {
  return {
    id: book.id,
    title: book.title || '',
    author: book.author || '',
    subject: book.subject || '',
    grade: book.grade || '',
    category: book.category || '',
    bookType: book.bookType || '',
    accessType: book.accessType || 'FREE',
    price: Number(book.price) || 0,
    coverUrl: book.coverUrl || ''
  };
}


function normalizeBook(raw = {}, existing = {}) {
  const num = (value, fallback = 0) => {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  };
  const text = (value, fallback = '') => String(value ?? fallback).trim();

  return {
    ...existing,
    title: text(raw.title, existing.title),
    author: text(raw.author, existing.author),
    publisher: text(raw.publisher, existing.publisher),
    isbn: text(raw.isbn, existing.isbn),
    language: text(raw.language, existing.language || 'uz'),
    year: text(raw.year, existing.year),
    pages: Math.max(0, Math.floor(num(raw.pages, existing.pages || 0))),
    description: text(raw.description, existing.description),
    fileUrl: text(raw.fileUrl, existing.fileUrl),
    coverUrl: text(raw.coverUrl, existing.coverUrl),
    bookType: text(raw.bookType, existing.bookType || 'TEXTBOOK'),
    subject: text(raw.subject, existing.subject),
    grade: text(raw.grade, existing.grade),
    category: text(raw.category, existing.category),
    tags: Array.isArray(raw.tags) ? raw.tags.map(text).filter(Boolean).slice(0, 20) : (existing.tags || []),
    accessType: ['FREE','PLUS','PURCHASE','PLUS_OR_PURCHASE'].includes(text(raw.accessType, existing.accessType || 'FREE'))
      ? text(raw.accessType, existing.accessType || 'FREE')
      : (existing.accessType || 'FREE'),
    price: Math.max(0, Math.floor(num(raw.price, existing.price || 0))),
    published: raw.published !== undefined ? Boolean(raw.published) : (existing.published !== undefined ? Boolean(existing.published) : true),
    featured: raw.featured !== undefined ? Boolean(raw.featured) : Boolean(existing.featured),
    sortOrder: Math.floor(num(raw.sortOrder, existing.sortOrder || 0)),
    licenseStatus: text(raw.licenseStatus, existing.licenseStatus || 'unknown'),
    updatedAt: Date.now()
  };
}

function publicCatalogBook(book, includePrivate = false) {
  const safe = publicBook(book, includePrivate);
  if (!includePrivate) delete safe.licenseStatus;
  return safe;
}

function parseAiJson(text, fallback) {
  if (!text) return fallback;
  const cleaned = String(text)
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try { return JSON.parse(cleaned); } catch {}
  const first = cleaned.indexOf('{');
  const last = cleaned.lastIndexOf('}');
  if (first >= 0 && last > first) {
    try { return JSON.parse(cleaned.slice(first, last + 1)); } catch {}
  }
  return fallback;
}

async function callGeminiForBooks(parts, maxOutputTokens = 700) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('GEMINI_API_KEY topilmadi');

  const body = {
    contents: [{ role: 'user', parts }],
    generationConfig: {
      maxOutputTokens,
      temperature: 0.1,
      thinkingConfig: { thinkingLevel: 'low' }
    }
  };

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${apiKey}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error?.message || 'Gemini API xatoligi');
  return (data.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('');
}

async function loadAllStoredBooks() {
  const flat = await redisCommand(['HGETALL', HASH_KEY]);
  const books = [];
  for (let i = 0; i < flat.length; i += 2) {
    try {
      const book = JSON.parse(flat[i + 1]);
      if (book?.id) books.push(book);
    } catch {}
  }
  return books;
}

async function shortlistTopicBooks(query, books) {
  const catalog = books.map(book => ({
    id: book.id,
    title: book.title || '',
    author: book.author || '',
    subject: book.subject || '',
    grade: book.grade || '',
    category: book.category || '',
    bookType: book.bookType || ''
  }));

  const prompt = `
Siz MATHLVL kutubxonasi qidiruv yordamchisisiz.
Foydalanuvchi izlayotgan matematika mavzusi yoki savoli: "${query}"

Quyidagi REAL katalogdan shu mavzu bo'lish ehtimoli eng yuqori ko'pi bilan 3 ta kitobni tanlang.
Faqat katalogdagi ID lardan foydalaning, yangi kitob o'ylab topmang.
Sinf, fan, kitob nomi va muallif metadata sini hisobga oling.
Faqat JSON qaytaring: {"ids":["id1","id2"]}

KATALOG:
${JSON.stringify(catalog)}
`;

  const raw = await callGeminiForBooks([{ text: prompt }], 300);
  const parsed = parseAiJson(raw, { ids: [] });
  const allowed = new Set(books.map(book => String(book.id)));
  const ids = Array.isArray(parsed.ids)
    ? parsed.ids.map(String).filter(id => allowed.has(id)).slice(0, 3)
    : [];

  return ids.length ? ids : books.slice(0, 3).map(book => String(book.id));
}

async function fetchPdfForGemini(book, remainingBytes) {
  if (!book.fileUrl || remainingBytes < 200000) return null;
  try {
    const response = await fetch(book.fileUrl, { redirect: 'follow' });
    if (!response.ok) return null;

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('pdf') && !String(book.fileUrl).toLowerCase().includes('.pdf')) return null;

    const declared = Number(response.headers.get('content-length') || 0);
    if (declared && declared > remainingBytes) return null;

    const buffer = await response.arrayBuffer();
    if (!buffer.byteLength || buffer.byteLength > remainingBytes) return null;

    return {
      bytes: buffer.byteLength,
      part: {
        inline_data: {
          mime_type: 'application/pdf',
          data: Buffer.from(buffer).toString('base64')
        }
      }
    };
  } catch {
    return null;
  }
}

async function verifyTopicInsideBooks(query, candidates) {
  const parts = [{
    text: `
Quyidagi MATHLVL kitob PDF larini tekshiring.
Foydalanuvchi izlayotgan mavzu: "${query}"

Har bir PDF ichida shu mavzu haqiqatan bor-yo'qligini tekshiring.
Mavzu aynan bir xil nom bilan yozilmagan bo'lsa ham, mazmunan mos bo'lsa found=true qiling.
Faqat JSON qaytaring:
{"matches":[{"id":"BOOK_ID","found":true,"confidence":"high|medium|low","reason":"qisqa sabab"}]}
Faqat berilgan BOOK_ID lardan foydalaning.
`
  }];

  let remaining = 14 * 1024 * 1024;
  const attachedIds = [];

  for (const book of candidates) {
    const pdf = await fetchPdfForGemini(book, remaining);
    if (!pdf) continue;
    parts.push({
      text: `\nBOOK_ID: ${book.id}\nTITLE: ${book.title || ''}\nGRADE: ${book.grade || ''}\nSUBJECT: ${book.subject || ''}\nPDF:`
    });
    parts.push(pdf.part);
    remaining -= pdf.bytes;
    attachedIds.push(String(book.id));
    if (attachedIds.length >= 3 || remaining < 300000) break;
  }

  if (!attachedIds.length) return null;

  const raw = await callGeminiForBooks(parts, 700);
  const parsed = parseAiJson(raw, { matches: [] });
  const allowed = new Set(attachedIds);
  const matches = Array.isArray(parsed.matches)
    ? parsed.matches.filter(item => allowed.has(String(item.id)) && item.found === true).slice(0, 3)
    : [];

  return { matches };
}

async function searchBooksByTopic(query) {
  const cacheHash = crypto.createHash('sha256').update(query.toLowerCase()).digest('hex').slice(0, 24);
  const cacheKey = `mathlvl:book-topic:${cacheHash}`;

  const cached = await redisCommand(['GET', cacheKey]).catch(() => null);
  if (cached) {
    try { return JSON.parse(cached); } catch {}
  }

  const books = await loadAllStoredBooks();
  if (!books.length) return { matches: [], verified: false };

  const ids = await shortlistTopicBooks(query, books);
  const candidates = ids.map(id => books.find(book => String(book.id) === String(id))).filter(Boolean);

  let resultBooks = candidates;
  let verification = [];
  let verified = false;

  try {
    const scan = await verifyTopicInsideBooks(query, candidates);
    if (scan?.matches?.length) {
      const foundIds = new Set(scan.matches.map(item => String(item.id)));
      resultBooks = candidates.filter(book => foundIds.has(String(book.id)));
      verification = scan.matches;
      verified = true;
    }
  } catch {}

  const payload = {
    matches: resultBooks.slice(0, 3).map(book => {
      const info = verification.find(item => String(item.id) === String(book.id));
      return {
        ...aiSafeBook(book),
        verified: !!info,
        confidence: info?.confidence || 'metadata',
        reason: info?.reason || ''
      };
    }),
    verified
  };

  await redisCommand(['SET', cacheKey, JSON.stringify(payload), 'EX', '3600']).catch(() => null);
  return payload;
}

async function hasActivePlus(email) {
  if (!email) return false;
  const raw = await redisCommand(['GET', `nova:plus:${email}`]);
  if (!raw) return false;
  try {
    const plus = JSON.parse(raw);
    return Number(plus.expiresAt) > Date.now();
  } catch {
    return false;
  }
}

async function hasBookPurchase(email, bookId) {
  if (!email || !bookId) return false;
  const raw = await redisCommand(['GET', `nova:book-purchase:${email}:${bookId}`]);
  if (!raw) return false;
  if (raw === '1' || raw === 'true') return true;
  try {
    const purchase = JSON.parse(raw);
    return purchase.active !== false && (!purchase.expiresAt || Number(purchase.expiresAt) > Date.now());
  } catch {
    return false;
  }
}

async function canOpenBook(book, auth) {
  if (auth.isAdmin) return { ok: true };

  const access = book.accessType || 'FREE';

  // FREE kitoblar login talab qilmaydi.
  // Login faqat PLUS/PURCHASE kabi himoyalangan kontent uchun kerak.
  if (access === 'FREE') return { ok: true };

  if (!auth.user) return { ok: false, status: 401, error: 'not_logged_in' };

  const email = auth.user.email;
  if (access === 'PLUS') {
    return (await hasActivePlus(email))
      ? { ok: true }
      : { ok: false, status: 403, error: 'plus_required' };
  }

  if (access === 'PURCHASE') {
    return (await hasBookPurchase(email, book.id))
      ? { ok: true }
      : { ok: false, status: 403, error: 'purchase_required' };
  }

  if (access === 'PLUS_OR_PURCHASE') {
    const [plus, purchased] = await Promise.all([
      hasActivePlus(email),
      hasBookPurchase(email, book.id)
    ]);
    return (plus || purchased)
      ? { ok: true }
      : { ok: false, status: 403, error: 'plus_or_purchase_required' };
  }

  return { ok: false, status: 403, error: 'access_denied' };
}

// Admin only: how many people have used the site.
async function userStats(res) {
  // How many people have used the site, counted from what the database already holds.
  // Keys hold only hashes, so no email ever leaves this report.
  const scan = async pattern => {
    const keys = [];
    let cursor = '0';
    do {
      const [next, batch] = await redisCommand(['SCAN', cursor, 'MATCH', pattern, 'COUNT', 1000]);
      cursor = String(next);
      keys.push(...(batch || []));
    } while (cursor !== '0' && keys.length < 200000);
    return keys;
  };
  const tail = keys => keys.map(k => k.slice(k.lastIndexOf(':') + 1));
  const [accounts, learning, mocks, reading, aiDays, seen, firstFlat, providerFlat] = await Promise.all([
    scan('mathlvl:user:*'), scan('mathlvl:learning:*'), scan('mathlvl:mock-history:*'),
    scan('mathlvl:book-progress:*'), scan('mathlvl:ai:day:*'),
    redisCommand(['SCARD', 'mathlvl:users:seen']),
    redisCommand(['HGETALL', 'mathlvl:users:first']), redisCommand(['HGETALL', 'mathlvl:users:provider'])
  ]);
  let verified = 0;
  for (let i = 0; i < accounts.length; i += 50) {
    const flags = await Promise.all(accounts.slice(i, i + 50).map(k => redisCommand(['HGET', k, 'verified']).catch(() => null)));
    verified += flags.filter(v => v === '1').length;
  }
  const studied = new Set([...tail(learning), ...tail(mocks), ...tail(reading)]);
  const aiIds = new Set(aiDays.map(k => k.split(':')[3]));
  const today = new Date().toISOString().slice(0, 10);
  const activeOn = async d => Number(await redisCommand(['SCARD', `mathlvl:users:active:${d}`])) || 0;
  const lastDays = [];
  for (let i = 0; i < 7; i++) lastDays.push(new Date(Date.now() - i * 86400000).toISOString().slice(0, 10));
  const daily = await Promise.all(lastDays.map(async d => ({ day: d, active: await activeOn(d) })));
  const providers = {};
  for (let i = 1; i < (providerFlat || []).length; i += 2) providers[providerFlat[i]] = (providers[providerFlat[i]] || 0) + 1;
  const firstDays = [];
  for (let i = 1; i < (firstFlat || []).length; i += 2) firstDays.push(firstFlat[i]);
  return res.status(200).json({
    emailAccounts: accounts.length,
    emailVerified: verified,
    studiedAnything: studied.size,
    tookMocks: mocks.length,
    learningPath: learning.length,
    readBooks: reading.length,
    aiUsersLast2Days: aiIds.size, // daily AI counters expire after two days
    aiUsersToday: aiDays.filter(k => k.endsWith(`:${today}`)).length,
    signedInSinceTracking: Number(seen) || 0,
    newToday: firstDays.filter(d => d === today).length,
    providers,
    last7Days: daily
  });
}

export default async function handler(req, res) {
  if (!REDIS_URL || !REDIS_TOKEN) {
    return res.status(500).json({ error: 'Server sozlanmagan: UPSTASH kalitlar topilmadi' });
  }

  try {
    if (req.method === 'GET') {
      const auth = getAuth(req);
      const action = req.query.action;

      if (action === 'user-stats') {
        if (!auth.isAdmin) return res.status(401).json({ error: 'Admin ruxsati kerak' });
        res.setHeader('Cache-Control', 'private, no-store');
        return userStats(res);
      }

      if (action === 'pdf') {
        const id = String(req.query.id || '');
        if (!id) return res.status(400).json({ error: 'id kerak' });

        const raw = await redisCommand(['HGET', HASH_KEY, id]);
        if (!raw) return res.status(404).json({ error: 'Kitob topilmadi' });

        const book = JSON.parse(raw);
        const access = await canOpenBook(book, auth);
        if (!access.ok) return res.status(access.status).json({ error: access.error });
        if (!book.fileUrl) return res.status(404).json({ error: 'Kitob fayli topilmadi' });

        // PDF.js katta fayllarda Range so'rovlaridan foydalanadi. Oldingi kod
        // butun PDF'ni RAMga yuklab keyin yuborardi; katta kitoblarda bu Vercel
        // timeout/xotira/response limitlariga urilib, reader ochilmay qolardi.
        // Range headerni upstreamga uzatib, javobni bufferlamasdan stream qilamiz.
        const range = req.headers.range;
        const upstreamHeaders = range ? { Range: range } : {};
        const upstream = await fetch(book.fileUrl, {
          redirect: 'follow',
          headers: upstreamHeaders
        });

        if (!upstream.ok && upstream.status !== 206) {
          return res.status(502).json({ error: 'PDF faylini olishda xato' });
        }

        const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
        if (contentType && !contentType.includes('pdf') && !String(book.fileUrl).toLowerCase().includes('.pdf')) {
          return res.status(502).json({ error: 'Fayl PDF emas' });
        }
        if (!upstream.body) return res.status(502).json({ error: 'PDF bo‘sh' });

        res.statusCode = upstream.status === 206 ? 206 : 200;
        res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/pdf');
        res.setHeader('Content-Disposition', 'inline');
        res.setHeader('Cache-Control', 'private, no-store, max-age=0');
        res.setHeader('Accept-Ranges', upstream.headers.get('accept-ranges') || 'bytes');

        const contentLength = upstream.headers.get('content-length');
        const contentRange = upstream.headers.get('content-range');
        if (contentLength) res.setHeader('Content-Length', contentLength);
        if (contentRange) res.setHeader('Content-Range', contentRange);

        // Stream to the browser instead of materializing the whole PDF in memory.
        Readable.fromWeb(upstream.body).pipe(res);
        return;
      }

      if (action === 'open') {
        // This response can contain the real PDF URL, so never let a browser/CDN cache it.
        res.setHeader('Cache-Control', 'private, no-store, max-age=0');
        res.setHeader('Pragma', 'no-cache');

        const id = String(req.query.id || '');
        if (!id) return res.status(400).json({ error: 'id kerak' });

        const raw = await redisCommand(['HGET', HASH_KEY, id]);
        if (!raw) return res.status(404).json({ error: 'Kitob topilmadi' });

        const book = JSON.parse(raw);
        const access = await canOpenBook(book, auth);
        if (!access.ok) return res.status(access.status).json({ error: access.error });

        return res.status(200).json({
          book: publicBook(book, true),
          fileUrl: book.fileUrl
        });
      }

      const flat = await redisCommand(['HGETALL', HASH_KEY]);
      let books = [];
      for (let i = 0; i < flat.length; i += 2) {
        try {
          const book = JSON.parse(flat[i + 1]);
          if (!auth.isAdmin && book.published === false) continue;
          books.push(publicCatalogBook(book, auth.isAdmin));
        } catch {}
      }

      const q = String(req.query.q || '').trim().toLowerCase();
      const category = String(req.query.category || '').trim().toLowerCase();
      const bookType = String(req.query.bookType || '').trim().toLowerCase();
      const accessType = String(req.query.accessType || '').trim().toUpperCase();
      const grade = String(req.query.grade || '').trim().toLowerCase();
      const featured = String(req.query.featured || '').trim();

      if (q) {
        books = books.filter(book => [
          book.title, book.author, book.publisher, book.subject, book.grade,
          book.category, ...(Array.isArray(book.tags) ? book.tags : [])
        ].join(' ').toLowerCase().includes(q));
      }
      if (category) books = books.filter(book => String(book.category || '').toLowerCase() === category);
      if (bookType) books = books.filter(book => String(book.bookType || '').toLowerCase() === bookType);
      if (accessType) books = books.filter(book => String(book.accessType || '').toUpperCase() === accessType);
      if (grade) books = books.filter(book => String(book.grade || '').toLowerCase() === grade);
      if (featured === 'true') books = books.filter(book => book.featured === true);

      books.sort((a, b) => {
        const gradeNumber = book => Number(String(book.grade || '').match(/\d+/)?.[0] || 0);
        const gradeOrder = gradeNumber(b) - gradeNumber(a);
        if (gradeOrder) return gradeOrder;
        const order = Number(b.sortOrder || 0) - Number(a.sortOrder || 0);
        return order || Number(b.createdAt || 0) - Number(a.createdAt || 0);
      });

      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
      const offset = Math.max(0, Number(req.query.offset) || 0);
      const total = books.length;
      books = books.slice(offset, offset + limit);

      res.setHeader('Cache-Control', auth.isAdmin ? 'private, no-store' : 'public, max-age=30, s-maxage=60');
      return res.status(200).json({ books, total, limit, offset });
    }

    if (req.method === 'POST' && req.query.action === 'topic-search') {
      const auth = getAuth(req);
      if (!auth.user) return res.status(401).json({ error: 'EDITH uchun avval tizimga kiring.' });

      const query = String(req.body?.query || '').trim().slice(0, 500);
      if (query.length < 2) return res.status(400).json({ error: 'Mavzuni yozing' });

      let limit;
      try {
        limit = await checkGuestRateLimit(req, {
          scope: 'book-search',
          perMinute: 8,
          perDay: 80,
          message: 'Bugungi kitob qidiruvi limiti tugadi. Keyinroq urinib ko‘ring.'
        });
      } catch {
        return res.status(503).json({ error: 'Kitob qidiruvi vaqtincha ishlamayapti.' });
      }
      if (!limit.ok) return res.status(limit.status).json({ error: limit.message });

      const payload = await searchBooksByTopic(query);
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(200).json(payload);
    }

    if (!verifyAdmin(req)) {
      return res.status(401).json({ error: 'Admin ruxsati kerak' });
    }

    if (req.method === 'GET' && action === 'admin-summary') {
      const flat = await redisCommand(['HGETALL', HASH_KEY]);
      const books = [];
      for (let i = 0; i < flat.length; i += 2) {
        try { books.push(JSON.parse(flat[i + 1])); } catch {}
      }
      const by = key => books.reduce((acc, b) => {
        const value = String(b[key] || 'Noma’lum');
        acc[value] = (acc[value] || 0) + 1;
        return acc;
      }, {});
      return res.status(200).json({
        total: books.length,
        published: books.filter(b => b.published !== false).length,
        drafts: books.filter(b => b.published === false).length,
        free: books.filter(b => (b.accessType || 'FREE') === 'FREE').length,
        plus: books.filter(b => b.accessType === 'PLUS').length,
        purchase: books.filter(b => b.accessType === 'PURCHASE').length,
        plusOrPurchase: books.filter(b => b.accessType === 'PLUS_OR_PURCHASE').length,
        categories: by('category'),
        types: by('bookType'),
        grades: by('grade')
      });
    }

    if (req.method === 'GET' && action === 'categories') {
      const flat = await redisCommand(['HGETALL', HASH_KEY]);
      const books = [];
      for (let i = 0; i < flat.length; i += 2) {
        try { books.push(JSON.parse(flat[i + 1])); } catch {}
      }
      const categories = [...new Set(books.map(b => String(b.category || '').trim()).filter(Boolean))].sort();
      const types = [...new Set(books.map(b => String(b.bookType || '').trim()).filter(Boolean))].sort();
      const grades = [...new Set(books.map(b => String(b.grade || '').trim()).filter(Boolean))].sort();
      return res.status(200).json({ categories, types, grades });
    }

    if (req.method === 'POST') {
      const { title, fileUrl } = req.body || {};
      if (!String(title || '').trim() || !String(fileUrl || '').trim()) {
        return res.status(400).json({ error: 'title va fileUrl kerak' });
      }
      const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
      const now = Date.now();
      const book = normalizeBook(req.body || {}, {
        id,
        createdAt: now,
        updatedAt: now,
        published: req.body?.published !== false
      });
      await redisCommand(['HSET', HASH_KEY, book.id, JSON.stringify(book)]);
      return res.status(200).json({ book });
    }

    if (req.method === 'PUT') {
      const { id } = req.body || {};
      if (!id) return res.status(400).json({ error: 'id kerak' });
      const existingRaw = await redisCommand(['HGET', HASH_KEY, id]);
      if (!existingRaw) return res.status(404).json({ error: 'Kitob topilmadi' });
      const existing = JSON.parse(existingRaw);
      const updated = normalizeBook(req.body || {}, existing);
      await redisCommand(['HSET', HASH_KEY, id, JSON.stringify(updated)]);
      return res.status(200).json({ book: updated });
    }

    if (req.method === 'POST' && (action === 'publish' || action === 'unpublish')) {
      const id = String(req.body?.id || '');
      if (!id) return res.status(400).json({ error: 'id kerak' });
      const raw = await redisCommand(['HGET', HASH_KEY, id]);
      if (!raw) return res.status(404).json({ error: 'Kitob topilmadi' });
      const book = JSON.parse(raw);
      book.published = action === 'publish';
      book.updatedAt = Date.now();
      await redisCommand(['HSET', HASH_KEY, id, JSON.stringify(book)]);
      return res.status(200).json({ book });
    }

    if (req.method === 'DELETE') {
      const { id } = req.body || {};
      if (!id) return res.status(400).json({ error: 'id kerak' });
      await redisCommand(['HDEL', HASH_KEY, id]);
      return res.status(200).json({ ok: true });
    }

    return res.status(405).json({ error: "Bu metod qo'llab-quvvatlanmaydi" });
  } catch (err) {
    console.error('BOOKS_API_ERROR:', err);
    return res.status(500).json({ error: 'Kitoblar bilan ishlashda xatolik yuz berdi.' });
  }
}
