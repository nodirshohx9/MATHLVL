const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL;
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;

async function redisCommand(command) {
  if (!REDIS_URL || !REDIS_TOKEN) throw new Error('Redis sozlanmagan');
  const response = await fetch(REDIS_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${REDIS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(command)
  });
  const data = await response.json();
  if (data.error) throw new Error(data.error);
  return data.result;
}

async function emailId(email) {
  const bytes = new TextEncoder().encode(String(email).trim().toLowerCase());
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest.slice(0, 12), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function hasPlus(email) {
  const raw = await redisCommand(['GET', `nova:plus:${String(email).trim()}`]);
  if (!raw) return false;
  try {
    const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Number(data?.expiresAt) > Date.now();
  } catch { return false; }
}

function dayInfo(now = new Date()) {
  const dayKey = now.toISOString().slice(0, 10);
  const tomorrow = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  return { dayKey, resetsAt: tomorrow.toISOString() };
}

// Kunlik limit ballarda: Free 200, Plus 500 (2,5 baravar). Foydalanuvchiga foizda ko'rsatiladi.
export const DAILY_POINTS = { free: 200, plus: 500 };
// Har bir chaqiruv turi narxi (ballda). Free uchun 1 ball = 0,5%.
export const AI_COST = { short: 1, normal: 2, image: 4, voice: 2, analysis: 4 };
const SHORT_TEXT_MAX = 160;

function lastUserContent(messages) {
  if (!Array.isArray(messages)) return null;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role !== 'assistant') return messages[i]?.content;
  }
  return null;
}

// Xabarga qarab narxni hisoblaydi: rasm bo'lsa 4, qisqa matn 1, qolgani 2.
export function aiCost({ kind, messages, text } = {}) {
  if (kind && AI_COST[kind]) return AI_COST[kind];
  const content = text !== undefined ? text : lastUserContent(messages);
  if (Array.isArray(content)) {
    if (content.some(block => block?.type === 'image' || block?.type === 'image_url' || block?.inline_data || block?.inlineData)) return AI_COST.image;
    const joined = content.map(block => typeof block === 'string' ? block : (block?.text || '')).join(' ');
    return joined.trim().length <= SHORT_TEXT_MAX ? AI_COST.short : AI_COST.normal;
  }
  const str = typeof content === 'string' ? content : '';
  return str.trim().length <= SHORT_TEXT_MAX ? AI_COST.short : AI_COST.normal;
}

function percentOf(used, limit) {
  return Math.min(100, Math.max(0, Math.round((used / limit) * 100)));
}

function usageShape(isPlus, used, resetsAt) {
  const dailyLimit = isPlus ? DAILY_POINTS.plus : DAILY_POINTS.free;
  const dailyUsed = Math.max(0, used);
  const usedPercent = percentOf(dailyUsed, dailyLimit);
  return {
    isPlus, dailyLimit, dailyUsed, dailyRemaining: Math.max(0, dailyLimit - dailyUsed),
    usedPercent, remainingPercent: 100 - usedPercent, unit: 'points',
    ...(resetsAt ? { resetsAt, intervalHours: 24 } : {})
  };
}

const pointsKey = (id, dayKey) => `mathlvl:ai:pts:${id}:${dayKey}`;

export async function getAiUsage(email) {
  const [id, isPlus] = await Promise.all([emailId(email), hasPlus(email)]);
  const { dayKey, resetsAt } = dayInfo();
  const used = Number(await redisCommand(['GET', pointsKey(id, dayKey)])) || 0;
  return usageShape(isPlus, used, resetsAt);
}

export async function consumeAiUsage(email, cost = AI_COST.normal) {
  const points = Math.max(1, Math.round(Number(cost) || AI_COST.normal));
  const id = await emailId(email);
  const isPlus = await hasPlus(email);
  const now = new Date();
  const { dayKey } = dayInfo(now);
  const minuteKey = `mathlvl:ai:min:${id}:${Math.floor(now.getTime() / 60000)}`;
  const dayKeyName = pointsKey(id, dayKey);
  const minuteUsed = Number(await redisCommand(['INCR', minuteKey]));
  if (minuteUsed === 1) await redisCommand(['EXPIRE', minuteKey, 120]);
  if (minuteUsed > 15) return { ok: false, status: 429, message: "Juda ko'p AI so'rovi yuborildi. Birozdan keyin urinib ko'ring." };
  const limit = isPlus ? DAILY_POINTS.plus : DAILY_POINTS.free;
  const before = Number(await redisCommand(['GET', dayKeyName])) || 0;
  if (before >= limit) return { ok: false, status: 429, message: 'Bugungi limit 100% ishlatildi. Limit Toshkent vaqti bilan 05:00 da yangilanadi.' };
  const used = Number(await redisCommand(['INCRBY', dayKeyName, points]));
  if (used === points) await redisCommand(['EXPIRE', dayKeyName, 172800]);
  // Eski hisob (faol foydalanuvchilar statistikasi uchun) ham yuritiladi.
  const legacyKey = `mathlvl:ai:day:${id}:${dayKey}`;
  if (Number(await redisCommand(['INCR', legacyKey])) === 1) await redisCommand(['EXPIRE', legacyKey, 172800]);
  return { ok: true, cost: points, ...usageShape(isPlus, used) };
}
