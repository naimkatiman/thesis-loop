// The six stages. Each function draws one screen from the view; nothing here decides anything.

import { h, btn, pct, usd, price, two, date, many, low, mark, fold, out, chart, spark, wire } from './parts.js';
import { KINDS } from '../core/rules.js';
import { TAGS, count } from '../core/review.js';

export const STAGES = [['research', 'Research'], ['build', 'Build'], ['test', 'Test'], ['live', 'Trade'], ['watch', 'Watch'], ['review', 'Review']];
const STATUS = { paused: 'Paused', practice: 'Practising', live: 'Live, paper money', halted: 'Stopped', retired: 'Finished' };
const VERDICT = { stands: 'It stands', shaky: 'Promising', thin: 'Too few trades to tell', weak: 'Not good enough', sinks: 'It sinks' };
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
  const input = h('input', { id: 'idea', type: 'text', maxLength: 300, autocomplete: 'off', value: app.draft ?? '', placeholder: 'Bitcoin will break out to new highs', 'aria-label': 'What do you think will happen?', oninput: (e) => { app.draft = e.target.value; app.asked = null; } });
  const recorded = app.recorded && v.today === app.recorded.n && !v.strategies.some((s) => s.source.by === 'recorded');
  const lessons = count([...(v.old ?? []), ...v.strategies.flatMap((s) => s.lessons)]), carried = [lessons.whipsaw >= 2 && `trades flipped too soon ${lessons.whipsaw} times, so new built-in ideas wait longer before they sell`, lessons.gaveback >= 2 && `trades gave most of a gain back ${lessons.gaveback} times, so new built-in ideas get a trailing stop`].filter(Boolean);
  return [
    head(v.atEnd ? 'The recorded prices end here' : 'What do you think will happen?', v.mode === 'replay' ? (v.atEnd ? `It is ${date(v.today)}, the last recorded day. You can still test ideas. To trade again, start a new desk: your lessons come with you.` : `It is ${date(v.today)} on this desk. Everything after that is hidden until you move the days on.`) : 'Say it in your own words and get rules you can test.', v.atEnd && h('div.act', {}, btn('Start a new desk', () => app.restart(), 'main')),
      h('form.ask', { onsubmit: (e) => { e.preventDefault(); if (input.value.trim()) app.idea(input.value.trim()); } }, input, h('button.btn.main', { type: 'submit' }, 'Make rules')),
      app.asked && h('div.asked', { role: 'alert' }, h('b', {}, app.asked.why), h('div.act', {}, btn('Up', () => app.idea(app.asked.text, 'up'), 'quiet'), btn('Down', () => app.idea(app.asked.text, 'down'), 'quiet'))),
      h('p.or', {}, 'No idea yet? ', btn(app.aiReady ? 'Ask Claude for three' : 'Find ideas in the facts', () => app.scan(), 'link'), recorded && [' or ', btn('see what an AI wrote for this day', () => app.playRecorded(), 'link')])),
    carried.length ? h('p.lesson', {}, h('b', {}, 'Learned so far: '), `${carried.join('. Also, ')}.`) : null,
    h('section', {}, h('h2', {}, `Ideas on the desk`), open.length ? h('ul.ideas', {}, [...open].reverse().map((s) => h('li', {}, h('button.idea', { type: 'button', onclick: () => app.go(s.run ? 'live' : s.exams[s.current] ? 'test' : 'build', s.id) },
      h('b', {}, s.title), h('span.sub', {}, `${SOURCES[s.source.by]}, ${date(s.day, false)}. ${cur(s).name}`), h('span.tags', {}, badge(s), verdictOf(s) && h(`span.badge.${verdictOf(s)}`, {}, score(s.exams[s.current]))))))) : nothing('None yet. Everything you add here stays paused until you approve it.')),
    h('section', {}, h('h2', {}, `The facts on ${date(v.today)}`), h('div.scroll', { 'data-keep': 'facts' }, h('table.facts', {}, h('thead', {}, h('tr', {}, ['Market', 'Price', '30 days', '90 days', '1 year', 'From 200-day average', 'Half a year'].map((t, k) => h(k && k < 6 ? 'th.n' : 'th', { scope: 'col' }, t)))),
      h('tbody', {}, v.markets.filter((m) => v.prices[m].now).map((m) => h('tr', {}, h('th', { scope: 'row' }, m), h('td.n', {}, price(v.marks?.[m] ?? v.prices[m].now)), ['30d', '90d', '365d', 'avg200'].map((k) => h('td.n', {}, pct(cell(m, k)))), h('td', {}, spark(v.prices[m].year)))))))),
    h('section', {}, h('h2', {}, 'What happened lately'), v.events.length ? h('ul.news', {}, [...v.events].reverse().slice(0, 8).map((e) => h('li', {}, h('time', {}, date(e.n, false)), h('span', {}, out(e.url, e.title), h('small', {}, ` ${e.source}`))))) : nothing('No events in the last 90 days.'),
      h('p.fine', {}, v.mode === 'replay' ? 'Real events, retold in our own words with a link to the source. An event counts from the day after it happened.' : 'Headlines are shown as they were published. Nothing in them can approve or change a trade.')),
  ];
}
const score = (e) => `${VERDICT[e.verdict]}, ${e.checks.length - e.failed} of ${e.checks.length}`;

// ---- 2 ----
export function build(v, app) {
  const st = app.selected; if (!st) return noIdea(app, 'Nothing to build yet');
  const c = cur(st), e = st.exams[c.id], done = st.status === 'retired', cites = (list) => h('ul', {}, list.map((f) => h('li', {}, out(f.url, f.text)))), other = st.run && st.run.version !== c.id && st.challenger?.version !== c.id;
  return [
    head(st.title, st.claim.startsWith('The idea: ') || st.claim.replace(/[.\s]+$/, '') === st.title.replace(/[.\s]+$/, '') ? '' : st.claim, h('p.meta', {}, badge(st), ` ${SOURCES[st.source.by]}, ${date(st.day)}`),
      st.source.by === 'recorded' ? h('p.fine', {}, `Claude wrote this in December 2026 about ${date(st.day)}. It may know what happened next, so read it as an example.`) : st.source.by === 'ai' && v.mode === 'replay' ? h('p.fine', {}, 'An AI may remember what happened after this day. A good result here proves less than it seems.') : null,
      st.notes.length ? h('ul.notes', {}, st.notes.map((n) => h('li', {}, n))) : null,
      h('div.act', {}, !done && btn(e ? 'See the test' : 'Test it', () => (e ? app.go('test') : app.test(st)), 'main'), !done && btn('Change the rules', () => app.edit(st), 'quiet'), app.aiReady && !st.doubts && !done && btn('Ask the skeptic', () => app.doubt(st), 'quiet'))),
    other ? h('div.note', {}, h('p', {}, `Version ${st.versions.find((x) => x.id === st.run.version).n} is ${st.run.mode === 'live' ? 'live' : 'practising'}. This is version ${c.n}, and it does nothing yet.`), e?.ok && h('div.act', {}, beside(st, app))) : null,
    h('section', {}, h('h2', {}, `The rules, version ${c.n}`), rules(c.lines)),
    (st.for.length || st.against.length) ? h('section.cols', {}, h('div', {}, h('h2', {}, 'Speaks for it'), cites(st.for)), h('div', {}, h('h2', {}, 'Speaks against it'), st.against.length ? cites(st.against) : h('p', {}, 'Nothing was given. That is a warning in itself.'))) : null,
    st.dropped ? h('p.fine', {}, `${many(st.dropped, 'reference')} pointed at facts that do not exist, so ${st.dropped === 1 ? 'it was' : 'they were'} left out.`) : null,
    st.doubts?.lines.length ? h('section.doubts', {}, h('h2', {}, 'What the skeptic says'), h('ul', {}, st.doubts.lines.map((l) => h('li', {}, l)))) : null,
    st.web?.length ? h('section', {}, h('h2', {}, 'Pages the AI read'), h('ul.news', {}, st.web.map((w) => h('li', {}, out(w.url, w.title)))), h('p.fine', {}, 'Not checked by this app.')) : null,
    st.versions.length > 1 ? h('section', {}, h('h2', {}, 'Versions'), h('ol.versions', {}, [...st.versions].reverse().map((x) => h('li', { class: x.id === st.current ? 'on' : null }, h('div.row', {}, h('b', {}, `${x.n}. ${x.why}`), h('span.fine', {}, `${x.by === 'person' ? 'You' : 'Agent'}, ${date(x.day, false)}${st.run?.version === x.id ? '. Running' : ''}`), x.id !== st.current && !done && btn('Look at this one', () => app.choose(st, x.id), 'quiet')), x.diff.map(([k, a, b]) => h('p.diff', {}, h('span', {}, k), h('del', {}, a), h('ins', {}, b))))))) : null,
    h('p.fine', {}, 'Fingerprint of this version: ', h('code', {}, c.id), '. An approval names it, so changed rules always need a new one.'),
  ];
}
/** What a person can do with a version that is not the running one. */
const beside = (st, app) => (st.run.mode === 'live' ? (st.challenger ? h('span.fine', {}, 'Another new version is already practising beside the live one.') : btn('Practise it beside the live one', () => app.ask('trial', st), 'main')) : btn('Practise this one instead', () => app.ask('practice', st), 'main'));

// ---- 3 ----
export function test(v, app) {
  const st = app.selected; if (!st) return noIdea(app, 'Nothing to test yet');
  const c = cur(st), e = st.exams[c.id], done = st.status === 'retired';
  if (!e) return [head(st.title, 'This version has not been tested yet.', !done && h('div.act', {}, btn('Test it', () => app.test(st), 'main')))];
  if (!e.ok) return [head(st.title, e.why)];
  const f = st.floods[c.id], K = KINDS[e.ground.kind], dry = (g) => g.heights.filter((x) => x > g.water).length, a = dry(e.ground), b = f && dry(f), total = e.ground.heights.length, wet = app.flooded && f, passed = e.checks.length - e.failed, u = e.unseen, down = c.spec.legs.every((l) => l.side === 'short');
  const period = (p) => `${date(p.from)} to ${date(p.to)}`, stale = v.today - e.day;
  const box = (title, p) => h('div', {}, h('h3', {}, title), h('p.fine', {}, period(p)), chart({ yours: p.curve, other: p.holdCurve, from: p.from, to: p.to, name: 'This version' }), h('p.nums', {}, `${many(p.trades, 'trade')}, ${p.wins} won. Worst fall ${p.fall.toFixed(0)}%, against ${p.holdFall.toFixed(0)}% for holding. Costs ${usd(p.fees)}.`));
  const good = ['stands', 'shaky'].includes(e.verdict);
  const next = done ? null : st.run ? (st.run.version === c.id ? h('span.fine', {}, 'This version is running.') : st.challenger?.version === c.id ? h('span.fine', {}, 'This version is practising beside the live one.') : beside(st, app)) : c.practised >= v.policy.practiceDays ? btn('Ask to go live', () => app.ask('live', st), good ? 'main' : 'quiet') : btn(good ? 'Ask to start practice' : 'Practise it anyway', () => app.ask('practice', st), good ? 'main' : 'quiet');
  return [
    h('header.top.verdict', {}, h('p.meta', {}, `${st.title}, version ${c.n}`), h('h1', {}, `${VERDICT[e.verdict]}: ${passed} of ${e.checks.length} checks passed`),
      h('p.lede', {}, `On the later prices it made ${pct(u.gain)} and fell ${u.fall.toFixed(0)}% on the way. Holding made ${pct(u.holdGain)} and fell ${u.holdFall.toFixed(0)}%. ${good ? 'Practice shows whether that lasts.' : e.verdict === 'thin' ? 'It trades so rarely that these prices cannot prove it right or wrong. Faster settings or more markets would give a fairer test.' : 'Change the rules, or try another idea.'}`),
      h('div.act', {}, !good && !done && btn('Change the rules', () => app.edit(st), 'main'), next, good && !done && btn('Change the rules', () => app.edit(st), 'quiet'))),
    h('section.split', {}, h('div.ground-wrap', {},
      h('h2', {}, wet ? (b ? `On the later prices, ${b} of ${total} settings stay above water` : `On the later prices, all ${total} settings go under`) : `${a} of ${total} settings of this idea are above water`),
      app.groundBox, h('p.fine', {}, wet ? `Same idea, prices from ${period(e.unseen)}. The water rose because holding did better in those years.` : `Each point is one setting, tested with costs from ${period(e.search)}. Height is the Sharpe ratio: gain for each unit of ups and downs. Water is holding, or cash if that did better.`),
      h('div.act.over', {}, (f || !done) && h('button.btn.water', { type: 'button', id: 'flood', onclick: () => app.flood(st) }, wet ? 'Back to the older prices' : f ? 'Flood it again' : 'Flood it with later prices'), !app.no3d && btn(app.flat ? 'Show in 3D' : 'Show the numbers', () => app.toggleFlat(), 'quiet', { id: 'flat' })),
      !f && !done && h('p.fine', {}, `Flooding counts as ${total} looks at the later prices, so new settings of this idea get much harder to pass.`)),
    h('div', {}, h('h2', {}, 'The checks'), h('ul.checks', {}, e.checks.map((k) => h('li', { class: k.pass ? 'pass' : 'fail' }, mark(k.pass), h('span', {}, h('b', {}, k.name), h('span.sr', {}, k.pass ? ' passed. ' : ' failed. '), h('small', {}, k.say))))),
      h('p.fine', {}, `Tested on ${date(e.day)}${stale > 7 ? `, ${stale} days ago. ` : '. '}`, stale > 7 && !done && btn('Test again', () => app.test(st), 'link')))),
    h('section.cols', {}, box('The older prices, used to find ideas', e.search), box('The later prices, kept back', e.unseen)),
    fold('How the test works, and what it cannot tell you', h('ul', {}, [
      `Every trade is decided on a daily close and filled at that close, plus 0.05% slippage and a 0.26% fee each way. Shorts also pay 0.03% a day.${down ? ' Water is still holding the market, so a short is compared with owning it.' : ''}`,
      `The later prices start on ${date(v.split)}. The agents never hear how an idea did there. But ideas are written from facts about the past year, and that year is part of it, so this check is not fully blind. Practice is: nobody has seen tomorrow.`,
      `This desk has looked at the later prices ${many(v.looks, 'time')}. Each look at a related idea makes a lucky pass more likely, so the bar for it rises.`,
      'The random copies make the same trades in number, length and size, at random times. In a rising market they rise too, so beating them needs more than being there.',
      'An AI may already know what happened on these dates, and these six markets were picked because they are large today. Both flatter the result.',
      'Cash earns nothing here, and only one price a day is used. Moves inside a day, empty order books and failed exchanges are not in it.',
    ].map((t) => h('li', {}, t)))),
  ];
}

// ---- 4 ----
function runCard(v, st, r, app, title) {
  const ver = st.versions.find((x) => x.id === r.version), left = r.until - v.today;
  return h('article.run', {}, h('div.row', {}, h('h2', {}, btn(title ?? st.title, () => app.go('build', st.id), 'plain')), badge({ status: r.mode })),
    h('p.fine', {}, `Version ${ver.n}. ${ver.name}. Day ${r.days}. Approved until ${date(r.until)}`, r.mode === 'live' && left <= 30 && [' ', btn('Renew', () => app.ask('renew', st), 'link')], '.'),
    h('div.figures', {}, fig(usd(r.value), r.mode === 'live' ? 'worth now' : 'pretend money'), fig(pct(r.gain), 'since it started'), fig(pct(r.hold), 'if you had held'), r.mode === 'live' ? fig(`${r.fall.toFixed(1)}% of ${r.terms.fall}%`, 'loss limit used') : fig(`${Math.min(ver.practised, v.policy.practiceDays)} of ${v.policy.practiceDays}`, 'practice days')),
    r.curve.length > 3 && r.curve.some((x) => x !== r.curve[0]) && chart({ yours: r.curve, from: r.start, to: v.today, name: 'Value' }),
    r.open.length ? h('ul.open', {}, r.open.map((p) => h('li', {}, h('b', {}, `${p.side === 'short' ? 'Short ' : ''}${p.market}`), ` ${usd(p.worth)}, ${pct(p.pct)} since ${date(p.day, false)} at ${price(p.entry)}`))) : h('p', {}, 'Holding cash.'));
}
const fig = (n, l) => h('div', {}, h('b', {}, n), h('span', {}, l));

export function live(v, app) {
  const on = v.strategies.filter((s) => s.run), stopped = v.strategies.filter((s) => s.status === 'halted'), liveOnes = on.filter((s) => s.run.mode === 'live'), busy = liveOnes.filter((s) => s.run.open.length).length;
  return [
    head(liveOnes.length ? `${many(liveOnes.length, 'strategy', 'strategies')} live with paper money${busy ? '' : ', holding cash'}` : on.length ? 'Practising, nothing at stake' : 'Nothing is trading', liveOnes.length ? `The desk holds ${usd(v.money.worth)}, ${usd(v.money.free)} of it free. It started with ${usd(v.money.start)}.` : 'A tested version practises with pretend money first. After 20 days you can put desk money behind it, inside limits you set.'),
    app.since ? h('div.note', { role: 'status' }, h('p', {}, h('b', {}, 'Since you were last here: '), app.since)) : null,
    v.atEnd ? h('div.note', {}, h('p', {}, `The recorded prices end on ${date(v.today)}. Finish what is running to get its write-up, or start a new desk. Your lessons come with you.`), h('div.act', {}, btn('Start a new desk', () => app.restart(), 'quiet'))) : null,
    v.money.curve.length > 5 && v.money.curve.some((x) => x !== v.money.start) ? chart({ yours: v.money.curve, from: v.today - v.money.curve.length + 1, to: v.today, name: 'The desk' }) : null,
    stopped.map((s) => h('div.alert', {}, h('p', {}, h('b', {}, s.title), ` was stopped on ${date(s.halted.day)}. ${s.halted.why}.`), h('div.row', {}, btn('Look at it', () => app.go('test', s.id), 'quiet'), btn('Finish it and write it up', () => app.retire(s), 'quiet')))),
    on.map((s) => { const ready = s.run.mode === 'practice' && s.versions.find((x) => x.id === s.run.version).practised >= v.policy.practiceDays, e = s.exams[s.run.version];
      return h('section', {}, runCard(v, s, s.run, app), ready && h('p.done', {}, `Practice is complete. ${e?.failed ? `It failed ${e.failed} of ${e.checks.length} checks before it began.` : 'It passed every check before it began.'} Go live, let it run on, or finish it.`), h('div.act', {}, ready && btn('Ask to go live', () => app.ask('live', s, s.run.version), 'main'), btn('Stop it', () => app.stop(s), 'quiet'), btn('Finish it and write it up', () => app.retire(s), 'quiet')), s.challenger && [runCard(v, s, s.challenger, app, 'New version, practising beside it'), h('div.act', {}, btn('Drop the new version', () => app.drop(s), 'quiet'))]); }),
    !on.length && !stopped.length && nothing(v.strategies.length ? 'Test an idea, then ask to start practice.' : 'It starts with an idea. Test it, then ask to start practice.', btn('Go to research', () => app.go('research'), 'main')),
    h('p.fine', {}, 'Paper money only. This app has no code that can send an order to a broker or an exchange.'),
  ];
}

// ---- 5 ----
export function watch(v, app) {
  const on = v.strategies.filter((s) => s.run), k = v.hunt;
  const act = (w) => (w.act === 'enter' ? (w.side === 'short' ? 'Shorts' : 'Buys') : w.side === 'short' ? 'Buys back' : 'Sells') + (w.level > w.price ? ' above' : ' below');
  const story = (s) => { const mine = v.reviews.filter((r) => r.strategy === s.id), found = mine.filter((r) => r.found), last = mine.at(-1); return !last ? 'No review yet.' : `Looked ${many(mine.length, 'time')}, last on ${date(last.day, false)} because ${last.cause}. ${found.length ? `The best single change it found: ${low(found.at(-1).found)}.` : 'No single change was clearly better.'}`; };
  return [
    head(on.length ? 'Waiting for these prices' : 'Nothing to watch yet', on.length ? 'Each line is one market. The dashed level is the close at which the rule acts next.' : 'Start practice on an idea. Its prices, news and dates are then watched every day.'),
    on.map((s) => { const r = s.run, ver = s.versions.find((x) => x.id === r.version); return h('article.run', {}, h('div.row', {}, h('h2', {}, btn(s.title, () => app.go('live', s.id), 'plain')), badge({ status: r.mode })),
      r.waiting.length ? h('div.wires', {}, r.waiting.map((w) => h('div', {}, h('h3', {}, w.market, h('span.away', {}, w.level ? `${act(w)} ${price(w.level)}, ${Math.abs(w.away).toFixed(1)}% away` : '')), wire({ prices: v.prices[w.market].year.concat(w.price), level: w.level, market: w.market }), !w.level && h('p.fine', {}, `${w.note.replace(/^./, (c) => c.toUpperCase())}.`)))) : h('p', {}, 'A pair acts on two prices at once, so there is no single level to wait for.'),
      h('p', {}, ver.lines.filter(([a]) => a === 'Review' || a === 'Wrong if').map(([a, b]) => `${a === 'Review' ? 'Looks again' : 'Wrong if'} ${low(b)}.`).join(' ')), h('p.fine', {}, story(s)),
      h('div.act', {}, btn('Look for a better version', () => app.look(s), 'quiet'), app.aiReady && btn('Ask Claude for one change', () => app.retune(s), 'quiet'))); }),
    h('section', {}, h('h2', {}, 'Search for new ideas'),
      h('p', {}, k.tried ? `${k.tried.toLocaleString('en-US')} random ideas tried on the older prices. ${k.kept.length ? 'These did best there. Most will fail on the later prices, because somebody always wins a big enough lottery.' : 'None was good enough to show.'}` : 'It writes random rules and keeps the few that did well on the older prices in both halves, after costs.'),
      h('div.act', {}, btn('Try 60 now', () => app.hunt(), 'quiet'), h('label.switch', {}, h('input', { id: 'hunting', type: 'checkbox', checked: k.on, onchange: (e) => app.hunting(e.target.checked) }), 'Try 20 more each new day')),
      k.kept.length ? h('ul.ideas', {}, k.kept.map((x) => h('li.plain', {}, h('b', {}, x.name), h('span.sub', {}, `Sharpe ${two(x.sharpe)}, water line ${two(x.water)}, ${many(x.trades, 'trade')}`), h('span.tags', {}, btn('Put it on the desk', () => app.adopt(x.id), 'quiet'))))) : null),
  ];
}

// ---- 6 ----
export function review(v, app) {
  const done = v.strategies.filter((s) => s.final), all = [...v.strategies.flatMap((s) => s.lessons.map((l) => ({ ...l, title: s.title }))), ...(v.old ?? []).map((l) => ({ ...l, title: 'An earlier desk' }))].sort((a, b) => b.day - a.day), tags = count(all);
  return [
    head(all.length ? `${many(all.length, 'closed trade')}, ${many(all.length, 'lesson')}` : 'No lessons yet', all.length ? 'Two of the same kind change how the built-in researcher writes its next ideas. An AI gets the last eight to read.' : 'Every closed trade leaves a lesson here, and every finished strategy a write-up.'),
    all.length ? h('div.tagline', {}, Object.entries(tags).sort((a, b) => b[1] - a[1]).map(([t, n]) => h('span', {}, h('b', {}, n), ` ${low(TAGS[t])}`))) : null,
    done.map((s) => { const f = s.final; return h('article.final', {}, h('h2', {}, s.title), h('p.big', {}, f.verdict), h('div.figures', {}, fig(pct(f.gain), `in ${many(f.days, 'day')} ${f.mode === 'live' ? 'live' : 'of practice'}`), fig(pct(f.hold), 'if you had held'), fig(`${f.wins} of ${f.trades}`, 'trades won'), fig(usd(f.fees), 'paid in costs')),
      h('p', {}, `${f.reason}. ${f.expected ? `On the older prices it had a Sharpe of ${two(f.expected.search)}, and ${two(f.expected.unseen)} on the later ones.` : ''} ${f.refusals ? `Your limits cut ${many(f.refusals, 'order')}.` : ''}`), h('h3', {}, 'For the next idea'), h('ul', {}, f.next.map((n) => h('li', {}, n.text)))); }),
    all.length ? h('section', {}, h('h2', {}, 'Lessons'), h('ul.log', {}, all.slice(0, 30).map((l) => h('li', {}, h('time', {}, date(l.day, false)), h('span', {}, h('b', {}, l.was), h('span.sub', {}, `${l.title}${l.mode === 'practice' ? ', practice' : ''}`), ` ${l.text}`, l.after && h('small', {}, l.after)))))) : nothing('Move the days on while something is practising.'),
    all.length ? h('div.act', {}, btn('Go to the next idea', () => app.go('research'), 'main')) : null,
    h('section', {}, h('div.row', {}, h('h2', {}, 'The record'), btn('Check it', () => app.verify(), 'quiet'), btn('Copy it', () => app.copyRecord(), 'quiet')), h('p', {}, `${many(v.record.count, 'line')}. Each carries the fingerprint of the one before, so a changed line shows.`),
      h('ul.log.small', {}, [...v.record.lines].reverse().slice(0, 25).map((l) => h('li', {}, h('time', {}, date(l.day, false)), h('span', {}, recordText(l, v))))))
  ];
}
/** The last stretch in one or two sentences, from the lines the record gained. */
export function digest(lines, v) {
  const name = (d) => `${v.strategies.find((s) => s.id === d.strategy)?.title ?? 'A strategy'}${d.mode === 'practice' ? ' (practice)' : ''}`, by = {}, out = [];
  for (const { type, data: d } of lines) if (['order', 'trade', 'halted'].includes(type)) (by[d.strategy] ??= []).push([type, d]);
  for (const list of Object.values(by)) {
    const said = list.map(([t, d]) => (t === 'order' ? `${d.act === 'short' ? 'shorted' : 'bought'} ${d.market}` : t === 'trade' ? `closed ${d.market} for ${usd(d.gain)}` : 'was stopped'));
    out.push(`${name(list.at(-1)[1].mode ? list.at(-1)[1] : list[0][1])} ${said.length > 4 ? `made ${many(said.length, 'move')}, the last one ${said.at(-1)}` : said.join(', ')}`);
  }
  return out.length ? `${out.slice(0, 3).join('. ')}${out.length > 3 ? `. ${many(out.length - 3, 'other')} moved too` : ''}.` : '';
}
function recordText(l, v) {
  const d = l.data, s = v.strategies.find((x) => x.id === d.strategy)?.title ?? '', who = { person: 'You', agent: 'An agent', clock: 'The desk' }[l.by];
  const say = { opened: () => 'The desk opened', idea: () => `${who} added "${s}"`, version: () => `${who} wrote a new version of "${s}"`, exam: () => `Tested "${s}"`, asked: () => `${who} asked ${l.by === 'person' ? 'to' : 'you to'} ${{ practice: 'start practice', live: 'go live', trial: 'try a new version', swap: 'replace the live version', renew: 'renew', shares: 'change the shares', stop: 'end it' }[d.kind]}${s ? ` with "${s}"` : ''}`, signed: () => `You signed: ${({ practice: 'practice', live: 'live money', trial: 'a trial', swap: 'a new version', renew: 'a renewal', shares: 'new shares', stop: 'the end' })[d.kind]}${s ? ` for "${s}"` : ''}`, declined: () => `You said no${s ? ` to "${s}"` : ''}`, started: () => `Started "${s}" (${d.mode === 'live' ? 'live' : 'practice'})`, ended: () => `Ended "${s}": ${low(d.why ?? '')}`, order: () => `${d.act === 'short' ? 'Shorted' : 'Bought'} ${d.market} for ${usd(d.amount)}`, trade: () => `Closed ${d.market}: ${usd(d.gain, 2)}`, refused: () => `Cut an order in ${d.market} from ${usd(d.asked)} to ${usd(d.allowed)}: ${low(d.why ?? '')}`, halted: () => `Stopped "${s}": ${low(d.why ?? '')}`, looked: () => `Reviewed "${s}"`, flooded: () => (d.first ? 'You flooded the first screen, which shows 169 settings on the later prices' : `You looked at every setting of "${s}" on the later prices`), limits: () => 'You changed the desk limits', terms: () => 'You changed the terms of a request', stopped: () => d.all ? 'You stopped everything' : `You stopped "${s}"`, retired: () => `Finished "${s}"`, doubted: () => `The skeptic wrote about "${s}"`, search: () => `You switched the search ${d.on ? 'on' : 'off'}`, away: () => `The app was off for ${many(d.days, 'day')}`, resumed: () => 'Opened again after an unfinished save' }[l.type];
  return say ? say() : l.type;
}

const noIdea = (app, title) => [head(title, 'Start with an idea. It can be a feeling: rules and tests come after.'), h('div.act', {}, btn('Go to research', () => app.go('research'), 'main'))];
