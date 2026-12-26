// Runs a desk: opens it on recorded or live prices, carries requests to the right side, and saves after each one.
// The browser's worker and the local server both use this file, so they behave the same.

import { makeTape, dayNumber } from './engine.js';
import { cleanEvents } from './research.js';
import { createDesk } from './desk.js';
import { join, closes, quotes, confirmed, grouped, FeedError } from './feeds.js';
import { Refused, plain } from './rules.js';

export const REPLAY = { from: '2018-01-01', split: '2023-01-01', starts: ['2025-01-01', '2024-01-01', '2026-01-01'] };
const DAY = 864e5;
export class SaveError extends Error {}

/**
 * store: { load() → saved or null, commit(new record lines, saved) all or nothing, clear() }
 * get: fetch, for live prices. news: () → events, on the server only.
 */
export async function createHost({ mode, archive, events, store, get = globalThis.fetch, news = null, now = () => Date.now(), changed = () => {} }) {
  const all = Object.keys(archive.markets), known = Object.values(archive.markets)[0].length;
  let tried = 0, desk = null, tape = null, good = null, goodTape = null, pending = [], polling = false, fatal = null, own = cleanEvents(events, all);
  let status = { ok: true, since: null, why: '', left: {}, source: '', checked: null };
  let queue = Promise.resolve();
  const turn = (f) => { const p = queue.then(f); queue = p.catch(() => {}); return p; }; // one change at a time. Nothing in here waits for the network
  const saved = await store.load();

  /** The closes this desk already used come first: a source may not change its mind about them later. */
  function history(from) {
    const tail = from?.state.tail;
    return tail ? { ...archive, markets: Object.fromEntries(all.map((m) => [m, [...archive.markets[m], ...(tail[m] ?? [])]])) } : archive;
  }
  async function livePrices(past) {
    const results = {};
    await Promise.all(all.map(async (m) => { try { results[m] = await closes(m, { get, now: now() }); } catch (e) { results[m] = e; } }));
    const j = join(past, results, now());
    return { tape: makeTape({ from: j.from, markets: j.markets, source: j.source, label: 'Live daily closes' }), left: j.left, source: j.source };
  }
  const settle = async (p) => { try { return { ok: true, value: await p }; } catch (e) { return { ok: false, error: e }; } };

  function open(from, on, extra = {}) {
    tape = on ?? makeTape({ ...archive, label: 'Recorded prices' });
    const at = (s) => dayNumber(s) - tape.start, today = mode === 'live' ? tape.length - 1 : at(extra.day ?? REPLAY.starts[0]);
    pending = [];
    desk = createDesk({ tape, events: own, mode, today, window: { from: at(REPLAY.from), split: at(REPLAY.split) }, saved: from, carry: extra.carry, onLine: (l) => pending.push(l) });
  }
  async function keep() {
    const s = desk.save();
    if (mode === 'live') s.state.tail = Object.fromEntries(all.map((m) => [m, Array.from(tape.series[m].slice(known), (v) => (v > 0 ? v : null))]));
    try { await store.commit(pending, s); } catch (e) { throw new SaveError(`It could not be saved, so nothing was changed (${plain(e?.code ?? e?.message, 60)})`); }
    pending = []; good = s; goodTape = { ...tape };
  }
  /** A fault half way through must not leave half a day behind, so the desk goes back to the last good save. */
  function undo(e) { if (!(e instanceof Refused || e instanceof FeedError) && good) open(structuredClone(good), mode === 'live' ? { ...goodTape } : null); return e; }

  /** Move to the newest close. A market that a running strategy needs must have one. The others may miss a day. */
  function advance() {
    const v = desk.view(), days = tape.start + tape.length - 1 - v.today;
    if (days <= 0) return null;
    const used = new Set(v.strategies.flatMap((s) => [s.run, s.challenger].filter(Boolean).flatMap((r) => s.versions.find((x) => x.id === r.version).spec.legs.map((l) => l.market))));
    for (let i = tape.length - days; i < tape.length; i++) for (const m of used) if (!(tape.series[m][i] > 0)) return `There is no new close for ${m} (${status.left[m] ?? 'missing'}), and a running strategy needs it. No day is traded until it comes. Loss limits keep working`;
    desk.clock.missed(days);
    return null;
  }

  /** Live only: look for a new daily close and for the price now. Called about once a minute. The waiting happens outside the queue. */
  async function poll() {
    if (mode !== 'live' || polling) return;
    polling = true;
    try {
      const newest = Math.floor(now() / DAY) - 1, again = now() - tried > 600_000 && Object.keys(status.left).length > 0, due = !desk || again || (desk.view().today < newest && now() % DAY > 90_000);
      if (due) tried = now();
      const long = due ? await settle(livePrices(desk ? { from: tape.start, markets: Object.fromEntries(all.map((m) => [m, Array.from(tape.series[m], (v) => (v > 0 ? v : null))])) } : history(saved))) : null;
      const heard = due && news ? await settle(news()) : null, lasts = desk ? Object.fromEntries(all.map((m) => [m, tape.series[m][desk.view().today - tape.start]])) : null;
      const price = lasts ? await settle(quotes({ get }).then((q) => confirmed(q, lasts, { get }))) : null;
      await turn(async () => {
        const wrong = [];
        try {
          if (heard?.ok) own = cleanEvents([...events, ...heard.value], all);
          if (long?.ok) { status.left = long.value.left; status.source = long.value.source; } else if (long) wrong.push(long.error);
          if (!desk) { if (!long.ok) throw long.error; open(saved, long.value.tape); } else if (long?.ok) desk.clock.feed(long.value.tape, own);
          const stuck = advance(); if (stuck) wrong.push(new FeedError(stuck));
          if (price?.ok) { desk.clock.mark(price.value.prices); if (price.value.odd.length) wrong.push(new FeedError(`A strange price was ignored: ${price.value.odd.join(', ')}`)); } else if (price) wrong.push(new FeedError(`The price of now did not arrive. Kraken ${price.error.message}`));
          await keep();
        } catch (e) { undo(e); wrong.push(e); if (!desk && !(e instanceof FeedError)) fatal = e; }
        status = wrong.length ? { ...status, ok: false, since: status.since ?? now(), why: plain(wrong.map((e) => e.message).join('. '), 400), checked: now() } : { ...status, ok: true, since: null, why: '', checked: now() };
      });
    } finally { polling = false; }
    changed();
  }

  if (mode === 'live') { await poll(); if (fatal) throw fatal; } else { open(saved); await keep(); }

  const sides = () => ({ person: desk.person, agent: desk.agent, clock: mode === 'replay' ? { next: (n) => desk.clock.next(Math.max(1, Math.min(400, n | 0))) } : {} });
  return {
    poll,
    view: () => (desk ? { ...desk.view(), feed: status, starts: mode === 'replay' ? REPLAY.starts : null } : { mode, waiting: true, feed: status }),
    lines: () => desk.save().lines,
    verify: () => desk.verify(),
    /** One request from the screen. The side is part of the request and each side only has its own functions. */
    do: (side, fn, args = []) => turn(async () => {
      if (!desk) throw new Refused('There are no prices yet, so the desk is closed');
      if (side === 'host' && fn === 'verify') return desk.verify();
      if (side === 'host' && fn === 'lines') return desk.save().lines;
      const by = sides();
      if (!Object.hasOwn(by, side) || !Object.hasOwn(by[side], fn) || !Array.isArray(args)) throw new Refused('That is not something this desk can do');
      try {
        const out = by[side][fn](...args);
        if (!(side === 'agent' && ['facts', 'events', 'lessons'].includes(fn))) await keep();
        return out;
      } catch (e) { throw undo(e); }
    }),
    /** A new desk. What was already looked at still counts, and the lessons go with it. */
    reset: (day) => turn(async () => {
      const s = desk?.save().state, carry = s && { looked: s.looked, flooded: s.flooded, lessons: [...s.old, ...s.strategies.flatMap((x) => x.lessons)] }, on = tape;
      if (day !== undefined && !REPLAY.starts.includes(day)) throw new Refused('A replay cannot start on that day');
      await store.clear();
      good = null;
      if (mode === 'live') { if (on) open(null, on, { carry }); } else open(null, null, { carry, day });
      if (desk) await keep();
    }),
  };
}
