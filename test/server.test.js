import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { start } from '../server/index.js';
import { dayNumber } from '../core/engine.js';

const temp = () => join(mkdtempSync(join(tmpdir(), 'loop-')), 'desk');
const SECRET = 'sk-ant-SECRET-1234';
const call = (app, path, { method = 'GET', headers = {}, body } = {}) => new Promise((ok, fail) => {
  const u = new URL(app.address + path), r = request({ host: u.hostname, port: u.port, path: u.pathname + u.search, method, headers }, (res) => { let t = ''; res.on('data', (d) => { t += d; }); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, text: t, json: (() => { try { return JSON.parse(t); } catch { return null; } })() })); });
  r.on('error', fail); if (body) r.write(typeof body === 'string' ? body : JSON.stringify(body)); r.end();
});
async function enter(app) { const r = await call(app, app.link.slice(app.address.length)); return r.headers['set-cookie'][0].split(';')[0]; }
const good = (app, cookie) => ({ cookie, 'x-thesis-loop': '1', origin: app.address, 'content-type': 'application/json' });
const act = (app, cookie, side, fn, ...args) => call(app, '/api/do', { method: 'POST', headers: good(app, cookie), body: { side, fn, args } });

test('the local server answers only the page that was opened from its own link', async () => {
  const fresh = [], app = await start({ mode: 'replay', port: 0, folder: temp(), key: SECRET, onOpen: (l) => fresh.push(l) });
  try {
    assert.equal((await call(app, '/api/view')).status, 401);
    assert.equal((await call(app, '/open?code=guess')).status, 403);
    const cookie = await enter(app), h = good(app, cookie), body = { side: 'person', fn: 'stopAll', args: [] };
    assert.equal((await call(app, app.link.slice(app.address.length))).status, 403, 'the address works once');
    assert.match((await call(app, fresh[0].slice(app.address.length))).headers['set-cookie'][0], /HttpOnly; SameSite=Strict/);
    assert.equal((await call(app, '/api/view', { headers: { cookie } })).status, 200);
    assert.equal((await call(app, '/api/do', { method: 'POST', headers: { ...h, origin: 'https://evil.example' }, body })).status, 403);
    assert.equal((await call(app, '/api/do', { method: 'POST', headers: { ...h, 'x-thesis-loop': '' }, body })).status, 403);
    const { origin, ...bare } = h; // a real browser can leave Origin out
    assert.equal((await call(app, '/api/do', { method: 'POST', headers: { ...bare, 'sec-fetch-site': 'same-origin' }, body })).status, 200);
    for (const x of [{}, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }, { origin: 'null' }, { origin: 'https://evil.example', 'sec-fetch-site': 'same-origin' }]) assert.equal((await call(app, '/api/do', { method: 'POST', headers: { ...bare, ...x }, body })).status, 403, JSON.stringify(x));
    assert.equal((await call(app, '/api/do', { method: 'POST', headers: { ...h, cookie: '' }, body })).status, 401);
    assert.equal((await call(app, '/api/view', { headers: { cookie, host: 'evil.example' } })).status, 403);
    assert.equal((await call(app, '/api/do', { method: 'GET', headers: h })).status, 405);
    assert.equal((await call(app, '/api/do', { method: 'POST', headers: h, body })).status, 200);
    for (const p of ['/../package.json', '/..%2f..%2fetc/passwd', '/.desk/replay/state.json', '/core/../server/index.js', '/data/', '/%', '/core/%00.js']) assert.notEqual((await call(app, p)).status, 200, p);
    assert.equal((await call(app, '/core/desk.js')).status, 200);
    assert.equal((await call(app, '/api/do', { method: 'POST', headers: h, body: 'x'.repeat(300_000) })).status, 413);
    assert.equal((await call(app, '/api/do', { method: 'POST', headers: h, body: '{bad' })).status, 400);
  } finally { await app.close(); }
});

test('no side can reach the functions of another, and there is nothing else to call', async () => {
  const app = await start({ mode: 'replay', port: 0, folder: temp() });
  try {
    const c = await enter(app);
    for (const [side, fn] of [['agent', 'sign'], ['agent', 'limits'], ['clock', 'sign'], ['clock', 'feed'], ['clock', 'mark'], ['person', '__proto__'], ['person', 'constructor'], ['__proto__', 'toString'], ['host', 'reset'], ['', '']]) {
      const r = await act(app, c, side, fn, 't1', 'x'); assert.equal(r.status, 400, `${side}.${fn}`); assert.match(r.json.error, /not something this desk can do/);
    }
    assert.equal((await act(app, c, 'person', 'sign', 't1', 'x')).json.error, 'That request is no longer open');
  } finally { await app.close(); }
});

test('the whole loop over HTTP, saved to disk and opened again; the key is nowhere in it', async () => {
  const folder = temp(), seen = [];
  const get = async (url, o) => { seen.push(o?.headers?.['x-api-key']); return { ok: true, status: 200, json: async () => ({ model: 'm', stop_reason: 'end_turn', content: [{ type: 'text', text: '{"ideas":[]}' }], usage: {} }) }; };
  let app = await start({ mode: 'replay', port: 0, folder, key: SECRET, get }), c = await enter(app);
  const view = async () => (await call(app, '/api/view', { headers: { cookie: c } })).json;
  const id = (await act(app, c, 'person', 'idea', 'Bitcoin breaks out to new highs')).json.out.id;
  await act(app, c, 'person', 'test', id);
  const t = (await act(app, c, 'person', 'ask', 'practice', id)).json.out, digest = (await view()).tickets.find((x) => x.id === t).digest;
  assert.equal((await act(app, c, 'person', 'sign', t, digest)).status, 200);
  await act(app, c, 'clock', 'next', 40);
  const asked = await call(app, '/api/ask', { method: 'POST', headers: good(app, c), body: { system: 's', user: 'u', schema: {} } });
  assert.deepEqual(asked.json.out.json, { ideas: [] }); assert.deepEqual(seen, [SECRET]);
  const before = await view();
  assert.equal(before.ai.ready, true);
  assert.ok(!JSON.stringify(before).includes(SECRET));
  await app.close();
  for (const f of readdirSync(folder)) assert.ok(!readFileSync(join(folder, f), 'utf8').includes(SECRET), f);
  app = await start({ mode: 'replay', port: 0, folder }); c = await enter(app);
  try {
    const after = await view();
    assert.equal(after.ai.ready, false);
    assert.deepEqual({ ...after, ai: 0 }, { ...before, ai: 0 });
    assert.equal((await act(app, c, 'host', 'verify')).json.out, null);
    await call(app, '/api/reset', { method: 'POST', headers: good(app, c), body: {} });
    assert.equal((await view()).strategies.length, 0);
    assert.equal(readdirSync(join(folder, '..')).filter((f) => !f.endsWith('.lock')).length, 2, 'the old desk is kept beside the new one');
  } finally { await app.close(); }
  const other = readdirSync(join(folder, '..')).find((f) => f !== 'desk'), file = join(folder, '..', other, 'record.jsonl');
  writeFileSync(file, readFileSync(file, 'utf8').replace('"money":10000', '"money":99999'));
  await assert.rejects(start({ mode: 'replay', port: 0, folder: join(folder, '..', other) }), /does not add up/);
});

// ---- live mode, with a stand-in for the exchanges ----
const archive = JSON.parse(readFileSync(new URL('../data/prices.json', import.meta.url)));
const KEYS = { XBTUSD: ['XXBTZUSD', 'BTC'], ETHUSD: ['XETHZUSD', 'ETH'], XRPUSD: ['XXRPZUSD', 'XRP'], LTCUSD: ['XLTCZUSD', 'LTC'], LINKUSD: ['LINKUSD', 'LINK'], PAXGUSD: ['PAXGUSD', 'GOLD'] };
function exchange(clock) {
  const state = { down: false, scale: 1 }, a = dayNumber(archive.from);
  state.get = async (url) => {
    const u = new URL(url), today = Math.floor(clock.t / 864e5);
    if (state.down || u.host !== 'api.kraken.com') throw new Error('unreachable');
    const price = (m, d) => archive.markets[m][d - a] ?? archive.markets[m].at(-1) * (1 + 0.004 * (d - a - archive.markets[m].length));
    if (u.pathname.endsWith('Ticker')) return { ok: true, status: 200, json: async () => ({ error: [], result: Object.fromEntries(Object.values(KEYS).map(([k, m]) => [k, { c: [String(price(m, today - 1) * state.scale)] }])) }) };
    const [k, m] = KEYS[u.searchParams.get('pair')], rows = [];
    for (let d = today - 719; d <= today; d++) rows.push([d * 86400, '0', '0', '0', String(price(m, d)), '0', '0', 1]);
    return { ok: true, status: 200, json: async () => ({ error: [], result: { [k]: rows, last: 1 } }) };
  };
  return state;
}

test('live: a new close moves the desk on, an outage trades nothing and says so, and coming back works', async () => {
  const clock = { t: Date.parse('2026-12-20T12:00:00Z') }, ex = exchange(clock), folder = temp(), open = () => start({ mode: 'live', port: 0, folder, get: ex.get, every: 0, now: () => clock.t });
  let app = await open(), c = await enter(app);
  const view = async () => (await call(app, '/api/view', { headers: { cookie: c } })).json;
  let v = await view();
  assert.equal(v.today, dayNumber('2026-12-19')); assert.equal(v.feed.ok, true); assert.equal(v.feed.source, 'Kraken'); assert.equal(v.mode, 'live');
  const id = (await act(app, c, 'person', 'idea', 'Bitcoin uptrend')).json.out.id;
  await act(app, c, 'person', 'test', id);
  const t = (await act(app, c, 'person', 'ask', 'practice', id)).json.out;
  await act(app, c, 'person', 'sign', t, (await view()).tickets.find((x) => x.id === t).digest);
  assert.equal((await act(app, c, 'clock', 'next', 5)).status, 400, 'nobody can move live time');
  clock.t += 864e5; await app.host.poll(); v = await view();
  assert.equal(v.today, dayNumber('2026-12-20')); assert.equal(v.strategies[0].run.days, 1);
  ex.down = true; clock.t += 864e5; await app.host.poll(); v = await view();
  assert.equal(v.feed.ok, false); assert.match(v.feed.why, /Kraken could not be reached/); assert.equal(v.today, dayNumber('2026-12-20')); assert.equal(v.strategies[0].run.days, 1);
  await app.close();
  app = await open(); c = await enter(app); v = await view(); // opened during the outage
  assert.equal(v.waiting, true); assert.equal(v.feed.ok, false);
  assert.match((await act(app, c, 'person', 'scan')).json.error, /no prices yet/);
  ex.down = false; clock.t += 3 * 864e5; await app.host.poll(); v = await view();
  assert.equal(v.feed.ok, true); assert.equal(v.today, dayNumber('2026-12-24')); assert.equal(v.strategies[0].run.days, 5);
  assert.ok(v.notes.some((n) => /was off for 3 days/.test(n.text)));
  await app.close();
});
