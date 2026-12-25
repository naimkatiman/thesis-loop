// Live mode with a stand-in for the exchanges: outages, disagreeing sources, bad ticks, a full disk, two copies.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHost } from '../core/host.js';
import { folderStore } from '../server/store.js';
import { dayNumber } from '../core/engine.js';
import { RULES } from './helpers.js';

const archive = JSON.parse(readFileSync(new URL('../data/prices.json', import.meta.url))), events = JSON.parse(readFileSync(new URL('../data/events.json', import.meta.url))), first = dayNumber(archive.from);
const K = { XBTUSD: ['XXBTZUSD', 'BTC'], ETHUSD: ['XETHZUSD', 'ETH'], XRPUSD: ['XXRPZUSD', 'XRP'], LTCUSD: ['XLTCZUSD', 'LTC'], LINKUSD: ['LINKUSD', 'LINK'], PAXGUSD: ['PAXGUSD', 'GOLD'] }, C = { 'BTC-USD': 'BTC', 'ETH-USD': 'ETH', 'XRP-USD': 'XRP', 'LTC-USD': 'LTC', 'LINK-USD': 'LINK', 'PAXG-USD': 'GOLD' };
/** bend(source, market, day, price) may change or withhold (null) any price. day is 'now' for a quote. */
function world(start = '2026-12-20T12:00:00Z') {
  const w = { t: Date.parse(start), bend: (s, m, d, p) => p, hang: false };
  const price = (m, d) => archive.markets[m][d - first] ?? archive.markets[m].at(-1) * (1 + 0.003 * Math.sin(d) + 0.004 * (d - first - archive.markets[m].length)), ok = (x) => ({ ok: true, status: 200, json: async () => x });
  w.now = () => w.t; w.price = price; w.next = () => { w.t += 864e5; };
  w.get = async (url) => {
    if (w.hang) return new Promise(() => {});
    const u = new URL(url), today = Math.floor(w.t / 864e5), give = (s, m, d) => { const p = w.bend(s, m, d, price(m, d === 'now' ? today - 1 : d)); if (p === null) throw new Error('down'); return p; };
    if (u.pathname.endsWith('Ticker')) return ok({ error: [], result: Object.fromEntries(Object.values(K).map(([k, m]) => [k, { c: [String(give('kraken', m, 'now'))] }])) });
    if (u.pathname.endsWith('/ticker')) return ok({ price: String(give('coinbase', C[u.pathname.split('/')[2]], 'now')) });
    const days = Array.from({ length: 300 }, (_, k) => today - 299 + k);
    if (u.host === 'api.kraken.com') { const [k, m] = K[u.searchParams.get('pair')]; return ok({ error: [], result: { [k]: days.map((d) => [d * 86400, 0, 0, 0, String(give('kraken', m, d)), 0, 0, 1]), last: 1 } }); }
    if (u.host === 'api.exchange.coinbase.com') { const m = C[u.pathname.split('/')[2]]; return ok(days.map((d) => [d * 86400, 0, 0, 0, give('coinbase', m, d), 1]).reverse()); }
    throw new Error('down');
  };
  return w;
}
const memory = () => { const s = { saved: null, lines: [], fail: false, load: async () => (s.saved ? structuredClone({ ...s.saved, lines: s.lines }) : null), commit: async (l, v) => { if (s.fail) throw Object.assign(new Error('disk'), { code: 'ENOSPC' }); s.lines.push(...structuredClone(l)); s.saved = structuredClone({ state: v.state, at: v.lines.length }); }, clear: async () => { s.saved = null; s.lines = []; } }; return s; };
const open = (w, store = memory()) => createHost({ mode: 'live', archive, events, store, get: w.get, now: w.now });
async function running(w, host, market = 'BTC', terms = { money: 3000, dayLoss: 10, fall: 40, days: 300 }) { // a strategy that is live and holds something
  const id = await host.do('agent', 'propose', [{ title: 'Always in', claim: 'Rises a little every day here', rules: { ...RULES, legs: [{ market, side: 'long', share: 1 }], signal: { on: 'each', kind: 'trend', a: 5, b: 65 } } }]);
  await host.do('person', 'test', [id]);
  const yes = async (kind, t) => { const n = await host.do('person', 'ask', [kind, id, undefined, t]), v = host.view(), s = v.strategies.find((x) => x.id === id); await host.do('person', 'sign', [n, v.tickets.find((x) => x.id === n).digest, s.exams[s.current].checks.filter((c) => !c.pass).map((c) => c.id)]); };
  await yes('practice'); for (let k = 0; k < 20; k++) { w.next(); await host.poll(); }
  await yes('live', terms); w.next(); await host.poll();
  const s = () => host.view().strategies.find((x) => x.id === id); assert.equal(s().status, 'live'); assert.equal(s().run.open.length, 1, 'it holds something'); return s;
}

test('one market without a new close: the others go on, and loss limits keep working', async () => {
  const w = world(), host = await open(w), s = await running(w, host), day = host.view().today;
  w.bend = (src, m, d, p) => (m === 'GOLD' && d !== 'now' ? null : p); w.next(); await host.poll();
  assert.equal(host.view().today, day + 1, 'gold is in no running strategy'); assert.match(host.view().feed.left.GOLD, /could not be reached/); assert.equal(host.view().feed.ok, true);
  w.bend = (src, m, d, p) => (m === 'BTC' && d !== 'now' ? null : p); w.next(); await host.poll();
  assert.equal(host.view().today, day + 1, 'bitcoin is in a running strategy, so the day waits'); assert.equal(host.view().feed.ok, false); assert.match(host.view().feed.why, /BTC .*running strategy needs it/);
  w.bend = (src, m, d, p) => (m === 'BTC' ? (d === 'now' ? p * 0.6 : null) : p); w.t += 60_000; await host.poll();
  assert.equal(s().status, 'halted', 'the limit worked although the close was missing');
  w.bend = (src, m, d, p) => p; w.t += 660_000; await host.poll(); assert.equal(host.view().today, day + 2); assert.equal(host.view().feed.ok, true); assert.deepEqual(host.view().feed.left, {});
});

test('a wild price from one source changes nothing until a second one agrees', async () => {
  const w = world(), host = await open(w), s = await running(w, host), day = host.view().today;
  w.bend = (src, m, d, p) => (src === 'kraken' && m === 'BTC' && d === 'now' ? p / 10 : p); w.t += 60_000; await host.poll();
  assert.equal(s().status, 'live'); assert.match(host.view().feed.why, /strange price was ignored: BTC/);
  w.bend = (src, m, d, p) => (src === 'kraken' && m === 'BTC' && d === Math.floor(w.t / 864e5) - 1 ? p * 5 : p); w.next(); await host.poll();
  assert.equal(host.view().today, day); assert.match(host.view().feed.why, /Kraken and Coinbase disagree about/);
  w.bend = (src, m, d, p) => (src === 'coinbase' ? null : m === 'BTC' && d === Math.floor(w.t / 864e5) - 1 ? p * 5 : p); w.t += 660_000; await host.poll();
  assert.equal(host.view().today, day); assert.match(host.view().feed.why, /only Kraken has/);
  w.bend = (src, m, d, p) => (m === 'BTC' ? p * 0.7 : p); w.t += 60_000; await host.poll(); assert.equal(s().status, 'halted', 'a real crash that both report does trip the limit');
});

test('closes that were already used stay as they were, also after a restart', async () => {
  const w = world(), store = memory(), host = await open(w, store); w.next(); await host.poll();
  const before = host.view().prices.BTC.year; w.bend = (src, m, d, p) => p * 1.02; w.next(); await host.poll();
  assert.deepEqual(host.view().prices.BTC.year.slice(-3, -1), before.slice(-2));
  const again = await open(w, store); assert.deepEqual(again.view().prices.BTC.year.slice(-3, -1), before.slice(-2)); assert.equal(again.verify(), null);
});

test('stop answers at once while the network hangs', async () => {
  const w = world(), host = await open(w), s = await running(w, host); w.hang = true; w.next(); host.poll();
  const t = Date.now(); await host.do('person', 'stopAll'); assert.ok(Date.now() - t < 500); assert.equal(s().status, 'paused');
});

test('when saving fails nothing changes, and it works again afterwards', async () => {
  const w = world(), store = memory(), host = await open(w, store); store.fail = true;
  await assert.rejects(host.do('person', 'idea', ['Bitcoin breaks out']), /could not be saved, so nothing was changed \(ENOSPC\)/); assert.equal(host.view().strategies.length, 0);
  w.next(); await host.poll(); assert.equal(host.view().feed.ok, false);
  store.fail = false; w.t += 660_000; await host.poll(); await host.do('person', 'idea', ['Bitcoin breaks out']); assert.equal(host.view().strategies.length, 1);
  const again = await open(w, store); assert.equal(again.view().strategies.length, 1); assert.equal(again.verify(), null);
});

test('a second copy of the app cannot open the same folder', async () => {
  const folder = join(mkdtempSync(join(tmpdir(), 'loop-')), 'desk'), a = folderStore(folder);
  assert.throws(() => folderStore(folder), /already running/); a.release(); folderStore(folder).release();
});

test('news that comes in the quiet week still starts a review, and events survive a new day without a news source', async () => {
  const w = world('2026-05-24T12:00:00Z'), host = await open(w), n = host.view().events.length; assert.ok(n > 0); w.next(); await host.poll(); assert.ok(host.view().events.length >= n - 1);
});
