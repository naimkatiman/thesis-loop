// The desk: every strategy, its money, its approvals and its record.
//
// createDesk() hands out three separate sets of functions and keeps everything else private:
//   person  what only the user may do. Signing is here and nowhere else.
//   agent   what any researcher, AI, search or file may do: propose, test, suggest. It has no way to sign.
//   clock   what time may do: move to the next day and trade versions that are already signed.
// On every trading day each running version is checked again: the rules it is about to use must have the
// fingerprint that was signed, and that signature must be in the record. If not, it is closed and stopped.

import { fingerprint } from './hash.js';
import { check, versionId, nameOf, describe, difference, plain, Refused } from './rules.js';
import { signals, step, idle, newBook, equity, deployed, closeAll, holding, waiting, dayText, COSTS } from './engine.js';
import { exam, flood, trial } from './exam.js';
import { improve, hunt, shares } from './evolve.js';
import { createLedger, verify, intact } from './ledger.js';
import { lesson, hindsight, count, postMortem } from './review.js';
import { facts, eventsUpTo, checkProposal, houseIdeas, readIdea } from './research.js';

export const POLICY = { practiceDays: 20, practiceMoney: 10_000, trialDays: 20, examDays: 30, maxRunning: 6, maxIdeas: 40 };
export const DEFAULT_LIMITS = { perMarket: 40, deskFall: 20 };
const LIVE_TERMS = { money: 2_000, dayLoss: 5, fall: 12, days: 90 };
const LIVE_KINDS = ['live', 'swap', 'renew']; // signatures that put desk money to work
const TERMS = { money: [100, 1_000_000], dayLoss: [1, 25], fall: [3, 50], days: [7, 365] };

const copy = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const no = (why) => { throw new Refused(why); };
function freeze(v) { if (v && typeof v === 'object' && !Object.isFrozen(v)) { Object.freeze(v); Object.values(v).forEach(freeze); } return v; }

export function createDesk({ tape, events = [], mode = 'replay', today, window, money = 10_000, saved = null, carry = null, onLine = () => {} }) {
  const lines = saved?.lines ?? [];
  const ledger = createLedger(lines.map((l) => freeze(copy(l))), onLine);
  let S = saved?.state ? restore(copy(saved.state)) : {
    v: 2, today, pool: money, start: money, limits: { ...DEFAULT_LIMITS }, strategies: [], tickets: [], next: 1, tries: 0, reviews: [], marks: null,
    looked: copy(carry?.looked ?? []), flooded: copy(carry?.flooded ?? []), old: copy(carry?.lessons ?? []).slice(-60), // what was already seen and learned does not start again
    hunt: { on: false, seed: 1, tried: 0, kept: [] }, curve: [{ i: today, v: money }], peak: money, notes: [],
  };
  const win = () => ({ from: window.from, split: window.split, to: S.today });
  const day = () => tape.start + S.today;
  const log = (type, by, data) => ledger.add(type, by, day(), data);
  if (saved && saved.at < lines.length) log('resumed', 'clock', { note: 'The last save did not finish, so the desk went back to the one before', from: saved.at });
  if (!ledger.lines.length) log('opened', 'clock', { mode, money, limits: S.limits, source: tape.label });

  // ---- approvals: always read from the record, never from saved state ----
  const signatures = new Map(), ended = new Set();
  const learn = (l) => {
    if (l.type === 'signed' && l.by === 'person') signatures.set(l.data.ticket, l);
    if (l.type === 'ended') ended.add(l.data.ticket);
  };
  ledger.lines.forEach(learn);

  /** Why this run may not trade today, or null. */
  function objection(st, r) {
    const s = signatures.get(r.ticket);
    if (!s) return 'There is no signature for it in the record';
    if (!intact(s)) return 'The signed line was changed after it was written';
    if (ended.has(r.ticket)) return 'Its approval was already used up';
    const d = s.data;
    if (d.strategy !== st.id) return 'The signature is for another strategy';
    const spec = st.versions.find((v) => v.id === r.version)?.spec;
    if (!spec || versionId(spec) !== d.version) return 'Its rules are not the ones that were signed';
    if ((LIVE_KINDS.includes(d.kind) ? 'live' : 'practice') !== r.mode) return 'The signature is not for this kind of money';
    if (fingerprint(d.terms) !== fingerprint(r.terms)) return 'Its limits are not the ones that were signed';
    if (S.today > d.until) return 'The approval ran out';
    return null;
  }

  function restore(state) {
    if (state.v !== 2) no('This desk was saved by an older version of the app');
    for (const st of state.strategies) for (const v of st.versions) {
      if (versionId(check(v.spec, tape.ids)) !== v.id) no(`The saved rules of "${plain(st.title, 60)}" were changed outside the app`);
    }
    return state;
  }

  const find = (id) => S.strategies.find((s) => s.id === id) ?? no('That strategy is not on this desk');
  const version = (st, id = st.current) => st.versions.find((v) => v.id === id) ?? no('That version does not exist');
  const runs = (st) => [st.run, st.challenger].filter(Boolean);
  const live = () => S.strategies.filter((s) => s.run?.mode === 'live');
  /** Today's closes, or in live mode the newest price that came in since. */
  const nowTape = () => (S.marks ? { start: tape.start, series: Object.fromEntries(tape.ids.map((m) => [m, { [S.today]: S.marks[m] > 0 ? S.marks[m] : tape.series[m][S.today] }])) } : tape);
  const worthOf = (r) => equity(r.book, nowTape(), S.today);
  const total = () => S.pool + live().reduce((n, s) => n + worthOf(s.run), 0);
  const sigs = new Map();
  const signalsOf = (spec) => { const k = versionId(spec) + tape.length; if (!sigs.has(k)) { if (sigs.size > 60) sigs.clear(); sigs.set(k, signals(spec, tape)); } return sigs.get(k); };
  const known = () => new Set([...facts(tape, S.today).map((f) => f.id), ...eventsUpTo(events, day()).map((e) => e.id)]);
  const lessonsOf = () => [...S.old, ...S.strategies.flatMap((s) => s.lessons)];
  // Two versions are related when they use the same kind of rule on at least one market in common. Looking at one says something about the other.
  const kin = (spec) => ({ rule: `${spec.signal.on}:${spec.signal.kind}`, legs: spec.legs.map((l) => `${l.side}:${l.market}`) });
  const related = (a, b) => a.rule === b.rule && a.legs.some((l) => b.legs.includes(l));

  // ---- proposing and testing: open to everyone, because nothing here can trade ----
  function addIdea(raw, source, by) {
    const p = checkProposal(raw, { markets: tape.ids, known: known() }), id = versionId(p.rules);
    const same = S.strategies.find((s) => s.versions.some((v) => v.id === id) && s.status !== 'retired');
    if (same) throw Object.assign(new Refused(`These exact rules are already on the desk as "${same.title}"`), { same: same.id });
    if (S.strategies.filter((s) => s.status !== 'retired').length >= POLICY.maxIdeas) no('The desk is full. Retire an idea first');
    const st = {
      id: `s${S.next++}`, title: p.title, claim: p.claim, for: cite(p.for), against: cite(p.against), notes: p.notes, web: p.web, dropped: p.dropped, source, day: day(),
      versions: [{ id, n: 1, spec: p.rules, why: 'First version', by, day: day(), parent: null }], current: id, status: 'paused', exams: {}, floods: {}, practised: {}, run: null, challenger: null, past: [], lessons: [], looks: [], refusals: 0, final: null, lastReview: S.today,
    };
    S.strategies.push(st);
    log('idea', by, { strategy: st.id, version: id, title: st.title, source: source.by });
    return st.id;
  }
  /** Keep the app's own words for each cited fact as they stood on the day. */
  function cite(ids) {
    const f = facts(tape, S.today), e = eventsUpTo(events, day());
    return ids.map((id) => { const x = f.find((y) => y.id === id), z = e.find((y) => y.id === id); return x ? { id, text: x.text } : { id, text: z.title, url: z.url, source: z.source, day: z.n }; });
  }
  function addVersion(st, spec, why, by, parent = st.current) {
    const clean = check(spec, tape.ids), id = versionId(clean);
    if (st.status === 'retired') no('This idea is retired');
    if (!st.versions.some((v) => v.id === id)) {
      st.versions.push({ id, n: st.versions.length + 1, spec: clean, why: plain(why, 160) || 'Changed', by, day: day(), parent });
      log('version', by, { strategy: st.id, version: id, why: plain(why, 160) });
    }
    return id;
  }
  function takeExam(st, id, by) {
    const v = version(st, id);
    if (st.exams[id]?.i === S.today) return st.exams[id];
    for (const l of v.spec.legs) if (!(tape.series[l.market][S.today] > 0)) no(`There is no price for ${l.market} today, so it cannot be tested`);
    const me = kin(v.spec), mine = S.looked.find((x) => x.id === id);
    if (mine) mine.n++; else S.looked.push({ id, ...me, n: 1 });
    // every look at the later prices counts, again and again, and so does every setting a flood has shown, unless this version was tested before it
    const looks = S.looked.filter((x) => related(x, me)).reduce((n, x) => n + x.n, 0) + S.flooded.filter((f) => related(f, me) && !f.known.includes(id)).reduce((n, f) => n + f.count, 0);
    const e = exam(v.spec, tape, win(), { looks });
    st.exams[id] = { ...e, i: S.today, day: day() };
    log('exam', by, { strategy: st.id, version: id, verdict: e.verdict ?? 'none', failed: e.checks?.filter((c) => !c.pass).map((c) => c.id) ?? [], looks });
    return st.exams[id];
  }

  // ---- tickets: a request for a signature on one exact version with exact terms ----
  const digestOf = (t) => fingerprint({ id: t.id, kind: t.kind, strategy: t.strategy, version: t.version, terms: t.terms });
  function cleanTerms(kind, terms = {}, st = null) {
    if (!LIVE_KINDS.includes(kind)) return { money: POLICY.practiceMoney, dayLoss: 0, fall: 0, days: 365 };
    const out = {};
    for (const [k, [min, max]] of Object.entries(TERMS)) {
      const v = terms[k] ?? LIVE_TERMS[k];
      if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) no(`${{ money: 'The money', dayLoss: 'The daily loss limit', fall: 'The total loss limit', days: 'The number of days' }[k]} must be between ${min} and ${max}`);
      out[k] = k === 'days' ? Math.round(v) : v;
    }
    if (kind === 'renew' && st?.run) out.money = st.run.terms.money; // a renewal moves no money, or the results would no longer add up
    return out;
  }
  function mayAsk(st, kind, vid) {
    if (st.status === 'retired') no('This idea is retired');
    if (kind === 'practice' && st.run?.mode === 'live') no('It is live. A new version has to practise beside it first');
    if (kind === 'practice' && st.run?.version === vid) no('This version is already practising');
    if (kind === 'practice' && !st.exams[vid]?.ok) no('Test this version first');
    if (kind === 'live') {
      if (st.run?.mode === 'live') no('It is already live');
      if (!st.exams[vid]?.ok) no('Test this version first');
      const done = practised(st, vid);
      if (done < POLICY.practiceDays) no(`This version has practised for ${done} of ${POLICY.practiceDays} days`);
    }
    if (kind === 'renew' && !(st.run?.mode === 'live' && st.run.version === vid)) no('Only a live version can be renewed');
    if (kind === 'trial' && (st.run?.mode !== 'live' || st.challenger)) no('A new version can only practise beside a live one');
    if (kind === 'swap' && !(st.challenger?.version === vid && practised(st, vid) >= POLICY.trialDays)) no(`The new version has to practise for ${POLICY.trialDays} days first`);
    if ((kind === 'practice' || kind === 'trial') && S.strategies.filter((s) => kind === 'trial' || s !== st).flatMap(runs).length >= POLICY.maxRunning + 2) no('Too many strategies are running');
    if (kind === 'live' && live().length >= POLICY.maxRunning) no('Too many strategies are live');
  }
  const untilOf = (r) => signatures.get(r.ticket)?.data.until ?? r.start;
  const practised = (st, vid) => (st.practised[vid] ?? 0);
  function ask(kind, strategy, vid, { terms, why = '', evidence = null, by }) {
    const st = strategy ? find(strategy) : null;
    if (st) { version(st, vid); if (kind !== 'stop') mayAsk(st, kind, vid); }
    const old = S.tickets.find((t) => t.open && t.kind === kind && t.strategy === strategy && t.version === vid);
    if (old) return old.id;
    if (LIVE_KINDS.includes(kind) && S.today - (st.exams[vid]?.i ?? S.today) > 7) takeExam(st, vid, 'clock');
    const t = { id: `t${S.next++}`, kind, strategy, version: vid, terms: kind === 'shares' ? terms : kind === 'stop' ? {} : cleanTerms(kind, terms, st), by, day: day(), why: plain(why, 240), evidence, open: true };
    t.digest = digestOf(t);
    S.tickets.push(t);
    log('asked', by, { ticket: t.id, kind, strategy, version: vid, terms: t.terms });
    return t.id;
  }
  /** What the clock and the agents suggest by themselves. If it is not allowed right now, the day simply goes on. */
  function offer(...args) { try { return ask(...args); } catch (e) { if (e instanceof Refused) return null; throw e; } }
  const openTicket = (id) => S.tickets.find((t) => t.id === id && t.open) ?? no('That request is no longer open');
  const closeTicket = (t, how) => { t.open = false; t.how = how; t.closed = day(); };

  function sign(id, digest, knows = []) {
    const t = openTicket(id);
    if (digest !== t.digest || digest !== digestOf(t)) no('The request changed since you read it. Look at it again');
    const st = t.strategy ? find(t.strategy) : null;
    if (st && t.kind !== 'stop') {
      mayAsk(st, t.kind, t.version);
      if (LIVE_KINDS.includes(t.kind)) {
        const failed = st.exams[t.version]?.checks?.filter((c) => !c.pass).map((c) => c.id) ?? null;
        if (!failed) no('Test this version first');
        if (S.today - st.exams[t.version].i > POLICY.examDays) no('The test is more than a month old. Test it again first');
        if (failed.some((c) => !knows.includes(c))) no('Tick the checks it failed before you approve it');
        const free = S.pool + (t.kind === 'live' ? 0 : worthOf(st.run));
        if (t.terms.money > free + 1e-6) no(`Only $${Math.floor(free).toLocaleString('en-US')} is free on this desk`);
      }
    }
    const line = log('signed', 'person', { ticket: t.id, kind: t.kind, strategy: t.strategy, version: t.version, terms: t.terms, digest, until: S.today + (t.terms.days ?? 3650), knew: knows });
    learn(line);
    closeTicket(t, 'signed');
    if (t.kind === 'stop') { retire(st, 'You agreed that it was wrong', 'person'); return t.id; }
    if (t.kind === 'shares') { for (const [sid, w] of Object.entries(t.terms)) { const s = S.strategies.find((x) => x.id === sid); if (s?.run?.mode === 'live') s.run.weight = Math.max(0, Math.min(1, w)); } return t.id; }
    if (t.kind === 'renew') {
      // same version, same book: the old signature is used up and the new one takes over, limits and all
      ended.add(st.run.ticket);
      log('ended', 'clock', { strategy: st.id, version: st.run.version, mode: 'live', ticket: st.run.ticket, why: 'Renewed' });
      Object.assign(st.run, { ticket: t.id, terms: copy(t.terms) });
      return t.id;
    }
    const start = (m) => ({ mode: m, version: t.version, ticket: t.id, terms: copy(t.terms), start: S.today, days: 0, weight: 1, book: newBook(t.terms.money) });
    if (t.kind === 'trial') st.challenger = start('practice');
    else {
      const weight = t.kind === 'swap' ? st.run.weight : 1;
      if (st.run) endRun(st, 'run', t.kind === 'swap' ? 'A newer version took over' : 'The practice run ended', 'swap');
      if (t.kind === 'swap' && st.challenger) endRun(st, 'challenger', 'It took over', 'swap');
      const mode2 = t.kind === 'practice' ? 'practice' : 'live';
      if (mode2 === 'live') S.pool -= t.terms.money;
      st.run = { ...start(mode2), weight };
      st.current = t.version;
      st.status = mode2;
    }
    log('started', 'clock', { strategy: st.id, version: t.version, mode: t.kind === 'trial' ? 'practice' : st.run.mode, ticket: t.id });
    S.tickets.filter((x) => x.open && x.strategy === st.id && x.kind !== 'stop').forEach((x) => closeTicket(x, 'replaced'));
    return t.id;
  }

  // ---- ending things ----
  function endRun(st, slot, why, tag, marks = nowTape()) {
    const r = st[slot];
    if (!r) return;
    for (const tr of closeAll(r.book, marks, S.today, why, tag)) noteTrade(st, r, tr);
    const cash = r.book.cash, left = Object.keys(r.book.pos).length;
    if (left) for (const p of Object.values(r.book.pos)) { log('stuck', 'clock', { strategy: st.id, market: p.market }); }
    const value = left ? worthOf(r) : cash;
    if (r.mode === 'live') S.pool += Number.isFinite(value) ? value : cash;
    const spec = version(st, r.version).spec;
    st.past.push({ slot, mode: r.mode, version: r.version, start: r.start, end: S.today, days: r.days, gain: (value / r.terms.money - 1) * 100, fees: r.book.fees + r.book.borrow, trades: r.book.trades, hold: S.today > r.start ? holding(spec, tape, { from: r.start, to: S.today }).gain : 0, why });
    ended.add(r.ticket);
    log('ended', 'clock', { strategy: st.id, version: r.version, mode: r.mode, ticket: r.ticket, why });
    st[slot] = null;
  }
  function halt(st, slot, why, marks) {
    const r = st[slot], wasLive = r.mode === 'live';
    endRun(st, slot, why, 'halt', marks);
    if (slot === 'run') { if (st.challenger) endRun(st, 'challenger', 'The live version was stopped', 'halt', marks); st.status = 'halted'; st.halted = { why, day: day(), wasLive }; }
    S.tickets.filter((x) => x.open && x.strategy === st.id).forEach((x) => closeTicket(x, 'halted'));
    log('halted', 'clock', { strategy: st.id, why });
    note(`${st.title} was stopped: ${why.replace(/^./, (c) => c.toLowerCase())}`, st.id, true);
  }
  function retire(st, why, by) {
    if (st.status === 'retired') return;
    if (st.challenger) endRun(st, 'challenger', why, 'person');
    if (st.run) endRun(st, 'run', why, 'person');
    st.status = 'retired';
    S.tickets.filter((x) => x.open && x.strategy === st.id).forEach((x) => closeTicket(x, 'retired'));
    st.final = { day: day(), ...postMortem({ title: st.title, exam: st.exams[st.past.findLast((p) => p.slot === 'run')?.version ?? st.current], runs: st.past, lessons: st.lessons, reason: plain(why, 160), refusals: st.refusals, versions: st.versions.length }) };
    log('retired', by, { strategy: st.id, why: plain(why, 160), gain: st.final.gain, hold: st.final.hold, trades: st.final.trades });
  }
  const note = (text, strategy = null, loud = false) => { S.notes.push({ day: day(), text, strategy, loud }); if (S.notes.length > 200) S.notes.shift(); };
  function noteTrade(st, r, tr) {
    const l = lesson(tr);
    st.lessons.push({ ...l, mode: r.mode, version: r.version });
    log('trade', 'clock', { strategy: st.id, version: r.version, mode: r.mode, market: tr.market, side: tr.side, opened: tr.opened, entry: +tr.entry.toPrecision(8), exit: +tr.exit.toPrecision(8), gain: +tr.gain.toFixed(2), why: tr.whyOut, lesson: l.tag });
  }

  // ---- the wall: money limits, checked on every order ----
  function wallFor(st, r) {
    return (leg, amount, granted = 0) => {
      const i = S.today, desk = r.mode === 'live' ? total() : r.terms.money, group = r.mode === 'live' ? live().map((s) => s.run) : [r];
      const inMarket = group.reduce((n, x) => n + (x.book.pos[leg.market] ? x.book.pos[leg.market].qty * tape.series[leg.market][i] : 0), 0);
      const cap = r.mode === 'live' ? (S.limits.perMarket / 100) * desk - inMarket : Infinity, room = r.terms.money - deployed(r.book, tape, i) - granted;
      const got = Math.max(0, Math.min(amount, cap, room));
      if (got < amount * 0.95) { // smaller trims only keep growth inside the money you approved
        st.refusals++;
        const why = cap <= room ? `No more than ${S.limits.perMarket}% of the desk in ${leg.market}` : 'No more than the money you approved';
        log('refused', 'clock', { strategy: st.id, market: leg.market, asked: +amount.toFixed(2), allowed: +got.toFixed(2), why });
      }
      return got;
    };
  }
  /** Loss limits, on today's close or on a live price. True when the run was stopped. */
  function breached(st, slot, before, now, marks) {
    const r = st[slot], t = r.terms;
    if (r.mode !== 'live') return false;
    const lost = before > 0 ? (1 - now / before) * 100 : 100, fall = (1 - now / r.book.peak) * 100;
    const why = lost >= t.dayLoss ? `It lost ${lost.toFixed(1)}% in a day. Your limit is ${t.dayLoss}%` : fall >= t.fall ? `It is ${fall.toFixed(1)}% under its best. Your limit is ${t.fall}%` : null;
    if (why) halt(st, slot, why, marks);
    return Boolean(why);
  }

  function tradeDay(st, slot, { off = false, resumed = false }) {
    const r = st[slot];
    if (off) { for (const tr of idle(r.book, tape, S.today)) noteTrade(st, r, tr); r.days++; return; } // nothing is bought or sold, and these days do not count as practice
    const bad = objection(st, r);
    if (bad) return halt(st, slot, bad);
    const v = version(st, r.version), before = r.book.curve.at(-1) ?? r.terms.money;
    const out = step(r.book, v.spec, signalsOf(v.spec), tape, S.today, { wall: wallFor(st, r), weight: r.weight, join: true, resumed });
    r.days++;
    if (r.mode === 'practice') st.practised[r.version] = practised(st, r.version) + 1;
    for (const o of out.orders) if (o.act !== 'close') log('order', 'clock', { strategy: st.id, version: r.version, mode: r.mode, market: o.market, act: o.act, amount: +o.amount.toFixed(2), why: o.why });
    for (const tr of out.closed) noteTrade(st, r, tr);
    breached(st, slot, before, out.equity, undefined);
  }

  // ---- watching ----
  function reasons(st) {
    const r = st.run, spec = version(st, r.version).spec, i = S.today, out = [], since = i - st.lastReview;
    for (const w of spec.wrongIf) {
      const curve = r.book.curve, now = curve.at(-1);
      if (w.kind === 'fall' && (1 - now / r.book.peak) * 100 >= w.at) out.push({ kind: 'wrong', key: `fall${r.ticket}`, text: `it fell ${((1 - now / r.book.peak) * 100).toFixed(0)}% from its best. You said ${w.at}% would prove it wrong` });
      if (w.kind === 'losses') { let k = 0; for (const t of [...r.book.trades].reverse()) { if (t.gain < 0) k++; else break; } if (k >= w.at) out.push({ kind: 'wrong', key: `losses${r.ticket}`, text: `it lost ${k} trades in a row. You said ${w.at} would prove it wrong` }); }
      if (w.kind === 'lag' && r.days >= 30) { const h = holding(spec, tape, { from: r.start, to: i }).gain, g = (now / r.terms.money - 1) * 100; if (h - g >= w.at) out.push({ kind: 'wrong', key: `lag${r.ticket}`, text: `it is ${(h - g).toFixed(0)}% behind holding. You said ${w.at}% would prove it wrong` }); }
    }
    if (since >= 7) {
      if (spec.review.move) for (const l of spec.legs) { const s = tape.series[l.market], m = (s[i] / s[i - 7] - 1) * 100; if (Math.abs(m) >= spec.review.move) { out.push({ kind: 'move', text: `${l.market} moved ${m > 0 ? '+' : '−'}${Math.abs(m).toFixed(0)}% in a week` }); break; } }
      const mine = events.filter((e) => e.n < day() && e.n >= tape.start + st.lastReview && // news that came in the quiet week waits for its end
         spec.review.events.includes(e.kind) && (!e.markets.length || e.markets.some((m) => spec.legs.some((l) => l.market === m))));
      if (mine.length) out.push({ kind: 'event', event: mine[0].id, text: `there was news: ${mine[0].title}` });
    }
    if (since >= spec.review.every) out.push({ kind: 'plan', text: `the ${spec.review.every}-day review was due` });
    return out;
  }
  function watch(st) {
    const why = reasons(st);
    if (!why.length) return;
    st.flags ??= [];
    const wrong = why.find((w) => w.kind === 'wrong' && !st.flags.includes(w.key));
    if (wrong) {
      st.flags.push(wrong.key);
      offer('stop', st.id, st.run.version, { by: 'agent', why: `Your own line was crossed: ${wrong.text}.` });
      note(`${st.title}: ${wrong.text}.`, st.id, true);
    }
    const cause = why.find((w) => w.kind !== 'wrong');
    if (cause) lookAgain(st, cause, 'clock');
  }
  function lookAgain(st, cause, by) {
    const r = st.run, v = version(st, r.version);
    st.lastReview = S.today;
    const found = improve(v.spec, tape, win(), { since: r.start, today: S.today });
    S.tries += found.tried;
    const line = { day: day(), strategy: st.id, title: st.title, cause: cause.text, kind: cause.kind, tried: found.tried, found: found.best ? found.best.why : null, ticket: null };
    if (found.best && !st.challenger && !S.tickets.some((t) => t.open && t.strategy === st.id && t.kind !== 'stop')) {
      const b = found.best, id = addVersion(st, b.spec, b.why, 'agent', r.version);
      takeExam(st, id, 'agent');
      const kind = r.mode === 'live' ? 'trial' : 'practice';
      if (r.version !== id) line.ticket = offer(kind, st.id, id, { by: 'agent', why: `One change: ${b.why.replace(/^./, (c) => c.toLowerCase())}.`, evidence: { cause: cause.text, tried: found.tried, before: b.before, after: b.after, fallBefore: b.fallBefore, fallAfter: b.fallAfter, recentBefore: b.recentBefore, recentAfter: b.recentAfter, from: r.version } });
    }
    S.reviews.push(line);
    if (S.reviews.length > 200) S.reviews.shift();
    log('looked', by, { strategy: st.id, cause: cause.kind, tried: line.tried, found: line.found });
    return line;
  }
  function rebalance() {
    const on = live();
    if (on.length < 2 || S.tickets.some((t) => t.open && t.kind === 'shares') || S.today - (S.lastShares ?? -999) < 30) return;
    S.lastShares = S.today;
    const plans = shares(on.map((s) => ({ spec: version(s, s.run.version).spec, fall: (1 - worthOf(s.run) / s.run.book.peak) * 100, limit: s.run.terms.fall })), tape, win());
    if (!plans) return;
    S.tries += plans.length;
    const now = on.map((s) => s.run.weight), base = plans[0], best = plans.slice(1).filter((p) => p.sharpe >= base.sharpe + 0.05 && p.weights.some((w, k) => w !== now[k])).sort((a, b) => b.sharpe - a.sharpe)[0];
    if (best) offer('shares', null, null, { by: 'agent', terms: Object.fromEntries(on.map((s, k) => [s.id, best.weights[k]])), why: `${best.name}. Weights only shrink positions, so none of your limits move.`, evidence: { plans, names: on.map((s) => s.title) } });
  }
  function search(n) {
    const h = hunt(tape, win(), { seed: S.hunt.seed++ * 7919, count: n });
    S.hunt.tried += h.tried; S.tries += h.tried;
    for (const k of h.kept) { const id = versionId(k.spec); if (!S.hunt.kept.some((x) => x.id === id)) S.hunt.kept.push({ ...k, id, name: nameOf(k.spec), day: day(), at: S.hunt.tried }); }
    S.hunt.kept = S.hunt.kept.sort((a, b) => b.sharpe - a.sharpe).slice(0, 6);
    return h.kept.length;
  }

  function nextDay(how = {}) {
    if (S.today >= tape.length - 1) return false;
    S.today++;
    S.marks = null;
    for (const st of S.strategies) {
      for (const slot of ['run', 'challenger']) if (st[slot]) tradeDay(st, slot, how);
      for (const l of st.lessons) if (!l.after && l.day + 14 === day()) { const p = tape.series[l.market][S.today]; if (p > 0) l.after = hindsight(l, p); }
      if (how.off) continue;
      if (st.run) watch(st);
      const r = st.run, made = r && ((worthOf(r) / r.terms.money - 1) * 100).toFixed(1);
      // "at least" and a flag, never an exact day: the app may have been off on that day
      if (r?.mode === 'practice' && !r.offered && practised(st, r.version) >= POLICY.practiceDays) {
        r.offered = true;
        const e = st.exams[r.version];
        if (e?.ok && ['stands', 'shaky'].includes(e.verdict)) offer('live', st.id, r.version, { by: 'agent', why: `It has practised for ${POLICY.practiceDays} days and made ${made}%.` });
        note(`${st.title} has practised for ${POLICY.practiceDays} days and made ${made}%. ${e?.failed ? `It failed ${e.failed} of ${e.checks.length} checks, so ${['stands', 'shaky'].includes(e.verdict) ? 'read them before you decide' : 'the desk does not suggest going live. That is up to you'}` : 'It passed every check'}.`, st.id, true);
      }
      if (r?.mode === 'live' && r.asked !== r.ticket && untilOf(r) - S.today <= 10) { r.asked = r.ticket; offer('renew', st.id, r.version, { by: 'agent', terms: r.terms, why: `Your approval ends in ${Math.max(0, untilOf(r) - S.today)} days. It has made ${made}% so far. Without a new one it closes everything and stops.` }); }
      const c = st.challenger;
      if (c && !c.offered && practised(st, c.version) >= POLICY.trialDays) {
        const from = r.book.curve.length - c.book.curve.length, champ0 = from > 0 ? r.book.curve[from - 1] : r.terms.money, a = (worthOf(r) / champ0 - 1) * 100, b = (worthOf(c) / c.terms.money - 1) * 100;
        if (b > a) { c.offered = true; offer('swap', st.id, c.version, { by: 'agent', terms: r.terms, why: `Over ${c.days} days side by side it made ${b.toFixed(1)}%, against ${a.toFixed(1)}% for the live version.`, evidence: { a: +a.toFixed(2), b: +b.toFixed(2), from: r.version } }); }
        else { endRun(st, 'challenger', 'It did not beat the live version', 'swap'); note(`${st.title}: the new version did worse than the live one, so it was dropped.`, st.id); }
      }
    }
    if (!how.off) rebalance();
    if (S.hunt.on && !how.off) search(20);
    const v = total();
    S.peak = Math.max(S.peak, v);
    if (!how.off && live().length && (1 - v / S.peak) * 100 >= S.limits.deskFall) { live().forEach((s) => halt(s, 'run', `The whole desk is ${((1 - v / S.peak) * 100).toFixed(1)}% under its best. Your limit is ${S.limits.deskFall}%`)); S.peak = total(); }
    S.curve.push({ i: S.today, v: total() });
    if (S.curve.length > 1500) S.curve.shift();
    return true;
  }

  // ---- what each side may do ----
  const agent = freeze({
    facts: () => copy(facts(tape, S.today)),
    events: () => copy(eventsUpTo(events, day())),
    lessons: () => copy(lessonsOf().slice(-20)),
    propose: (raw, source = {}) => addIdea(raw, { by: ['house', 'ai', 'recorded', 'search'].includes(source.by) ? source.by : 'ai', model: plain(source.model, 60) }, 'agent'),
    amend: (strategy, rules, why) => { const st = find(strategy), id = addVersion(st, rules, why, 'agent'); takeExam(st, id, 'agent'); return id; },
    doubt: (strategy, lines, source = {}) => { const st = find(strategy); st.doubts = { day: day(), model: plain(source.model, 60), lines: (Array.isArray(lines) ? lines : []).map((l) => plain(l, 480)).filter(Boolean).slice(0, 5) }; log('doubted', 'agent', { strategy: st.id, lines: st.doubts.lines.length }); return st.doubts.lines.length; },
    suggest: (kind, strategy, vid, why) => (['practice', 'trial', 'live'].includes(kind) ? ask(kind, strategy, vid, { by: 'agent', why }) : no('An agent can only suggest practice, a trial or going live')),
    /** An agent hears only how an idea did on the search prices. The held-back result goes to the person, so agents cannot tune to it. */
    test: (strategy, vid) => { const st = find(strategy), e = takeExam(st, version(st, vid).id, 'agent'); return copy(e.ok ? { ok: true, search: e.search, checks: e.checks.filter((c) => !['unseen', 'random', 'luck', 'trades'].includes(c.id)) } : e); },
  });
  const person = freeze({
    scan: () => {
      const all = houseIdeas(facts(tape, S.today), { markets: tape.ids, lessons: count(lessonsOf()), seen: new Set(S.strategies.flatMap((s) => s.versions.map((v) => v.id))) });
      const tried = all.map((p) => { const t = trial(p.rules, tape, win()); return { p, above: t ? t.sharpe - t.water : -9 }; }).sort((a, b) => b.above - a.above);
      S.tries += all.length;
      if (!all.length) no('Nothing new stands out in the facts today. Move on a few weeks, or type your own idea');
      return { tried: all.length, above: tried.slice(0, 3).filter((x) => x.above > 0).length, ids: tried.slice(0, 3).map(({ p }) => addIdea(p, { by: 'house', tried: all.length }, 'agent')) };
    },
    idea: (text, way) => {
      const r = readIdea(text, tape.ids, way === 'up' || way === 'down' ? way : null);
      if (r.ask) return { ask: r.why };
      if (!r.ok) no(r.why);
      try { return { id: addIdea(r.proposal, { by: 'you' }, 'person'), understood: r.understood, cannot: r.cannot }; } catch (e) { if (e.same) return { id: e.same, already: true, understood: r.understood, cannot: r.cannot }; throw e; }
    },
    edit: (strategy, rules, why) => { const st = find(strategy), id = addVersion(st, rules, why || 'You changed it', 'person'); st.current = id; return id; },
    choose: (strategy, vid) => { const st = find(strategy); st.current = version(st, vid).id; return true; },
    test: (strategy, vid) => copy(takeExam(find(strategy), vid ?? find(strategy).current, 'person')),
    flood: (strategy) => {
      const st = find(strategy), v = version(st);
      if (!st.exams[v.id]?.ok) no('Test it first');
      if (!st.floods[v.id]) {
        const f = flood(v.spec, tape, win());
        st.floods[v.id] = { ...f, day: day() };
  S.flooded.push({ ...kin(v.spec), day: day(), count: f.heights.length, version: v.id, known: S.looked.map((x) => x.id) });
        log('flooded', 'person', { strategy: st.id, version: v.id, settings: f.heights.length });
      }
      return copy(st.floods[v.id]);
    },
    ask: (kind, strategy, vid, terms) => { if (!['practice', 'live', 'trial', 'renew'].includes(kind)) no('That cannot be asked for'); const st = find(strategy); return ask(kind, strategy, vid ?? st.current, { by: 'person', terms }); },
    terms: (id, terms) => { const t = openTicket(id); if (!LIVE_KINDS.includes(t.kind)) no('These terms are fixed'); t.terms = cleanTerms(t.kind, { ...t.terms, ...terms }, find(t.strategy)); t.digest = digestOf(t); log('terms', 'person', { ticket: t.id, terms: t.terms }); return t.digest; },
    sign: (id, digest, knows) => sign(id, digest, Array.isArray(knows) ? knows : []),
    decline: (id, why) => { const t = openTicket(id); closeTicket(t, 'declined'); log('declined', 'person', { ticket: t.id, kind: t.kind, strategy: t.strategy, version: t.version, why: plain(why, 160) }); if (t.kind === 'swap') person.drop(t.strategy); return true; },
    /** End the new version that practises beside the live one. The live one carries on. */
    drop: (strategy) => { const st = find(strategy); if (!st.challenger) no('There is no new version to drop'); endRun(st, 'challenger', 'You dropped it', 'person'); S.tickets.filter((x) => x.open && x.strategy === st.id && x.kind === 'swap').forEach((x) => closeTicket(x, 'dropped')); return true; },
    /** The first screen has shown every setting of one idea on the later prices. That counts as looking. */
    saw: (rules) => { const spec = check(rules, tape.ids), id = versionId(spec); if (S.flooded.some((f) => f.version === id && f.first)) return false; S.flooded.push({ ...kin(spec), day: day(), count: 169, version: id, known: S.looked.map((x) => x.id), first: true }); log('flooded', 'person', { version: id, settings: 169, first: true }); return true; },
    look: (strategy) => { const st = find(strategy); if (!st.run) no('It is not running'); return copy(lookAgain(st, { kind: 'you', text: 'you asked' }, 'person')); },
    stop: (strategy, why) => { const st = find(strategy); if (!st.run) no('It is not running'); if (st.challenger) endRun(st, 'challenger', 'You stopped it', 'person'); endRun(st, 'run', 'You stopped it', 'person'); st.status = 'paused'; S.tickets.filter((x) => x.open && x.strategy === st.id).forEach((x) => closeTicket(x, 'stopped')); log('stopped', 'person', { strategy: st.id, why: plain(why, 160) }); return true; },
    stopAll: () => { const on = S.strategies.filter((s) => s.run); on.forEach((st) => person.stop(st.id, 'Stop everything')); S.hunt.on = false; log('stopped', 'person', { all: true, count: on.length }); return on.length; },
    retire: (strategy, why) => { retire(find(strategy), why || 'You retired it', 'person'); return true; },
    limits: (next) => {
      const l = { ...S.limits, ...next };
      for (const [k, min, max] of [['perMarket', 5, 100], ['deskFall', 3, 60]]) if (typeof l[k] !== 'number' || !(l[k] >= min && l[k] <= max)) no(`That limit must be between ${min} and ${max}%`);
      S.limits = { perMarket: l.perMarket, deskFall: l.deskFall };
      log('limits', 'person', S.limits);
      return copy(S.limits);
    },
    hunting: (on) => { S.hunt.on = Boolean(on); log('search', 'person', { on: S.hunt.on }); return S.hunt.on; },
    hunt: (n = 60) => search(Math.max(1, Math.min(200, n | 0))),
    adopt: (id) => { const k = S.hunt.kept.find((x) => x.id === id) ?? no('That idea is gone'); const made = addIdea({ title: k.name, claim: `The search found this by trying ${S.hunt.tried.toLocaleString('en-US')} random ideas on old prices. Nobody had a reason for it, so treat it with more doubt than an idea that came first.`, rules: k.spec }, { by: 'search', tried: S.hunt.tried }, 'agent'); S.hunt.kept = S.hunt.kept.filter((x) => x.id !== id); return made; },
  });
  const clock = freeze({
    next: (days = 1) => { let n = 0; while (n < days && nextDay()) n++; return n; },
    /** Days that passed while the app was off. Only the last one can trade, because the others are gone. */
    missed: (days) => { let n = 0; while (n < days && nextDay(days > 1 ? { off: n < days - 1, resumed: n === days - 1 } : {})) n++; if (n > 1) { log('away', 'clock', { days: n - 1 }); note(`The app was off for ${n - 1} day${n === 2 ? '' : 's'}. Nothing was traded then.`); } return n; },
    /** Live prices between closes: they can only trip a loss limit, never open anything. */
    mark: (prices) => {
      if (!prices) { S.marks = null; return; }
      S.marks = Object.fromEntries(tape.ids.map((m) => [m, prices[m] > 0 ? prices[m] : S.marks?.[m] ?? null]));
      for (const st of S.strategies) if (st.run?.mode === 'live') breached(st, 'run', st.run.book.curve.at(-1) ?? st.run.terms.money, worthOf(st.run), nowTape());
    },
    /** Hand the desk a longer tape or new events. The past must not change. */
    feed: (longer, more) => {
      if (longer) {
        if (longer.start !== tape.start || longer.length < tape.length || tape.ids.some((m) => !longer.series[m])) no('A new tape must continue the old one');
        for (const m of tape.ids) for (let i = 0; i < tape.length; i++) if (tape.series[m][i] > 0 && longer.series[m][i] !== tape.series[m][i]) no(`The new prices say something else about ${m} on ${dayText(tape.start + i)} than the ones already used`);
        tape.series = longer.series; tape.length = longer.length; sigs.clear();
      }
      if (more) { const all = [...more]; events.length = 0; events.push(...all); }
    },
  });

  // ---- what the screen sees ----
  const viewRun = (st, r) => r && {
    mode: r.mode, version: r.version, terms: r.terms, days: r.days, start: tape.start + r.start, weight: r.weight, until: tape.start + untilOf(r),
    value: worthOf(r), gain: (worthOf(r) / r.terms.money - 1) * 100, fall: (1 - worthOf(r) / r.book.peak) * 100, fees: r.book.fees + r.book.borrow, trades: r.book.trades.length,
    hold: S.today > r.start ? holding(version(st, r.version).spec, tape, { from: r.start, to: S.today }).gain : 0,
    open: Object.values(r.book.pos).map((p) => { const price = nowTape().series[p.market][S.today], sign = p.side === 'long' ? 1 : -1; return { market: p.market, side: p.side, entry: p.entry, price, worth: p.qty * price, pct: sign * (price / p.entry - 1) * 100, day: p.day, why: p.why }; }),
    curve: r.book.curve, waiting: waiting(version(st, r.version).spec, tape, S.today, r.book),
  };
  function view() {
    const worth = total();
    return copy({
      mode, today: day(), first: tape.start, last: tape.start + tape.length - 1, atEnd: S.today >= tape.length - 1, markets: tape.ids, source: tape.source, label: tape.label,
      split: tape.start + window.split, from: tape.start + window.from, money: { worth, free: S.pool, start: S.start, curve: S.curve.map((p) => p.v), live: live().length }, limits: S.limits, policy: POLICY, marks: S.marks ?? null,
      prices: Object.fromEntries(tape.ids.map((m) => [m, { now: tape.series[m][S.today] || null, year: Array.from(tape.series[m].slice(Math.max(0, S.today - 180), S.today + 1), (v) => (v > 0 ? +v.toPrecision(5) : null)) }])),
      strategies: S.strategies.map((st) => ({
        id: st.id, title: st.title, claim: st.claim, for: st.for, against: st.against, notes: st.notes, web: st.web, doubts: st.doubts ?? null, dropped: st.dropped, source: st.source, day: st.day, status: st.status, current: st.current, halted: st.status === 'halted' ? st.halted : null,
        versions: st.versions.map((v) => ({ ...v, name: nameOf(v.spec), lines: describe(v.spec), diff: v.parent ? difference(version(st, v.parent).spec, v.spec) : [], practised: practised(st, v.id) })),
        exams: st.exams, floods: st.floods, run: viewRun(st, st.run), challenger: viewRun(st, st.challenger), past: st.past.map(({ trades, ...p }) => ({ ...p, trades: trades.length })), lessons: st.lessons.slice(-60), final: st.final, refusals: st.refusals,
      })),
      tickets: S.tickets.filter((t) => t.open), reviews: S.reviews.slice(-40), notes: S.notes.slice(-40), hunt: S.hunt, looks: S.looked.reduce((n, x) => n + x.n, 0), old: S.old, tries: S.tries,
      facts: facts(tape, S.today), events: eventsUpTo(events, day(), 90), record: { count: ledger.lines.length, last: ledger.last, lines: ledger.lines.slice(-120) },
    });
  }
  return freeze({ person, agent, clock, view, save: () => ({ state: copy(S), lines: ledger.lines.slice() }), verify: () => verify(ledger.lines), costs: COSTS });
}
