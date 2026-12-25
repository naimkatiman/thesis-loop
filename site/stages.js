// The six stages. Each function draws one screen from the view; nothing here decides anything.

import { h, btn, pct, usd, price, two, date, many, low, mark, fold, out, chart, spark } from './parts.js';
import { KINDS } from '../core/rules.js';
import { TAGS } from '../core/review.js';

export const STAGES = [['research', 'Research'], ['build', 'Build'], ['test', 'Test'], ['live', 'Trade'], ['watch', 'Watch'], ['review', 'Review']];
const STATUS = { paused: 'Paused', practice: 'Practising', live: 'Live, paper money', halted: 'Stopped', retired: 'Finished' };
const VERDICT = { stands: 'It stands', shaky: 'Promising', weak: 'Not good enough', sinks: 'It sinks' };
export const SOURCES = { house: 'Built-in researcher', ai: 'AI researcher', recorded: 'Recorded AI run', you: 'Your idea', search: 'Found by the search' };
export const badge = (st) => h(`span.badge.${st.status}`, {}, STATUS[st.status]);
const verdictOf = (st) => st.exams[st.current]?.verdict;
const cur = (st) => st.versions.find((v) => v.id === st.current);
const rules = (lines) => h('dl.rules', {}, lines.map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v))));
const nothing = (text, ...more) => h('div.empty', {}, h('p', {}, text), ...more);
const head = (title, text, ...more) => h('header.top', {}, h('h1', {}, title), text && h('p.lede', {}, text), ...more);

// ---- 1 ----
export function research(v, app) {
  const cell = (m, k) => v.facts.find((f) => f.id === `${m}.${k}`)?.value, open = v.strategies.filter((s) => s.status !== 'retired');
  const input = h('input', { id: 'idea', type: 'text', maxLength: 300, autocomplete: 'off', placeholder: 'Bitcoin will break out to new highs', 'aria-label': 'What do you think will happen?' });
  const recorded = app.recorded && v.today === app.recorded.n && !v.strategies.some((s) => s.source.by === 'recorded');
  return [
    head('What do you think will happen?', `Say it in your own words and get rules you can test. ${app.aiReady ? 'Claude reads it.' : 'Without an AI, words like breakout, dip, trend, short or beats are matched.'}`,
      h('form.ask', { onsubmit: (e) => { e.preventDefault(); if (input.value.trim()) app.idea(input.value.trim()); } }, input, h('button.btn.main', { type: 'submit' }, 'Make rules')),
      h('p.or', {}, 'No idea yet? ', btn(app.aiReady ? 'Ask Claude for three' : 'Find ideas in the facts', () => app.scan(), 'link'), recorded && [' or ', btn('see what an AI wrote for this day', () => app.playRecorded(), 'link')])),
    h('section', {}, h('h2', {}, `Ideas on the desk`), open.length ? h('ul.ideas', {}, [...open].reverse().map((s) => h('li', {}, h('button.idea', { type: 'button', onclick: () => app.go(s.exams[s.current] ? 'test' : 'build', s.id) },
      h('b', {}, s.title), h('span.sub', {}, `${SOURCES[s.source.by]}, ${date(s.day, false)}. ${cur(s).name}`), h('span.tags', {}, badge(s), verdictOf(s) && h(`span.badge.${verdictOf(s)}`, {}, VERDICT[verdictOf(s)])))))) : nothing('None yet. Everything you add here stays paused until you approve it.')),
    h('section', {}, h('h2', {}, `The facts on ${date(v.today)}`), h('div.scroll', {}, h('table.facts', {}, h('thead', {}, h('tr', {}, ['Market', 'Price', '30 days', '90 days', '1 year', 'From 200-day average', 'Half a year'].map((t, k) => h(k ? 'th.n' : 'th', { scope: 'col' }, t)))),
      h('tbody', {}, v.markets.filter((m) => v.prices[m].now).map((m) => h('tr', {}, h('th', { scope: 'row' }, m), h('td.n', {}, price(v.marks?.[m] ?? v.prices[m].now)), ['30d', '90d', '365d', 'avg200'].map((k) => h('td.n', {}, pct(cell(m, k)))), h('td', {}, spark(v.prices[m].year)))))))),
    h('section', {}, h('h2', {}, 'What happened lately'), v.events.length ? h('ul.news', {}, [...v.events].reverse().slice(0, 8).map((e) => h('li', {}, h('time', {}, date(e.n, false)), h('span', {}, out(e.url, e.title), h('small', {}, ` ${e.source}`))))) : nothing('No events in the last 90 days.'),
      h('p.fine', {}, v.mode === 'replay' ? 'Real events, retold in our own words with a link to the source. An event counts from the day after it happened.' : 'Headlines are shown as they were published. Nothing in them can start, approve or change a trade.')),
  ];
}

// ---- 2 ----
export function build(v, app) {
  const st = app.selected; if (!st) return noIdea(app, 'Nothing to build yet');
  const c = cur(st), running = st.run ?? st.challenger, cites = (list) => h('ul', {}, list.map((f) => h('li', {}, out(f.url, f.text))));
  return [
    head(st.title, st.claim.replace(/[.\s]+$/, '') === st.title.replace(/[.\s]+$/, '') ? '' : st.claim, h('p.meta', {}, badge(st), ` ${SOURCES[st.source.by]}${st.source.model ? ` (${st.source.model})` : ''}, ${date(st.day)}`)),
    (st.for.length || st.against.length) ? h('section.cols', {}, h('div', {}, h('h2', {}, 'Speaks for it'), cites(st.for)), h('div', {}, h('h2', {}, 'Speaks against it'), st.against.length ? cites(st.against) : h('p', {}, 'Nothing was given. That is a warning in itself.'))) : null,
    st.notes.length ? h('section', {}, h('ul.notes', {}, st.notes.map((n) => h('li', {}, n)))) : null,
    st.dropped ? h('p.fine', {}, `${many(st.dropped, 'reference')} pointed at facts that do not exist, so ${st.dropped === 1 ? 'it was' : 'they were'} left out.`) : null,
    st.web?.length ? h('section', {}, h('h2', {}, 'Pages the AI read'), h('ul.news', {}, st.web.map((w) => h('li', {}, out(w.url, w.title)))), h('p.fine', {}, 'Not checked by this app.')) : null,
    st.doubts?.lines.length ? h('section.doubts', {}, h('h2', {}, 'What the skeptic says'), h('ul', {}, st.doubts.lines.map((l) => h('li', {}, l)))) : null,
    h('section', {}, h('div.row', {}, h('h2', {}, `The rules, version ${c.n}`), st.status !== 'retired' && btn('Change them', () => app.edit(st), 'quiet'), app.aiReady && !st.doubts && st.status !== 'retired' && btn('Ask the skeptic', () => app.doubt(st), 'quiet')), rules(c.lines), h('p.fine', {}, 'Fingerprint ', h('code', {}, c.id), '. An approval names this exact fingerprint, so changed rules always need a new one.')),
    h('div.act', {}, st.status !== 'retired' && btn(st.exams[c.id] ? 'See the test' : 'Test it', () => (st.exams[c.id] ? app.go('test') : app.test(st)), 'main'), running && h('span.fine', {}, `Version ${st.versions.find((x) => x.id === running.version).n} is running.`)),
    st.versions.length > 1 ? h('section', {}, h('h2', {}, 'Versions'), h('ol.versions', {}, [...st.versions].reverse().map((x) => h('li', { class: x.id === st.current ? 'on' : null }, h('div.row', {}, h('b', {}, `${x.n}. ${x.why}`), h('span.fine', {}, `${x.by === 'person' ? 'You' : 'Agent'}, ${date(x.day, false)}`), x.id !== st.current && !st.run && st.status !== 'retired' && btn('Use this one', () => app.choose(st, x.id), 'quiet')), x.diff.map(([k, a, b]) => h('p.diff', {}, h('span', {}, k), h('del', {}, a), h('ins', {}, b))))))) : null,
  ];
}

// ---- 3 ----
export function test(v, app) {
  const st = app.selected; if (!st) return noIdea(app, 'Nothing to test yet');
  const c = cur(st), e = st.exams[c.id];
  if (!e) return [head(st.title, 'This version has not been tested yet.'), h('div.act', {}, btn('Test it', () => app.test(st), 'main'))];
  if (!e.ok) return [head(st.title, e.why)];
  const f = st.floods[c.id], K = KINDS[e.ground.kind], dry = (g) => g.heights.filter((x) => x > g.water).length, a = dry(e.ground), b = f && dry(f), total = e.ground.heights.length, wet = app.flooded && f;
  const period = (p) => `${date(p.from)} to ${date(p.to)}`, stale = v.today - e.day;
  const box = (title, p) => h('div', {}, h('h3', {}, title), h('p.fine', {}, period(p)), chart({ yours: p.curve, other: p.holdCurve, from: p.from, to: p.to, name: 'This version' }), h('p.nums', {}, `${many(p.trades, 'trade')}, ${p.wins} won. Worst fall ${p.fall.toFixed(0)}%, against ${p.holdFall.toFixed(0)}% for holding. Costs ${usd(p.fees)}.`));
  const next = st.status === 'paused' || st.status === 'halted' ? (c.practised >= v.policy.practiceDays ? btn('Ask to go live', () => app.ask('live', st), 'main') : btn('Ask to start practice', () => app.ask('practice', st), 'main')) : null;
  return [
    h('header.top.verdict', {}, h('p.meta', {}, `${st.title}, version ${c.n}`), h('h1', {}, wet ? (b ? `On unseen prices, ${b} of ${total} versions stay above water` : `On unseen prices, all ${total} versions go under`) : `${a} of ${total} versions of this idea are above water`),
      h('p.lede', {}, wet ? `The water is higher because it is measured on other prices, ${period(e.unseen)}. Settings that shone on old prices rarely keep their height.` : `Each point is one setting, tested with costs on prices from ${period(e.search)}. Water is the better of holding these markets and holding cash.`)),
    h('div.ground-wrap', {}, app.groundBox, h('div.act.over', {}, h('button.btn.water', { type: 'button', onclick: () => app.flood(st) }, wet ? 'Back to the old prices' : f ? 'Flood it again' : 'Flood it with prices it never saw'), btn(app.flat ? 'Show in 3D' : 'Show the numbers', () => app.toggleFlat(), 'quiet'))),
    !f && h('p.fine', {}, `Flooding shows how all ${total} settings did on the unseen prices. After that, picking a better one is no longer a fair test, so new versions of this idea are marked down for ${total} extra looks.`),
    h('section', {}, h('h2', {}, `${VERDICT[e.verdict]}: ${e.checks.length - e.failed} of ${e.checks.length} checks passed`), h('ul.checks', {}, e.checks.map((k) => h('li', { class: k.pass ? 'pass' : 'fail' }, mark(k.pass), h('span', {}, h('b', {}, k.name), h('span.sr', {}, k.pass ? ' passed. ' : ' failed. '), h('small', {}, k.say))))),
      h('p.fine', {}, `Tested on ${date(e.day)}${stale > 30 ? `, ${stale} days ago. ` : '. '}`, stale > 30 && btn('Test again with the newest prices', () => app.test(st), 'link'))),
    h('div.act', {}, next, btn('Change the rules', () => app.go('build'), 'quiet')),
    h('section.cols', {}, box('Prices used to find it', e.search), box('Prices it never saw', e.unseen)),
    fold('How the test works, and what it cannot tell you', h('ul', {}, [
      'Every trade is decided on a daily close and filled at that close, plus 0.05% slippage and a 0.26% fee each way. Shorts also pay 0.03% a day.',
      `The unseen prices start on ${date(v.split)}. The agents never hear how an idea did there. ${many(v.looks, 'version')} on this desk ${v.looks === 1 ? 'has' : 'have'} been checked on them so far, and each one makes a lucky pass more likely, so the bar rises.`,
      'The random copies make the same number of trades, for the same number of days, at random times. In a rising market they rise too, so beating them needs more than being there.',
      'An AI may already know what happened on these dates. That is why passing is a reason to practise, and never proof.',
      'Only one price a day is used. Moves inside a day, empty order books and failed exchanges are not in it.',
    ].map((t) => h('li', {}, t)))),
  ];
}

// ---- 4 ----
const dist = (w) => `${w.act === 'enter' ? (w.side === 'short' ? 'Shorts' : 'Buys') : w.side === 'short' ? 'Buys back' : 'Sells'} on a close ${w.level > w.price ? 'above' : 'below'} ${price(w.level)}`;
function runCard(v, st, r, app, title) {
  const ver = st.versions.find((x) => x.id === r.version);
  return h('article.run', {}, h('div.row', {}, h('h2', {}, btn(title ?? st.title, () => app.go('build', st.id), 'plain')), badge({ status: r.mode })),
    h('p.fine', {}, `Version ${ver.n}. ${ver.name}. Day ${r.days}${r.mode === 'live' ? `, approved until ${date(r.until)}` : ''}`),
    h('div.figures', {}, fig(usd(r.value), r.mode === 'live' ? 'worth now' : 'pretend money'), fig(pct(r.gain), 'since it started'), fig(pct(r.hold), 'if you had held'), r.mode === 'live' ? fig(`${r.fall.toFixed(1)}% of ${r.terms.fall}%`, 'loss limit used') : fig(`${Math.min(r.days, v.policy.practiceDays)} of ${v.policy.practiceDays}`, 'practice days')),
    r.curve.length > 3 && chart({ yours: r.curve, from: r.start, to: v.today, name: 'Value' }),
    r.open.length ? h('ul.open', {}, r.open.map((p) => h('li', {}, h('b', {}, `${p.side === 'short' ? 'Short ' : ''}${p.market}`), ` ${usd(p.worth)}, ${pct(p.pct)} since ${date(p.day, false)} at ${price(p.entry)}`))) : h('p', {}, 'Holding cash.'),
    r.waiting.length ? h('div', {}, h('h3', {}, 'What its rule is waiting for'), h('ul.waiting', {}, r.waiting.map((w) => h('li', {}, h('b', {}, w.market), ' ', w.level ? [dist(w), h('span.away', {}, `${Math.abs(w.away).toFixed(1)}% away`)] : low(w.note))))) : h('p.fine', {}, 'A pair acts on two prices at once, so there is no single level to wait for.'));
}
const fig = (n, l) => h('div', {}, h('b', {}, n), h('span', {}, l));

export function live(v, app) {
  const on = v.strategies.filter((s) => s.run), stopped = v.strategies.filter((s) => s.status === 'halted'), liveOnes = on.filter((s) => s.run.mode === 'live');
  return [
    head(liveOnes.length ? `${many(liveOnes.length, 'strategy', 'strategies')} trading paper money` : on.length ? 'Practising, nothing at stake' : 'Nothing is trading', liveOnes.length ? `The desk holds ${usd(v.money.worth)}, ${usd(v.money.free)} of it free. It started with ${usd(v.money.start)}.` : 'A tested version practises with pretend money first. After 20 days you can put desk money behind it, inside limits you set.'),
    v.money.curve.length > 5 && v.money.curve.some((x) => x !== v.money.start) ? chart({ yours: v.money.curve, from: v.today - v.money.curve.length + 1, to: v.today, name: 'The desk' }) : null,
    stopped.map((s) => h('div.alert', {}, h('p', {}, h('b', {}, s.title), ` was stopped on ${date(s.halted.day)}. ${s.halted.why}.`), h('div.row', {}, btn('Look at it', () => app.go('test', s.id), 'quiet'), btn('Finish it and write it up', () => app.retire(s), 'quiet')))),
    on.map((s) => [runCard(v, s, s.run, app), h('div.act', {}, s.run.mode === 'practice' && (s.run.days >= v.policy.practiceDays || s.versions.find((x) => x.id === s.run.version).practised >= v.policy.practiceDays) && btn('Ask to go live', () => app.ask('live', s), 'main'), btn('Stop it', () => app.stop(s), 'quiet'), btn('Finish it and write it up', () => app.retire(s), 'quiet')), s.challenger && runCard(v, s, s.challenger, app, 'New version, practising beside it')]),
    !on.length && !stopped.length && nothing(v.strategies.length ? 'Test an idea, then ask to start practice.' : 'It starts with an idea. Test it, then ask to start practice.', btn('Go to research', () => app.go('research'), 'main')),
    h('p.fine', {}, 'Paper money only. This app has no code that can send an order to a broker or an exchange.'),
  ];
}

// ---- 5 ----
export function watch(v, app) {
  const on = v.strategies.filter((s) => s.run), k = v.hunt;
  return [
    head(on.length ? 'Watching for a reason to look again' : 'Nothing to watch yet', 'News, price moves and dates start a review. A review may suggest one change. Nothing changes until you sign it.'),
    on.length ? h('section', {}, h('h2', {}, 'What starts a review'), h('ul.ideas', {}, on.map((s) => { const ver = s.versions.find((x) => x.id === s.run.version); return h('li.plain', {}, h('b', {}, s.title), h('span.sub', {}, ver.lines.filter(([a]) => a === 'Review' || a === 'Wrong if').map(([a, b]) => `${a === 'Review' ? 'Looks again' : 'Wrong if'} ${low(b)}.`).join(' ')), h('span.tags', {}, btn('Look now', () => app.look(s), 'quiet'), app.aiReady && btn('Ask Claude for one change', () => app.retune(s), 'quiet'))); }))) : nothing('Start practice on an idea and it will be watched every day.'),
    h('section', {}, h('h2', {}, 'Reviews'), v.reviews.length ? h('ul.log', {}, [...v.reviews].reverse().slice(0, 14).map((r) => h('li', {}, h('time', {}, date(r.day, false)), h('span', {}, h('b', {}, r.title), ` Looked because ${r.cause}. `, r.found ? `Of ${r.tried} single changes, this helped most: ${low(r.found)}.` : `None of ${r.tried} single changes was clearly better.`)))) : nothing('None so far.')),
    h('section', {}, h('div.row', {}, h('h2', {}, 'Search for new ideas'), h('label.switch', {}, h('input', { id: 'hunting', type: 'checkbox', checked: k.on, onchange: (e) => app.hunting(e.target.checked) }), 'Keep searching every day'), btn('Try 60 now', () => app.hunt(), 'quiet')),
      h('p', {}, k.tried ? `${k.tried.toLocaleString('en-US')} random ideas tried on the old prices. ${k.kept.length ? 'These did best there. Most will fail on the unseen prices, because somebody always wins a big enough lottery.' : 'None was good enough to show.'}` : 'It writes random rules and keeps the few that did well on the old prices in both halves, after costs.'),
      k.kept.length ? h('ul.ideas', {}, k.kept.map((x) => h('li.plain', {}, h('b', {}, x.name), h('span.sub', {}, `Sharpe ${two(x.sharpe)}, water line ${two(x.water)}, ${many(x.trades, 'trade')}`), h('span.tags', {}, btn('Put it on the desk', () => app.adopt(x.id), 'quiet'))))) : null),
  ];
}

// ---- 6 ----
export function review(v, app) {
  const done = v.strategies.filter((s) => s.final), all = v.strategies.flatMap((s) => s.lessons.map((l) => ({ ...l, title: s.title }))).sort((a, b) => b.day - a.day), tags = all.reduce((o, l) => ({ ...o, [l.tag]: (o[l.tag] ?? 0) + 1 }), {});
  return [
    head(all.length ? `${many(all.length, 'closed trade')}, ${many(all.length, 'lesson')}` : 'No lessons yet', all.length ? 'Every closed trade leaves one lesson. The next ideas are written with these in mind.' : 'Every closed trade leaves a lesson here, and every finished strategy a write-up.'),
    all.length ? h('div.tagline', {}, Object.entries(tags).sort((a, b) => b[1] - a[1]).map(([t, n]) => h('span', {}, h('b', {}, n), ` ${low(TAGS[t])}`))) : null,
    done.map((s) => { const f = s.final; return h('article.final', {}, h('h2', {}, s.title), h('p.big', {}, f.verdict), h('div.figures', {}, fig(pct(f.gain), `in ${many(f.days, 'day')}`), fig(pct(f.hold), 'if you had held'), fig(`${f.wins} of ${f.trades}`, 'trades won'), fig(usd(f.fees), 'paid in costs')),
      h('p', {}, `${f.reason}. ${f.expected ? `On old prices it had a Sharpe of ${two(f.expected.search)}, and ${two(f.expected.unseen)} on the unseen ones.` : ''} ${f.refusals ? `Your limits cut ${many(f.refusals, 'order')}.` : ''}`), h('h3', {}, 'For the next idea'), h('ul', {}, f.next.map((n) => h('li', {}, n.text)))); }),
    all.length ? h('section', {}, h('h2', {}, 'Lessons'), h('ul.log', {}, all.slice(0, 30).map((l) => h('li', {}, h('time', {}, date(l.day, false)), h('span', {}, h('b', {}, l.was), h('span.sub', {}, `${l.title}${l.mode === 'practice' ? ', practice' : ''}`), ` ${l.text}`, l.after && h('small', {}, l.after)))))) : nothing('Move the days on while something is practising.'),
    all.length ? h('div.act', {}, btn('Find the next idea with these lessons', () => app.go('research'), 'main')) : null,
    h('section', {}, h('div.row', {}, h('h2', {}, 'The record'), btn('Check it', () => app.verify(), 'quiet'), btn('Copy it', () => app.copyRecord(), 'quiet')), h('p', {}, `${many(v.record.count, 'line')}. Each carries the fingerprint of the one before, so a changed line shows.`),
      h('ul.log.small', {}, [...v.record.lines].reverse().slice(0, 25).map((l) => h('li', {}, h('time', {}, date(l.day, false)), h('span', {}, recordText(l, v))))))
  ];
}
function recordText(l, v) {
  const d = l.data, s = v.strategies.find((x) => x.id === d.strategy)?.title ?? '', who = { person: 'You', agent: 'An agent', clock: 'The desk' }[l.by];
  const say = { opened: () => 'The desk opened', idea: () => `${who} added "${s}"`, version: () => `${who} wrote a new version of "${s}"`, exam: () => `Tested "${s}"`, asked: () => `${who} asked ${l.by === 'person' ? 'to' : 'you to'} ${{ practice: 'start practice', live: 'go live', trial: 'try a new version', swap: 'replace the live version', renew: 'renew', shares: 'change the shares', stop: 'end it' }[d.kind]}${s ? ` with "${s}"` : ''}`, signed: () => `You signed: ${({ practice: 'practice', live: 'live money', trial: 'a trial', swap: 'a new version', renew: 'a renewal', shares: 'new shares', stop: 'the end' })[d.kind]}${s ? ` for "${s}"` : ''}`, declined: () => `You said no${s ? ` to "${s}"` : ''}`, started: () => `Started "${s}" (${d.mode === 'live' ? 'live' : 'practice'})`, ended: () => `Ended "${s}": ${low(d.why ?? '')}`, order: () => `${d.act === 'short' ? 'Shorted' : 'Bought'} ${d.market} for ${usd(d.amount)}`, trade: () => `Closed ${d.market}: ${usd(d.gain, 2)}`, refused: () => `Cut an order in ${d.market} from ${usd(d.asked)} to ${usd(d.allowed)}: ${low(d.why ?? '')}`, halted: () => `Stopped "${s}": ${low(d.why ?? '')}`, looked: () => `Reviewed "${s}"`, flooded: () => `You looked at every setting of "${s}" on the unseen prices`, limits: () => 'You changed the desk limits', terms: () => 'You changed the terms of a request', stopped: () => d.all ? 'You stopped everything' : `You stopped "${s}"`, retired: () => `Finished "${s}"`, doubted: () => `The skeptic wrote about "${s}"`, search: () => `You switched the search ${d.on ? 'on' : 'off'}`, away: () => `The app was off for ${many(d.days, 'day')}`, resumed: () => 'Opened again after an unfinished save' }[l.type];
  return say ? say() : l.type;
}

const noIdea = (app, title) => [head(title, 'Start with an idea. It can be a feeling: rules and tests come after.'), h('div.act', {}, btn('Go to research', () => app.go('research'), 'main'))];
