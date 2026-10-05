import { test } from 'node:test';
import assert from 'node:assert/strict';
import { revealEnd } from '../src/agent/stream-reveal.js';
test('bursts advance progressively and catch up within half a second', () => {
  const text = 'A long network burst. '.repeat(50);
  let end = revealEnd(text, 0, 16);
  assert.ok(end > 0 && end < text.length);
  for(let frame = 0; frame < 30; frame++) end = revealEnd(text, end, 16);
  assert.equal(end, text.length);
});
test('reveal boundaries preserve compound emoji and combining characters', () => {
  const text = '👩🏽‍💻é🇺🇾';
  let end = 0;
  const boundaries = [7, 9, 13];
  while(end < text.length){
    end = revealEnd(text, end, 1);
    assert.ok(boundaries.includes(end));
  }
});
