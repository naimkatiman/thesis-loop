// Whatever the market, the app's sleep or a bad price does: nobody loses more than they signed for.

import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTape } from '../core/engine.js';
import { dice } from '../core/exam.js';
import { randomIdea } from '../core/evolve.js';
import { makeDesk, goLive, idea, st, ticket, failed, sign, RULES } from './helpers.js';

const W = { from: 0, split: 1000 }, START = 1700;
/** Made-up prices with sudden jumps, up to five times in a day. */
function wild(seed) {
  const roll = dice(seed), markets = {};
  for (const m of ['BTC', 'ETH', 'XRP']) { let p = 100; markets[m] = Array.from({ length: 2300 }, () => { p *= Math.exp((roll() - 0.5) * 0.12) * (roll() < 0.01 ? (roll() < 0.5 ? 0.35 : 1 + roll() * 4) : 1); return p; }); }
  return makeTape({ from: '2020-01-01', markets });
}

for (const block of [0, 1, 2]) test(`no strategy loses more than its signed money, and no order goes over it (${block + 1} of 3)`, { timeout: 90_000 }, () => {
  let live = 0, orders = 0, gone = 0;
  for (let seed = 1 + block * 8; seed <= 8 + block * 8; seed++) {
    const roll = dice(seed * 77), tape = wild(seed), d = makeDesk({ tape, events: [], today: START, window: W });
    for (let k = 0; k < 4; k++) {
      let rules = randomIdea(roll, tape.ids);
      if (k % 2) rules = { ...rules, legs: [{ market: 'XRP', side: 'short', share: 1 }], signal: { ...rules.signal, on: 'each' }, stop: 50 };
      try { goLive(d, { money: 1500, dayLoss: 25, fall: 50, days: 365 }, rules); live++; } catch { /* the same idea twice, or too little money left */ }
    }
    let seen = d.save().lines.length;
    for (let k = 0; k < 40; k++) {
      const now = d.view(), what = roll();
      if (what < 0.5) d.clock.next(1 + Math.floor(roll() * 4)); else if (what < 0.8) d.clock.missed(1 + Math.floor(roll() * 25));
      else d.clock.mark(Object.fromEntries(tape.ids.map((m) => [m, now.prices[m].now * (roll() < 0.3 ? 12 : 1 + (roll() - 0.5) * 0.3)])));
      const v = d.view(), lines = d.save().lines, fresh = lines.slice(seen); seen = lines.length;
      assert.ok(v.money.free >= -1e-6 && v.money.worth >= -1e-6, `the desk went to ${v.money.worth}`);
      for (const s of v.strategies.filter((x) => x.run?.mode === 'live')) {
        assert.ok(s.run.value >= -1e-6, `${s.run.value}`);
        const mine = fresh.filter((l) => l.type === 'order' && l.data.strategy === s.id && l.day === v.today && l.data.mode === 'live');
        if (mine.length && what < 0.8) { orders += mine.length; assert.ok(s.run.open.reduce((n, p) => n + p.worth, 0) <= 1500 * 1.001, 'more than the signed money is at work right after an order'); }
      }
      for (const l of fresh.filter((x) => x.type === 'trade' && x.data.mode === 'live')) { gone += l.data.lesson === 'stopped'; }
      if (what < 0.8) { const spent = v.strategies.flatMap((s) => s.past).filter((p) => p.mode === 'live'); for (const p of spent) assert.ok(p.gain >= -100.0001, `lost ${p.gain}%`); }
    }
    assert.equal(d.verify(), null);
  }
  assert.ok(live > 8 && orders > 5, `${live} live, ${orders} orders`);
});

test('live days trade exactly like replayed days, one at a time', () => {
  for (const rules of [{ ...RULES, maxDays: 5 }, { ...RULES, signal: { on: 'each', kind: 'trend', a: 20, b: 110 }, stop: 5 }, { ...RULES, legs: [{ market: 'ETH', side: 'short', share: 1 }], stop: 6 }]) {
    const make = () => { const d = makeDesk(); d.person.test(d.agent.propose(idea(rules))); sign(d, d.person.ask('practice', 's1')); return d; }, a = make(), b = make();
    a.clock.next(200); for (let k = 0; k < 200; k++) b.clock.missed(1);
    const trades = (d) => d.save().lines.filter((l) => l.type === 'trade' || l.type === 'order').map((l) => l.data);
    assert.ok(trades(a).length > 1); assert.deepEqual(trades(b), trades(a));
  }
});

test('a night off does not lose the renewal, the swap or the offer to go live', () => {
  const d = makeDesk(), id = goLive(d, { money: 2000, dayLoss: 25, fall: 50, days: 30 });
  d.clock.next(15); d.clock.missed(8);
  const t = d.view().tickets.find((x) => x.kind === 'renew'); assert.ok(t, 'a renewal is offered after day 20 was slept through');
  assert.equal(d.person.terms(t.id, { money: 9000 }) !== '', true); assert.equal(ticket(d, t.id).terms.money, 2000, 'a renewal moves no money');
  const before = st(d, id).run.gain; sign(d, t.id, failed(d, id)); assert.ok(Math.abs(st(d, id).run.gain - before) < 1e-9);

  const e = makeDesk(), two = goLive(e, { money: 2000, dayLoss: 25, fall: 50, days: 300 }), next = e.agent.amend(two, { ...RULES, signal: { ...RULES.signal, a: 25 } }, 'slower');
  sign(e, e.agent.suggest('trial', two, next, 'try')); e.clock.next(19); e.clock.missed(6);
  const s = st(e, two); assert.ok(s.challenger === null || e.view().tickets.some((x) => x.kind === 'swap'), 'the trial ends in an offer or is dropped');
});

test('saying no to a swap ends the trial, so the next change can be tried', () => {
  const d = makeDesk(), id = goLive(d, { money: 2000, dayLoss: 25, fall: 50, days: 300 });
  let swap = null;
  for (const a of [12, 14, 16, 25, 30, 40]) { if (st(d, id).challenger || st(d, id).run?.mode !== 'live') break; const v = d.person.edit(id, { ...RULES, signal: { ...RULES.signal, a } }, ''); d.person.test(id); sign(d, d.person.ask('trial', id)); d.clock.next(20); swap = d.view().tickets.find((t) => t.kind === 'swap'); if (swap) break; assert.equal(st(d, id).challenger, null); assert.ok(v); }
  assert.ok(swap, 'one of the changes did better'); d.person.decline(swap.id, ''); assert.equal(st(d, id).challenger, null); assert.equal(st(d, id).status, 'live');
});

test('in live mode a stop sells at the price of now, not at yesterday’s close', () => {
  const d = makeDesk({ mode: 'live' }), id = goLive(d, { money: 2000, dayLoss: 25, fall: 50, days: 300 });
  for (let k = 0; k < 200 && !st(d, id).run?.open.length; k++) d.clock.next(1);
  const p = st(d, id).run.open[0], close = d.view().prices.BTC.now; assert.ok(p);
  d.clock.mark({ BTC: close * 0.9 });
  assert.ok(Math.abs(st(d, id).run.open[0].price - close * 0.9) < 1e-6, 'the screen shows it too');
  d.person.stop(id, '');
  const t = d.save().lines.filter((l) => l.type === 'trade').at(-1).data; assert.ok(Math.abs(t.exit / (close * 0.9) - 0.9995) < 1e-6);
});

test('every look at the later prices counts, and a new desk does not forget them', () => {
  const d = makeDesk(), id = d.agent.propose(idea()); d.person.test(id); const looks = (x, i) => st(x, i).exams[st(x, i).current].luck.looks;
  assert.equal(looks(d, id), 1); d.clock.next(1); d.person.test(id); assert.equal(looks(d, id), 2);
  const other = d.agent.propose(idea({ ...RULES, legs: [{ market: 'BTC', side: 'long', share: 0.95 }, { market: 'LTC', side: 'long', share: 0.05 }] })); d.person.flood(id); d.person.test(other); assert.equal(looks(d, other), 172, 'adding a little of another market does not hide the flood');
  const far = d.agent.propose(idea({ ...RULES, legs: [{ market: 'GOLD', side: 'long', share: 1 }] })); d.person.test(far); assert.equal(looks(d, far), 1, 'an idea that has nothing to do with it is not punished');
  const { looked, flooded } = d.save().state, e = makeDesk({ carry: { looked, flooded } }), again = e.agent.propose(idea({ ...RULES, signal: { ...RULES.signal, a: 33 } })); e.person.test(again); assert.ok(looks(e, again) > 170);
});
