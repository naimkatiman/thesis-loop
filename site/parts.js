// Small building blocks. Text always goes in as text, never as markup, because some of it comes from strangers.

export function h(tag, props, ...kids) {
  const [name, ...classes] = tag.split('.'), e = document.createElement(name || 'div');
  if (classes.length) e.className = classes.join(' ');
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'style') for (const [p, x] of Object.entries(v)) e.style.setProperty(p, x);
    else if (k in e && !['list', 'form', 'role'].includes(k) && typeof v !== 'string') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  add(e, kids);
  return e;
}
function add(e, kids) { for (const k of kids.flat(9)) if (k !== null && k !== undefined && k !== false && k !== '') e.append(k instanceof Node ? k : String(k)); }
const NS = 'http://www.w3.org/2000/svg';
export function svg(tag, props, ...kids) { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(props ?? {})) if (v !== undefined && v !== null) e.setAttribute(k, v); add(e, kids); return e; }

// ---- numbers and dates ----
export const pct = (v, d = Math.abs(v) < 10 ? 1 : 0) => (v === null || v === undefined || !Number.isFinite(v) ? '–' : `${Number(v.toFixed(d)) > 0 ? '+' : Number(v.toFixed(d)) < 0 ? '−' : ''}${Math.abs(v).toFixed(d)}%`);
export const usd = (v, d = 0) => (Number.isFinite(v) ? `${v < 0 ? '−' : ''}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}` : '–');
export const price = (v) => (v > 0 ? `$${v >= 1000 ? Math.round(v).toLocaleString('en-US') : v >= 1 ? v.toFixed(2) : v.toFixed(4)}` : '–');
export const two = (v) => (v < 0 ? '−' : '') + Math.abs(v).toFixed(2);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const date = (n, year = true) => { const d = new Date(n * 864e5); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${year ? ` ${d.getUTCFullYear()}` : ''}`; };
export const many = (n, one, more = one + 's') => `${n.toLocaleString('en-US')} ${n === 1 ? one : more}`;
export const low = (s) => (/^[A-Z]{2,}/.test(s) ? s : s.replace(/^./, (c) => c.toLowerCase()));

export const btn = (label, onclick, kind = '', props = {}) => h(`button.btn${kind ? '.' + kind : ''}`, { type: 'button', onclick, ...props }, label);
export const mark = (pass) => svg('svg', { viewBox: '0 0 16 16', class: `mark ${pass ? 'yes' : 'no'}`, 'aria-hidden': 'true' }, svg('path', { d: pass ? 'M3 8.5l3.2 3.3L13 4.6' : 'M4 4l8 8M12 4l-8 8' }));
export const fold = (title, ...kids) => h('details', { 'data-keep': title }, h('summary', {}, title), h('div', {}, ...kids));
export function out(url, text) { return typeof url === 'string' && url.startsWith('https://') ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, text) : text; }

/**
 * Two lines on one scale: yours and holding. The names sit in a key above; pointing at the chart reads both values.
 */
export function chart({ yours, other = null, from, to, format = usd, name = 'This version', otherName = 'Holding', tall = false }) {
  const all = [...yours, ...(other ?? [])].filter(Number.isFinite), lo = Math.min(...all), hi = Math.max(...all), pad = (hi - lo) * 0.06 || 1, W = 600, H = tall ? 220 : 150;
  const y = (v) => H - ((v - lo + pad) / (hi - lo + 2 * pad)) * H, x = (k, n) => (n < 2 ? 0 : (k / (n - 1)) * W);
  const path = (s) => s.map((v, k) => `${k ? 'L' : 'M'}${x(k, s.length).toFixed(1)} ${y(v).toFixed(1)}`).join('');
  const cross = h('i.cross', { hidden: true }), tip = h('span.chart-tip', { hidden: true }), start = yours[0];
  const plot = h('div.plot', {}, svg('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', style: `height:${H}px`, 'aria-hidden': 'true' },
    svg('line', { x1: 0, x2: W, y1: y(start), y2: y(start), class: 'zero' }), other && svg('path', { d: path(other), class: 'other' }), svg('path', { d: path(yours), class: 'yours' })), cross, tip);
  const read = (k) => { const f = yours.length < 2 ? 0 : k / (yours.length - 1), day = Math.round(from + f * (to - from)); tip.replaceChildren(h('b', {}, format(yours[k])), ` ${name}`, ...(other ? [h('br'), h('b', {}, format(other[Math.min(other.length - 1, Math.round(f * (other.length - 1)))])), ` ${otherName}`] : []), h('br'), date(day)); };
  plot.addEventListener('pointermove', (e) => { const r = plot.getBoundingClientRect(), f = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); cross.hidden = tip.hidden = false; cross.style.left = `${f * 100}%`; tip.style.left = `${f * 100}%`; tip.classList.toggle('left', f > 0.55); read(Math.round(f * (yours.length - 1))); });
  plot.addEventListener('pointerleave', () => { cross.hidden = tip.hidden = true; });
  const end = `${name} went from ${format(start)} to ${format(yours.at(-1))}${other ? `, ${otherName.toLowerCase()} to ${format(other.at(-1))}` : ''}.`;
  return h('figure.chart', { role: 'img', 'aria-label': end },
    h('figcaption', {}, h('span.key.k1', {}, name, ' ', h('b', {}, format(yours.at(-1)))), other && h('span.key.k2', {}, otherName, ' ', h('b', {}, format(other.at(-1))))),
    plot, h('div.ends', {}, h('span', {}, date(from)), h('span', {}, date(to))));
}
export function spark(values) {
  const v = values.filter((x) => x > 0), lo = Math.min(...v), hi = Math.max(...v);
  return svg('svg', { viewBox: '0 0 100 28', preserveAspectRatio: 'none', class: 'spark', 'aria-hidden': 'true' }, svg('path', { d: v.map((x, k) => `${k ? 'L' : 'M'}${((k / (v.length - 1)) * 100).toFixed(1)} ${(26 - ((x - lo) / (hi - lo || 1)) * 24).toFixed(1)}`).join('') }));
}

/** One market on its way to the level its rule waits for. The picture of "watching". */
export function wire({ prices, level, act, market }) {
  const v = prices.filter((x) => x > 0), all = level > 0 ? [...v, level] : v, lo = Math.min(...all), hi = Math.max(...all), pad = (hi - lo) * 0.08 || 1, W = 600, H = 120, y = (x) => H - ((x - lo + pad) / (hi - lo + 2 * pad)) * H, now = v.at(-1);
  const top = (x) => `${((y(x) / H) * 100).toFixed(1)}%`, close = level > 0 && Math.abs(y(level) - y(now)) < 26;
  return h('div.wire', { role: 'img', 'aria-label': level > 0 ? `${market} is at ${price(now)}. The rule acts on a close past ${price(level)}.` : `${market} is at ${price(now)}.` },
    svg('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' }, level > 0 && svg('line', { x1: 0, x2: W, y1: y(level), y2: y(level), class: 'level' }), svg('path', { d: v.map((x, k) => `${k ? 'L' : 'M'}${((k / (v.length - 1)) * W).toFixed(1)} ${y(x).toFixed(1)}`).join('') })),
    h('span.at', { style: { top: top(now) } }, price(now)), level > 0 && h(`span.lv${close ? (level > now ? '.above' : '.below') : ''}`, { style: { top: top(level) } }, `${act} ${price(level)}`));
}

/** Press and hold to say yes: hard to do by accident, and letting go early does nothing. */
export function holdButton(label, done) {
  const ms = 1100, e = h('button.btn.hold', { type: 'button' }, h('span', {}, label)); let timer = 0, armed = false, back = 0;
  const start = () => { if (timer || e.disabled) return; clearTimeout(back); e.firstChild.textContent = label; e.classList.add('going'); timer = setTimeout(() => { timer = 0; e.classList.remove('going'); e.disabled = true; try { navigator.vibrate?.(18); } catch { /* no motor */ } done(); }, ms); };
  const stop = () => { if (timer) { e.firstChild.textContent = 'Keep holding'; clearTimeout(back); back = setTimeout(() => { e.firstChild.textContent = label; }, 1600); } clearTimeout(timer); timer = 0; e.classList.remove('going'); };
  e.addEventListener('pointerdown', (ev) => { if (ev.button === 0) start(); });
  for (const k of ['pointerup', 'pointerleave', 'pointercancel', 'blur']) e.addEventListener(k, stop);
  e.addEventListener('contextmenu', (ev) => ev.preventDefault());
  e.addEventListener('keydown', (ev) => { if (ev.key === ' ' || ev.key === 'Enter') { ev.preventDefault(); if (!ev.repeat) start(); } });
  e.addEventListener('keyup', stop);
  e.addEventListener('click', (ev) => { // a screen reader or a switch cannot hold, so it presses twice instead
    if (ev.detail !== 0 || timer || e.disabled) return;
    if (armed) { e.disabled = true; done(); } else { armed = true; e.firstChild.textContent = 'Press again to approve'; setTimeout(() => { armed = false; e.firstChild.textContent = label; }, 6000); }
  });
  return e;
}
