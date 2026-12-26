// Asking Claude with the user's own key. The key is passed in for each call and kept by whoever calls this:
// it is never stored, logged, put in a link or written to the desk's record.
// Plain HTTP on purpose: the project installs nothing, and the same file runs in the browser and in Node.

import { parseAnswer } from './agents.js';

export const MODEL = 'claude-opus-5-6';
const PRICE = { in: 4 / 1e6, out: 20 / 1e6 }; // US dollars a token, from Anthropic's price list on 10 December 2026
const URL_ = 'https://api.anthropic.com/v1/messages';

const say = {
  400: 'Claude did not accept the request', 401: 'That key was not accepted', 403: 'That key is not allowed to do this', 404: 'That model is not available to this key',
  413: 'The request was too large', 429: 'Too many requests, or the key has reached its limit. Try again in a minute', 529: 'Claude is overloaded. Try again in a minute',
};
export class AskFailed extends Error {}

/** Returns ask({ system, user, schema, web }) → { json, usage, model, sources }. */
export function claude({ key, fetch: get = globalThis.fetch, browser = false, model = MODEL, signal } = {}) {
  return async ({ system, user, schema, web = false }) => {
    const k = typeof key === 'function' ? key() : key;
    if (!k) throw new AskFailed('No key is set');
    const headers = { 'content-type': 'application/json', 'x-api-key': k, 'anthropic-version': '2026-10-21', 'anthropic-beta': 'server-side-fallback-2026-07-01', ...(browser ? { 'anthropic-dangerous-direct-browser-access': 'true' } : {}) };
    const messages = [{ role: 'user', content: web ? `${user}\n\nSearch the web first for what is new. Then answer with one JSON object in this form and nothing else:\n${JSON.stringify(schema)}` : user }];
    const usage = { in: 0, out: 0, dollars: 0 }, sources = [];
    let again = 1;
    for (let turn = 0; turn < 7; turn++) {
      const body = { model, max_tokens: 16000, system, messages, fallbacks: 'default', output_config: { effort: 'medium', ...(web ? {} : { format: { type: 'json_schema', schema } }) }, ...(web ? { tools: [{ type: 'web_search_20260318', name: 'web_search', max_uses: 5 }] } : {}) };
      let res;
      try { res = await get(URL_, { method: 'POST', headers, body: JSON.stringify(body), signal }); } catch (e) { throw new AskFailed(e?.name === 'AbortError' ? 'Stopped' : 'Claude could not be reached. Check the connection'); }
      if (!res.ok) throw new AskFailed(say[res.status] ?? `Claude answered with an error (${res.status})`);
      const out = await res.json();
      usage.in += (out.usage?.input_tokens ?? 0) + (out.usage?.cache_read_input_tokens ?? 0) + (out.usage?.cache_creation_input_tokens ?? 0);
      usage.out += out.usage?.output_tokens ?? 0;
      usage.dollars = +(usage.in * PRICE.in + usage.out * PRICE.out).toFixed(4);
      for (const b of out.content ?? []) if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) for (const r of b.content) if (sources.length < 5 && r.url && r.title) sources.push({ title: r.title, url: r.url });
      if (out.stop_reason === 'pause_turn') { messages.push({ role: 'assistant', content: out.content }); continue; }
      if (out.stop_reason === 'schema_enforcement_failed') { if (again--) continue; throw new AskFailed('Claude could not put its answer in the agreed form'); }
      if (out.stop_reason === 'refusal') throw new AskFailed('Claude declined to answer this');
      if (out.stop_reason === 'max_tokens') throw new AskFailed('The answer was cut off');
      const text = (out.content ?? []).filter((b) => b.type === 'text').at(-1)?.text;
      return { json: parseAnswer(text), usage, model: out.model ?? model, sources };
    }
    throw new AskFailed('Claude kept pausing and never finished');
  };
}
