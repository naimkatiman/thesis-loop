// Everything that happens is written here once, each line carrying the fingerprint of the line before it.
// Change, drop or insert a line and verify() names it. Approvals are read back from here, never from saved state.
// What it cannot prove: whoever holds the whole file could rebuild it from the start.

import { fingerprint } from './hash.js';

export const GENESIS = '0'.repeat(64);

export function createLedger(lines = [], onLine = () => {}) {
  const all = [];
  for (const line of lines) all.push(line);
  const problem = verify(all);
  if (problem) throw new Error(`The record does not add up: ${problem}`);
  return {
    get lines() { return all; },
    get last() { return all.at(-1)?.hash ?? GENESIS; },
    add(type, by, day, data = {}) {
      const body = { n: all.length + 1, type, by, day, data: JSON.parse(JSON.stringify(data)), prev: all.at(-1)?.hash ?? GENESIS };
      const line = deep({ ...body, hash: fingerprint(body) });
      all.push(line);
      onLine(line);
      return line;
    },
  };
}

const deep = (v) => { if (v && typeof v === 'object') { Object.values(v).forEach(deep); Object.freeze(v); } return v; };
/** Does one line still carry its own fingerprint? */
export function intact(line) { try { const { hash, ...body } = line; return fingerprint(body) === hash; } catch { return false; } }

/** Null when the record holds together, otherwise what is wrong with it. */
export function verify(lines) {
  let prev = GENESIS;
  for (let k = 0; k < lines.length; k++) {
    const { hash, ...body } = lines[k];
    if (body.n !== k + 1) return `line ${k + 1} is missing or out of order`;
    if (body.prev !== prev) return `line ${k + 1} does not follow the line before it`;
    let own;
    try { own = fingerprint(body); } catch { own = ''; }
    if (own !== hash) return `line ${k + 1} was changed after it was written`;
    prev = hash;
  }
  return null;
}
