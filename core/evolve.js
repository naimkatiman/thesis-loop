// New versions of an idea. Everything here only suggests: nothing in this file can start, stop or replace anything.

import { KINDS, check, versionId } from './rules.js';
import { trial, dice } from './exam.js';
import { run, measure } from './engine.js';

const clampTo = (v, k) => Math.max(k.min, Math.min(k.max, Math.round(v)));

/** Every version that differs from this one in exactly one way. */
export function changes(spec, markets) {
  const K = KINDS[spec.signal.kind], out = [], add = (why, patch) => {
    try { const s = check({ ...spec, ...patch }, markets); if (versionId(s) !== versionId(spec)) out.push({ why, spec: s }); } catch { /* not a legal version */ }
  };
  for (const f of [0.75, 1.3]) {
    const a = clampTo(spec.signal.a * f, K.a), b = clampTo(spec.signal.b * f || (f > 1 ? 5 : 0), K.b);
    add(`${K.a.name}: ${a} instead of ${spec.signal.a}`, { signal: { ...spec.signal, a } });
    add(`${K.b.name}: ${b} instead of ${spec.signal.b}`, { signal: { ...spec.signal, b } });
  }
  add('Only with the 200-day average on its side', { filter: 200 });
  if (spec.filter) add('Without the long-average filter', { filter: 0 });
  for (const stop of [8, 15, 25]) add(`A ${stop}% stop`, { stop });
  for (const trail of [15, 25, 35]) add(`A ${trail}% trailing stop`, { trail });
  if (spec.trail) add('Without the trailing stop', { trail: 0 });
  if (!spec.calm) add('Smaller positions in wild markets', { calm: 40 }); else add('Full size at all times', { calm: 0 });
  add('A time limit of 60 days', { maxDays: 60 });
  return out;
}

/**
 * Look for one change that helps: it must beat the present version on the search prices by a clear margin without falling further.
 * The later prices choose nothing here. How the winner would have done since the start is worked out afterwards, for the person to read.
 */
export function improve(spec, tape, window, { since = null, today, margin = 0.12 } = {}) {
  const base = trial(spec, tape, window);
  if (!base) return { tried: 0, best: null };
  const recent = (s) => (since !== null && today - since >= 20 ? run(s, tape, { from: since, to: today }).gain : 0);
  const found = [];
  const all = changes(spec, tape.ids);
  for (const c of all) {
    const t = trial(c.spec, tape, window);
    if (!t || t.trades.length < 12) continue;
    if (t.sharpe - base.sharpe >= margin && t.fall <= base.fall * 1.1) found.push({ ...c, before: +base.sharpe.toFixed(2), after: +t.sharpe.toFixed(2), fallBefore: +base.fall.toFixed(1), fallAfter: +t.fall.toFixed(1) });
  }
  found.sort((x, y) => y.after - x.after);
  const best = found[0] ? { ...found[0], recentBefore: +recent(spec).toFixed(1), recentAfter: +recent(found[0].spec).toFixed(1) } : null;
  return { tried: all.length, best };
}

/** One random idea from the same grammar the agents use. */
export function randomIdea(roll, markets) {
  const pick = (list) => list[Math.floor(roll() * list.length)];
  const kind = pick(Object.keys(KINDS)), K = KINDS[kind], shuffled = [...markets].sort(() => roll() - 0.5);
  const pair = roll() < 0.15 && markets.length > 1, n = pair ? 2 : Math.min(markets.length, 1 + Math.floor(roll() * 3));
  const legs = shuffled.slice(0, n).map((market, i) => ({ market, side: pair && i === 1 ? 'short' : !pair && roll() < 0.12 ? 'short' : 'long', share: Math.floor(100 / n) / 100 }));
  const short = legs.some((l) => l.side === 'short');
  return check({
    legs, signal: { on: pair ? 'pair' : 'each', kind, a: pick(K.a.grid), b: pick(K.b.grid) },
    filter: pick([0, 0, 100, 200]), stop: short ? pick([10, 15, 20]) : pick([0, 0, 10, 20]), trail: pick([0, 0, 20, 30]), maxDays: pick([0, 0, 0, 60]), calm: pick([0, 40]),
    review: { every: 30, move: 15, events: [] }, wrongIf: [{ kind: 'fall', at: 25 }],
  }, markets);
}

/** Try `count` random ideas on the search prices. Keeps the ones well above water in both halves, after costs. */
export function hunt(tape, window, { seed, count = 20 }) {
  const roll = dice(seed), kept = [];
  for (let n = 0; n < count; n++) {
    const spec = randomIdea(roll, tape.ids), t = trial(spec, tape, window);
    if (!t || t.trades.length < 20 || t.sharpe < 1 || t.sharpe - t.water < 0.25) continue;
    const half = t.curve.length >> 1;
    if (t.curve[half] <= 10_000 || t.curve.at(-1) <= t.curve[half]) continue;
    kept.push({ spec, sharpe: +t.sharpe.toFixed(2), water: +t.water.toFixed(2), trades: t.trades.length });
  }
  return { tried: count, kept };
}

/** Ways to share risk between running strategies. Weights only ever shrink a position, so no limit you set is raised. */
export function shares(items, tape, window) {
  const curves = items.map(({ spec }) => { const r = trial(spec, tape, window); return r && { from: r.from, r: r.curve.map((v, i) => { const was = i ? r.curve[i - 1] : 10_000; return was > 0 ? v / was - 1 : 0; }) }; });
  if (curves.some((c) => !c)) return null;
  const from = Math.max(...curves.map((c) => c.from)), daily = curves.map((c) => c.r.slice(from - c.from)), n = daily[0].length;
  const swing = daily.map((d) => { const m = d.reduce((s, v) => s + v, 0) / n; return Math.sqrt(d.reduce((s, v) => s + (v - m) ** 2, 0) / n); });
  const low = Math.min(...swing);
  const plans = [
    { name: 'Everyone at full size', weights: items.map(() => 1) },
    { name: 'Calmer strategies get more', weights: swing.map((s) => !(s > 0) ? 1 : Math.max(0.25, Math.round((low / s) * 20) / 20)) },
    { name: 'Halve whoever is far below its best', weights: items.map((x) => (x.fall >= x.limit / 2 ? 0.5 : 1)) },
  ].map((p) => {
    const curve = [];
    let v = 10_000;
    for (let i = 0; i < n; i++) { v *= 1 + daily.reduce((s, d, k) => s + d[i] * p.weights[k], 0) / items.length; curve.push(v); }
    const m = measure(curve, 10_000);
    return { ...p, sharpe: +m.sharpe.toFixed(2), fall: +m.fall.toFixed(1), gain: +m.gain.toFixed(1) };
  });
  return plans;
}
