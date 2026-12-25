// Stage one. Facts are worked out from prices and dated events up to today, each with an id.
// A thesis can only point at those ids, so every number shown beside an idea is the app's own, never the writer's.

import { swing, dayNumber } from './engine.js';
import { check, plain, versionId, KINDS, Refused, EVENT_KINDS } from './rules.js';

const r1 = (v) => +v.toFixed(1);
const way = (v, more = 'up', less = 'down') => `${v >= 0 ? more : less} ${Math.abs(v).toFixed(v > -10 && v < 10 ? 1 : 0)}%`;

/** What the prices say today. Nothing after day i is read. */
export function facts(tape, i) {
  const out = [];
  const add = (market, key, value, text) => out.push({ id: `${market}.${key}`, market, key, value: r1(value), text });
  for (const m of tape.ids) {
    const s = tape.series[m], price = s[i];
    if (!(price > 0) || !(s[i - 365] > 0)) continue;
    const back = (d) => (price / s[i - d] - 1) * 100;
    add(m, '30d', back(30), `${m} is ${way(back(30))} over 30 days`);
    add(m, '90d', back(90), `${m} is ${way(back(90))} over 90 days`);
    add(m, '365d', back(365), `${m} is ${way(back(365))} over a year`);
    let high = 0, sum = 0;
    for (let k = i - 364; k <= i; k++) high = Math.max(high, s[k]);
    for (let k = i - 199; k <= i; k++) sum += s[k];
    add(m, 'high', (price / high - 1) * 100, price >= high ? `${m} is at its highest close in a year` : `${m} is ${Math.abs((price / high - 1) * 100).toFixed(0)}% under its highest close in a year`);
    add(m, 'avg200', (price / (sum / 200) - 1) * 100, `${m} is ${way((price / (sum / 200) - 1) * 100, 'above its 200-day average by', 'below its 200-day average by')}`);
    const now = swing(s, i) * 100, usual = swing(s, i, 365) * 100;
    add(m, 'swing', now, `${m} is swinging at ${now.toFixed(0)}% a year, against ${usual.toFixed(0)}% over the past year`);
    add(m, 'calm', (now / usual) * 100, `${m} is ${now < usual ? 'calmer' : 'wilder'} than its own year`);
  }
  return out;
}

/** Events that were public before today. The tape has days without hours, so an event counts from the next day. */
export const eventsUpTo = (events, today, days = 60) => events.filter((e) => e.n < today && e.n >= today - days);

/** Only plain https links survive, without a name or password in them. */
export function safeUrl(value) {
  try { const u = new URL(value); return u.protocol === 'https:' && !u.username && !u.password ? u.href.slice(0, 400) : ''; } catch { return ''; }
}

/** Clean events from any source. The text is kept as text; only the kind, the day and the markets can start anything. */
export function cleanEvents(list, markets) {
  const out = [];
  for (const e of Array.isArray(list) ? list : []) {
    const day = typeof e?.day === 'string' && /^\d{4}-\d\d-\d\d$/.test(e.day) ? dayNumber(e.day) : NaN, title = plain(e?.title, 160);
    if (!Number.isFinite(day) || !title || !EVENT_KINDS.includes(e.kind)) continue;
    out.push({ id: `event.${plain(e.id, 60).replace(/[^\w-]/g, '') || out.length}`, n: day, kind: e.kind, markets: (Array.isArray(e.markets) ? e.markets : []).filter((m) => markets.includes(m)), title, source: plain(e.source, 60), url: safeUrl(e.url) });
  }
  return out.sort((a, b) => a.n - b.n);
}

/** Check a proposal from anyone: a person, the built-in researcher, an AI or a file. Returns a clean copy or throws. */
export function checkProposal(raw, { markets, known }) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Refused('That is not a proposal');
  for (const key of Object.keys(raw)) if (!['title', 'claim', 'for', 'against', 'notes', 'web', 'rules'].includes(key)) throw new Refused(`A proposal cannot contain "${plain(key, 40)}"`);
  const title = plain(raw.title, 80), claim = plain(raw.claim, 600);
  if (title.length < 3 || claim.length < 10) throw new Refused('A proposal needs a title and a claim');
  const cites = (list) => [...new Set((Array.isArray(list) ? list : []).filter((c) => typeof c === 'string'))].slice(0, 5);
  const pro = cites(raw.for), con = cites(raw.against), real = (id) => known.has(id);
  return {
    title, claim, for: pro.filter(real), against: con.filter(real), dropped: [...pro, ...con].filter((c) => !real(c)).length,
    web: (Array.isArray(raw.web) ? raw.web : []).map((w) => ({ title: plain(w?.title, 120), url: safeUrl(w?.url) })).filter((w) => w.title && w.url).slice(0, 5),
    notes: (Array.isArray(raw.notes) ? raw.notes : []).map((n) => plain(n, 240)).filter(Boolean).slice(0, 4), rules: check(raw.rules, markets),
  };
}

const wrongIf = [{ kind: 'fall', at: 20 }, { kind: 'losses', at: 5 }];
const plan = (events = ['rates', 'rules', 'news']) => ({ every: 30, move: 15, events });

/** The built-in researcher: no AI, no key. It reads the facts and writes a handful of different ideas. */
export function houseIdeas(all, { markets, lessons = {}, seen = new Set() }) {
  const by = Object.fromEntries(all.map((f) => [f.id, f])), v = (m, k) => by[`${m}.${k}`]?.value, live = markets.filter((m) => by[`${m}.90d`]);
  if (!live.length) return [];
  const ranked = [...live].sort((a, b) => v(b, '90d') - v(a, '90d')), [first, second] = ranked, last = ranked.at(-1), ideas = [];
  const slow = lessons.whipsaw >= 2 ? 1.4 : 1, notes = [];
  if (slow > 1) notes.push('Lesson used: earlier trades flipped too soon, so the exits wait longer.');
  const trail = lessons.gaveback >= 2 ? 25 : 0;
  if (trail) notes.push('Lesson used: earlier trades gave gains back, so this one has a trailing stop.');
  const add = (title, claim, pro, con, rules) => { try { ideas.push({ title, claim, for: pro, against: con, notes, rules: check(rules, markets) }); } catch { /* not legal on this desk */ } };
  const strong = ranked.filter((m) => v(m, 'avg200') > 0).slice(0, 2);
  if (strong.length) {
    add(`Follow the strength in ${strong.join(' and ')}`, `${strong.join(' and ')} ${strong.length > 1 ? 'have' : 'has'} been the strongest here for three months. If the move goes on, new highs should keep coming; if it ends, the exit rule should notice within weeks.`,
      [...strong.map((m) => `${m}.90d`), `${strong[0]}.avg200`], [`${strong[0]}.high`, `${strong[0]}.swing`],
      { legs: strong.map((market) => ({ market, side: 'long', share: strong.length > 1 ? 0.5 : 1 })), signal: { on: 'each', kind: 'breakout', a: 50, b: Math.round(20 * slow) }, calm: 40, trail, review: plan(), wrongIf });
  }
  const quiet = [...live].sort((a, b) => v(a, 'calm') - v(b, 'calm'))[0];
  if (quiet && v(quiet, 'calm') < 100) {
    add(`Wait for ${quiet} to wake up`, `${quiet} is moving less than usual. Quiet spells often end in a larger move, but nobody knows which way, so this buys only if it breaks upwards.`,
      [`${quiet}.calm`, `${quiet}.swing`], [`${quiet}.30d`, `${quiet}.high`],
      { legs: [{ market: quiet, side: 'long', share: 1 }], signal: { on: 'each', kind: 'breakout', a: 30, b: Math.round(15 * slow) }, stop: 12, trail, review: plan(), wrongIf });
  }
  if (first && last && first !== last && v(first, '90d') - v(last, '90d') > 15) {
    add(`${first} ahead of ${last}`, `${first} has been beating ${last}. Buying one and shorting the other earns if the gap keeps growing, whichever way the whole market goes.`,
      [`${first}.90d`, `${last}.90d`], [`${last}.swing`, `${first}.high`],
      { legs: [{ market: first, side: 'long', share: 0.5 }, { market: last, side: 'short', share: 0.5 }], signal: { on: 'pair', kind: 'trend', a: Math.round(20 * slow), b: 95 }, stop: 20, review: plan(), wrongIf });
  }
  const beaten = live.filter((m) => v(m, 'high') < -25).sort((a, b) => v(a, '30d') - v(b, '30d'))[0];
  if (beaten) {
    add(`A bounce in ${beaten}`, `${beaten} is far below its high. Sharp falls are often followed by a partial recovery, so this buys deep dips and leaves when the price is back at its average.`,
      [`${beaten}.high`, `${beaten}.30d`], [`${beaten}.avg200`, `${beaten}.90d`],
      { legs: [{ market: beaten, side: 'long', share: 1 }], signal: { on: 'each', kind: 'dip', a: 30, b: 15 }, stop: 20, maxDays: 45, review: plan(), wrongIf });
  }
  const known = ['BTC', 'ETH'].filter((m) => live.includes(m));
  if (known.length === 2) {
    add('The textbook rule on BTC and ETH', 'Buy when a market makes a new high and leave when it makes a new low. Traders have used this since the 1970s because it cuts losses early. It is well known, so others are doing the same.',
      ['BTC.365d', 'ETH.365d'], ['BTC.swing', 'ETH.high'],
      { legs: known.map((market) => ({ market, side: 'long', share: 0.5 })), signal: { on: 'each', kind: 'breakout', a: 55, b: 20 }, calm: 40, review: plan(), wrongIf });
  }
  if (second) {
    add(`Ride the long trend in ${first} and ${second}`, `A slow average crossing changes its mind rarely, so it pays few fees. It gives up the start and the end of every move to be in the middle of the long ones.`,
      [`${first}.365d`, `${second}.365d`], [`${second}.90d`, `${first}.swing`],
      { legs: [{ market: first, side: 'long', share: 0.5 }, { market: second, side: 'long', share: 0.5 }], signal: { on: 'each', kind: 'trend', a: Math.round(20 * slow), b: 110 }, calm: 40, review: plan(), wrongIf });
  }
  return ideas.filter((x) => !seen.has(versionId(x.rules)));
}

const NAMES = { BTC: /\b(btc|bitcoins?)\b/i, ETH: /\b(eth|ethers?|ethereum)\b/i, XRP: /\b(xrp|ripple(?!\s+effect))\b/i, LTC: /\b(ltc|litecoins?)\b/i, LINK: /\bLINK\b|\b[Cc]hainlink\b/, GOLD: /\b(gold|xau|xauusd|paxg|emas)\b/i, SOL: /\b(sol|solana)\b/i, DOGE: /\b(doge|dogecoin)\b/i };
const UP = /^(up|uptrend|hold|holding|upwards?|rises?|rising|rally|rallies|higher|climbs?|climbing|grows?|growing|increases?|moons?|mooning|pumps?|pumping|buy|buying|bull|bullish|long|gains?|gaining|strong|stronger|soars?|surges?|jumps?|recovers?|good|naik|kuat|beli|tembus|meningkat)$/i;
const DOWN = /^(down|downtrend|downwards?|falls?|falling|drops?|dropping|crash|crashes|crashing|lower|collapses?|collapsing|dumps?|dumping|declines?|declining|loses?|losing|sinks?|sinking|plunges?|tanks?|short|shorting|sell|selling|bear|bearish|weak|weaker|zero|overvalued|bubble|worthless|bad|jatuh|turun|jual|lemah|merosot)$/i;
const NOT = /^(not|no|never|won'?t|wont|doesn'?t|doesnt|don'?t|dont|isn'?t|isnt|can'?t|cant|cannot|unlikely|without|stops?|tidak|tak|takkan|bukan)$/i;
const DIP = /\b(dips?|bounces?|oversold|buy low|pull\s?backs?|rebounds?|cheap|murah)\b/i;
const KIND = {
  breakout: /break\s?-?s?\s?out|new high|new low|all.time (high|low)|breaks? (above|below|up|down|higher|lower)|wak(e|es|ing) up|tembus|paras baharu/i,
  momentum: /momentum|rall(y|ies)|running|pump/i,
  trend: /trend|average|crossover|golden cross|purata/i,
};

/**
 * Turn a typed idea into rules without any AI, by matching words. It says what it understood and what it could not use,
 * and when it cannot tell up from down it asks (`ask: true`) rather than guess. `way` is the person's answer: 'up' or 'down'.
 */
export function readIdea(text, markets, way = null) {
  const t = plain(text, 400), found = Object.entries(NAMES).map(([m, re]) => [m, t.search(re)]).filter(([, at]) => at >= 0).sort((a, b) => a[1] - b[1]).map(([m]) => m);
  const legsIn = found.filter((m) => markets.includes(m)).slice(0, 4), missing = found.filter((m) => !markets.includes(m));
  if (!legsIn.length) return { ok: false, why: missing.length ? `There are no prices for ${missing.join(' or ')} here. Try ${markets.join(', ')}.` : `Name at least one market: ${markets.join(', ')}.` };
  const pair = legsIn.length === 2 && /\b(beats?|against|versus|vs\.?|over|outperforms?|ahead of|kalahkan)\b/i.test(t);

  // each word of direction, turned round by a "not" up to three words before it
  const words = t.replace(/[’`]/g, "'").split(/[^\p{L}\p{N}'%.-]+/u).filter(Boolean); let ups = 0, downs = 0, breaks = 0, buys = false, turned = false;
  words.forEach((w, k) => {
    const up = UP.test(w), down = DOWN.test(w), out = /^(break-?outs?|breaks?|breaking)$/i.test(w); if (!up && !down && !out) return;
    const flip = words.slice(Math.max(0, k - 3), k).some((x) => NOT.test(x)); turned ||= flip;
    if (out) { breaks += flip ? -1 : 1; return; } // a break-out says which way only when nothing else does
    if (/^(buy|buying|beli)$/i.test(w) && !flip) buys = true;
    if (up !== flip) ups++; else downs++;
  });
  if (!ups && !downs && breaks) { if (breaks > 0) ups++; else downs++; }
  const fallThenBuy = !turned && buys && downs > 0 && !/\bsell/i.test(t.slice(0, t.search(/\b(buy|beli)/i) + 1)) && /\b(after|when|if|once|then|bila|apabila|jika|kalau|selepas|the (dip|crash|fall|drop))\b/i.test(t), dippy = !pair && (fallThenBuy || (DIP.test(t) && !turned));
  const buySell = buys && /\bsell/i.test(t); // "buy at x, sell at y" is one long trade
  let side = way ?? (dippy || pair ? 'up' : buySell ? 'up' : ups && !downs ? 'up' : downs && !ups ? 'down' : null);
  if (!side) return { ok: false, ask: true, why: `Do you expect ${legsIn.join(' and ')} to go up or down?` };

  const down = side === 'down', kind = pair ? 'trend' : dippy && !down ? 'dip' : Object.keys(KIND).find((k) => KIND[k].test(t)) ?? (down ? 'breakout' : 'trend');
  const base = { breakout: [50, 20], trend: [20, 110], momentum: [60, 10], dip: [30, 15] }[kind], K = KINDS[kind];
  const unit = '\\s*-?\\s*(?:days?|hari)\\b', keep = t.match(new RegExp(`\\b(?:hold|holding|for|within|simpan)\\s+(?:it\\s+)?(?:for\\s+)?(\\d{1,3})${unit}`, 'i')), days = Number((keep ? t.replace(keep[0], '') : t).match(new RegExp(`(\\d{1,3})${unit}`, 'i'))?.[1]);
  const a = days >= K.a.min && days <= K.a.max ? days : base[0];
  const stopAt = t.match(/(\d{1,2}(?:\.\d)?)\s*%\s*(?:trailing\s*)?stop|stop(?:[\s-]*loss)?\s*(?:at|of|:)?\s*(\d{1,2}(?:\.\d)?)\s*%/i), stop = Number(stopAt?.[1] ?? stopAt?.[2]), deep = Number(t.replace(stopAt?.[0] ?? '', '').match(/(\d{1,2})\s*%/)?.[1]);
  const share = Math.floor(100 / legsIn.length) / 100, legs = legsIn.map((market, i) => ({ market, side: pair ? (i ? 'short' : 'long') : down ? 'short' : 'long', share })), short = legs.some((l) => l.side === 'short');
  const b = kind === 'dip' && deep >= K.b.min && deep <= K.b.max ? deep : base[1], safe = stop >= 2 && stop <= 50 ? stop : short ? 15 : kind === 'dip' ? 20 : 0;
  const most = Number(keep?.[1]) >= 2 ? Number(keep[1]) : kind === 'dip' ? 45 : 0;

  const how = { breakout: down ? 'new lows' : 'new highs', trend: 'two averages crossing', momentum: down ? 'a strong recent fall' : 'a strong recent gain', dip: 'a sharp fall and a bounce' }[kind];
  const cannot = [
    ...(t.match(/\$\s?\d[\d,.]*\s?k?\b|\b\d+(?:\.\d+)?\s?k\b|\b\d{4,}\b/gi) ?? []).filter((x) => !/^20[12]\d$/.test(x)), ...(t.match(/\b(?:mon|tues|wednes|thurs|fri|satur|sun)days?\b|\bweekends?\b|\b(?:next|this) (?:week|month|year)\b/gi) ?? []),
    ...(missing.map((m) => `${m}, because there are no prices for it`)), ...(!pair && legsIn.length > 1 && /\b(when|if|after)\b/i.test(t) && !dippy ? ['one market waiting for another'] : []),
  ];
  const understood = [
    pair ? `Betting that ${legsIn[0]} does better than ${legsIn[1]}` : `Betting that ${legsIn.join(' and ')} ${legsIn.length > 1 ? 'go' : 'goes'} ${down ? 'down' : 'up'}`, `The signal is ${how}`,
    ...(a === days ? [`${days} days, as you wrote`] : []), ...(safe === stop ? [`A ${stop}% stop, as you wrote`] : []), ...(b === deep && kind === 'dip' ? [`A ${deep}% fall, as you wrote`] : []), ...(keep && most === Number(keep[1]) ? [`Out after ${most} days at the latest`] : []),
  ];
  return {
    ok: true, understood, cannot,
    proposal: {
      title: t.length > 60 ? t.slice(0, 57).replace(/\s\S*$/, '') + '…' : way ? `${t}, ${way}` : t, claim: t.length >= 10 ? t : `The idea: ${t}`, for: [], against: [],
      notes: [`Read as: ${understood.join('. ')}.`, ...(cannot.length ? [`Not used: ${cannot.join(', ')}. The rules cannot express that.`] : [])],
      rules: check({ legs, signal: { on: pair ? 'pair' : 'each', kind, a, b }, stop: safe, calm: kind === 'dip' ? 0 : 40, maxDays: most, review: plan(), wrongIf }, markets),
    },
  };
}
