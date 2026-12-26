// One trading day, once. Past tests, practice and the live desk all call step(): only the prices, the wall
// and the broker they pass in differ, so what was tested is what runs.
// Decisions use daily closes up to and including today, and are filled at that close plus slippage and a fee.

export const COSTS = { fee: 0.0026, slip: 0.0005, borrow: 0.0003 }; // a side, a side, and a day for shorts
const YEAR = 365;

export const dayNumber = (iso) => Math.floor(Date.parse(iso + 'T00:00:00Z') / 864e5);
export const dayText = (n) => new Date(n * 864e5).toISOString().slice(0, 10);

/** Prices as a tape: one close per market per UTC day. Missing days are NaN, never filled in. */
export function makeTape({ from, markets, source = '', label = '' }) {
  const start = typeof from === 'number' ? from : dayNumber(from), series = {};
  let length = 0;
  for (const [id, values] of Object.entries(markets)) {
    series[id] = Float64Array.from(values, (v) => (typeof v === 'number' && v > 0 ? v : NaN));
    length = Math.max(length, series[id].length);
  }
  return { start, length, series, ids: Object.keys(series), source, label };
}

function rollingMax(s, days) { // highest of the previous `days` values, today not included
  const out = new Float64Array(s.length).fill(NaN), q = [];
  let head = 0, first = s.findIndex((v) => v === v);
  if (first < 0) return out;
  for (let i = first; i < s.length; i++) {
    while (q.length > head && q[head] < i - days) head++;
    if (i - first >= days) out[i] = s[q[head]];
    while (q.length > head && s[q.at(-1)] <= s[i]) q.pop();
    q.push(i);
  }
  return out;
}
function average(s, days) { // of the last `days` values, today included
  const out = new Float64Array(s.length).fill(NaN), first = s.findIndex((v) => v === v);
  if (first < 0) return out;
  let sum = 0;
  for (let i = first; i < s.length; i++) {
    sum += s[i];
    if (i - first >= days) sum -= s[i - days];
    if (i - first >= days - 1) out[i] = sum / days;
  }
  return out;
}

/** How wild the market is: yearly swing of the last 30 daily moves. */
export function swing(s, i, days = 30) {
  if (i < days) return NaN;
  let sum = 0, sq = 0;
  for (let k = i - days + 1; k <= i; k++) { const m = Math.log(s[k] / s[k - 1]); sum += m; sq += m * m; }
  return Math.sqrt(Math.max(0, (sq - (sum * sum) / days) / (days - 1))) * Math.sqrt(YEAR);
}

/** The series a leg's rule watches. For a short it is turned upside down, so one rule serves both sides. */
function watched(spec, tape, leg) {
  if (spec.signal.on === 'pair') {
    const [x, y] = spec.legs.map((l) => tape.series[l.market]);
    return x.map((v, i) => v / y[i]);
  }
  const s = tape.series[leg.market];
  return leg.side === 'short' ? s.map((v) => 1 / v) : s;
}

/** For each leg and day: is there a fresh reason to enter, a reason to leave, and would the bare rule be holding? */
export function signals(spec, tape) {
  const { kind, a, b, on } = spec.signal;
  const make = (leg) => {
    const s = watched(spec, tape, leg), n = s.length;
    const enter = new Uint8Array(n), leave = new Uint8Array(n), hold = new Uint8Array(n);
    let up, down;
    if (kind === 'breakout') {
      const high = rollingMax(s, a), low = rollingMax(s.map((v) => -v), b);
      up = (i) => s[i] > high[i];
      down = (i) => s[i] < -low[i];
    } else if (kind === 'trend') {
      const f = average(s, a), g = average(s, b);
      up = (i) => f[i] > g[i];
      down = (i) => f[i] < g[i];
    } else if (kind === 'momentum') {
      up = (i) => s[i] / s[i - a] - 1 > b / 100;
      down = (i) => s[i] <= s[i - a];
    } else {
      const m = average(s, a);
      up = (i) => s[i] <= m[i] * (1 - b / 100);
      down = (i) => s[i] >= m[i];
    }
    const base = spec.filter ? average(s, spec.filter) : null;
    let holding = 0;
    for (let i = 1; i < n; i++) {
      const allowed = !base || s[i] > base[i];
      // breakouts are events. The other rules are states, so only the day they become true counts
      enter[i] = up(i) && allowed && (kind === 'breakout' || !up(i - 1) || !(!base || s[i - 1] > base[i - 1])) ? 1 : 0;
      leave[i] = down(i) ? 1 : 0;
      if (holding && leave[i]) holding = 0;
      else if (!holding && enter[i]) holding = 1;
      hold[i] = holding;
    }
    return { enter, leave, hold };
  };
  if (on === 'pair') { const one = make(spec.legs[0]); return spec.legs.map(() => one); }
  return spec.legs.map(make);
}

export const newBook = (capital) => ({ capital, cash: capital, pos: {}, trades: [], fees: 0, borrow: 0, curve: [], peak: capital, joined: false, nextId: 1 });

// A short is backed only by the money put into it. When that is gone the position is closed, so it can never cost more.
const worth = (p, price) => (p.side === 'long' ? p.qty * price : Math.max(0, p.put - p.owed + p.qty * (p.entry - price)));
/** Cash plus what every open position would fetch at today's prices. */
export function equity(book, tape, i) {
  let total = book.cash;
  for (const p of Object.values(book.pos)) total += worth(p, tape.series[p.market][i]);
  return total;
}
export function deployed(book, tape, i) {
  let total = 0;
  for (const p of Object.values(book.pos)) total += p.qty * tape.series[p.market][i];
  return total;
}

function open(book, leg, amount, price, day, why, costs, total) {
  const long = leg.side === 'long', fill = price * (long ? 1 + costs.slip : 1 - costs.slip);
  const put = amount / (1 + costs.fee), fee = put * costs.fee, qty = put / fill;
  book.cash -= amount;
  book.fees += fee;
  book.pos[leg.market] = { market: leg.market, side: leg.side, qty, entry: fill, put, fee, owed: 0, day, best: price, worst: price, why, part: amount / total };
}
function close(book, market, price, day, why, tag, costs) {
  const p = book.pos[market], long = p.side === 'long', fill = price * (long ? 1 - costs.slip : 1 + costs.slip);
  const gross = long ? p.qty * fill : Math.max(0, p.put - p.owed + p.qty * (p.entry - fill)), fee = Math.min(gross, p.qty * fill * costs.fee);
  book.cash += gross - fee;
  book.fees += fee;
  delete book.pos[market];
  const sign = long ? 1 : -1;
  const trade = {
    id: book.nextId++, market, side: p.side, opened: p.day, closed: day, entry: p.entry, exit: fill, put: p.put + p.fee,
    gain: gross - fee - p.put - p.fee, pct: ((gross - fee) / (p.put + p.fee) - 1) * 100, fees: p.fee + fee, borrow: p.owed, part: p.part,
    best: sign * (p.best / p.entry - 1) * 100, worst: sign * (p.worst / p.entry - 1) * 100, whyIn: p.why, whyOut: why, tag,
  };
  book.trades.push(trade);
  return trade;
}

const GONE = 'The short lost all the money put into it';
/** A day of borrowing, charged to the short that caused it. */
function lend(book, p, price, costs) { if (p.side !== 'short') return; const c = Math.min(worth(p, price), p.qty * price * costs.borrow); p.owed += c; book.borrow += c; }
/** Is this still the move the book already left? Then it may not simply join it again. */
function sameMove(hold, left, i) { if (left === undefined) return false; for (let k = left; k <= i; k++) if (!hold[k]) return false; return true; }

/** Sell everything now. Used by the stop button, the limits and when a version is replaced. */
export function closeAll(book, tape, i, why, tag, costs = COSTS) {
  return Object.keys(book.pos).filter((m) => tape.series[m][i] > 0).map((m) => close(book, m, tape.series[m][i], tape.start + i, why, tag, costs));
}

/**
 * Trade one daily close. Returns the closed trades and the orders placed.
 * wall(leg, amount) may shrink an order or refuse it (0); it can never raise one.
 */
export function step(book, spec, sig, tape, i, { costs = COSTS, wall = null, weight = 1, join = false, resumed = false } = {}) {
  if (resumed) book.joined = false;
  const day = tape.start + i, closed = [], orders = [], pair = spec.signal.on === 'pair';
  const ready = (m) => tape.series[m][i] > 0;
  for (const p of Object.values(book.pos)) if (ready(p.market)) lend(book, p, tape.series[p.market][i], costs);
  const justClosed = new Set();
  const leaving = [];
  spec.legs.forEach((leg, k) => {
    const p = book.pos[leg.market];
    if (!p || !ready(leg.market)) return;
    const price = tape.series[leg.market][i], long = p.side === 'long', dir = long ? 1 : -1;
    p.best = long ? Math.max(p.best, price) : Math.min(p.best, price);
    p.worst = long ? Math.min(p.worst, price) : Math.max(p.worst, price);
    const against = dir * (price / p.entry - 1) * 100, back = dir * (price / p.best - 1) * 100;
    if (!long && worth(p, price) <= 0) leaving.push([leg.market, GONE, 'gone']);
    else if (spec.stop && against <= -spec.stop) leaving.push([leg.market, `Stop: ${Math.abs(against).toFixed(1)}% against the entry`, 'stop']);
    else if (sig[k].leave[i]) leaving.push([leg.market, 'The exit rule', 'rule']);
    else if (resumed && !sig[k].hold[i] && day - p.day > 1) leaving.push([leg.market, 'The move ended while the app was off', 'rule']);
    else if (spec.trail && back <= -spec.trail) leaving.push([leg.market, `Trailing stop: ${Math.abs(back).toFixed(1)}% back from its best`, 'trail']);
    else if (spec.maxDays && day - p.day >= spec.maxDays) leaving.push([leg.market, `Time limit of ${spec.maxDays} days`, 'time']);
  });
  if (pair && leaving.length) {
    for (const leg of spec.legs) if (book.pos[leg.market] && !leaving.some(([m]) => m === leg.market)) leaving.push([leg.market, 'The other leg closed', leaving[0][2]]);
  }
  for (const [m, why, tag] of leaving) {
    closed.push(close(book, m, tape.series[m][i], day, why, tag, costs));
    orders.push({ day, market: m, act: 'close', why });
    justClosed.add(m);
    (book.left ??= {})[m] = i;
  }

  const total = equity(book, tape, i), wanted = [];
  spec.legs.forEach((leg, k) => {
    if (book.pos[leg.market] || justClosed.has(leg.market) || !ready(leg.market)) return;
    const fresh = sig[k].enter[i], late = join && !book.joined && sig[k].hold[i] && !sameMove(sig[k].hold, book.left?.[leg.market], i);
    if (!fresh && !late) return;
    let scale = weight;
    if (spec.calm) { const v = swing(tape.series[leg.market], i); scale *= v > 0 ? Math.min(1, spec.calm / 100 / v) : 0; }
    wanted.push([leg, Math.min(total * leg.share * scale, book.cash), fresh ? 'The entry rule' : 'Joined a move that was already under way']);
  });
  book.joined = true;
  if (!pair || wanted.length === spec.legs.length) {
    let granted = 0; // two legs on one day share the same room
    const sized = wanted.map(([leg, amount, why]) => { const got = wall ? Math.min(amount, wall(leg, amount, granted)) : amount; granted += got; return [leg, got, why]; });
    const keep = pair ? Math.min(...sized.map(([, got], k) => (wanted[k][1] > 0 ? got / wanted[k][1] : 0))) : 1; // a pair shrinks together
    sized.forEach(([leg, got, why], k) => {
      const amount = Math.min(pair ? wanted[k][1] * keep : got, book.cash);
      if (!(amount >= 1)) return;
      open(book, leg, amount, tape.series[leg.market][i], day, why, costs, total);
      orders.push({ day, market: leg.market, act: leg.side === 'long' ? 'buy' : 'short', amount, why });
    });
  }
  const now = equity(book, tape, i);
  book.peak = Math.max(book.peak, now);
  book.curve.push(now);
  return { closed, orders, equity: now };
}

/** A day that passed while the app was off: the money is counted, but nothing could have been traded. */
export function idle(book, tape, i, costs = COSTS) {
  const closed = [];
  for (const p of Object.values(book.pos)) {
    const price = tape.series[p.market][i], long = p.side === 'long';
    if (!(price > 0)) continue;
    lend(book, p, price, costs);
    if (!long && worth(p, price) <= 0) { closed.push(close(book, p.market, price, tape.start + i, GONE, 'gone', costs)); continue; } // nobody has to be there for this
    p.best = long ? Math.max(p.best, price) : Math.min(p.best, price);
    p.worst = long ? Math.min(p.worst, price) : Math.max(p.worst, price);
  }
  const now = equity(book, tape, i);
  book.peak = Math.max(book.peak, now);
  book.curve.push(now);
  return closed;
}

/** Replay a stretch of the tape. `to` is included. */
export function run(spec, tape, { from, to, capital = 10_000, costs = COSTS, sig = null, finish = true }) {
  const s = sig ?? signals(spec, tape), book = newBook(capital);
  for (let i = from; i <= to; i++) step(book, spec, s, tape, i, { costs, join: true });
  const openDays = book.trades.reduce((n, t) => n + t.closed - t.opened, 0);
  if (finish) { closeAll(book, tape, to, 'The test ended', 'end', costs); book.curve[book.curve.length - 1] = book.cash; }
  return { ...measure(book.curve, capital), curve: book.curve, trades: book.trades, fees: book.fees, borrow: book.borrow, openDays };
}

/** Return, risk and Sharpe ratio of a daily curve that started from `capital`. */
export function measure(curve, capital) {
  let prev = capital, peak = capital, fall = 0, sum = 0, sq = 0;
  for (const v of curve) {
    const r = prev > 0 ? v / prev - 1 : 0; // nothing left is nothing gained or lost
    sum += r; sq += r * r; prev = v;
    peak = Math.max(peak, v); fall = Math.max(fall, 1 - v / peak);
  }
  const n = curve.length, mean = sum / n, sd = Math.sqrt(Math.max(0, (sq - n * mean * mean) / (n - 1)));
  return { gain: (prev / capital - 1) * 100, fall: fall * 100, sharpe: sd > 1e-9 ? (mean / sd) * Math.sqrt(YEAR) : 0, days: n };
}

/** Holding the same markets instead: bought once in equal parts, never sold. Markets join when they have prices. */
export function holding(spec, tape, { from, to, capital = 10_000, costs = COSTS }) {
  const ids = spec.legs.map((l) => l.market), part = capital / ids.length, qty = {}, curve = [];
  for (let i = from; i <= to; i++) {
    let total = 0;
    for (const m of ids) {
      const p = tape.series[m][i];
      if (!(p > 0)) { total += part; continue; }
      qty[m] ??= part / (1 + costs.fee) / (p * (1 + costs.slip));
      total += qty[m] * p;
    }
    curve.push(total);
  }
  return { ...measure(curve, capital), curve };
}

/** The exact close that would make each leg act tomorrow, and how far away it is. */
export function waiting(spec, tape, i, book) {
  const { kind, a, b, on } = spec.signal, out = [];
  if (on === 'pair') return out; // a pair acts on two prices at once, so no single level is honest
  for (const leg of spec.legs) {
    const s = watched(spec, tape, leg), price = tape.series[leg.market][i], held = book.pos[leg.market];
    if (!(price > 0)) continue;
    const back = (days, f) => { let v = f === 'sum' ? 0 : s[i]; for (let k = 0; k < days; k++) { const x = s[i - k]; v = f === 'sum' ? v + x : f === 'max' ? Math.max(v, x) : Math.min(v, x); } return v; };
    let level = NaN, note = '';
    if (kind === 'breakout') level = held ? back(b, 'min') : back(a, 'max');
    else if (kind === 'trend') {
      level = (back(b - 1, 'sum') / b - back(a - 1, 'sum') / a) / (1 / a - 1 / b);
      if (!held && back(a, 'sum') / a > back(b, 'sum') / b) { level = NaN; note = 'waits for a fresh cross'; }
    } else if (kind === 'momentum') {
      const ref = s[i + 1 - a];
      level = held ? ref : ref * (1 + b / 100);
      if (!held && s[i] / s[i - a] - 1 > b / 100) { level = NaN; note = 'waits for a fresh signal'; }
    } else {
      const sum = back(a - 1, 'sum');
      const cut = held ? 1 : 1 - b / 100;
      level = (sum * cut) / (a - cut);
      if (!held && s[i] <= (back(a, 'sum') / a) * cut) { level = NaN; note = 'waits for a fresh signal'; }
    }
    if (leg.side === 'short') level = 1 / level;
    let act = held ? 'leave' : 'enter';
    if (held) { // the nearest guard may come first
      const dir = held.side === 'long' ? 1 : -1, guards = [];
      if (spec.stop) guards.push(held.entry * (1 - (dir * spec.stop) / 100));
      if (spec.trail) guards.push(held.best * (1 - (dir * spec.trail) / 100));
      const falling = kind !== 'dip';
      for (const g of guards) {
        if (falling || !(level > 0)) level = !(level > 0) ? g : dir > 0 ? Math.max(level, g) : Math.min(level, g);
        else if (Math.abs(g / price - 1) < Math.abs(level / price - 1)) level = g;
      }
    }
    if (!(level > 0) && !note) note = held ? 'no close tomorrow would make it sell' : 'no close tomorrow would make it buy';
    out.push({ market: leg.market, side: leg.side, act, level: level > 0 && Number.isFinite(level) ? level : null, away: level > 0 ? (level / price - 1) * 100 : null, note, price });
  }
  return out;
}
