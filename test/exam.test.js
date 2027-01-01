// Testing the tester: made-up markets where nothing works must not produce winners, and a planted edge must be found.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTape, run, holding } from '../core/engine.js';
import { check } from '../core/rules.js';
import { exam, againstRandom, dice, bestOf, flood, ground } from '../core/exam.js';
import { hunt, improve, changes, shares, randomIdea } from '../core/evolve.js';

const normal = (roll) => Math.sqrt(-2 * Math.log(1 - roll())) * Math.cos(2 * Math.PI * roll());
/** A market with the given yearly drift and swing. `edge` makes each day lean the way the last 20 days went. */
export function market(seed, { days = 2600, drift = 0, vol = 0.6, edge = 0 } = {}) {
  const roll = dice(seed), out = [100];
  for (let i = 1; i < days; i++) {
    const past = i > 20 ? Math.log(out[i - 1] / out[i - 21]) : 0;
    out.push(out[i - 1] * Math.exp((drift - (vol * vol) / 2) / 365 + (vol / Math.sqrt(365)) * normal(roll) + edge * Math.sign(past)));
  }
  return out;
}
const tapeOf = (o) => makeTape({ from: '2018-01-01', markets: o });
const W = { from: 0, split: 1600, to: 2599 };
const rule = (kind, a, b, legs = ['BTC']) => check({ legs: legs.map((m) => ({ market: m, side: 'long', share: 1 / legs.length })), signal: { on: 'each', kind, a, b } }, ['BTC', 'ETH', 'LTC']);

for (const [kind, a, b] of [['breakout', 20, 10], ['trend', 20, 110], ['momentum', 30, 5], ['dip', 30, 15]]) test(`where nothing works, a ${kind} rule looks skilled no more often than chance allows, even when the market only rises`, () => {
  for (const drift of [0, 0.5]) {
    let wins = 0; const n = 200;
    for (let seed = 1; seed <= n; seed++) {
      const t = tapeOf({ BTC: market(seed * 31, { drift }) }), s = { ...rule(kind, a, b), calm: seed % 2 ? 0 : 40 };
      wins += againstRandom(s, t, run(s, t, { from: 1600, to: 2599 }), { from: 1600, to: 2599, runs: 200, seed }).p < 0.05;
    }
    assert.ok(wins / n <= 0.08, `drift ${drift}: ${wins} of ${n} worthless rules looked skilled`); // 5 in 100 is fair, the rest is room for the dice
  }
});

test('no worthless rule stands: 60 made-up markets, 0 passes of the whole exam', () => {
  let stands = 0, shaky = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const t = tapeOf({ BTC: market(seed * 977, { drift: seed % 2 ? 0 : 0.5 }) }), e = exam(rule('breakout', 20, 10), t, W);
    stands += e.verdict === 'stands'; shaky += e.verdict === 'shaky';
  }
  assert.equal(stands, 0); assert.ok(shaky <= 8, `${shaky} looked shaky rather than sunk`);
});

test('a real edge planted in the prices is found', () => {
  let stands = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const t = tapeOf({ BTC: market(seed * 101, { edge: 0.006, vol: 0.5 }) }), e = exam(rule('breakout', 20, 10), t, W);
    stands += e.verdict === 'stands';
  }
  assert.ok(stands >= 8, `${stands} of 12 found`);
});

test('a slow rule with a real edge is not called bad for trading too rarely', () => {
  // a hidden trend that lasts about 150 days: home ground for a slow rule, which trades only a few times a year
  const slow = (seed) => { const roll = dice(seed), out = [100]; let d = 0.004; for (let i = 1; i < 2600; i++) { if (roll() < 1 / 150) d = -d; out.push(out[i - 1] * Math.exp(d - 0.125 / 365 + (0.5 / Math.sqrt(365)) * normal(roll))); } return out; };
  let above = 0; const seen = {};
  for (let seed = 1; seed <= 24; seed++) {
    const e = exam(rule('trend', 20, 110), tapeOf({ BTC: slow(seed * 6007) }), W);
    if (e.checks[0].pass || e.search.sharpe <= e.search.water) continue;
    above++; seen[e.verdict] = (seen[e.verdict] ?? 0) + 1;
    // it stays promising where it did well, and only one that did worse than most random copies is still called bad
    if (!['shaky', 'thin'].includes(e.verdict)) assert.ok(e.luck.p > 0.5, `seed ${seed}: ${e.verdict}`);
  }
  assert.ok(above >= 6 && seen.thin > 0 && seen.shaky > 0, JSON.stringify(seen));
});

test('the more versions have been checked, the less one good result is worth', () => {
  assert.ok(Math.abs(bestOf(0.05, 1) - 0.05) < 1e-12);
  assert.ok(bestOf(0.01, 169) > 0.8);
  const t = tapeOf({ BTC: market(101, { edge: 0.006, vol: 0.5 }) }), one = exam(rule('breakout', 20, 10), t, W, { looks: 1 }), many = exam(rule('breakout', 20, 10), t, W, { looks: 5000 });
  assert.ok(one.luck.adjusted < 0.05); assert.ok(many.luck.adjusted > one.luck.adjusted); assert.ok(Math.abs(one.luck.p - many.luck.p) < 0.01);
});

test('the exam uses the held-back prices only where it says so', () => {
  const a = market(5), b = a.slice(); for (let i = 1600; i < b.length; i++) b[i] = a[i] * (1 + (i - 1600) / 500);
  const s = rule('trend', 10, 80), x = exam(s, tapeOf({ BTC: a }), W), y = exam(s, tapeOf({ BTC: b }), W);
  assert.deepEqual(x.search, y.search); assert.deepEqual(x.ground, y.ground);
  assert.notDeepEqual(x.unseen, y.unseen);
  assert.deepEqual(improve(s, tapeOf({ BTC: a }), W, { today: 2599 }), improve(s, tapeOf({ BTC: b }), W, { today: 2599 }));
  assert.deepEqual(hunt(tapeOf({ BTC: a }), W, { seed: 3, count: 30 }), hunt(tapeOf({ BTC: b }), W, { seed: 3, count: 30 }));
});

test('the ground shows each setting exactly as a test of that setting would', () => {
  const t = tapeOf({ BTC: market(9) }), s = rule('breakout', 20, 10), h = ground(s, t, 100, 1599), f = flood(s, t, W);
  assert.equal(h.length, 169);
  assert.equal(h[2 * 13 + 2], +run(s, t, { from: 100, to: 1599 }).sharpe.toFixed(3)); // 20 is the third step across, 10 the third up
  assert.equal(f.own, +run(s, t, { from: 1600, to: 2599 }).sharpe.toFixed(3));
  assert.equal(f.water, +Math.max(0, holding(s, t, { from: 1600, to: 2599 }).sharpe).toFixed(3));
});

test('a suggested change differs in one thing, and weights never go above full size', () => {
  const t = tapeOf({ BTC: market(1, { edge: 0.004 }), ETH: market(2, { edge: 0.004, vol: 1 }), LTC: market(3) }), s = rule('breakout', 20, 10, ['BTC', 'ETH']);
  for (const c of changes(s, t.ids)) {
    const diff = ['filter', 'stop', 'trail', 'calm', 'maxDays'].filter((k) => c.spec[k] !== s[k]).length + ['a', 'b'].filter((k) => c.spec.signal[k] !== s.signal[k]).length;
    assert.equal(diff, 1, c.why);
  }
  for (const p of shares([{ spec: rule('breakout', 20, 10, ['BTC']), fall: 9, limit: 12 }, { spec: rule('breakout', 20, 10, ['ETH']), fall: 0, limit: 12 }], t, W)) assert.ok(p.weights.every((w) => w > 0 && w <= 1));
  const roll = dice(4); for (let k = 0; k < 500; k++) randomIdea(roll, t.ids);
});
