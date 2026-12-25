// The two files the page shows without computing them: the first screen and the recorded AI run.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { opening } from '../scripts/make-opening.mjs';
import { research, doubt } from '../core/agents.js';
import { makeDesk } from './helpers.js';

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url)));

test('the first screen shows what the engine really gives, not a number typed in by hand', () => {
  assert.deepEqual(read('../data/opening.json'), JSON.parse(JSON.stringify(opening())));
});

test('the recorded AI run still passes every check it would face live, and is labelled as recorded', async () => {
  const rec = read('../data/recorded-ai.json'), by = Object.fromEntries(rec.answers.map((a) => [a.role + (a.idea ?? ''), JSON.parse(a.text)])), d = makeDesk();
  const r = await research({ ask: async () => ({ json: by.researcher, model: rec.model }), agent: d.agent, markets: d.view().markets, date: rec.day, by: 'recorded' });
  assert.equal(r.made.length, 3); assert.deepEqual(r.refused, []);
  for (const [k, id] of r.made.entries()) { await doubt({ ask: async () => ({ json: by[`skeptic${k}`], model: rec.model }), agent: d.agent, strategy: d.view().strategies.find((s) => s.id === id) }); const s = d.view().strategies.find((x) => x.id === id); assert.equal(s.source.by, 'recorded'); assert.equal(s.status, 'paused'); assert.equal(s.dropped, 0); assert.ok(s.doubts.lines.length >= 3); }
});
