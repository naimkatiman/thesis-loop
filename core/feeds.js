// Live prices and headlines from public sources that need no account. Every source can fail, and a failure is
// reported as one: no price is ever guessed, and with no fresh close nothing trades.

import { makeTape } from './engine.js';
import { plain } from './rules.js';

export const PAIRS = {
  BTC: { kraken: 'XBTUSD', keys: ['XXBTZUSD', 'XBTUSD'], coinbase: 'BTC-USD', binance: 'BTCUSDT' },
  ETH: { kraken: 'ETHUSD', keys: ['XETHZUSD', 'ETHUSD'], coinbase: 'ETH-USD', binance: 'ETHUSDT' },
  XRP: { kraken: 'XRPUSD', keys: ['XXRPZUSD', 'XRPUSD'], coinbase: 'XRP-USD', binance: 'XRPUSDT' },
  LTC: { kraken: 'LTCUSD', keys: ['XLTCZUSD', 'LTCUSD'], coinbase: 'LTC-USD', binance: 'LTCUSDT' },
  LINK: { kraken: 'LINKUSD', keys: ['LINKUSD'], coinbase: 'LINK-USD', binance: 'LINKUSDT' },
  GOLD: { kraken: 'PAXGUSD', keys: ['PAXGUSD'], coinbase: 'PAXG-USD', binance: 'PAXGUSDT' },
};
const DAY = 86_400;
export class FeedError extends Error {}
const good = (v) => { const n = Number(v); if (!(n > 0) || !Number.isFinite(n)) throw new FeedError('a price was missing or zero'); return n; };

/** Each parser returns [[day number, close], ...], oldest first. */
export const parse = {
  kraken(json, market) {
    if (json?.error?.length) throw new FeedError(plain(json.error[0], 80));
    const key = PAIRS[market].keys.find((k) => Array.isArray(json?.result?.[k]));
    if (!key) throw new FeedError('no prices in the answer');
    return json.result[key].map((r) => [Math.floor(r[0] / DAY), good(r[4])]);
  },
  coinbase(json) {
    if (!Array.isArray(json)) throw new FeedError(plain(json?.message, 80) || 'no prices in the answer');
    return json.map((r) => [Math.floor(r[0] / DAY), good(r[4])]).sort((a, b) => a[0] - b[0]);
  },
  binance(json) {
    if (!Array.isArray(json)) throw new FeedError(plain(json?.msg, 80) || 'no prices in the answer');
    return json.map((r) => [Math.floor(r[0] / 1000 / DAY), good(r[4])]);
  },
  ticker(json) {
    if (json?.error?.length) throw new FeedError(plain(json.error[0], 80));
    const out = {};
    for (const [m, p] of Object.entries(PAIRS)) { const row = p.keys.map((k) => json?.result?.[k]).find(Boolean); if (row?.c?.[0] > 0) out[m] = Number(row.c[0]); }
    if (!Object.keys(out).length) throw new FeedError('no prices in the answer');
    return out;
  },
};

async function getJson(get, url, wait) {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), wait);
  try {
    const res = await get(url, { signal: stop.signal });
    if (!res.ok) throw new FeedError(`answered with error ${res.status}`);
    return await res.json();
  } catch (e) {
    if (e instanceof FeedError) throw e;
    throw new FeedError(e?.name === 'AbortError' ? 'took too long' : 'could not be reached');
  } finally { clearTimeout(timer); }
}

const HISTORY = [
  ['Kraken', (p) => `https://api.kraken.com/0/public/OHLC?pair=${p.kraken}&interval=1440`, (j, m) => parse.kraken(j, m)],
  ['Coinbase', (p) => `https://api.exchange.coinbase.com/products/${p.coinbase}/candles?granularity=86400`, (j) => parse.coinbase(j)],
  ['Binance', (p) => `https://data-api.binance.vision/api/v3/klines?symbol=${p.binance}&interval=1d&limit=1000`, (j) => parse.binance(j)],
];

/** Closed daily prices for one market, from the first source that answers, and a second one to hold them against. */
export async function closes(market, { get = globalThis.fetch, now = Date.now(), wait = 12_000 } = {}) {
  const today = Math.floor(now / 1000 / DAY), failed = [], got = [];
  const ask = async ([name, url, read]) => {
    try {
      const rows = read(await getJson(get, url(PAIRS[market]), wait), market).filter(([d]) => d < today); // today's candle is still moving
      if (!rows.length || rows.at(-1)[0] < today - 1) throw new FeedError('its newest close is old');
      got.push({ name, rows });
    } catch (e) { failed.push(`${name} ${e.message}`); }
  };
  await Promise.all(HISTORY.slice(0, 2).map(ask));
  if (got.length < 2) await ask(HISTORY[2]);
  if (!got.length) throw new FeedError(HISTORY.map(([name]) => failed.find((f) => f.startsWith(name))).join('; '));
  got.sort((a, b) => HISTORY.findIndex((h) => h[0] === a.name) - HISTORY.findIndex((h) => h[0] === b.name));
  return { market, source: got[0].name, rows: got[0].rows, second: got[1] ?? null, failed };
}

export const quotes = async ({ get = globalThis.fetch, wait = 12_000 } = {}) => parse.ticker(await getJson(get, `https://api.kraken.com/0/public/Ticker?pair=${Object.values(PAIRS).map((p) => p.kraken).join(',')}`, wait));

/** Prices of now, with any wild one left out unless a second source says the same. A single bad tick must not trip a loss limit. */
export async function confirmed(prices, last, { get = globalThis.fetch, wait = 12_000 } = {}) {
  const out = { ...prices }, odd = [];
  await Promise.all(Object.entries(prices).map(async ([m, p]) => {
    if (!(last[m] > 0) || Math.abs(p / last[m] - 1) <= 0.2) return;
    try { const q = good((await getJson(get, `https://api.exchange.coinbase.com/products/${PAIRS[m].coinbase}/ticker`, wait))?.price); if (Math.abs(p / q - 1) <= 0.05) return; } catch { /* nobody to confirm it */ }
    delete out[m]; odd.push(`${m} at ${p}`);
  }));
  return { prices: out, odd };
}

/**
 * Join the recorded archive to the live closes. They must overlap and agree, and no day may be missing in between.
 * A new close needs a second source that agrees, or a move that is not wild. A market that fails gets no price for
 * the new days and is named.
 */
export function join(archive, results, now = Date.now()) {
  const base = makeTape(archive), end = Math.floor(now / 1000 / DAY) - 1, length = end - base.start + 1, markets = {}, left = {};
  for (const m of base.ids) {
    const r = results[m], old = Array.from({ length }, (_, i) => (base.series[m][i] > 0 ? base.series[m][i] : null));
    markets[m] = old;
    if (!r || r instanceof Error) { left[m] = r ? r.message : 'no answer'; continue; }
    const s = old.slice(), from = s.findIndex((v) => v > 0), check = new Map(r.second?.rows ?? []);
    let shared = 0, apart = 0, doubt = '';
    for (const [d, p] of r.rows) {
      const i = d - base.start;
      if (i < from || i >= length) continue;
      if (base.series[m][i] > 0) { shared++; apart = Math.max(apart, Math.abs(p / base.series[m][i] - 1)); continue; } // the record stays as recorded
      const when = new Date(d * 864e5).toISOString().slice(0, 10), q = check.get(d), was = s[i - 1];
      if (q > 0 && Math.abs(p / q - 1) > 0.03) doubt ||= `${r.source} and ${r.second.name} disagree about ${when}`;
      else if (!(q > 0) && was > 0 && Math.abs(p / was - 1) > 0.3) doubt ||= `only ${r.source} has ${when}, and it moved ${((p / was - 1) * 100).toFixed(0)}%`;
      s[i] = p;
    }
    const gap = s.findIndex((v, i) => i > from && v === null);
    if (gap >= 0) left[m] = `no close for ${new Date((base.start + gap) * 864e5).toISOString().slice(0, 10)}`;
    else if (shared && apart > 0.06) left[m] = `it differs from the record by ${(apart * 100).toFixed(0)}% on some days`;
    else if (doubt) left[m] = doubt;
    else markets[m] = s;
  }
  if (Object.keys(left).length === base.ids.length) throw new FeedError(`No market has usable prices. ${grouped(left)}`);
  return { from: base.start, markets, left, source: [...new Set(Object.values(results).map((r) => r?.source).filter(Boolean))].join(', ') };
}

// ---- headlines: only the local server can read these, because the sites do not allow other web pages to ----
export const NEWS = [
  { name: 'Federal Reserve', url: 'https://www.federalreserve.gov/feeds/press_all.xml', kind: (t) => (/federal reserve issues fomc statement/i.test(t) ? 'rates' : null) },
  { name: 'CoinDesk', url: 'https://www.coindesk.com/arc/outboundfeeds/rss', kind: () => 'news' },
];
const MENTIONS = { BTC: /\b(btc|bitcoin)\b/i, ETH: /\b(eth|ether|ethereum)\b/i, XRP: /\b(xrp|ripple)\b/i, LTC: /\b(ltc|litecoin)\b/i, LINK: /\bchainlink\b/i, GOLD: /\b(gold|paxg)\b/i };
const unescape = (s) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&(amp|lt|gt|quot|apos|#39|#x27);/g, (_, k) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", '#x27': "'" }[k]));

/** Read an RSS file as text. Tags are dropped, nothing in it is run or followed. */
export function parseNews(xml, feed) {
  const out = [];
  const text = String(xml).slice(0, 2_000_000);
  for (let at = text.search(/<item\b/i), n = 0; at >= 0 && n < 500; n++) { // plain searching, so that a broken file cannot make this slow
    const end = text.indexOf('</item>', at); if (end < 0) break;
    const item = text.slice(at, Math.min(end, at + 20_000)); at = text.indexOf('<item', end);
    const pick = (tag) => unescape(item.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'i'))?.[1] ?? '').trim();
    const title = plain(pick('title').replace(/<[^>]*>/g, ''), 160), when = Date.parse(pick('pubDate')), kind = title && feed.kind(title);
    if (!kind || !Number.isFinite(when)) continue;
    const day = new Date(when).toISOString().slice(0, 10);
    out.push({ id: `${feed.name.replace(/\W/g, '')}-${day}-${out.length}`, day, kind, markets: Object.keys(MENTIONS).filter((m) => MENTIONS[m].test(title)), title, source: feed.name, url: pick('link') });
    if (out.length >= 60) break;
  }
  return out.filter((e) => e.kind !== 'news' || e.markets.length); // a headline that names no market here starts nothing and tells nothing
}

/** Reasons in words, each said once with the markets it holds for. */
export function grouped(left) {
  const by = {}; for (const [m, why] of Object.entries(left)) (by[why] ??= []).push(m);
  return Object.entries(by).map(([why, ms]) => `${ms.join(', ')}: ${why}`).join('. ');
}
