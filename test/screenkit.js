// Draws every screen and dialog in many states of the desk, on a tiny stand-in for the browser's page.
// Nothing may throw, and no "undefined" or "NaN" may reach the reader.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeDesk, RULES, idea, sign, failed, goLive } from './helpers.js';
import { dice } from '../core/exam.js';

class Node { }
export class El extends Node {
  constructor(tag) { super(); this.tag = tag; this.kids = []; this.attrs = {}; this.on = {}; this.style = { setProperty() {} }; this.classList = { add() {}, remove() {}, toggle() {} }; this.className = ''; this.hidden = false; this.disabled = false; this.dataset = {}; this.isConnected = true; }
  append(...k) { this.kids.push(...k); } replaceChildren(...k) { this.kids = k; } remove() {} showModal() {} close() { this.on.close?.forEach((f) => f()); } focus() {}
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'type' || k === 'value') this[k] = v; } addEventListener(k, f) { (this.on[k] ??= []).push(f); } closest() { return null; }
  get firstChild() { return this.kids[0]; }
  get all() { return [this, ...this.kids.flatMap((k) => (k instanceof El ? k.all : []))]; }
  get text() { return this.kids.map((k) => (k instanceof El ? k.text : String(k))).join(' ') + ' ' + Object.values(this.attrs).join(' '); }
  querySelectorAll(sel) { return this.all.slice(1).filter((e) => sel.split(',').some((s) => e.tag === s.trim())); } querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
}
export const body = new El('body');
Object.assign(globalThis, { Node, document: { createElement: (t) => new El(t), createElementNS: (_, t) => new El(t), body } });
export const S = await import(new URL('../site/stages.js', import.meta.url)).catch((e) => { throw e; });
export const D = await import(new URL('../site/sheets.js', import.meta.url));

export const app = (desk, id, more = {}) => ({ since: 'Bought BTC.', asked: { text: 'x', why: 'Up or down?' }, draft: '', no3d: false, groundBox: new El('div'), aiReady: false, recorded: null, flooded: false, flat: false, web: false, canKey: true, link: { where: 'browser', do: () => {}, view: () => desk.view() }, get selected() { const v = desk.view(); return v.strategies.find((s) => s.id === id) ?? v.strategies.at(-1) ?? null; }, ...more });
export function drawAll(desk, note, id) {
  const v = desk.view();
  for (const more of [{}, { aiReady: true, flooded: true, flat: true }]) {
    for (const [stage] of S.STAGES) {
      let text; try { text = [S[stage](v, app(desk, id, more))].flat(9).filter(Boolean).map((e) => (e instanceof El ? e.text : String(e))).join(' '); } catch (e) { e.message = `${stage}, ${note}: ${e.message}`; throw e; }
      const bad = text.match(/.{0,60}(undefined|NaN|Infinity|\[object|=>).{0,40}/); assert.ok(!bad, `${stage}, ${note}: ${bad?.[0]}`);
    }
  }
  for (const t of v.tickets) { body.kids = []; D.ticketSheet(v, t, app(desk, id)); const bad = body.text.match(/.{0,60}(undefined|NaN|Infinity|\[object).{0,40}/); assert.ok(!bad, `ticket ${t.kind}, ${note}: ${bad?.[0]}`); }
}

/** Eleven months of somebody pressing whatever is there. */
export function careless(seed, say = () => {}) {
  const d = makeDesk(), roll = dice(seed), kinds = {}, one = (l) => l[Math.floor(roll() * l.length)];
  const tryIt = (f) => { try { return f(); } catch (e) { if (e.constructor.name !== 'Refused') throw e; return null; } };
  d.person.scan(); d.agent.propose(idea({ ...RULES, legs: [{ market: 'ETH', side: 'long', share: 0.5 }, { market: 'BTC', side: 'short', share: 0.5 }], signal: { on: 'pair', kind: 'trend', a: 15, b: 80 }, stop: 15 }));
  for (let k = 0; k < 48; k += 1) {
    d.clock.next(7);
    for (const st of d.view().strategies.filter((s) => s.status !== 'retired')) {
      if (!st.run && roll() < 0.4) { tryIt(() => d.person.test(st.id)); tryIt(() => d.person.ask('practice', st.id)); }
      else if (st.run?.mode === 'practice' && st.run.days >= 20) tryIt(() => d.person.ask('live', st.id, st.run.version, { money: 1500, fall: 35, dayLoss: 20, days: 60 }));
    }
    const st = one(d.view().strategies), move = roll();
    if (move < 0.08) tryIt(() => d.person.scan()); else if (move < 0.12) tryIt(() => d.person.look(st.id)); else if (move < 0.14) tryIt(() => d.person.retire(st.id, 'bored')); else if (move < 0.16) tryIt(() => d.person.stop(st.id, ''));
    const v = d.view(); if (k % 7 === 0) drawAll(d, `week ${k}`, st.id);
    for (const t of v.tickets) {
      if (!kinds[t.kind]) drawAll(d, `first ${t.kind}`, t.strategy);
      kinds[t.kind] = (kinds[t.kind] ?? 0) + 1;
      if (roll() < 0.8) { const e = v.strategies.find((s) => s.id === t.strategy)?.exams[t.version]; tryIt(() => d.person.sign(t.id, t.digest, (e?.checks ?? []).filter((c) => !c.pass).map((c) => c.id))); } else tryIt(() => d.person.decline(t.id));
    }
  }
  drawAll(d, 'the end'); assert.equal(d.verify(), null);
  for (const k of seed === 3 ? ['practice', 'live', 'trial', 'renew'] : ['practice', 'live']) assert.ok(kinds[k], `never saw a ${k} request`);
  say(`  requests with seed ${seed}:`, JSON.stringify(kinds));
}
