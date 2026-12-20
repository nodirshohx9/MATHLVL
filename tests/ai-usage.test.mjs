import test from 'node:test';
import assert from 'node:assert/strict';
import { aiCost, AI_COST, DAILY_POINTS } from '../lib/ai-usage.js';

test('short text questions cost half of a normal one', () => {
  assert.equal(aiCost({ messages: [{ role: 'user', content: '2x + 5 = 17 ni yech' }] }), AI_COST.short);
  assert.equal(aiCost({ messages: [{ role: 'user', content: 'a'.repeat(400) }] }), AI_COST.normal);
});

test('only the latest user message decides the cost', () => {
  const messages = [
    { role: 'user', content: 'a'.repeat(500) },
    { role: 'assistant', content: 'b'.repeat(900) },
    { role: 'user', content: 'Tushundim, rahmat' }
  ];
  assert.equal(aiCost({ messages }), AI_COST.short);
});

test('a picture in the question costs the most', () => {
  const content = [{ type: 'text', text: 'shu masala' }, { type: 'image', source: { data: 'x' } }];
  assert.equal(aiCost({ messages: [{ role: 'user', content }] }), AI_COST.image);
});

test('named kinds use their fixed price', () => {
  assert.equal(aiCost({ kind: 'voice' }), AI_COST.voice);
  assert.equal(aiCost({ kind: 'analysis' }), AI_COST.analysis);
});

test('Plus budget is 2.5 times the free one', () => {
  assert.equal(DAILY_POINTS.plus / DAILY_POINTS.free, 2.5);
});
