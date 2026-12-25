#!/usr/bin/env node
// The local app: one small web server on your own computer, nothing to install.
//   node server/index.js             live prices, paper money, keeps watching while it runs
//   node server/index.js --replay    recorded prices, move through the days yourself

import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHost, SaveError } from '../core/host.js';
import { Refused, plain } from '../core/rules.js';
import { NEWS, parseNews, closes, quotes, PAIRS } from '../core/feeds.js';
import { claude, AskFailed, MODEL } from '../core/claude.js';
import { folderStore } from './store.js';

const ROOT = join(fileURLToPath(import.meta.url), '..', '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const json = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));

export async function readNews(get = globalThis.fetch) {
  const all = await Promise.allSettled(NEWS.map(async (n) => { const r = await get(n.url, { signal: AbortSignal.timeout(12_000), headers: { 'user-agent': 'thesis-loop' } }); if (!r.ok) throw new Error(`error ${r.status}`); return parseNews(await r.text(), n); }));
  return all.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
}

export async function start({ mode = 'live', port = 8790, folder = join(ROOT, '.desk', mode), get = globalThis.fetch, key = process.env.ANTHROPIC_API_KEY ?? '', every = 60_000, now, onOpen = () => {} } = {}) {
  let secret = key; // kept in this process only: never sent to the page, saved or logged
  const streams = new Set(), changed = () => { for (const s of streams) s.write('data: changed\n\n'); };
  const store = folderStore(folder);
  let host; try { host = await createHost({ mode, archive: json('data/prices.json'), events: json('data/events.json'), store, get, news: () => readNews(get), changed, now }); } catch (e) { store.release(); throw e; }
  // A pass that only the page opened from the printed address gets. Without it nothing here answers.
  const pass = randomBytes(24).toString('base64url'), invite = { code: randomBytes(18).toString('base64url') };
  const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

  const server = createServer(async (req, res) => {
    const send = (code, body, type = 'application/json; charset=utf-8', extra = {}) => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin', 'x-frame-options': 'DENY', 'cross-origin-resource-policy': 'same-origin', ...extra }); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
    try {
      const at = server.address().port, names = [`127.0.0.1:${at}`, `localhost:${at}`];
      if (!names.includes(req.headers.host)) return send(403, { error: 'Open this on the computer it runs on' }); // stops other sites that point their name here
      const url = new URL(req.url, `http://${req.headers.host}`);
      if (url.pathname === '/open') {
        if (!same(url.searchParams.get('code') ?? '', invite.code)) return send(403, 'This link has been used or is not right. Start the app again for a new one.', 'text/plain; charset=utf-8');
        invite.code = randomBytes(18).toString('base64url'); onOpen(`${url.origin}/open?code=${invite.code}`);
        return send(302, '', 'text/plain', { location: '/', 'set-cookie': `thesis_loop_${at}=${pass}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000` });
      }
      const mine = same((req.headers.cookie ?? '').split(/;\s*/).find((c) => c.startsWith(`thesis_loop_${at}=`))?.split('=')[1] ?? '', pass);
      if (url.pathname.startsWith('/api/')) {
        if (!mine) return send(401, { error: 'Open the address printed in the terminal' });
        if (req.method === 'GET' && url.pathname === '/api/view') return send(200, { ...host.view(), ai: { ready: Boolean(secret), where: 'server', model: MODEL } });
        if (req.method === 'GET' && url.pathname === '/api/stream') { res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' }); res.write(': hello\n\n'); streams.add(res); req.on('close', () => streams.delete(res)); return; }
        if (req.method !== 'POST') return send(405, { error: 'Not allowed' });
        // A page on another site can set none of these. A browser may leave out Origin on its own page, and then says so in Sec-Fetch-Site.
        const from = req.headers.origin, own = from && from !== 'null' ? names.some((n) => from === `http://${n}`) : req.headers['sec-fetch-site'] === 'same-origin';
        if (req.headers['x-thesis-loop'] !== '1' || !own) return send(403, { error: 'Requests must come from the app itself' });
        const parts = [];
        let size = 0;
        for await (const part of req) { size += part.length; if (size > 5_000_000) return req.destroy(); if (size <= 200_000) parts.push(part); }
        if (size > 200_000) return send(413, { error: 'Too much at once' });
        const body = JSON.parse(Buffer.concat(parts).toString('utf8') || '{}');
        if (!body || typeof body !== 'object') return send(400, { error: 'That is not a request' });
        if (url.pathname === '/api/do') { const out = await host.do(String(body.side), String(body.fn), body.args); changed(); return send(200, { out: out ?? null }); }
        if (url.pathname === '/api/reset') { await host.reset(body.day); changed(); return send(200, { out: true }); }
        if (url.pathname === '/api/key') { secret = plain(body.key, 300).replace(/\s/g, ''); return send(200, { out: Boolean(secret) }); }
        if (url.pathname === '/api/ask') { const { system, user, schema, web } = body; return send(200, { out: await claude({ key: secret, fetch: get })({ system: String(system), user: String(user), schema, web: Boolean(web) }) }); }
        return send(404, { error: 'Not found' });
      }
      if (req.method !== 'GET') return send(405, { error: 'Not allowed' });
      const path = normalize(decodeURIComponent(url.pathname)).replace(/^[/\\]+/, ''), inside = path === '' ? 'site/index.html' : /^(core|data)[/\\]/.test(path) ? path : join('site', path), file = join(ROOT, inside);
      if (!file.startsWith(ROOT + sep) || inside.split(/[/\\]/).some((p) => p.startsWith('.')) || !TYPES[extname(file)]) return send(404, 'Not found', 'text/plain');
      const page = await readFile(file).catch(() => null);
      return page ? send(200, page, TYPES[extname(file)], { 'cache-control': 'no-cache' }) : send(404, 'Not found', 'text/plain');
    } catch (e) {
      if (e instanceof Refused || e instanceof AskFailed || e instanceof SaveError || e instanceof SyntaxError || e instanceof URIError) return send(400, { error: plain(e.message, 300) });
      console.error('Something went wrong:', e?.stack?.split('\n').slice(0, 3).join(' ')); // the request itself is never printed
      return send(500, { error: 'Something went wrong. Nothing was changed' });
    }
  });
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(port, '127.0.0.1', ok); });
  const timer = mode === 'live' && every ? setInterval(() => host.poll().catch(() => {}), every) : null;
  const address = `http://127.0.0.1:${server.address().port}`;
  return { address, link: `${address}/open?code=${invite.code}`, host, close: () => { clearInterval(timer); for (const s of streams) s.end(); server.closeAllConnections(); store.release(); return new Promise((ok) => server.close(ok)); } };
}

async function check() {
  let bad = 0;
  for (const m of Object.keys(PAIRS)) { try { const r = await closes(m); console.log(`ok   ${m.padEnd(5)} ${r.source}, last close ${r.rows.at(-1)[1]}`); } catch (e) { bad++; console.log(`FAIL ${m.padEnd(5)} ${e.message}`); } }
  try { await quotes(); console.log('ok   price now, Kraken'); } catch (e) { bad++; console.log(`FAIL price now: ${e.message}`); }
  console.log(`${(await readNews()).length} headlines read`);
  process.exitCode = bad ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === (await import('node:fs')).realpathSync(process.argv[1])) {
  const has = (f) => process.argv.includes(f), after = (f) => process.argv[process.argv.indexOf(f) + 1];
  if (has('--help') || has('-h')) console.log('thesis-loop            live prices, paper money\nthesis-loop --replay   recorded prices, you move the days\nthesis-loop --check    can this computer reach the price sources?\nthesis-loop --port N   use another port');
  else if (has('--check')) await check();
  else {
    const mode = has('--replay') ? 'replay' : 'live', port = has('--port') ? Number(after('--port')) : 8790;
    console.log(mode === 'live' ? 'Reading live prices. This takes a few seconds.' : 'Opening the recorded prices.');
    try {
      const app = await start({ mode, port, onOpen: (link) => console.log(`Opened. That address is used up. For another browser on this computer:\n\n  ${link}\n`) });
      console.log(`\nThesis Loop is running, with paper money only. Open this address:\n\n  ${app.link}\n\nIt keeps watching while this window is open. Press Ctrl+C to stop; the desk is saved.`);
    } catch (e) {
      console.error(e.code === 'EADDRINUSE' ? `Port ${port} is already in use. Is it running in another window? Otherwise try --port ${port + 1}` : `It could not start: ${e.message}`);
      process.exit(1);
    }
  }
}
