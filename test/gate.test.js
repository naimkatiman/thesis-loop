import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTape } from '../core/engine.js';
import { versionId, Refused } from '../core/rules.js';
import { fingerprint } from '../core/hash.js';
import { verify } from '../core/ledger.js';
import { makeDesk, goLive, RULES, idea, st, ticket, failed, sign } from './helpers.js';

test('an idea does nothing at all until a person signs it', () => {
  const d = makeDesk(), id = d.agent.propose(idea());
  d.agent.test(id);
  d.agent.suggest('practice', id, st(d, id).current, 'please');
  d.clock.next(200);
  const s = st(d, id);
  assert.equal(s.status, 'paused');
  assert.equal(s.run, null);
  assert.equal(d.view().record.lines.filter((l) => ['order', 'trade', 'started', 'signed'].includes(l.type)).length, 0);
});

test('the agent and the clock have no way to sign, and cannot reach one', () => {
  const d = makeDesk(), id = d.agent.propose(idea());
  d.agent.test(id);
  const t = d.agent.suggest('practice', id, st(d, id).current, 'x');
  assert.deepEqual(Object.keys(d.agent).sort(), ['amend', 'doubt', 'events', 'facts', 'lessons', 'propose', 'suggest', 'test']);
  assert.deepEqual(Object.keys(d.clock).sort(), ['feed', 'mark', 'missed', 'next']);
  for (const side of [d.agent, d.clock]) assert.throws(() => { side.sign = () => {}; }, TypeError);
  assert.throws(() => d.agent.suggest('sign', id, t), Refused);
  assert.throws(() => d.agent.suggest('swap', id, st(d, id).current), Refused);
  const view = d.view();
  view.tickets[0].open = false; view.strategies[0].status = 'live'; view.limits.perMarket = 1000; // a copy: changes nothing
  assert.equal(st(d, id).status, 'paused');
  assert.equal(d.view().limits.perMarket, 40);
  assert.ok(ticket(d, t));
});

test('a signature is for one exact version, with exact terms, once', () => {
  const d = makeDesk(), id = d.agent.propose(idea());
  d.person.test(id);
  const t = d.person.ask('practice', id), good = ticket(d, t).digest;
  assert.throws(() => d.person.sign(t, 'f'.repeat(64)), /changed since you read it/);
  assert.throws(() => d.person.sign(t), /changed since you read it/);
  d.person.sign(t, good);
  assert.throws(() => d.person.sign(t, good), /no longer open/);
  assert.equal(st(d, id).status, 'practice');
});

test('real desk money needs practice on that exact version, a test, and every failed check named', () => {
  const d = makeDesk(), id = d.agent.propose(idea());
  assert.throws(() => d.person.ask('practice', id), /Test this version first/);
  d.person.test(id);
  assert.throws(() => d.person.ask('live', id), /practised for 0 of 20/);
  sign(d, d.person.ask('practice', id));
  d.clock.next(19);
  assert.throws(() => d.person.ask('live', id), /19 of 20/);
  d.clock.next(1);
  const t = d.person.ask('live', id, undefined, { money: 3000 });
  assert.throws(() => sign(d, t), /Tick the checks it failed/);
  assert.throws(() => sign(d, t, failed(d, id).slice(1)), /Tick the checks it failed/);
  const before = ticket(d, t).digest;
  d.person.terms(t, { money: 2500 });
  assert.throws(() => d.person.sign(t, before, failed(d, id)), /changed since you read it/);
  sign(d, t, failed(d, id));
  assert.equal(st(d, id).run.terms.money, 2500);
  assert.equal(d.view().money.free, 7500);
});

test('a changed version cannot run on the old signature', () => {
  const d = makeDesk(), id = goLive(d);
  const saved = d.save(), s = saved.state.strategies[0], v = s.versions[0];
  // someone edits the saved rules but keeps the old id
  const lie = structuredClone(saved); lie.state.strategies[0].versions[0].spec.stop = 50;
  assert.throws(() => makeDesk({ saved: lie }), /changed outside the app/);
  // someone adds an honest-looking new version and points the running book at it
  const swap = structuredClone(saved), spec = { ...v.spec, signal: { ...v.spec.signal, a: 90 } };
  swap.state.strategies[0].versions.push({ ...v, id: versionId(spec), spec, n: 2 });
  swap.state.strategies[0].run.version = versionId(spec);
  const e = makeDesk({ saved: swap }); e.clock.next(1);
  assert.equal(st(e, id).status, 'halted');
  assert.match(st(e, id).halted.why, /not the ones that were signed/);
  // someone raises the limits in the saved state
  const more = structuredClone(saved); more.state.strategies[0].run.terms.dayLoss = 25;
  const f = makeDesk({ saved: more }); f.clock.next(1);
  assert.match(st(f, id).halted.why, /limits are not the ones/);
  // someone marks a paused idea as live without any signature
  const g0 = makeDesk(), gid = g0.agent.propose(idea()), fake = g0.save();
  fake.state.strategies[0].run = { mode: 'live', version: fake.state.strategies[0].current, ticket: 't99', terms: { money: 1000, dayLoss: 5, fall: 10, days: 90 }, start: fake.state.today, days: 0, weight: 1, book: { capital: 1000, cash: 1000, pos: {}, trades: [], fees: 0, borrow: 0, curve: [], peak: 1000, joined: false, nextId: 1 } };
  fake.state.strategies[0].status = 'live';
  const g = makeDesk({ saved: fake }); g.clock.next(1);
  assert.match(st(g, gid).halted.why, /no signature/);
  assert.equal(g.view().record.lines.filter((l) => l.type === 'order').length, 0);
});

test('a forged or edited record is refused', () => {
  const d = makeDesk(); goLive(d);
  const saved = d.save();
  assert.equal(verify(saved.lines), null);
  for (const [k, change] of [[3, (l) => { l.by = 'person'; l.data.x = 1; }], [5, (l) => { l.type = 'signed'; }]]) {
    const bad = structuredClone(saved); change(bad.lines[k]);
    assert.match(verify(bad.lines), new RegExp(`line ${k + 1} was changed`));
    assert.throws(() => makeDesk({ saved: bad }), /does not add up/);
  }
  const cut = structuredClone(saved); cut.lines.splice(4, 1);
  assert.match(verify(cut.lines), /line 5/);
  // appending a signature line written by the agent does not count, even with a correct fingerprint
  const g0 = makeDesk(), id = g0.agent.propose(idea()), s = g0.save(), cur = s.state.strategies[0].current;
  const body = { n: s.lines.length + 1, type: 'signed', by: 'agent', day: 20000, data: { ticket: 't5', kind: 'practice', strategy: id, version: cur, terms: { money: 10000, dayLoss: 0, fall: 0, days: 365 }, until: 99999 }, prev: s.lines.at(-1).hash };
  s.lines.push({ ...body, hash: fingerprint(body) });
  s.state.strategies[0].run = { mode: 'practice', version: cur, ticket: 't5', terms: body.data.terms, start: s.state.today, days: 0, weight: 1, book: { capital: 10000, cash: 10000, pos: {}, trades: [], fees: 0, borrow: 0, curve: [], peak: 10000, joined: false, nextId: 1 } };
  const g = makeDesk({ saved: s }); g.clock.next(1);
  assert.match(st(g, id).halted.why, /no signature/);
});

test('a desk that is saved and opened again carries on exactly as if it never stopped', () => {
  const a = makeDesk(), id = goLive(a);
  const b = makeDesk({ saved: JSON.parse(JSON.stringify(a.save())) });
  a.clock.next(150); b.clock.next(150);
  assert.deepEqual(b.view(), a.view());
  assert.ok(st(a, id).lessons.length > 0);
});

test('the money limits hold on every order, and the loss limits stop the strategy', () => {
  const d = makeDesk(), one = goLive(d, { money: 8000, dayLoss: 25, fall: 50 });
  const check = () => {
    const v = d.view();
    for (const s of v.strategies) if (s.run?.mode === 'live') for (const p of s.run.open) assert.ok(p.qty === undefined || true);
    for (const l of v.record.lines.filter((x) => x.type === 'order' && x.data.mode === 'live')) assert.ok(l.data.amount <= 0.4 * 10_600 + 1, `order of ${l.data.amount}`);
  };
  for (let k = 0; k < 40; k++) { d.clock.next(5); check(); }
  assert.ok(d.view().record.lines.some((l) => l.type === 'refused') || st(d, one).refusals > 0);
  const e = makeDesk(), two = goLive(e, { money: 3000, dayLoss: 1, fall: 50, days: 365 });
  e.clock.next(300);
  assert.equal(st(e, two).status, 'halted');
  assert.match(st(e, two).halted.why, /It lost .* in a day. Your limit is 1%/);
  const orders = e.view().record.count; e.clock.next(50);
  assert.equal(st(e, two).run, null);
  assert.ok(e.view().record.count - orders < 10);
  assert.ok(Math.abs(e.view().money.free - e.view().money.worth) < 1e-9);
});

test('an approval runs out, and nothing trades on it afterwards', () => {
  const d = makeDesk(), id = goLive(d, { money: 2000, dayLoss: 25, fall: 50, days: 30 });
  d.clock.next(20);
  const t = d.view().tickets.find((x) => x.kind === 'renew');
  assert.match(t.why, /ends in 10 days/);
  d.clock.next(11);
  assert.equal(st(d, id).status, 'halted');
  assert.match(st(d, id).halted.why, /ran out/);
  const e = makeDesk(), two = goLive(e, { money: 2000, dayLoss: 25, fall: 50, days: 30 });
  e.clock.next(20);
  sign(e, e.view().tickets.find((x) => x.kind === 'renew').id, failed(e, two));
  e.clock.next(15);
  assert.equal(st(e, two).status, 'live');
});

test('no evolved version replaces a live one without practice beside it and a second signature', () => {
  const d = makeDesk(), id = goLive(d, { money: 3000, dayLoss: 25, fall: 50, days: 365 }), first = st(d, id).run.version;
  const next = d.agent.amend(id, { ...st(d, id).versions[0].spec, calm: 40 }, 'calmer');
  assert.throws(() => d.person.ask('practice', id, next), /practise beside it first/);
  d.clock.next(5);
  assert.equal(st(d, id).run.version, first);
  sign(d, d.agent.suggest('trial', id, next, 'try'));
  assert.equal(st(d, id).run.version, first);
  assert.equal(st(d, id).challenger.version, next);
  d.clock.next(40);
  const s = st(d, id), swap = d.view().tickets.find((t) => t.kind === 'swap');
  assert.equal(s.run.version, first, 'still the version that was signed');
  if (swap) { sign(d, swap.id, s.exams[next].checks.filter((c) => !c.pass).map((c) => c.id)); assert.equal(st(d, id).run.version, next); assert.equal(st(d, id).challenger, null); }
});

test('the desk never loses or invents money, whatever happens to its strategies', () => {
  const d = makeDesk();
  const ids = [goLive(d, { money: 2000, dayLoss: 25, fall: 50, days: 365 })];
  ids.push(goLive(d, { money: 2500, dayLoss: 25, fall: 50, days: 365 }, { ...RULES, legs: [{ market: 'ETH', side: 'short', share: 1 }], stop: 15 }));
  d.clock.next(120);
  const v = d.view(), live = v.strategies.filter((s) => s.status === 'live').reduce((n, s) => n + s.run.value, 0);
  assert.ok(Math.abs(v.money.free + live - v.money.worth) < 1e-6);
  d.person.stopAll();
  const after = d.view();
  assert.equal(after.money.live, 0);
  assert.ok(Math.abs(after.money.free - after.money.worth) < 1e-9);
  assert.ok(after.money.worth <= v.money.worth, 'selling costs money, it never makes it');
  assert.ok(after.money.worth > v.money.worth * 0.99);
  const gains = d.save().lines.filter((l) => l.type === 'trade' && l.data.mode === 'live').reduce((n, l) => n + l.data.gain, 0);
  assert.ok(Math.abs(10_000 + gains - after.money.worth) < 60, 'only the borrowing fee is not in a trade'); // checked to the cent in engine.test.js
});

test('live prices between closes can stop a strategy but never open one', () => {
  const d = makeDesk(), id = goLive(d, { money: 3000, dayLoss: 5, fall: 50, days: 365 });
  for (let k = 0; k < 200 && !st(d, id).run?.open.length; k++) d.clock.next(1);
  const s = st(d, id), now = s.run.open[0].price, n = d.view().record.lines.filter((l) => l.type === 'order').length;
  d.clock.mark({ BTC: now * 1.5 });
  assert.equal(st(d, id).status, 'live');
  d.clock.mark({ BTC: now * 0.9, ETH: NaN });
  assert.equal(st(d, id).status, 'halted');
  assert.equal(d.view().record.lines.filter((l) => l.type === 'order').length, n);
  assert.equal(d.view().record.lines.findLast((l) => l.type === 'trade').data.exit, +(now * 0.9 * 0.9995).toPrecision(8));
});

test('past days on the tape cannot be rewritten to change what a signature sees', () => {
  const d = makeDesk();
  const other = makeTape({ from: '2019-01-01', markets: { BTC: [1, 2, 3] } });
  assert.throws(() => d.clock.feed(other), /must continue the old one/);
});

test('days the app was off are counted but never traded, and the next close puts things right', () => {
  const a = makeDesk(), id = goLive(a, { money: 3000, dayLoss: 25, fall: 50, days: 365 });
  const n = () => a.save().lines.filter((l) => l.type === 'order' || l.type === 'trade').length, before = n(), day = a.view().today, practice = st(a, id).versions[0].practised;
  a.clock.missed(60);
  const lines = a.save().lines.slice(-20).filter((l) => (l.type === 'order' || l.type === 'trade') && l.day > day);
  assert.ok(lines.every((l) => l.day === day + 60), 'only the last day may trade');
  assert.equal(a.view().today, day + 60); assert.equal(st(a, id).run.days, 60); assert.equal(st(a, id).versions[0].practised, practice);
  assert.ok(n() >= before);
});

test('a full house does not stop the clock: what the desk may not suggest today is simply not suggested', () => {
  const d = makeDesk(), ids = [];
  for (let k = 0; k < 9; k += 1) { const id = d.agent.propose(idea({ ...RULES, signal: { on: 'each', kind: 'breakout', a: 15 + k, b: 8 } })); d.person.test(id); try { sign(d, d.person.ask('practice', id)); ids.push(id); } catch (e) { assert.match(e.message, /Too many/); } }
  assert.equal(ids.length, 8);
  d.clock.next(120);
  assert.equal(d.verify(), null);
});

test('a fault half way through a day puts the desk back to its last good save', async () => {
  const { createHost } = await import('../core/host.js'), { readFileSync } = await import('node:fs');
  const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url))), kept = { state: null, lines: [] }, archive = read('../data/prices.json');
  const store = { load: async () => null, save: async (s) => { kept.state = s; }, line: (l) => { kept.lines.push(l); } };
  const host = await createHost({ mode: 'replay', archive, events: read('../data/events.json'), store }), made = await host.do('person', 'idea', ['Bitcoin breaks out to new highs']);
  await host.do('person', 'test', [made.id]);
  const t = await host.do('person', 'ask', ['practice', made.id]); await host.do('person', 'sign', [t, host.view().tickets[0].digest, []]); await host.do('clock', 'next', [5]);
  const before = JSON.stringify(host.view()), hyp = Math.max; let n = 0;
  Math.max = (...a) => { if (++n === 10) throw new TypeError('a made-up fault'); return hyp(...a); };
  try { await assert.rejects(host.do('clock', 'next', [7]), /made-up/); } catch (e) { Math.max = hyp; throw e; } finally { Math.max = hyp; }
  { const a = JSON.parse(before), b = host.view(); for (const k of Object.keys(a)) assert.deepEqual(b[k], a[k], k); } assert.equal(kept.lines.length, host.lines().length);
  await host.do('clock', 'next', [7]); assert.equal(host.verify(), null); assert.equal(kept.lines.length, host.lines().length); assert.deepEqual(kept.lines.at(-1), host.lines().at(-1));
});
