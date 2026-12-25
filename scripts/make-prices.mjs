// Rebuilds data/prices.json from the Coin Metrics community archive (CC BY-NC 4.0).
//   git clone --depth 1 https://github.com/coinmetrics/data cm && node scripts/make-prices.mjs cm/csv
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FROM = '2017-01-01', TO = '2026-05-23';
const FILES = { BTC: ['btc', FROM], ETH: ['eth', FROM], XRP: ['xrp', FROM], LTC: ['ltc', FROM], LINK: ['link', '2018-01-01'], GOLD: ['paxg', '2020-03-01'] };
const day = (s) => Math.floor(Date.parse(s + 'T00:00:00Z') / 86400000);
const first = day(FROM), last = day(TO);
const markets = {};
for (const [id, [file, from]] of Object.entries(FILES)) {
  const [head, ...rows] = readFileSync(join(process.argv[2], file + '.csv'), 'utf8').trim().split('\n').map((l) => l.split(','));
  const t = head.indexOf('time'), p = head.indexOf('PriceUSD');
  const out = Array(last - first + 1).fill(null);
  for (const r of rows) if (r[t] >= from && r[t] <= TO && r[p]) out[day(r[t]) - first] = Number(Number(r[p]).toPrecision(6));
  const start = out.findIndex((v) => v !== null);
  const holes = out.slice(start).filter((v) => v === null).length;
  if (holes) throw new Error(`${id}: ${holes} missing days`);
  let worst = 0;
  for (let i = start + 1; i < out.length; i++) worst = Math.max(worst, Math.abs(Math.log(out[i] / out[i - 1])));
  console.log(id, 'from', new Date((first + start) * 864e5).toISOString().slice(0, 10), 'days', out.length - start, 'largest one-day log move', worst.toFixed(2));
  markets[id] = out;
}
writeFileSync('data/prices.json', JSON.stringify({ source: 'Coin Metrics community data', licence: 'CC BY-NC 4.0', url: 'https://github.com/coinmetrics/data', from: FROM, to: TO, unit: 'US dollars at 24:00 UTC', markets }));
