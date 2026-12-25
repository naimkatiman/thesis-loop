// Puts the browser version in dist/: plain files that any static host can serve. No bundler, nothing minified.
//   node scripts/build.mjs          everything on
//   node scripts/build.mjs --page   for a claude.ai page, where other hosts are blocked: no live prices, no API key

import { cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export function build(out, { page = false } = {}) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  if (existsSync(out) && readdirSync(out).length && !existsSync(join(out, 'worker.js'))) throw new Error(`${out} holds something else, so nothing was written`);
  mkdirSync(out, { recursive: true });
  cpSync(join(root, 'site'), out, { recursive: true });
  mkdirSync(join(out, 'core'), { recursive: true }); mkdirSync(join(out, 'data'), { recursive: true });
  for (const f of ['agents', 'claude', 'desk', 'engine', 'evolve', 'exam', 'feeds', 'hash', 'host', 'ledger', 'research', 'review', 'rules']) cpSync(join(root, 'core', `${f}.js`), join(out, 'core', `${f}.js`));
  for (const f of ['prices', 'events', 'opening', 'recorded-ai']) cpSync(join(root, 'data', `${f}.json`), join(out, 'data', `${f}.json`));
  for (const f of readdirSync(out).filter((n) => n.endsWith('.js'))) writeFileSync(join(out, f), readFileSync(join(out, f), 'utf8').replaceAll("'../core/", "'./core/"));
  if (page) writeFileSync(join(out, 'index.html'), readFileSync(join(out, 'index.html'), 'utf8').replace('<html lang="en">', '<html lang="en" data-live="off" data-key="off">'));
  return out;
}
if (process.argv[1]?.endsWith('build.mjs')) console.log(`Written to ${build('dist', { page: process.argv.includes('--page') })}`);
