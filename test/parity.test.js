import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeTape, run, dayText } from '../core/engine.js';
import { check } from '../core/rules.js';

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url)));
const tape = makeTape(read('../data/prices.json'));

test("the engine agrees with Mini Hedge Fund's own Daily Breakout, trade by trade", () => {
  for (const want of read('./fixtures/mini-hedge-fund.json')) {
    const spec = check({ legs: [{ market: want.market, side: 'long', share: 1 }], signal: { on: 'each', kind: 'breakout', a: 55, b: 20 }, calm: want.calm }, tape.ids);
    const r = run(spec, tape, { from: want.from, to: tape.length - 1, finish: false });
    const mine = [];
    for (const t of r.trades) mine.push(['buy', dayText(t.opened + 1), t.entry], ['sell', dayText(t.closed + 1), t.exit]); // its clock names the end of the day, ours the day
    const closedOnly = want.trades.slice(0, mine.length);
    assert.ok(want.trades.length - mine.length <= 1); // a last buy may still be open
    closedOnly.forEach(([side, day, price], k) => {
      assert.deepEqual(mine[k].slice(0, 2), [side, day]);
      assert.ok(Math.abs(mine[k][2] / price - 1) < 1e-5);
    });
    assert.ok(Math.abs(r.curve.at(-1) / want.end - 1) < 1e-9, `${want.market} ${want.calm}: ${r.curve.at(-1)} against ${want.end}`);
    assert.ok(Math.abs(r.curve[Math.floor(r.curve.length / 2)] / want.middle - 1) < 1e-9);
  }
});
