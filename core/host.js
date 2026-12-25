// Runs a desk: opens it on recorded or live prices, carries requests to the right side, and saves after each one.
// The browser's worker and the local server both use this file, so they behave the same.

import { makeTape, dayNumber } from './engine.js';
import { cleanEvents } from './research.js';
import { createDesk } from './desk.js';
import { join, closes, quotes, FeedError } from './feeds.js';
import { Refused, plain } from './rules.js';

export const REPLAY = { from: '2018-01-01', split: '2023-01-01', today: '2025-01-01' };
const DAY = 864e5;

/**
 * store: { load() → saved or null, save(saved), line(record line) }
 * get: fetch, for live prices. news: () → events, on the server only.
 */
export async function createHost({ mode, archive, events, store, get = globalThis.fetch, news = null, now = () => Date.now(), changed = () => {} }) {
  let desk, tape, good = null, pending = [], status = { ok: true, since: null, why: '', left: {}, source: '', checked: null }, own = cleanEvents(events, Object.keys(archive.markets));
  const saved = await store.load();

  async function livePrices() {
    const markets = Object.keys(archive.markets), results = {};
    await Promise.all(markets.map(async (m) => { try { results[m] = await closes(m, { get, now: now() }); } catch (e) { results[m] = e; } }));
    const j = join(archive, results, now());
    status.left = j.left; status.source = j.source;
    return makeTape({ from: j.from, markets: j.markets, source: j.source, label: 'Live daily closes' });
  }
  const bad = (e) => { status = { ...status, ok: false, since: status.since ?? now(), why: plain(e.message, 400), checked: now() }; changed(); };
  const fine = () => { status = { ...status, ok: true, since: null, why: '', checked: now() }; };

  async function open(from) {
    if (mode === 'live') tape = await livePrices();
    else tape = makeTape({ ...archive, label: 'Recorded prices' });
    if (from && from.state.markets && from.state.markets.some((m) => !tape.ids.includes(m))) throw new Refused(`This desk needs prices for ${from.state.markets.filter((m) => !tape.ids.includes(m)).join(', ')}, and there are none right now`);
    const at = (s) => dayNumber(s) - tape.start, today = mode === 'live' ? tape.length - 1 : at(REPLAY.today);
    desk = createDesk({ tape, events: own, mode, today, window: { from: at(REPLAY.from), split: at(REPLAY.split) }, saved: from, onLine: (l) => pending.push(l) });
    if (from && mode === 'live') catchUp();
  }
  /** Save: first the new lines of the record, then the state they lead to. */
  async function keep() { const s = desk.save(); s.state.markets = tape.ids; const lines = pending; pending = []; for (const l of lines) await store.line?.(l); await store.save(s); good = s; }
  /** A fault half way through a request must not leave half a day behind, so the desk goes back to the last good save. */
  async function undo(e) { if (!(e instanceof Refused || e instanceof FeedError) && good && desk) { pending = []; await open(structuredClone(good)); } return e; }

  /** Days that passed while nothing was running: prices are recorded, but only the newest close can trade. */
  function catchUp() { const days = tape.start + tape.length - 1 - desk.view().today; if (days > 0) desk.clock.missed(days); }

  /** Live only: look for a new daily close and for the price now. Called about once a minute. */
  async function poll() {
    if (mode !== 'live') return;
    try {
      if (!desk) { await open(saved); fine(); await keep(); return; }
      const newest = Math.floor(now() / DAY) - 1;
      if (tape.start + tape.length - 1 < newest && now() % DAY > 90_000) {
        const longer = await livePrices(), missing = tape.ids.filter((m) => !longer.ids.includes(m));
        if (missing.length) throw new Refused(`There is no new close for ${missing.join(', ')}. ${Object.values(longer.left ?? status.left).join('. ')}`);
        if (news) { try { own = cleanEvents([...events, ...(await news())], tape.ids); } catch { /* headlines are optional */ } }
        desk.clock.feed({ ...longer, series: Object.fromEntries(tape.ids.map((m) => [m, longer.series[m]])) }, own);
        catchUp();
      }
      desk.clock.mark(await quotes({ get }));
      fine();
      await keep();
    } catch (e) { bad(await undo(e)); }
    changed();
  }

  if (mode === 'live') await poll(); else { await open(saved); await keep(); }

  const sides = () => ({ person: desk.person, agent: desk.agent, clock: mode === 'replay' ? { next: (n) => desk.clock.next(Math.max(1, Math.min(400, n | 0))) } : {} });
  return {
    poll,
    view: () => (desk ? { ...desk.view(), feed: status } : { mode, waiting: true, feed: status }),
    lines: () => desk.save().lines,
    verify: () => desk.verify(),
    /** One request from the screen. The side is part of the request and each side only has its own functions. */
    async do(side, fn, args = []) {
      if (!desk) throw new Refused('There are no prices yet, so the desk is closed');
      if (side === 'host' && fn === 'verify') return desk.verify();
      if (side === 'host' && fn === 'lines') return desk.save().lines;
      const all = sides();
      if (!Object.hasOwn(all, side) || !Object.hasOwn(all[side], fn) || !Array.isArray(args)) throw new Refused('That is not something this desk can do');
      let out; try { out = all[side][fn](...args); } catch (e) { throw await undo(e); }
      if (!(side === 'agent' && ['facts', 'events', 'lessons'].includes(fn))) await keep();
      return out;
    },
    async reset() { desk = null; good = null; pending = []; await store.save(null); if (mode === 'live') await poll(); else await open(null); if (desk) await keep(); },
  };
}
