// What a strategy may be. Everything an agent, a person or a file proposes goes through check() first:
// unknown fields, unknown words and out-of-range numbers are refused, so text can never smuggle in an action.

import { fingerprint } from './hash.js';

export const KINDS = {
  breakout: {
    name: 'Breakout',
    a: { name: 'Days for a new high', min: 10, max: 120, grid: [10, 15, 20, 25, 30, 40, 50, 60, 70, 80, 90, 105, 120] },
    b: { name: 'Days for a new low', min: 5, max: 60, grid: [5, 8, 10, 12, 15, 20, 25, 30, 35, 40, 45, 52, 60] },
  },
  trend: {
    name: 'Trend',
    a: { name: 'Short average, days', min: 5, max: 60, grid: [5, 8, 10, 12, 15, 20, 25, 30, 35, 40, 45, 52, 60] },
    b: { name: 'Long average, days', min: 65, max: 250, grid: [65, 80, 95, 110, 125, 140, 155, 170, 185, 200, 215, 232, 250] },
  },
  momentum: {
    name: 'Momentum',
    a: { name: 'Look back, days', min: 10, max: 180, grid: [10, 15, 20, 30, 40, 50, 60, 75, 90, 110, 130, 155, 180] },
    b: { name: 'Gain needed, %', min: 0, max: 60, grid: [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60] },
  },
  dip: {
    name: 'Dip',
    a: { name: 'Days of the average', min: 10, max: 120, grid: [10, 15, 20, 25, 30, 40, 50, 60, 70, 80, 90, 105, 120] },
    b: { name: 'Percent below it', min: 4, max: 40, grid: [4, 6, 8, 10, 12, 15, 18, 21, 24, 28, 32, 36, 40] },
  },
};
export const EVENT_KINDS = ['rates', 'rules', 'network', 'news'];
const FILTERS = [0, 50, 100, 150, 200];
const WRONG = {
  fall: { min: 5, max: 60, unit: '%' }, // the strategy is this far under its best
  losses: { min: 2, max: 12, unit: '' }, // this many losing trades in a row
  lag: { min: 5, max: 80, unit: '%' }, // this far behind simply holding, since it started
};

export class Refused extends Error {}
const refuse = (why) => { throw new Refused(why); };

/** Text from outside: plain characters only, one line, cut to length. It is only ever shown, never obeyed. */
export function plain(value, max = 200) {
  if (typeof value !== 'string') return '';
  return value.normalize('NFKC').replace(/[\p{C}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function only(object, allowed, where) {
  if (!object || typeof object !== 'object' || Array.isArray(object)) refuse(`${where} is missing`);
  for (const key of Object.keys(object)) if (!allowed.includes(key)) refuse(`${where} has an unknown field: ${plain(key, 40)}`);
}
function number(value, min, max, where, whole = false) {
  if (typeof value !== 'number' || !Number.isFinite(value)) refuse(`${where} must be a number`);
  if (value < min || value > max) refuse(`${where} must be between ${min} and ${max}`);
  if (whole && !Number.isInteger(value)) refuse(`${where} must be a whole number`);
  return value;
}
const orZero = (value, min, max, where, whole) => (value === 0 || value === undefined || value === null ? 0 : number(value, min, max, where, whole));

/** Returns a clean copy of the rules, or throws Refused with a plain reason. */
const part = (v, m) => { if (typeof v !== 'number' || !(v >= 0.05 && v <= 1)) refuse(`The share of ${m} must be between 5% and 100%`); return v; };
export function check(spec, markets) {
  only(spec, ['legs', 'signal', 'filter', 'stop', 'trail', 'maxDays', 'calm', 'review', 'wrongIf'], 'The rules');
  if (!Array.isArray(spec.legs) || spec.legs.length < 1 || spec.legs.length > 4) refuse('A strategy needs 1 to 4 legs');
  const legs = spec.legs.map((leg, i) => {
    only(leg, ['market', 'side', 'share'], `Leg ${i + 1}`);
    if (!markets.includes(leg.market)) refuse(`Leg ${i + 1} names a market this desk has no prices for`);
    if (leg.side !== 'long' && leg.side !== 'short') refuse(`Leg ${i + 1} must be long or short`);
    return { market: leg.market, side: leg.side, share: part(leg.share, leg.market) };
  });
  if (new Set(legs.map((l) => l.market)).size !== legs.length) refuse('Each market can be used once');
  if (legs.reduce((s, l) => s + l.share, 0) > 1.0001) refuse('The legs add up to more than the whole account. Borrowed money is not allowed');

  only(spec.signal, ['on', 'kind', 'a', 'b'], 'The signal');
  const { on = 'each', kind, a, b } = spec.signal;
  if (!Object.hasOwn(KINDS, kind)) refuse('The signal must be breakout, trend, momentum or dip');
  if (on !== 'each' && on !== 'pair') refuse('The signal must watch each market or the pair');
  if (on === 'pair' && !(legs.length === 2 && legs[0].side === 'long' && legs[1].side === 'short')) refuse('A pair needs one long leg and then one short leg');
  const K = KINDS[kind];
  const signal = { on, kind, a: number(a, K.a.min, K.a.max, K.a.name, true), b: number(b, K.b.min, K.b.max, K.b.name, true) };

  const filter = spec.filter ?? 0;
  if (!FILTERS.includes(filter)) refuse('The long-average filter must be 0, 50, 100, 150 or 200 days');
  const stop = orZero(spec.stop, 2, 50, 'The stop');
  const trail = orZero(spec.trail, 3, 60, 'The trailing stop');
  if (legs.some((l) => l.side === 'short') && !stop) refuse('A strategy with a short leg needs a stop, because a short can lose more than was put in');
  const maxDays = orZero(spec.maxDays, 2, 400, 'The time limit', true);
  const calm = orZero(spec.calm, 10, 100, 'The calm target');

  const r = spec.review ?? {};
  only(r, ['every', 'move', 'events'], 'The review plan');
  if (r.events !== undefined && !Array.isArray(r.events)) refuse('The review events must be a list');
  const events = [...new Set(r.events ?? [])];
  if (!Array.isArray(r.events ?? []) || events.some((e) => !EVENT_KINDS.includes(e))) refuse('The review plan names an unknown kind of event');
  const review = { every: number(r.every ?? 30, 7, 180, 'The review interval', true), move: orZero(r.move, 3, 50, 'The price move that starts a review'), events: events.sort() };

  const wrongIf = (spec.wrongIf ?? []);
  if (!Array.isArray(wrongIf) || wrongIf.length > 3) refuse('At most three things can prove the idea wrong');
  const wrong = wrongIf.map((w) => {
    only(w, ['kind', 'at'], 'A wrong-if line');
    if (!Object.hasOwn(WRONG, w.kind)) refuse('A wrong-if line must be fall, losses or lag');
    return { kind: w.kind, at: number(w.at, WRONG[w.kind].min, WRONG[w.kind].max, 'A wrong-if line', w.kind === 'losses') };
  });
  if (new Set(wrong.map((w) => w.kind)).size !== wrong.length) refuse('Each wrong-if line can be used once');
  return { legs, signal, filter, stop, trail, maxDays, calm, review, wrongIf: wrong };
}

/** The fingerprint of an exact set of rules. An approval names this, and nothing else runs under it. */
export const versionId = (spec) => fingerprint(spec).slice(0, 16);

const list = (items, last = 'and') => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} ${last} ${items.at(-1)}`);
const pct = (v) => `${+(v * 100).toFixed(1)}%`;

/** The rules as sentences a person can check. */
export function describe(spec) {
  const { a, b, kind, on } = spec.signal;
  const pair = on === 'pair', long = spec.legs.filter((l) => l.side === 'long'), short = spec.legs.filter((l) => l.side === 'short');
  const what = pair ? `the price of ${spec.legs[0].market} measured in ${spec.legs[1].market}` : 'a market', its = pair ? 'the' : 'its', drop = Math.round((100 * b) / (100 + b));
  const enter = {
    breakout: `${what} closes above ${its} highest close of the last ${a} days`,
    trend: `the ${a}-day average of ${what} rises above ${its} ${b}-day average`,
    momentum: `${what} is up more than ${b}% over ${a} days`,
    dip: `${what} closes ${b}% or more below ${its} ${a}-day average`,
  }[kind];
  const leave = {
    breakout: `it closes below its lowest close of the last ${b} days`,
    trend: `the ${a}-day average falls back below the ${b}-day average`,
    momentum: `the ${a}-day change drops to zero or less`,
    dip: `it is back at its ${a}-day average`,
  }[kind];
  // a short follows the same rule upside down, so it gets its own sentences
  const enterShort = {
    breakout: `a market closes below its lowest close of the last ${a} days`,
    trend: `the ${a}-day average of a market falls below its ${b}-day average`,
    momentum: `a market is down more than ${drop}% over ${a} days`,
    dip: `a market jumps about ${Math.round((100 * b) / (100 - b))}% or more above its ${a}-day average`,
  }[kind];
  const leaveShort = {
    breakout: `it closes above its highest close of the last ${b} days`,
    trend: `the ${a}-day average rises back above the ${b}-day average`,
    momentum: `the ${a}-day change is back at zero or more`,
    dip: `it is back at its ${a}-day average`,
  }[kind];
  const lines = [];
  if (pair) lines.push(['Trade', `Buy ${spec.legs[0].market} with ${pct(spec.legs[0].share)} of the money and short ${spec.legs[1].market} with ${pct(spec.legs[1].share)}, both at once`]);
  else {
    lines.push(['Trade', list([
      ...(long.length ? [`buy ${list(long.map((l) => `${l.market} (${pct(l.share)})`))}`] : []),
      ...(short.length ? [`short ${list(short.map((l) => `${l.market} (${pct(l.share)})`))}`] : []),
    ]).replace(/^./, (c) => c.toUpperCase()) + (spec.legs.length > 1 ? ', each on its own signal' : '')]);
  }
  const say = (up, down) => (pair || !short.length ? `When ${up}` : !long.length ? `When ${down}` : `To buy, when ${up}. To short, when ${down}`);
  lines.push(['Get in', say(enter, enterShort)]);
  lines.push(['Get out', !pair && short.length && long.length ? `For what was bought, when ${leave}. For a short, when ${leaveShort}` : say(leave, leaveShort)]);
  if (spec.filter) lines.push(['Only if', !pair && !short.length ? `The price is above its ${spec.filter}-day average` : !pair && !long.length ? `The price is below its ${spec.filter}-day average` : `The price is on the right side of its ${spec.filter}-day average: above to buy, below to short`]);
  const guards = [];
  if (spec.stop) guards.push(`${spec.stop}% against the entry price`);
  if (spec.trail) guards.push(`${spec.trail}% back from its best close`);
  if (spec.maxDays) guards.push(`${spec.maxDays} days in the trade`);
  lines.push(['Stop', guards.length ? `At ${list(guards)}, checked at each daily close` : 'No stop. Only the exit rule gets it out']);
  lines.push(['Size', spec.calm ? `Smaller when the market swings more than ${spec.calm}% a year` : 'Always the full share']);
  const looks = [`every ${spec.review.every} days`];
  if (spec.review.move) looks.push(`after a ${spec.review.move}% move in a week`);
  if (spec.review.events.length) looks.push(`after ${list(spec.review.events.map((e) => ({ rates: 'a rate decision', rules: 'a new law or ruling', network: 'a network upgrade', news: 'a matching headline' }[e])), 'or')}`);
  lines.push(['Review', list(looks, 'or').replace(/^./, (c) => c.toUpperCase())]);
  if (spec.wrongIf.length) {
    lines.push(['Wrong if', list(spec.wrongIf.map((w) => ({
      fall: `it falls ${w.at}% from its best`, losses: `it loses ${w.at} times in a row`, lag: `it is ${w.at}% behind simply holding`,
    }[w.kind])), 'or').replace(/^./, (c) => c.toUpperCase())]);
  }
  return lines;
}

/** A short name made from the rules, for lists. */
export function nameOf(spec) {
  const m = spec.signal.on === 'pair' ? `${spec.legs[0].market} against ${spec.legs[1].market}` : list(spec.legs.map((l) => (l.side === 'short' ? 'short ' : '') + l.market));
  return `${KINDS[spec.signal.kind].name} ${spec.signal.a}/${spec.signal.b} on ${m}`;
}

/** What changed between two versions, as [what, before, after]. */
export function difference(before, after) {
  const A = new Map(describe(before)), B = new Map(describe(after)), out = [];
  for (const key of new Set([...A.keys(), ...B.keys()])) if (A.get(key) !== B.get(key)) out.push([key, A.get(key) ?? 'Not set', B.get(key) ?? 'Removed']);
  return out;
}
