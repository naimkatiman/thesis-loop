// Every screen, drawn from real desks in a tiny stand-in for the browser's page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { drawAll, app, body, S, D, El } from './screenkit.js';
import { makeDesk, RULES, idea, sign, failed, goLive } from './helpers.js';
import { readFileSync } from 'node:fs';

test('every screen draws in an empty desk, a practising one, a live one, a stopped one and a finished one', () => {
  const d = makeDesk(); drawAll(d, 'empty');
  const id = goLive(d, { money: 3000 }); drawAll(d, 'live', id);
  d.person.look(id); d.person.hunt(40); drawAll(d, 'looked', id);
  d.person.flood(id); drawAll(d, 'flooded', id);
  d.person.stop(id, ''); drawAll(d, 'stopped', id);
  d.person.retire(id, ''); drawAll(d, 'finished', id);
  body.kids = []; D.editSheet(d.view(), d.view().strategies[0], app(d, id)); D.limitsSheet(d.view(), app(d, id)); D.aiSheet(app(d, id));
  assert.ok(!/undefined|NaN/.test(body.text));
  const page = readFileSync(new URL('../site/index.html', import.meta.url), 'utf8'), ids = body.all.map((e) => e.attrs.id ?? e.id).filter(Boolean);
  for (const id of ids) assert.ok(!page.includes(`id="${id}"`), `${id} is used twice`);
});
