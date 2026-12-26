// The first screen's ground, worked out ahead of time so it shows at once. test/opening.test.js checks it against the engine.
import { readFileSync, writeFileSync } from 'node:fs';
import { makeTape, dayNumber } from '../core/engine.js';
import { check } from '../core/rules.js';
import { exam, flood } from '../core/exam.js';

export function opening() {
  const tape = makeTape(JSON.parse(readFileSync(new URL('../data/prices.json', import.meta.url)))), at = (s) => dayNumber(s) - tape.start;
  const spec = check({ legs: [{ market: 'BTC', side: 'long', share: 0.5 }, { market: 'ETH', side: 'long', share: 0.5 }], signal: { on: 'each', kind: 'breakout', a: 55, b: 20 }, calm: 40 }, tape.ids);
  const window = { from: at('2018-01-01'), split: at('2023-01-01'), to: at('2025-01-01') - 1 }, e = exam(spec, tape, window), f = flood(spec, tape, window);
  return { kind: 'breakout', at: [55, 20], spec, search: { years: '2018 to 2022', heights: e.ground.heights, water: e.ground.water, own: e.ground.own }, unseen: { years: '2023 to 2024', heights: f.heights, water: f.water, own: f.own } };
}
if (process.argv[1]?.endsWith('make-opening.mjs')) writeFileSync('data/opening.json', JSON.stringify(opening()));
