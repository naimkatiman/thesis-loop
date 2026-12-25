// Starts the desk, keeps the screen in step with it, and carries your presses to it.

import { connect } from './link.js';
import { h, btn, usd, pct, date, many, low } from './parts.js';
import { research, build, test, live, watch, review, digest } from './stages.js';
import { ticketSheet, editSheet, limitsSheet, aiSheet, askSheet } from './sheets.js';
import { createGround, flatGround, still } from './ground.js';
import { KINDS } from '../core/rules.js';
import { cleanEvents } from '../core/research.js';
import { research as aiResearch, doubt as aiDoubt, retune as aiRetune } from '../core/agents.js';
import { claude } from '../core/claude.js';
import { dayNumber, dayText } from '../core/engine.js';

const $ = (id) => document.getElementById(id), root = document.documentElement;
const remember = (k, v) => { try { if (v === undefined) return localStorage.getItem(`loop-${k}`); localStorage.setItem(`loop-${k}`, v); } catch { /* private window */ } return null; };
const DRAW = { research, build, test, live, watch, review };

const app = {
  link: null, v: null, stage: 'start', id: null, flooded: false, flat: false, groundBox: h('div.ground', { id: 'ground' }), aiReady: false, aiVia: '', web: false, sample: null, key: '', recorded: null, busy: null, playing: false, opening: null, draft: '', asked: null, since: '', held: false, stale: false, lost: 0,
  canKey: root.dataset.key !== 'off',
  get selected() { return this.v?.strategies.find((s) => s.id === this.id) ?? this.v?.strategies.filter((s) => s.status !== 'retired').at(-1) ?? null; },

  // ---- moving around ----
  go(stage, id) { if (id) this.id = id; if (stage !== this.stage) $('toast').hidden = true; this.flooded = false; if (location.hash.slice(1) !== stage) location.hash = stage; else this.show(); if (id || stage !== this.last) scrollTo(0, 0); this.last = stage; this.moved = true; },
  show() {
    const want = location.hash.slice(1); this.stage = DRAW[want] ? want : this.v?.strategies?.length && want !== 'start' ? (this.v.strategies.some((s) => s.run) ? 'live' : 'research') : 'start';
    this.draw();
  },
  async refresh() { this.v = await this.link.view(); if (this.v.ai) { this.aiReady = this.v.ai.ready || this.aiVia === 'sample'; if (this.v.ai.ready) this.aiVia ||= 'server'; } this.draw(); },

  // ---- drawing ----
  draw() {
    const v = this.v, main = $('main');
    if (!v) return;
    if (this.held) { this.stale = true; this.bar(); return; } // a button is being pressed: taking it away now would lose the press
    const was = document.activeElement, inMain = was && main.contains(was), id = inMain && was.id, twins = (e) => [...main.querySelectorAll(e.tagName)].filter((x) => x.textContent === e.textContent), nth = inMain && !id ? twins(was).indexOf(was) : -1;
    const folds = new Map([...main.querySelectorAll('details[data-keep]')].map((d) => [d.dataset.keep, d.open])), slid = new Map([...main.querySelectorAll('.scroll[data-keep]')].map((d) => [d.dataset.keep, d.scrollLeft])), stay = this.stage === root.dataset.stage;
    root.dataset.stage = this.stage;
    if (v.waiting) { this.bar(); main.replaceChildren(h('header.top', {}, h('h1', {}, 'Waiting for prices'), h('p.lede', {}, `No price source answered, so the desk is closed and nothing trades. ${v.feed.why}`)), h('p', {}, 'It tries again every minute.')); return; }
    const open = v.strategies.filter((s) => s.status !== 'retired'), chooser = ['build', 'test'].includes(this.stage) && open.length > 1 && h('label.chooser', { for: 'which' }, 'Idea ', h('select', { id: 'which', onchange: (e) => { this.id = e.target.value; this.flooded = false; this.draw(); } }, open.map((s) => h('option', { value: s.id, selected: s.id === this.selected?.id }, s.title))));
    const body = this.stage === 'start' ? this.start() : DRAW[this.stage](v, this);
    main.replaceChildren(...[chooser, body].flat(9).filter(Boolean));
    if (stay) { for (const d of main.querySelectorAll('details[data-keep]')) d.open = folds.get(d.dataset.keep) ?? false; for (const d of main.querySelectorAll('.scroll[data-keep]')) d.scrollLeft = slid.get(d.dataset.keep) ?? 0; }
    this.bar(); this.ground();
    const title = main.querySelector('h1'), back = !this.moved && inMain ? (id ? $(id) : twins(was)[nth]) : null; title?.setAttribute('tabindex', '-1');
    if (back && back !== was) { back.focus({ preventScroll: true }); if (back.id === 'idea') back.setSelectionRange(back.value.length, back.value.length); } else if ((inMain || this.moved) && !main.contains(document.activeElement) && !document.querySelector('dialog[open]')) title?.focus({ preventScroll: true });
    this.moved = false;
  },
  bar() {
    const v = this.v, open = v.tickets ?? [], n = open.length;
    for (const a of document.querySelectorAll('[data-go]')) { const on = a.dataset.go === this.stage; a.setAttribute('aria-current', on ? 'step' : 'false'); }
    $('needs').hidden = !n; $('needs').replaceChildren(...(n ? [h('b', {}, `${many(n, 'request')} waiting for your yes`), h('div.row', {}, open.slice(0, 3).map((t) => btn(this.ticketName(t), () => this.openTicket(t.id), 'need')), n > 3 && h('span', {}, `and ${n - 3} more`))] : []));
    $('mode').textContent = v.mode === 'live' ? 'Live prices' : 'Recorded prices'; $('worth').textContent = v.waiting ? '' : usd(v.money.worth);
    $('day').textContent = v.waiting ? '' : date(v.today);
    $('money').textContent = v.waiting ? '' : usd(v.money.worth);
    $('steps').hidden = v.mode === 'live' || v.waiting; $('stop').disabled = !v.strategies?.some((s) => s.run);
    for (const b of $('steps').querySelectorAll('button')) b.disabled = v.atEnd || Boolean(this.busy);
    $('play').textContent = this.playing ? 'Pause' : 'Play'; $('play').disabled = v.atEnd;
    const bad = v.mode === 'live' && !v.waiting && (!v.feed.ok || Object.keys(v.feed.left ?? {}).length); $('feed').hidden = !bad;
    if (bad) $('feed').textContent = !v.feed.ok ? `Prices are not arriving since ${new Date(v.feed.since).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. Nothing trades until they do. ${v.feed.why}` : `No usable prices for ${Object.entries(v.feed.left).map(([m, w]) => `${m} (${w})`).join(', ')}. The other markets carry on.`;
  },
  ticketName(t) { const st = this.v.strategies.find((x) => x.id === t.strategy), s = st?.title; return { practice: st?.run ? 'Practise a changed version' : 'Start practice', live: 'Go live', trial: 'Try a new version beside it', swap: 'Replace the live version', renew: 'Renew', shares: 'Change the shares', stop: 'Was it wrong?' }[t.kind] + (s ? `: ${s}` : ''); },

  /** The first screen: one real idea, its ground, and the flood. */
  start() {
    const o = this.opening; if (!o) return [h('header.top', {}, h('h1', {}, 'Does your trading idea stay above water?'))];
    const total = o.search.heights.length, dry = (g) => g.heights.filter((x) => x > g.water).length, a = dry(o.search), b = dry(o.unseen), wet = this.flooded;
    return [h('section.hero', {}, this.groundBox, h('div.hero-text', {},
      h('h1', {}, wet ? (b ? `Only ${b} of ${total} stayed dry` : `All ${total} went under`) : 'Does your trading idea stay above water?'),
      h('p', {}, wet ? `The same ${total} ways, on prices from ${o.unseen.years}. Simply holding beat every one of them. That is why ideas get tested here before they get money.` : `Every point is one way to trade the same idea: buy Bitcoin and Ether when they break out. All were tested with costs on real prices from ${o.search.years}. Land beat simply holding, and ${a} of ${total} are land.`),
      h('div.act', {}, wet ? btn('Try your own idea', () => this.go('research'), 'main') : h('button.btn.water', { type: 'button', onclick: () => this.flood() }, 'Flood it with later prices'), wet ? btn('Show it again', () => this.flood(), 'quiet') : btn('Skip to the desk', () => this.go('research'), 'quiet')),
      h('p.fine', {}, 'Paper money only. Not investment advice.')))];
  },
  ground() {
    const st = this.selected, onStart = this.stage === 'start', wants = onStart ? this.opening : this.stage === 'test' && st?.exams[st.current]?.ok ? st : null;
    if (!wants) return;
    let g; if (onStart) { const o = this.opening; g = { key: 'opening', kind: o.kind, at: o.at, name: '55 and 20 days', a: o.search, b: o.unseen }; } else { const e = st.exams[st.current], c = st.versions.find((x) => x.id === st.current); g = { key: `${st.current}${e.day}`, kind: e.ground.kind, at: [c.spec.signal.a, c.spec.signal.b], name: 'Your version', a: e.ground, b: st.floods[st.current] ?? null }; }
    const K = KINDS[g.kind], words = { breakout: (a, b) => `${a}-day high, ${b}-day low`, trend: (a, b) => `${a} and ${b}-day averages`, momentum: (a, b) => `up ${b}% in ${a} days`, dip: (a, b) => `${b}% under the ${a}-day average` }[g.kind], data = { A: K.a, B: K.b, a: g.a, b: g.b, at: g.at, name: g.name, words, flooded: this.flooded };
    if (this.flat || this.no3d) { this.g3?.destroy(); this.g3 = null; this.shown = ''; this.groundBox.classList.add('is-flat'); return flatGround(this.groundBox, data); }
    this.groundBox.classList.remove('is-flat');
    if (!this.g3) { this.g3 = createGround(this.groundBox, { label: 'A landscape of every setting of this idea. Height is the Sharpe ratio after costs.' }); this.shown = ''; if (!this.g3) { this.no3d = true; return this.ground(); } }
    const key = g.key + Boolean(g.b); if (this.shown !== key) { this.g3.show({ ...data, flooded: this.flooded && !this.rising, grow: this.shown.replace(/(true|false)$/, '') !== g.key }); this.shown = key; }
    if (this.rising) { this.rising = false; this.g3.flood(true); }
  },
  async flood(st) {
    if (!this.flooded && st && !st.floods[st.current]) { const ok = await this.run('Testing all 169 settings on the later prices', () => this.link.do('person', 'flood', st.id)); if (!ok) return; }
    if (!st && !this.flooded && this.opening && this.link) this.link.do('person', 'saw', this.opening.spec).catch(() => {}); // seeing those answers counts as looking
    this.flooded = !this.flooded;
    if (this.g3 && !this.flat) { if (this.flooded) this.rising = true; else this.g3.flood(false); }
    this.draw();
    const r = this.groundBox.getBoundingClientRect(); if (r.top < 60 || r.bottom > innerHeight + 40) this.groundBox.scrollIntoView({ block: 'center', behavior: still() ? 'auto' : 'smooth' });
  },
  toggleFlat() { this.flat = !this.flat; this.draw(); },

  // ---- doing things ----
  /** Run something that takes a moment: say what is happening, and show any refusal in words. */
  async run(text, job, quiet = false) {
    if (this.busy) return null;
    this.busy = text; $('toast').hidden = true; $('busy').hidden = quiet; $('busy').firstElementChild.textContent = text;
    try { const out = await job(); this.v = await this.link.view(); return out ?? true; } catch (e) { this.say(e.message, true); return null; } finally { this.busy = null; $('busy').hidden = true; this.draw(); }
  },
  say(text, bad = false) { const t = $('toast'); t.textContent = text; t.classList.toggle('bad', bad); t.hidden = false; clearTimeout(this.toast); this.toast = setTimeout(() => { t.hidden = true; }, Math.max(4000, text.length * 70)); },
  thunk() { // a short low knock when something is approved, only if sound is on
    if (remember('sound') !== 'on') return;
    try { const a = new AudioContext(), o = a.createOscillator(), g = a.createGain(); o.frequency.setValueAtTime(150, a.currentTime); o.frequency.exponentialRampToValueAtTime(48, a.currentTime + 0.12); g.gain.setValueAtTime(0.35, a.currentTime); g.gain.exponentialRampToValueAtTime(0.001, a.currentTime + 0.2); o.connect(g).connect(a.destination); o.start(); o.stop(a.currentTime + 0.22); } catch { /* no sound here */ }
  },
  agentSide() { const l = this.link; return Object.fromEntries(['facts', 'events', 'propose', 'amend', 'suggest', 'doubt'].map((f) => [f, (...a) => l.do('agent', f, ...a)])); },
  async asker() {
    if (this.aiVia === 'sample') return async ({ system, user, schema, web }) => { const text = `${system}\n\n${user}\n\nAnswer with one JSON object in this form and nothing else:\n${JSON.stringify(schema)}`; try { return { json: await this.sample.json(text, web && this.sampleWeb ? { webSearch: true } : {}), model: 'Claude, through your account' }; } catch (e) { throw new Error({ rate_limited: 'Claude has had too many questions from you for now. Try again later', not_granted: 'Claude was not allowed on this page, so nothing was asked' }[e?.code] ?? `Claude did not answer. ${e?.message ?? ''}`); } };
    if (this.link.where === 'server') return (q) => this.link.ask(q);
    return claude({ key: () => this.key, browser: true });
  },
  cost(u) { return u ? ` It cost about $${u.dollars.toFixed(2)}.` : ''; },
  async idea(text, way) {
    this.asked = null;
    if (this.aiReady) return this.claudeIdeas(text);
    const r = await this.run('Turning it into rules', () => this.link.do('person', 'idea', text, way), true);
    if (!r) return;
    if (r.ask) { this.asked = { text, why: r.ask }; this.draw(); document.querySelector('.asked button')?.focus(); return; }
    this.draft = ''; this.go('build', r.id);
    if (r.already) this.say('You already have these exact rules, so here they are.');
  },
  async scan() {
    if (this.aiReady) return this.claudeIdeas('');
    const r = await this.run('Reading the facts and trying a few ideas on the older prices', () => this.link.do('person', 'scan'));
    if (r) this.say(`Tried ${r.tried} and kept ${r.ids.length}. ${r.above ? `${r.above} of them did better than holding on the older prices.` : 'None did better than holding on the older prices, so expect them to sink.'}`);
  },
  async claudeIdeas(topic) {
    const v = this.v, r = await this.run(topic ? 'Claude is reading the facts and your idea' : 'Claude is reading the facts and writing three ideas', async () => aiResearch({ ask: await this.asker(), agent: this.agentSide(), markets: v.markets, date: dayText(v.today), topic, web: this.web, lessons: v.strategies.flatMap((s) => s.lessons) }));
    if (!r) return;
    if (r.made.length) this.draft = '';
    if (!r.made.length) return this.say(`Nothing usable came back. ${r.refused[0] ?? ''}`, true);
    this.go('build', r.made[0]); this.say(`${many(r.made.length, 'idea')} added${r.refused.length ? `, ${r.refused.length} refused because the rules were not allowed` : ''}.${this.cost(r.usage)}`);
  },
  async playRecorded() {
    const rec = this.recorded, by = Object.fromEntries(rec.answers.map((a) => [a.role + (a.idea ?? ''), a.text]));
    const r = await this.run('Playing back a recorded AI run', async () => {
      const out = await aiResearch({ ask: async () => ({ json: JSON.parse(by.researcher), model: rec.model }), agent: this.agentSide(), markets: this.v.markets, date: rec.day, by: 'recorded' });
      const view = await this.link.view();
      for (const [k, id] of out.made.entries()) if (by[`skeptic${k}`]) await aiDoubt({ ask: async () => ({ json: JSON.parse(by[`skeptic${k}`]), model: rec.model }), agent: this.agentSide(), strategy: view.strategies.find((s) => s.id === id) });
      return out;
    });
    if (r) { this.go('build', r.made[0]); this.say(`${many(r.made.length, 'idea')} from a recorded run on ${date(dayNumber(rec.recorded))}. ${rec.how}`); }
  },
  async doubt(st) { const r = await this.run('The skeptic is looking for what is wrong with it', async () => aiDoubt({ ask: await this.asker(), agent: this.agentSide(), strategy: st })); if (r) this.say(`${many(r.count, 'doubt')} added.${this.cost(r.usage)}`); },
  async retune(st) { const r = await this.run('Claude is reading the results and lessons', async () => aiRetune({ ask: await this.asker(), agent: this.agentSide(), strategy: st, markets: this.v.markets })); if (r) this.say(`${r.ticket ? 'One change suggested. It waits for your yes.' : `No change. ${r.why}`}${this.cost(r.usage)}`); },
  async test(st) { this.flooded = false; const ok = await this.run('Testing it: older prices, later prices, 169 settings and 1,000 random copies', () => this.link.do('person', 'test', st.id)); if (ok) this.go('test', st.id); },
  async ask(kind, st, version) { const id = await this.run('Writing the request', () => this.link.do('person', 'ask', kind, st.id, version ?? (kind === 'renew' ? st.run.version : undefined)), true); if (id) this.openTicket(id); },
  openTicket(id) { const t = this.v.tickets.find((x) => x.id === id); if (t) { this.pause(); ticketSheet(this.v, structuredClone(t), this); } },
  async signed(t, st) { await this.refresh(); this.go(t.kind === 'stop' ? 'review' : 'live', st?.id); this.say({ practice: 'Practice starts with the next price.', live: 'It is live, inside your limits.', trial: 'The new version practises beside the live one.', swap: 'The new version took over.', renew: 'Renewed.', shares: 'The shares changed.', stop: 'It is over. The write-up is ready.' }[t.kind]); },
  edit(st) { editSheet(this.v, st, this); },
  choose: (st, id) => app.run('Switching', () => app.link.do('person', 'choose', st.id, id), true),
  look: async (st) => { const r = await app.run('Trying single changes on the older prices', () => app.link.do('person', 'look', st.id)); if (r) app.say(r.found ? `This helped most: ${low(r.found)}. ${r.ticket ? 'It waits for your yes.' : ''}` : 'No single change was clearly better.'); },
  hunting: (on) => app.run('', () => app.link.do('person', 'hunting', on), true),
  hunt: async () => { const n = await app.run('Trying 60 random ideas on the older prices', () => app.link.do('person', 'hunt', 60)); if (n) app.say(n === true ? 'None of the 60 was good enough.' : `${many(n, 'idea')} did well enough to show.`); },
  adopt: async (id) => { const made = await app.run('', () => app.link.do('person', 'adopt', id), true); if (made) app.go('build', made); },
  stop: (st) => askSheet('Stop it?', `It sells what it holds at ${app.v.mode === 'live' ? 'the last price that came in' : 'today’s close'} and goes back to paused. Starting again needs a new approval.`, 'Stop it', async () => { await app.link.do('person', 'stop', st.id, ''); await app.refresh(); }),
  drop: (st) => askSheet('Drop the new version?', 'Its practice ends. The live version carries on.', 'Drop it', async () => { await app.link.do('person', 'drop', st.id); await app.refresh(); }),
  retire: (st) => askSheet('Finish it?', 'It sells what it holds, closes for good and writes up what it taught.', 'Finish it', async () => { await app.link.do('person', 'retire', st.id, ''); await app.refresh(); app.go('review'); }),
  restart: () => { let day = app.v.starts?.[0]; const pick = app.v.starts?.length ? h('fieldset', {}, h('legend', {}, 'Start on'), h('div.ticks', {}, app.v.starts.map((d, k) => h('label.tick', { for: `day-${k}` }, h('input', { id: `day-${k}`, type: 'radio', name: 'day', checked: !k, onchange: () => { day = d; } }), date(dayNumber(d)))))) : null;
    askSheet('Start a new desk?', `${app.link.where === 'server' ? 'This desk is put aside in its folder and an empty one opens.' : 'This desk and its record are removed from this browser. Copy the record first if you want to keep it.'} Your lessons come with you, and so does the count of looks at the later prices.`, 'Start again', async () => { await app.link.reset(day); app.id = null; app.since = ''; await app.refresh(); app.go('research'); }, pick); },
  verify: async () => { const r = await app.run('Checking every line', async () => (await app.link.do('host', 'verify')) ?? 'fine', true); if (r) app.say(r === 'fine' ? `All ${app.v.record.count} lines add up.` : `The record does not add up: ${r}`, r !== 'fine'); },
  copyRecord: async () => { try { const lines = await app.link.do('host', 'lines'); await navigator.clipboard.writeText(lines.map((l) => JSON.stringify(l)).join('\n')); app.say(`${many(lines.length, 'line')} copied.`); } catch { app.say('The browser did not allow copying here.', true); } },
  async useKey(k) { if (this.link.where === 'server') this.aiReady = await this.link.key(k); else { this.key = k; this.aiReady = Boolean(k); } this.aiVia = this.aiReady ? 'key' : ''; this.draw(); this.say(this.aiReady ? 'Claude is connected. The key was not saved.' : 'The key is forgotten.'); },
  useSample() { this.aiVia = 'sample'; this.aiReady = true; this.draw(); this.say('Claude is connected through your account.'); },

  // ---- time, in the replay ----
  async next(days) {
    $('toast').hidden = true;
    const before = new Set(this.v.tickets.map((t) => t.id)), count = this.v.record.count, seen = this.v.notes.at(-1), on = this.v.strategies.some((s) => s.run);
    await this.run(days > 7 ? `Moving on ${days} days` : '', () => this.link.do('clock', 'next', days), days <= 7);
    const fresh = this.v.tickets.find((t) => !before.has(t.id)), last = this.v.notes.findLastIndex((n) => seen && n.day === seen.day && n.text === seen.text), loud = this.v.notes.slice(last + 1).findLast((n) => n.loud), news = digest(this.v.record.lines.filter((l) => l.n > count), this.v);
    if (fresh || loud) { this.pause(); this.say(`${news ? `${news} ` : ''}${loud ? loud.text : `Something needs you: ${this.ticketName(fresh)}.`}`); return false; }
    if (news && !this.playing) this.say(news);
    if (!on && days <= 7 && !this.playing) this.say('Time moved on. Nothing is running, so nothing traded.');
    return !this.v.atEnd;
  },
  async play() { if (this.playing) return this.pause(); this.playing = true; while (this.playing) { if (document.querySelector('dialog[open]') || !(await this.next(1))) break; await new Promise((r) => setTimeout(r, 90)); } this.pause(); },
  pause() { if (this.playing) { this.playing = false; this.bar(); } },
};

function menu() {
  const reach = app.sample || app.canKey, m = $('menu'), close = () => { m.open = false; }, item = (t, f) => h('button', { type: 'button', onclick: () => { close(); f(); } }, t), sound = remember('sound') === 'on', other = app.v.mode === 'live' ? 'replay' : 'live';
  $('menu-items').replaceChildren(...[reach && item(app.aiReady ? 'AI: connected' : 'Connect an AI', () => aiSheet(app)), item('Desk limits', () => limitsSheet(app.v, app)), item(sound ? 'Sound: on' : 'Sound: off', () => { remember('sound', sound ? 'off' : 'on'); app.thunk(); app.say(sound ? 'Sound is off.' : 'A short knock now marks each approval.'); }),
    app.link.where === 'browser' && root.dataset.live !== 'off' && item(other === 'live' ? 'Switch to live prices' : 'Switch to the replay', () => { remember('mode', other); location.reload(); }), item('See the first screen again', () => app.go('start')),
    item('Start a new desk', () => app.restart())].filter(Boolean));
}

async function boot() {
  const json = async (p) => { try { const r = await fetch(p); return r.ok ? await r.json() : null; } catch { return null; } };
  [app.opening, app.recorded] = await Promise.all([json('./data/opening.json'), json('./data/recorded-ai.json')]);
  if (app.recorded) app.recorded.n = dayNumber(app.recorded.day);
  addEventListener('hashchange', () => { app.flooded = false; app.show(); });
  app.v = { mode: remember('mode') === 'live' ? 'live' : 'replay', waiting: false, tickets: [], strategies: [], money: {}, today: 0, feed: { ok: true } };
  if (app.opening && !location.hash) { app.stage = 'start'; $('main').replaceChildren(...app.start()); app.ground(); }
  let queued = false;
  const changed = () => { if (queued || app.busy) return; queued = true; setTimeout(async () => { queued = false; if (!app.busy && !document.querySelector('dialog[open]')) await app.refresh().catch((e) => app.say(e.message, true)); }, 150); };
  try { app.link = await connect({ mode: root.dataset.live === 'off' ? 'replay' : app.v.mode, changed }); } catch (e) {
    $('main').replaceChildren(h('header.top', {}, h('h1', {}, e.locked ? 'Open it from the terminal' : 'The desk could not open'), h('p.lede', {}, e.locked ? 'This app only answers a browser that was let in once. Look at the window where you started it: it prints an address to open, and a new one each time one is used.' : e.message)), !e.locked && location.hash !== '#start' ? h('div.act', {}, btn('Use the replay instead', () => { remember('mode', 'replay'); location.reload(); }, 'main')) : '');
    return;
  }
  app.link.note = (t) => app.say(t, true);
  root.classList.add('ready');
  const wasStart = !location.hash;
  await app.refresh();
  if (app.v.record) { const n = Number(remember(`seen-${app.v.mode}`)); if (n > 0 && n < app.v.record.count) app.since = digest(app.v.record.lines.filter((l) => l.n > n), app.v); }
  if (wasStart && !app.v.strategies?.length) app.stage = 'start'; else app.show();
  $('d1').onclick = () => app.next(1); $('d7').onclick = () => app.next(7); $('play').onclick = () => app.play();
  $('stop').onclick = () => askSheet('Stop everything?', 'Every strategy sells what it holds at the current price and goes back to paused.', 'Stop everything', async () => { const n = await app.link.do('person', 'stopAll'); await app.refresh(); app.say(`${many(n, 'strategy', 'strategies')} stopped.`); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('menu').open) { $('menu').open = false; $('menu').firstElementChild.focus(); } });
  $('main').addEventListener('pointerdown', (e) => { if (e.target.closest('button, a, select, input, summary')) app.held = true; });
  for (const k of ['pointerup', 'pointercancel']) addEventListener(k, () => setTimeout(() => { app.held = false; if (app.stale) { app.stale = false; app.draw(); } }));
  addEventListener('pagehide', () => { if (app.v?.record) remember(`seen-${app.v.mode}`, String(app.v.record.count)); });
  $('menu').addEventListener('toggle', () => { if ($('menu').open) menu(); });
  addEventListener('click', (e) => { if (!$('menu').contains(e.target)) $('menu').open = false; });
  try { const c = globalThis.claude?.use, s = c && await globalThis.claude.use('sample'); if (s) { app.sample = s; app.sampleWeb = Boolean((await s.limits?.())?.webSearch); } } catch { /* not in claude.ai */ }
}
// a phone can take the graphics away and give them back. Try again twice, then show the numbers
app.groundBox.addEventListener('ground-lost', () => { app.g3 = null; app.shown = ''; if (++app.lost > 2) app.no3d = true; setTimeout(() => app.draw(), app.no3d ? 0 : 700); });
globalThis.loop = root.dataset.debug ? app : undefined;
boot();
export { pct, still };
