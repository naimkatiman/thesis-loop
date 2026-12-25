// One way to reach the desk, wherever it runs: in this browser, or in the local app on this computer.

export async function connect({ mode, changed }) {
  let first = null;
  try { const r = await fetch('./api/view', { headers: { accept: 'application/json' } }); if ((r.headers.get('content-type') ?? '').includes('json')) { const body = await r.json(); if (r.status === 401) throw Object.assign(new Error(body.error), { locked: true }); if (r.ok && body.mode) first = body; } } catch (e) { if (e.locked) throw e; }
  return first ? viaServer(first, changed) : viaWorker(mode, changed);
}

function viaServer(first, changed) {
  const post = async (path, body) => {
    let r; try { r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-thesis-loop': '1' }, body: JSON.stringify(body) }); } catch { throw new Error('The app on this computer has stopped. Start it again'); }
    const out = await r.json().catch(() => ({})); if (!r.ok) throw new Error(out.error ?? 'Something went wrong'); return out.out;
  };
  let stream = null; const listen = () => { stream = new EventSource('./api/stream'); stream.onmessage = changed; }; listen();
  return { where: 'server', mode: first.mode, view: async () => { const r = await fetch('./api/view'); if (!r.ok) throw new Error('The app on this computer has stopped. Start it again'); return r.json(); }, do: (side, fn, ...args) => post('./api/do', { side, fn, args }), reset: (day) => post('./api/reset', { day }), key: (key) => post('./api/key', { key }), ask: ({ system, user, schema, web }) => post('./api/ask', { system, user, schema, web }) };
}

async function viaWorker(mode, changed) {
  const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }), waiting = new Map(); let n = 0, early = '', onNote = (t) => { early = t; };
  const send = (m) => new Promise((ok, fail) => { const id = ++n; waiting.set(id, [ok, fail]); w.postMessage({ id, ...m }); });
  w.onmessage = ({ data }) => { if (data.changed) return changed(); if (data.note) return onNote(data.note); const [ok, fail] = waiting.get(data.id) ?? []; waiting.delete(data.id); if (data.error) fail?.(new Error(data.error)); else ok?.(data.value); };
  w.onerror = (e) => { e.preventDefault?.(); for (const [, fail] of waiting.values()) fail(new Error('The desk could not start in this browser')); waiting.clear(); };
  const link = { where: 'browser', mode, view: () => send({ kind: 'view' }), do: (side, fn, ...args) => send({ kind: 'do', side, fn, args }), reset: (day) => send({ kind: 'reset', args: [day] }), close: () => w.terminate(), set note(f) { onNote = f; if (early) f(early); } };
  link.lasting = (await send({ kind: 'start', mode })).lasting;
  return link;
}
