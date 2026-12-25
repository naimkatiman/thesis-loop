import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { sha256, canonical } from '../core/hash.js';
import { check, versionId } from '../core/rules.js';
import { makeTape, signals, run, step, newBook, waiting, holding, closeAll, equity, COSTS } from '../core/engine.js';

export const tape = makeTape(JSON.parse(readFileSync(new URL('../data/prices.json', import.meta.url))));
const rule = (kind, a, b, extra = {}, legs = [{ market: 'BTC', side: 'long', share: 1 }]) => check({ legs, signal: { on: 'each', kind, a, b }, ...extra }, tape.ids);

test('sha256 matches the reference implementation, and equal rules get equal fingerprints', () => {
  for (const s of ['', 'abc', 'é—☃', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'y'.repeat(1000)]) assert.equal(sha256(s), createHash('sha256').update(s).digest('hex'));
  assert.equal(canonical({ b: 1, a: [1, null, 'x'] }), '{"a":[1,null,"x"],"b":1}');
  const a = rule('breakout', 55, 20), b = JSON.parse(JSON.stringify(a));
  assert.equal(versionId(a), versionId(b));
  assert.notEqual(versionId(a), versionId(rule('breakout', 55, 21)));
});

const all = [
  rule('breakout', 55, 20), rule('trend', 20, 110), rule('momentum', 60, 10), rule('dip', 30, 15),
  rule('breakout', 40, 15, { stop: 12, trail: 20, calm: 40, filter: 100 }, [{ market: 'ETH', side: 'short', share: 0.5 }, { market: 'BTC', side: 'long', share: 0.5 }]),
];
all.push(check({ legs: [{ market: 'BTC', side: 'long', share: 0.5 }, { market: 'LTC', side: 'short', share: 0.5 }], signal: { on: 'pair', kind: 'trend', a: 20, b: 110 }, stop: 25 }, tape.ids));

test('no rule can see the future: cutting the tape short changes nothing before the cut', () => {
  for (const spec of all) {
    const full = signals(spec, tape);
    for (const cut of [900, 1777, 2600]) {
      const short = { ...tape, length: cut, series: Object.fromEntries(tape.ids.map((m) => [m, tape.series[m].slice(0, cut)])) };
      const part = signals(spec, short);
      part.forEach((leg, k) => ['enter', 'leave', 'hold'].forEach((f) => assert.deepEqual(leg[f], full[k][f].slice(0, cut))));
      const x = run(spec, tape, { from: 500, to: cut - 1 }), y = run(spec, short, { from: 500, to: cut - 1 });
      assert.deepEqual(x.curve, y.curve);
    }
  }
});

test('money adds up: the final cash is the start plus every closed trade, minus borrowing', () => {
  for (const spec of all) {
    const r = run(spec, tape, { from: 700, to: 3000 });
    const sum = r.trades.reduce((s, t) => s + t.gain, 0);
    assert.ok(Math.abs(10_000 + sum - r.borrow - r.curve.at(-1)) < 1e-6);
    assert.ok(r.trades.length > 3, `${spec.signal.kind} traded ${r.trades.length} times`);
  }
});

test('a short earns when the price falls, pays to borrow, and is checked by hand', () => {
  const t = makeTape({ from: '2020-01-01', markets: { BTC: [100, 100, 80] } });
  const spec = check({ legs: [{ market: 'BTC', side: 'short', share: 1 }], signal: { on: 'each', kind: 'breakout', a: 10, b: 5 }, stop: 50 }, ['BTC']);
  const sig = [{ enter: [0, 1, 0], leave: [0, 0, 0], hold: [0, 1, 1] }], book = newBook(1000);
  step(book, spec, sig, t, 1);
  step(book, spec, sig, t, 2);
  const [trade] = closeAll(book, t, 2, 'done', 'end');
  const put = 1000 / 1.0026, qty = put / (100 * 0.9995), exit = 80 * 1.0005;
  const want = put + qty * (100 * 0.9995 - exit) - qty * exit * 0.0026 - 1000;
  assert.ok(Math.abs(trade.gain - want) < 1e-9);
  assert.ok(Math.abs(book.borrow - qty * 80 * COSTS.borrow) < 1e-9);
  assert.ok(trade.gain > 180 && trade.gain < 200);
});

test('the wall can shrink or refuse an order but never raise it', () => {
  const spec = all[0], sig = signals(spec, tape), i = sig[0].enter.indexOf(1, 700);
  for (const [say, got] of [[500, 500], [0, 0], [1e9, 10_000], [NaN, 0], [-5, 0]]) {
    const book = newBook(10_000);
    step(book, spec, sig, tape, i, { wall: () => say });
    const p = book.pos.BTC;
    assert.ok(Math.abs((p ? p.put + p.fee : 0) - got) < 1e-6, `${say} gave ${p?.put}`);
  }
});

test('every trade was announced the day before at the exact level it happened', () => {
  for (const spec of all.slice(0, 5)) {
    const sig = signals(spec, tape), book = newBook(10_000);
    let seen = 0;
    for (let i = 700; i < 3300; i++) {
      const before = waiting(spec, tape, i - 1, book), held = new Set(Object.keys(book.pos));
      step(book, spec, sig, tape, i);
      for (const w of before) {
        const price = tape.series[w.market][i], acted = held.has(w.market) !== Boolean(book.pos[w.market]);
        if (!acted || !w.level) continue;
        const up = (w.act === 'enter') === (w.side === 'long') === (spec.signal.kind !== 'dip');
        assert.ok(up ? price >= w.level * 0.999999 : price <= w.level * 1.000001, `${spec.signal.kind} ${w.act} ${w.side} at ${price}, announced ${w.level}`);
        seen++;
      }
    }
    assert.ok(seen > 5, `${spec.signal.kind}: ${seen}`);
  }
});

test('holding a market is just the price, less the cost of buying', () => {
  const h = holding(all[0], tape, { from: 1000, to: 1100 });
  const want = (tape.series.BTC[1100] / tape.series.BTC[1000] / 1.0026 / 1.0005 - 1) * 100;
  assert.ok(Math.abs(h.gain - want) < 1e-9);
  assert.ok(equity(newBook(5), tape, 0) === 5);
});
