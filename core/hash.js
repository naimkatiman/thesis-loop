// SHA-256 and canonical JSON, in plain synchronous JavaScript so that the browser, the server and the tests
// all compute the same fingerprint for the same rules.

const K = new Uint32Array(64);
const H0 = new Uint32Array(8);
{
  let n = 2, found = 0;
  const frac = (x) => ((x - Math.floor(x)) * 4294967296) >>> 0;
  while (found < 64) {
    let prime = true;
    for (let d = 2; d * d <= n; d++) if (n % d === 0) { prime = false; break; }
    if (prime) {
      if (found < 8) H0[found] = frac(Math.sqrt(n));
      K[found++] = frac(Math.cbrt(n));
    }
    n++;
  }
}
const rot = (x, n) => (x >>> n) | (x << (32 - n));

/** SHA-256 of a string (as UTF-8), in hex. */
export function sha256(text) {
  const bytes = new TextEncoder().encode(text);
  const blocks = ((bytes.length + 8) >> 6) + 1;
  const words = new Uint32Array(blocks * 16);
  for (let i = 0; i < bytes.length; i++) words[i >> 2] |= bytes[i] << (24 - (i % 4) * 8);
  words[bytes.length >> 2] |= 0x80 << (24 - (bytes.length % 4) * 8);
  words[words.length - 2] = Math.floor((bytes.length * 8) / 4294967296);
  words[words.length - 1] = (bytes.length * 8) >>> 0;
  const h = Uint32Array.from(H0), w = new Uint32Array(64);
  for (let b = 0; b < words.length; b += 16) {
    for (let i = 0; i < 64; i++) {
      if (i < 16) w[i] = words[b + i];
      else {
        const x = w[i - 15], y = w[i - 2];
        w[i] = (w[i - 16] + (rot(x, 7) ^ rot(x, 18) ^ (x >>> 3)) + w[i - 7] + (rot(y, 17) ^ rot(y, 19) ^ (y >>> 10))) | 0;
      }
    }
    let [a, c, d, e, f, g, i7, j] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (j + (rot(f, 6) ^ rot(f, 11) ^ rot(f, 25)) + ((f & g) ^ (~f & i7)) + K[i] + w[i]) | 0;
      const t2 = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & c) ^ (a & d) ^ (c & d))) | 0;
      j = i7; i7 = g; g = f; f = (e + t1) | 0; e = d; d = c; c = a; a = (t1 + t2) | 0;
    }
    [a, c, d, e, f, g, i7, j].forEach((v, i) => { h[i] = (h[i] + v) | 0; });
  }
  return [...h].map((v) => v.toString(16).padStart(8, '0')).join('');
}

/** JSON with sorted keys and no spaces: two equal objects always give the same text. */
export function canonical(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('only finite numbers can be fingerprinted');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return '[' + value.map((v) => canonical(v === undefined ? null : v)).join(',') + ']';
  if (typeof value === 'object') {
    return '{' + Object.keys(value).filter((k) => value[k] !== undefined).sort()
      .map((k) => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
  }
  throw new Error(`cannot fingerprint a ${typeof value}`);
}

export const fingerprint = (value) => sha256(canonical(value));
