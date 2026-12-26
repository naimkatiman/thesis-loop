import { readFileSync } from 'node:fs';
import { makeTape, dayNumber } from '../core/engine.js';
import { cleanEvents } from '../core/research.js';
import { createDesk } from '../core/desk.js';

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url)));
const raw = read('../data/prices.json');
export const makeDesk = (extra = {}) => {
  const tape = makeTape(raw), at = (s) => dayNumber(s) - tape.start;
  return createDesk({ tape, events: cleanEvents(read('../data/events.json'), tape.ids), today: at('2025-01-01'), window: { from: at('2018-01-01'), split: at('2023-01-01') }, ...extra });
};
export const RULES = { legs: [{ market: 'BTC', side: 'long', share: 1 }], signal: { on: 'each', kind: 'breakout', a: 20, b: 10 } };
export const idea = (rules = RULES) => ({ title: 'Test idea', claim: 'A claim that is long enough', rules });
export const st = (d, id) => d.view().strategies.find((s) => s.id === id);
export const ticket = (d, id) => d.view().tickets.find((t) => t.id === id);
export const failed = (d, id) => st(d, id).exams[st(d, id).current].checks.filter((c) => !c.pass).map((c) => c.id);
export const sign = (d, id, knows) => d.person.sign(id, ticket(d, id).digest, knows);
export function goLive(d, terms = { money: 3000 }, rules = RULES) {
  const id = d.agent.propose(idea(rules));
  d.person.test(id);
  sign(d, d.person.ask('practice', id));
  d.clock.next(20);
  sign(d, d.person.ask('live', id, undefined, terms), failed(d, id));
  return id;
}

