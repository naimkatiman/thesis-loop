// The desk runs here, away from the page, so testing an idea never freezes the screen. It is saved in this browser only.
import { createHost } from '../core/host.js';

const open = () => new Promise((ok, fail) => { const r = indexedDB.open('thesis-loop', 1); r.onupgradeneeded = () => r.result.createObjectStore('desk'); r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });
async function shelf(key) {
  let db = null, memory = null;
  try { db = await open(); } catch { /* private window: the desk lasts as long as the page */ }
  const run = (mode, f) => new Promise((ok, fail) => { const t = db.transaction('desk', mode), r = f(t.objectStore('desk')); t.oncomplete = () => ok(r.result); t.onerror = () => fail(t.error); });
  return {
    load: async () => (db ? (await run('readonly', (s) => s.get(key))) ?? null : memory),
    save: async (v) => { memory = v; if (db) await run('readwrite', (s) => (v ? s.put(v, key) : s.delete(key))); },
    lasting: Boolean(db),
  };
}

let host = null, queue = Promise.resolve();
async function start({ mode }) {
  const read = async (p) => { const r = await fetch(new URL(p, import.meta.url)); if (!r.ok) throw new Error(`Could not read ${p}`); return r.json(); };
  const [archive, events] = await Promise.all([read('./data/prices.json'), read('./data/events.json')]), store = await shelf(`desk-${mode}`);
  try { host = await createHost({ mode, archive, events, store, changed: () => postMessage({ changed: true }) }); } catch (e) {
    if (mode !== 'replay') throw e;
    await store.save(null); // a recorded desk that no longer adds up starts again
    host = await createHost({ mode, archive, events, store }); postMessage({ note: `The saved desk could not be used, so a new one was started. ${e.message}` });
  }
  if (mode === 'live') setInterval(() => { queue = queue.then(() => host.poll()).catch(() => {}); }, 60_000);
  return { lasting: store.lasting };
}
onmessage = ({ data: { id, kind, side, fn, args, mode } }) => {
  queue = queue.then(async () => {
    try {
      const value = kind === 'start' ? await start({ mode }) : kind === 'view' ? host.view() : kind === 'reset' ? await host.reset() : await host.do(side, fn, args);
      postMessage({ id, value });
    } catch (e) { postMessage({ id, error: e?.message ?? 'Something went wrong' }); }
  });
};
