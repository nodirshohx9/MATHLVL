import test from 'node:test';
import assert from 'node:assert/strict';
import { validateTurnInput, sanitizeTurn, sanitizeOp, turnContents, mintTicket, resolveVoice, resetVoiceCache } from '../lib/voice.js';

test('turn input is trimmed, bounded and history roles are filtered', () => {
  assert.ok(validateTurnInput({ text: '   ' }).error);
  assert.ok(validateTurnInput({ text: 'x'.repeat(1201) }).error);
  const ok = validateTurnInput({ text: ' Salom ', history: [{ role: 'user', text: 'a' }, { role: 'system', text: 'x' }, { role: 'edith', text: 'b' }], board: ['a', 5], cursorY: 900 });
  assert.equal(ok.text, 'Salom');
  assert.deepEqual(ok.history.map(h => h.role), ['user', 'edith']);
  assert.deepEqual(ok.board, ['a']);
  assert.equal(ok.cursorY, 600);
});

test('board ops are sanitised: unsafe paths dropped, numbers clamped, colours limited', () => {
  assert.equal(sanitizeOp({ t: 'path', d: 'M 0 0 L 10 10"/><script>' }), null);
  assert.equal(sanitizeOp({ t: 'path', d: 'L 10 10' }), null);
  assert.deepEqual(sanitizeOp({ t: 'path', d: 'M 1 2 C 3 4 5 6 7 8', c: 'zz', w: 99 }), { t: 'path', d: 'M 1 2 C 3 4 5 6 7 8', c: 'w', w: 8 });
  assert.deepEqual(sanitizeOp({ t: 'text', x: -5, y: 9999, v: ' x² ', s: 2, c: 'y' }), { t: 'text', x: 0, y: 595, v: 'x²', s: 18, c: 'y' });
  assert.deepEqual(sanitizeOp({ t: 'clear' }), { t: 'clear' });
  assert.equal(sanitizeOp({ t: 'image', src: 'x' }), null);
});

test('model output is parsed from JSON or fenced JSON and limited to four segments', () => {
  const raw = '```json\n' + JSON.stringify({ segments: Array.from({ length: 6 }, (_, i) => ({ say: `**Gap** ${i}`, draw: [{ t: 'text', x: 10, y: 50, v: 'a' }, { t: 'bad' }] })) }) + '\n```';
  const segs = sanitizeTurn(raw);
  assert.equal(segs.length, 4);
  assert.equal(segs[0].say, 'Gap 0');
  assert.equal(segs[0].draw.length, 1);
  assert.deepEqual(sanitizeTurn('not json'), []);
  assert.deepEqual(sanitizeTurn({ segments: [{ say: '', draw: [] }] }), []);
});

test('the board state travels with the latest user turn', () => {
  const contents = turnContents({ text: 'Nega?', history: [{ role: 'user', text: 'a' }, { role: 'edith', text: 'b' }], board: ['x = 5'], cursorY: 120 });
  assert.deepEqual(contents.map(c => c.role), ['user', 'model', 'user']);
  assert.match(contents[2].parts[0].text, /x = 5/);
  assert.match(contents[2].parts[0].text, /cursorY=120/);
});

test('tickets are minted with the server key and returned as WebSocket URLs', async () => {
  const calls = [];
  const fetcher = async (url, init) => { calls.push({ url, init }); return { ok: true, status: 201, json: async () => ({ ticket: 'a b', websocket_url: 'wss://api.voicelab.uz/v1/stt/stream' }) }; };
  const t = await mintTicket('vlk_secret', 'stt', fetcher);
  assert.equal(t.url, 'wss://api.voicelab.uz/v1/stt/stream?ticket=a%20b');
  assert.equal(calls[0].url, 'https://api.voicelab.uz/v1/ticket');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer vlk_secret');
  assert.deepEqual(JSON.parse(calls[0].init.body), { transport: 'websocket', service: 'stt' });
  const bad = async () => ({ ok: false, status: 401, json: async () => ({ code: 'unauthorized', message: 'bad key' }) });
  await assert.rejects(mintTicket('k', 'tts', bad), /bad key/);
});

test('the Sardor voice is preferred, an explicit id wins', async () => {
  resetVoiceCache();
  const fetcher = async () => ({ ok: true, json: async () => ({ data: [{ id: 'voice_a', display_name: 'Gulnoza', language: 'uz' }, { id: 'voice_s', display_name: 'Sardor', language: 'uz' }] }) });
  assert.equal((await resolveVoice('k', { fetcher })).id, 'voice_s');
  assert.equal((await resolveVoice('k', { preferredId: 'voice_x', fetcher })).id, 'voice_x');
  resetVoiceCache();
  const none = async () => ({ ok: true, json: async () => ({ data: [{ id: 'voice_a', display_name: 'Gulnoza', language: 'uz' }] }) });
  assert.equal((await resolveVoice('k', { fetcher: none })).id, 'voice_a');
});
