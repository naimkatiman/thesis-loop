// The exam: is this idea better than holding, than cash, than its neighbours, and than luck?
// "The water line" is whichever did better over the same days: holding the same markets, or sitting in cash.

import { KINDS } from './rules.js';
import { signals, run, holding, COSTS } from './engine.js';

export const RANDOM_RUNS = 1000;
const NEEDED = { search: 12, unseen: 5 };

/** A small seeded random source, so that the same exam always gives the same answer. */
export function dice(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export const waterLine = (hold) => Math.max(0, hold.sharpe);

/** Chance that the best of `tries` worthless attempts looks this good. */
export const bestOf = (p, tries) => 1 - (1 - p) ** Math.max(1, tries);

// Buying dips wins small and often and loses big and rarely, so by chance alone it looks good more often. Measured on random markets
// (test/exam.test.js), its chance figure has to be raised by this much to be fair.
const TILT = { dip: 2.2 };

/** First day on which every rule in a window has the prices it needs. */
export function firstReady(spec, tape, from) {
  const need = Math.max(spec.signal.a, spec.signal.b * (spec.signal.kind === 'breakout' || spec.signal.kind === 'trend' ? 1 : 0), spec.filter, 31) + 1;
  const pair = spec.signal.on === 'pair', firsts = spec.legs.map((l) => tape.series[l.market].findIndex((v) => v > 0));
  return Math.max(from, (pair ? Math.max(...firsts) : Math.min(...firsts)) + need);
}

/**
 * The same number of trades, held for the same number of days, at the same size and cost, but started on random days.
 * Because they are in the market just as long, a rising market lifts them just as much. Returns how often they did as well.
 */
export function againstRandom(spec, tape, result, { from, to, runs = RANDOM_RUNS, seed = 11, costs = COSTS }) {
  const real = result.trades.filter((t) => t.closed > t.opened);
  if (real.length < 2) return { p: 1, mine: 0, typical: 0, runs: 0 };
  const side = (1 + costs.fee) * (1 + costs.slip), roll = dice(seed);
  const one = (market, dir, i, len, part) => {
    const s = tape.series[market], a = s[i], b = s[i + len];
    if (!(a > 0 && b > 0)) return 0;
    const net = dir > 0 ? (b / a / side) * (1 - costs.fee) * (1 - costs.slip) - 1 : 1 - b / a - 2 * (costs.fee + costs.slip) - costs.borrow * len;
    return Math.log(Math.max(0.01, 1 + part * net));
  };
  const pair = spec.signal.on === 'pair';
  const sizes = real.map((t) => ({ market: t.market, dir: t.side === 'long' ? 1 : -1, len: t.closed - t.opened, at: t.opened - tape.start, part: t.part })); // each copy keeps the size its trade really had
  const mine = sizes.reduce((sum, t) => sum + one(t.market, t.dir, t.at, t.len, t.part), 0);
  // per market: random start days that keep the trades in the market from overlapping
  const groups = pair ? [sizes.filter((t) => t.dir > 0)] : [...new Set(sizes.map((t) => t.market))].map((m) => sizes.filter((t) => t.market === m));
  const scores = new Float64Array(runs);
  for (let r = 0; r < runs; r++) {
    let total = 0;
    for (const g of groups) {
      const first = Math.max(from, ...new Set(g.map((t) => tape.series[t.market].findIndex((v) => v > 0)))), used = g.reduce((n, t) => n + t.len, 0);
      const free = to - first - used;
      if (free < 0) continue;
      const gaps = g.map(() => roll()).sort((x, y) => x - y), order = g.map((t) => [roll(), t]).sort((x, y) => x[0] - y[0]).map((x) => x[1]);
      let at = first;
      order.forEach((t, k) => {
        const start = at + Math.floor(gaps[k] * free);
        total += one(t.market, t.dir, start, t.len, t.part);
        if (pair) { const other = spec.legs[1].market; total += one(other, -1, start, t.len, t.part); }
        at += t.len;
      });
    }
    scores[r] = total;
  }
  const better = scores.reduce((n, v) => n + (v >= mine - 1e-12), 0);
  scores.sort();
  return { p: Math.min(1, ((better + 1) / (runs + 1)) * (TILT[spec.signal.kind] ?? 1)), mine: (Math.exp(mine) - 1) * 100, typical: (Math.exp(scores[runs >> 1]) - 1) * 100, runs };
}

/** Every nearby setting on the same prices: the ground the idea stands on. Heights are Sharpe ratios after costs. */
export function ground(spec, tape, from, to) {
  const K = KINDS[spec.signal.kind], A = K.a.grid, B = K.b.grid, heights = new Array(A.length * B.length);
  A.forEach((a, x) => B.forEach((b, y) => {
    const s = { ...spec, signal: { ...spec.signal, a, b } };
    heights[y * A.length + x] = +run(s, tape, { from, to }).sharpe.toFixed(3);
  }));
  return heights;
}

const near = (grid, v) => { let k = 0; grid.forEach((g, i) => { if (Math.abs(g - v) < Math.abs(grid[k] - v)) k = i; }); return k; };
/** Settings within two steps of this one, and how many of them keep at least half its height above the water. */
export function neighbours(spec, heights, own, water) {
  const K = KINDS[spec.signal.kind], w = K.a.grid.length, h = K.b.grid.length, x = near(K.a.grid, spec.signal.a), y = near(K.b.grid, spec.signal.b);
  let of = 0, keep = 0;
  for (let j = Math.max(0, y - 2); j <= Math.min(h - 1, y + 2); j++) for (let i = Math.max(0, x - 2); i <= Math.min(w - 1, x + 2); i++) {
    of++;
    if (heights[j * w + i] - water >= (own - water) / 2 && heights[j * w + i] > water) keep++;
  }
  return { of, keep, x, y };
}

const f2 = (v) => (v < 0 ? '−' : '') + Math.abs(v).toFixed(2);
const whole = (v) => (v > 0 && v < 1 ? 'under 1' : String(Math.round(v)));

/** The search prices only. Free to repeat: nothing here looks at the held-back prices. */
export function trial(spec, tape, window) {
  const from = firstReady(spec, tape, window.from), to = window.split - 1;
  if (to - from < 200) return null;
  const sig = signals(spec, tape), r = run(spec, tape, { from, to, sig }), hold = holding(spec, tape, { from, to });
  return { ...r, from, to, hold, water: waterLine(hold) };
}

/**
 * The full exam. `looks` counts every version that has been checked on the held-back prices, this one included.
 * Returns plain numbers only, so it can be stored, fingerprinted and shown.
 */
export function exam(spec, tape, window, { looks = 1 } = {}) {
  const a = trial(spec, tape, window);
  if (!a) return { ok: false, why: 'There are too few recorded prices to test this' };
  const sig = signals(spec, tape), dear = { fee: COSTS.fee * 2, slip: COSTS.slip * 2, borrow: COSTS.borrow * 2 };
  const costly = run(spec, tape, { from: a.from, to: a.to, sig, costs: dear });
  const mid = a.from + ((a.to - a.from) >> 1), h1 = run(spec, tape, { from: a.from, to: mid, sig }), h2 = run(spec, tape, { from: mid + 1, to: a.to, sig });
  const heights = ground(spec, tape, a.from, a.to), near5 = neighbours(spec, heights, a.sharpe, a.water);
  const uf = window.split, ut = window.to, u = run(spec, tape, { from: uf, to: ut, sig }), uh = holding(spec, tape, { from: uf, to: ut }), uw = waterLine(uh);
  const luck = againstRandom(spec, tape, u, { from: uf, to: ut, runs: Math.min(20_000, Math.max(RANDOM_RUNS, looks * 40)) }), p = bestOf(luck.p, looks);
  const checks = [
    { id: 'trades', name: 'Enough trades to judge', pass: a.trades.length >= NEEDED.search && u.trades.length >= NEEDED.unseen, say: `${a.trades.length} on the older prices and ${u.trades.length} on the later ones` },
    { id: 'water', name: 'Above water where it was found', pass: a.sharpe > a.water, say: `Sharpe ${f2(a.sharpe)}, water line ${f2(a.water)}` },
    { id: 'halves', name: 'Made money in both halves', pass: h1.gain > 0 && h2.gain > 0, say: `${sign(h1.gain)} then ${sign(h2.gain)}` },
    { id: 'costs', name: 'Survives double costs', pass: costly.sharpe > a.water, say: `Sharpe ${f2(costly.sharpe)} when fees and slippage double` },
    { id: 'ground', name: 'Stands on wide ground', pass: near5.keep / near5.of >= 0.6 && a.sharpe > a.water, say: `${near5.keep} of ${near5.of} nearby settings hold up too` },
    { id: 'unseen', name: 'Above water on the later prices', pass: u.sharpe > uw, say: `Sharpe ${f2(u.sharpe)}, water line ${f2(uw)}` },
    { id: 'random', name: 'Beats random entries', pass: luck.runs > 0 && luck.p < 0.05, say: luck.runs ? `${whole(luck.p * 100)}% of ${luck.runs.toLocaleString('en-US')} random copies did as well` : 'Too few trades to compare' },
    { id: 'luck', name: 'Not just the best of many tries', pass: luck.runs > 0 && p < 0.05, say: `${whole(p * 100)}% chance of luck after ${looks.toLocaleString('en-US')} look${looks === 1 ? '' : 's'} at the later prices` },
  ];
  const failed = checks.filter((c) => !c.pass).length;
  return {
    ok: true, checks, failed,
    // a slow rule trades too rarely to prove much: unless it did worse than most random copies, say that instead of calling it bad
    verdict: failed === 0 ? 'stands' : u.sharpe > uw && failed <= 3 ? 'shaky' : !checks[0].pass && a.sharpe > a.water && !(luck.p > 0.5) ? 'thin' : failed <= 3 ? 'weak' : 'sinks',
    search: brief(a, a.hold, a.water, tape, a.from, a.to), unseen: brief(u, uh, uw, tape, uf, ut), costly: +costly.sharpe.toFixed(3),
    luck: { p: +luck.p.toFixed(4), adjusted: +p.toFixed(4), looks, typical: +luck.typical.toFixed(1), mine: +luck.mine.toFixed(1) },
    ground: { kind: spec.signal.kind, heights, water: +a.water.toFixed(3), own: +a.sharpe.toFixed(3) },
  };
}
const sign = (v) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}%`;
function brief(r, hold, water, tape, from, to) {
  const thin = (c) => { const n = 120, step = Math.max(1, (c.length - 1) / (n - 1)); return Array.from({ length: Math.min(n, c.length) }, (_, k) => Math.round(c[Math.min(c.length - 1, Math.round(k * step))])); };
  const wins = r.trades.filter((t) => t.gain > 0).length;
  return {
    from: tape.start + from, to: tape.start + to, gain: +r.gain.toFixed(1), sharpe: +r.sharpe.toFixed(3), fall: +r.fall.toFixed(1), trades: r.trades.length, wins, fees: Math.round(r.fees + r.borrow),
    holdGain: +hold.gain.toFixed(1), holdSharpe: +hold.sharpe.toFixed(3), holdFall: +hold.fall.toFixed(1), water: +water.toFixed(3), curve: thin(r.curve), holdCurve: thin(hold.curve),
  };
}

/** The same ground on the held-back prices. This shows the answers, so the desk counts every setting on it as a look. */
export function flood(spec, tape, window) {
  const from = window.split, to = window.to, hold = holding(spec, tape, { from, to });
  return { heights: ground(spec, tape, from, to), water: +waterLine(hold).toFixed(3), own: +run(spec, tape, { from, to }).sharpe.toFixed(3) };
}
