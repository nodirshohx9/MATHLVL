import test from 'node:test';
import assert from 'node:assert/strict';
import { validateTurnInput, sanitizeTurn, sanitizeOp, turnContents, mintTicket, resolveVoice, resetVoiceCache, transcribePcm, synthesize } from '../lib/voice.js';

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

const ticketFetch = async () => ({ ok: true, status: 201, json: async () => ({ ticket: 'T', websocket_url: 'wss://api.voicelab.uz/v1/stt/stream' }) });

test('server transcription streams the utterance, commits and returns the final text', async () => {
  const sent = [];
  class FakeWS {
    constructor(url) { this.url = url; setTimeout(() => this.onmessage({ data: JSON.stringify({ event: 'ready' }) }), 1); }
    send(d) {
      sent.push(typeof d === 'string' ? JSON.parse(d) : d.byteLength);
      if (typeof d === 'string' && JSON.parse(d).type === 'commit') setTimeout(() => this.onmessage({ data: JSON.stringify({ event: 'final', text: ' Salom ' }) }), 1);
    }
    close() {}
  }
  const text = await transcribePcm('k', new Uint8Array(70000), { WebSocketImpl: FakeWS, fetcher: ticketFetch });
  assert.equal(text, 'Salom');
  assert.equal(sent[0].type, 'start');
  assert.equal(sent[0].sample_rate, 16000);
  assert.deepEqual(sent.slice(1, -1), [32000, 32000, 6000]);
  assert.equal(sent.at(-1).type, 'commit');
  assert.equal(await transcribePcm('k', new Uint8Array(100), { WebSocketImpl: FakeWS, fetcher: ticketFetch }), '');
});

test('server transcription surfaces VoiceLab errors', async () => {
  class ErrWS { constructor() { setTimeout(() => this.onmessage({ data: JSON.stringify({ event: 'error', code: 'invalid_audio', message: 'bad audio' }) }), 1); } send() {} close() {} }
  await assert.rejects(transcribePcm('k', new Uint8Array(8000), { WebSocketImpl: ErrWS, fetcher: ticketFetch }), /bad audio/);
});

test('speech synthesis returns WAV bytes, waits on queued generations, and reports failures', async () => {
  const wav = new Uint8Array([82, 73, 70, 70]);
  const direct = async (url, init) => { assert.equal(JSON.parse(init.body).voice_id, 'voice_s'); return { status: 200, arrayBuffer: async () => wav.buffer }; };
  assert.equal((await synthesize('k', 'Salom', 'voice_s', { fetcher: direct })).length, 4);
  let polls = 0;
  const queued = async url => {
    if (url.endsWith('/v1/tts')) return { status: 202, json: async () => ({ id: 'g1', status_url: '/v1/tts/generations/g1' }) };
    if (url.includes('/generations/')) return { json: async () => (++polls < 2 ? { status: 'processing' } : { status: 'completed', audio_url: 'https://cdn/x.wav' }) };
    return { arrayBuffer: async () => wav.buffer };
  };
  assert.equal((await synthesize('k', 'Salom', 'voice_s', { fetcher: queued })).length, 4);
  const denied = async () => ({ status: 403, json: async () => ({ error: { code: 'insufficient_scope', message: 'no tts' } }) });
  await assert.rejects(synthesize('k', 'Salom', 'voice_s', { fetcher: denied }), /no tts/);
});

test('speech synthesis falls back to another model when the default fails, then remembers it', async () => {
  const { resetModelCache } = await import('../lib/voice.js');
  resetModelCache();
  const seen = [];
  const fetcher = async (url, init) => {
    const model = JSON.parse(init.body).model_id || 'default';
    seen.push(model);
    if (model !== 'lison-v2') return { status: 500, json: async () => ({ error: { code: 'internal_error', message: 'boom' } }) };
    return { status: 200, arrayBuffer: async () => new Uint8Array([1, 2]).buffer };
  };
  assert.equal((await synthesize('k', 'Salom', 'v', { fetcher })).length, 2);
  assert.deepEqual(seen, ['default', 'lison-v2']);
  seen.length = 0;
  await synthesize('k', 'Yana', 'v', { fetcher });
  assert.deepEqual(seen, ['lison-v2']);
  resetModelCache();
});

test('math is spelled out the way an Uzbek teacher says it, brand names follow the house rule', async () => {
  const { speakable } = await import('../lib/voice.js');
  assert.equal(speakable('x² − 5x + 6 = 0'), 'iks kvadrat minus 5 iks plyus 6 teng 0');
  assert.equal(speakable('Demak x = 7 va y = 3.'), 'Demak iks teng 7 va igrek teng 3.');
  assert.equal(speakable('150 000 · 1,2 = 180 000'), '150 000 karra 1,2 teng 180 000');
  assert.equal(speakable('20% ga oshdi'), '20 foiz ga oshdi');
  assert.equal(speakable('Xo‘sh, yaxshi.'), 'Xo‘sh, yaxshi.');
  assert.equal(speakable('Men EDITH, Mathlvl ustoziman'), 'Men Ediz, Maz level ustoziman');
});

test('streamed lines become segments, junk lines are ignored', async () => {
  const { parseSegmentLine } = await import('../lib/voice.js');
  assert.deepEqual(parseSegmentLine('{"say":"Salom","draw":[]}'), [{ say: 'Salom', draw: [] }]);
  assert.deepEqual(parseSegmentLine(',{"say":"x","draw":[{"t":"clear"}]},'), [{ say: 'x', draw: [{ t: 'clear' }] }]);
  assert.equal(parseSegmentLine('```json'), null);
  assert.equal(parseSegmentLine('{broken'), null);
});

test('the heard line is recognised separately from spoken segments', async () => {
  const { parseVoiceLine } = await import('../lib/voice.js');
  assert.deepEqual(parseVoiceLine('{"heard":"  Ediz, x kvadrat nima? "}'), { heard: 'Ediz, x kvadrat nima?' });
  assert.deepEqual(parseVoiceLine('{"heard":""}'), { heard: '' });
  assert.deepEqual(parseVoiceLine('{"say":"Salom","draw":[]}'), { segments: [{ say: 'Salom', draw: [] }] });
  assert.equal(parseVoiceLine('nima'), null);
});

test('PCM is wrapped as a valid 16 kHz mono WAV for Gemini', async () => {
  const { pcmToWav } = await import('../lib/voice.js');
  const wav = pcmToWav(new Uint8Array(3200));
  assert.equal(wav.length, 3244);
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.readUInt32LE(24), 16000);
  assert.equal(wav.readUInt32LE(40), 3200);
});

test('realtime speech streams chunks, authenticates with a header, and falls back on a model error before audio', async () => {
  const { streamSpeech, resetModelCache } = await import('../lib/voice.js');
  resetModelCache();
  const opened = [];
  class TtsWS {
    constructor(url, init) { opened.push({ url, key: init?.headers?.['xvl-api-key'] }); setTimeout(() => this.onmessage({ data: JSON.stringify({ event: 'ready' }) }), 1); }
    send(d) {
      const body = JSON.parse(d);
      if (body.model_id === 'lison-v2' || !body.model_id) { setTimeout(() => this.onmessage({ data: JSON.stringify({ event: 'error', code: 'internal_error', message: 'no' }) }), 1); return; }
      setTimeout(() => { this.onmessage({ data: new Uint8Array([1, 2, 3, 4]).buffer }); this.onmessage({ data: new Uint8Array([5, 6]).buffer }); this.onmessage({ data: JSON.stringify({ event: 'done' }) }); }, 1);
    }
    close() {}
  }
  const chunks = [];
  await streamSpeech('vlk', 'Salom', 'voice_s', { WebSocketImpl: TtsWS, onChunk: c => chunks.push(c.length) });
  assert.deepEqual(chunks, [4, 2]);
  assert.equal(opened[0].url, 'wss://api.voicelab.uz/v1/tts/stream');
  assert.equal(opened[0].key, 'vlk');
  resetModelCache();
});

test('streamed model text is split into objects whatever the layout', async () => {
  const { takeJsonObjects, parseVoiceLine } = await import('../lib/voice.js');
  // two objects on one line, the "heard" line glued to the first sentence
  let r = takeJsonObjects('{"heard":"Ediz, salom"}{"say":"Salom!","draw":[]}\n');
  assert.equal(r.objects.length, 2);
  assert.deepEqual(parseVoiceLine(r.objects[0]), { heard: 'Ediz, salom' });
  assert.deepEqual(parseVoiceLine(r.objects[1]), { segments: [{ say: 'Salom!', draw: [] }] });
  // pretty-printed object inside a code fence and an array
  r = takeJsonObjects('```json\n[\n  {\n    "say": "Keling",\n    "draw": [{"t":"clear"}]\n  }\n]\n```');
  assert.equal(r.objects.length, 1);
  assert.deepEqual(parseVoiceLine(r.objects[0]), { segments: [{ say: 'Keling', draw: [{ t: 'clear' }] }] });
  // braces and quotes inside strings do not confuse it; an unfinished object is kept for the next chunk
  r = takeJsonObjects('{"say":"a } b \\" {","draw":[]}{"say":"yarim');
  assert.equal(r.objects.length, 1);
  assert.equal(parseVoiceLine(r.objects[0]).segments[0].say, 'a } b " {');
  assert.equal(r.rest, '{"say":"yarim');
  assert.equal(takeJsonObjects(r.rest + '","draw":[]}').objects.length, 1);
});

test('an empty VoiceLab account stops the model retries at once', async () => {
  const { isOutOfCredit, synthesize, resetModelCache } = await import('../lib/voice.js');
  assert.equal(isOutOfCredit({ status: 402 }), true);
  assert.equal(isOutOfCredit({ code: 'insufficient_credits' }), true);
  assert.equal(isOutOfCredit({ status: 500 }), false);
  resetModelCache();
  let calls = 0;
  const fetcher = async () => { calls++; return { status: 402, json: async () => ({ code: 'insufficient_credits', message: 'no credits' }), headers: { get: () => null } }; };
  await assert.rejects(synthesize('k', 'Salom', 'v', { fetcher }), e => e.status === 402);
  assert.equal(calls, 1);
});
