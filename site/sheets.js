// Dialogs: the approval, the rule editor, limits and the AI key.

import { h, btn, pct, usd, two, date, many, low, holdButton, mark } from './parts.js';
import { KINDS, check, describe } from '../core/rules.js';

export function sheet(title, build) {
  const d = h('dialog.sheet', { 'aria-label': title }), close = () => { d.close(); };
  d.addEventListener('close', () => d.remove());
  d.addEventListener('click', (e) => { if (e.target === d) close(); });
  d.append(h('div.sheet-in', {}, h('header', {}, h('h2', {}, title), h('button.x', { type: 'button', 'aria-label': 'Close', onclick: close }, '×')), ...[build(close)].flat()));
  document.body.append(d); d.showModal();
  return close;
}
const fail = (box, e) => { box.textContent = e.message; box.hidden = false; };
const field = (id, label, value, props = {}, unit = '') => h('label.field', { for: id }, h('span', {}, label), h('span.in', {}, h('input', { id, type: 'number', inputmode: 'decimal', value: String(value), ...props }), unit));

const ASKS = {
  practice: ['Start practice?', 'It trades pretend money on each new price, for up to a year or until you stop it. Nothing on your desk is at stake.'],
  trial: ['Try a new version beside the live one?', 'The live version carries on unchanged. The new one practises next to it with pretend money.'],
  live: ['Put desk money behind it?', 'It will trade by itself, inside the limits below, until the approval runs out or a limit stops it. This is paper money.'],
  renew: ['Let it carry on?', 'The approval is about to run out. Without a new one it sells everything and stops.'],
  swap: ['Replace the live version?', 'The live version sells everything and ends. The new one takes over inside the limits below.'],
  shares: ['Change how much each one trades?', 'Weights only make positions smaller. None of your limits go up.'],
  stop: ['Was the idea wrong?', 'You wrote down what would prove it wrong, and that has happened. Saying yes sells everything and writes it up.'],
};

/** What changes against the version that is running now, and how both did on the old prices. */
function versus(st, now, ver) {
  const a = st.exams[now]?.search, b = st.exams[ver.id]?.search, from = ver.parent === now ? ver.diff : [];
  return [from.length ? h('div.diffs', {}, from.map(([k, x, y]) => h('p.diff', {}, h('span', {}, k), h('del', {}, x), h('ins', {}, y)))) : null,
    a && b && h('table.compare', {}, h('tr', {}, h('td', {}), h('th.n', {}, 'Now'), h('th.n', {}, 'New')), [['Sharpe on old prices', two(a.sharpe), two(b.sharpe)], ['Worst fall there', `${a.fall.toFixed(0)}%`, `${b.fall.toFixed(0)}%`]].map((r) => h('tr', {}, h('td', {}, r[0]), h('td.n', {}, r[1]), h('td.n', {}, r[2]))))];
}

/** The request for a signature. It shows the exact version, what it failed, and the limits, and needs a deliberate hold. */
export function ticketSheet(v, t, app) {
  const st = v.strategies.find((s) => s.id === t.strategy), ver = st?.versions.find((x) => x.id === t.version), [title, text] = t.kind === 'practice' && st.run ? ['Practise the changed version?', 'The present practice ends and a new one starts with pretend money. The 20 days start again.'] : ASKS[t.kind], exam = st?.exams[t.version], money = ['live', 'swap', 'renew'].includes(t.kind);
  const failed = money ? (exam?.checks ?? []).filter((c) => !c.pass) : [], light = ['practice', 'trial'].includes(t.kind) && exam?.ok && exam.failed;
  sheet(title, (close) => {
    const err = h('p.err', { hidden: true, role: 'alert' }), form = h('div.terms', {}), understood = h('input', { id: 'knows', type: 'checkbox' });
    const read = () => Object.fromEntries([...form.querySelectorAll('input')].map((i) => [i.name, Number(i.value)]));
    if (money) form.append(t.kind === 'renew' ? h('p', {}, `It carries on with the ${usd(t.terms.money)} you gave it. For another amount, stop it and approve it again.`) : field('t-money', 'Most money it may use', t.terms.money, { name: 'money', min: 100, step: 100 }, 'dollars'), field('t-day', 'Stop if it loses this much in a day', t.terms.dayLoss, { name: 'dayLoss', min: 1, max: 25, step: 0.5 }, '%'), field('t-fall', 'Stop if it falls this far from its best', t.terms.fall, { name: 'fall', min: 3, max: 50, step: 0.5 }, '%'), field('t-days', 'The approval lasts', t.terms.days, { name: 'days', min: 7, max: 365 }, 'days'));
    const yes = holdButton(t.kind === 'stop' ? 'Hold to end it' : 'Hold to approve', async () => {
      try {
        if (failed.length && !understood.checked) throw new Error('Tick the box about the failed checks first');
        let digest = t.digest;
        if (money) { const now = read(); if (Object.keys(now).some((k) => now[k] !== t.terms[k])) digest = await app.link.do('person', 'terms', t.id, now); }
        await app.link.do('person', 'sign', t.id, digest, failed.map((c) => c.id));
        app.thunk(); close(); await app.signed(t, st);
      } catch (e) { fail(err, e); yes.disabled = false; const fresh = (await app.link.view()).tickets?.find((x) => x.id === t.id); if (fresh) Object.assign(t, fresh); }
    });
    return [
      h('p', {}, text), light ? h('p.err', {}, `It failed ${exam.failed} of ${exam.checks.length} checks. Practice is free, but do not expect it to do well.`) : null, t.why && h('p.why', {}, t.by === 'agent' ? 'The agent says: ' : '', t.why),
      st && h('p.meta', {}, h('b', {}, st.title), `, version ${ver.n}, fingerprint `, h('code', {}, ver.id)),
      t.evidence?.plans && h('table.compare', {}, h('tr', {}, h('th', {}, 'On the old prices'), h('th.n', {}, 'Sharpe'), h('th.n', {}, 'Worst fall')), t.evidence.plans.map((p) => h('tr', {}, h('td', {}, p.name, h('small', {}, p.weights.map((w, k) => `${t.evidence.names[k]} ${Math.round(w * 100)}%`).join(', '))), h('td.n', {}, two(p.sharpe)), h('td.n', {}, `${p.fall}%`)))),
      t.evidence?.tried && [h('div.diffs', {}, ver.diff.map(([k, a, b]) => h('p.diff', {}, h('span', {}, k), h('del', {}, a), h('ins', {}, b)))), h('table.compare', {}, h('tr', {}, h('td', {}), h('th.n', {}, 'Now'), h('th.n', {}, 'New')), [['Sharpe on old prices', two(t.evidence.before), two(t.evidence.after)], ['Worst fall there', `${t.evidence.fallBefore}%`, `${t.evidence.fallAfter}%`], ['Since it started', pct(t.evidence.recentBefore), pct(t.evidence.recentAfter)]].map((r) => h('tr', {}, h('td', {}, r[0]), h('td.n', {}, r[1]), h('td.n', {}, r[2])))), h('p.fine', {}, `Best of ${t.evidence.tried} changes tried. With that many tries, some improvement is always luck.`)],
      ['practice', 'trial'].includes(t.kind) && st.run && !t.evidence?.tried && versus(st, st.run.version, ver),
      ver && t.kind !== 'stop' && !t.evidence?.tried && h('dl.rules', {}, ver.lines.map(([k, x]) => h('div', {}, h('dt', {}, k), h('dd', {}, x)))),
      failed.length ? h('div.failed', {}, h('p', {}, h('b', {}, `It failed ${failed.length} of ${exam.checks.length} checks`)), h('ul.checks', {}, failed.map((c) => h('li.fail', {}, mark(false), h('span', {}, h('b', {}, c.name), h('small', {}, c.say))))), h('label.tick', { for: 'knows' }, understood, `I know it failed ${failed.length === 1 ? 'this check' : `these ${failed.length} checks`}`)) : null,
      money ? form : null, money ? h('p.fine', {}, `${usd(v.money.free)} is free on this desk. No new trade may take one market above ${v.limits.perMarket}% of the desk, whatever is approved here.`) : null,
      err, h('div.act', {}, yes, btn(t.kind === 'stop' ? 'Keep it running' : 'Not now', async () => { try { await app.link.do('person', 'decline', t.id); close(); await app.refresh(); } catch (e) { fail(err, e); } }, 'quiet')),
    ];
  });
}

/** Change the rules by hand. The same check as for an agent runs on every key press. */
export function editSheet(v, st, app) {
  const spec = structuredClone(st.versions.find((x) => x.id === st.current).spec);
  sheet('Change the rules', (close) => {
    const body = h('div', {}), says = h('div.says', {}), foot = h('p.err', { 'aria-live': 'polite' }), save = btn('Save as a new version', async () => { try { await app.link.do('person', 'edit', st.id, spec, ''); close(); await app.refresh(); app.go('build', st.id); app.say(st.run ? 'Saved as a new version. The running one carries on unchanged.' : 'Saved as a new version.'); } catch (e) { foot.textContent = e.message; } }, 'main');
    const tell = () => { try { const c = check(spec, v.markets); says.replaceChildren(h('dl.rules', {}, describe(c).slice(0, 6).map(([k, x]) => h('div', {}, h('dt', {}, k), h('dd', {}, x))))); foot.textContent = ''; save.disabled = false; } catch (e) { foot.textContent = `${e.message}.`; save.disabled = true; } };
    const num = (id, label, get, set, props, unit) => { const f = field(`e-${id}`, label, get(), props, unit); f.querySelector('input').addEventListener('input', (e) => { set(e.target.value === '' ? NaN : Number(e.target.value)); tell(); }); return f; };
    const pick = (id, label, options, value, set) => h('label.field', { for: `e-${id}` }, h('span', {}, label), h('span.in', {}, h('select', { id: `e-${id}`, onchange: (e) => { set(e.target.value); draw(); } }, options.map(([x, t]) => h('option', { value: x, selected: String(x) === String(value) }, t)))));
    const draw = () => {
      const K = KINDS[spec.signal.kind], pair = spec.signal.on === 'pair';
      body.replaceChildren(
        h('fieldset', {}, h('legend', {}, 'What it trades'), spec.legs.map((l, k) => h('div.leg', {}, h('select', { id: `m${k}`, 'aria-label': `Market ${k + 1}`, onchange: (e) => { l.market = e.target.value; tell(); } }, v.markets.map((m) => h('option', { value: m, selected: m === l.market }, m))), h('select', { id: `s${k}`, 'aria-label': `Side ${k + 1}`, onchange: (e) => { l.side = e.target.value; if (l.side === 'short' && !spec.stop) spec.stop = 15; draw(); } }, ['long', 'short'].map((s) => h('option', { value: s, selected: s === l.side }, s === 'long' ? 'Buy' : 'Short'))), h('span.in', {}, h('input', { id: `h${k}`, type: 'number', min: 5, max: 100, 'aria-label': `Share ${k + 1}`, value: String(Math.round(l.share * 100)), oninput: (e) => { l.share = Number(e.target.value) / 100; tell(); } }), '%'), spec.legs.length > 1 && btn('Remove', () => { spec.legs.splice(k, 1); if (pair) spec.signal.on = 'each'; draw(); }, 'link'))),
          spec.legs.length < 4 && !pair && btn('Add a market', () => { const m = v.markets.find((x) => !spec.legs.some((l) => l.market === x)), n = spec.legs.length + 1; spec.legs.push({ market: m, side: 'long', share: 0 }); spec.legs.forEach((l) => { l.share = Math.floor(100 / n) / 100; }); draw(); }, 'link')),
        h('fieldset', {}, h('legend', {}, 'When it trades'), pick('kind', 'Kind of rule', Object.entries(KINDS).map(([k, x]) => [k, x.name]), spec.signal.kind, (k) => { spec.signal.kind = k; spec.signal.a = KINDS[k].a.grid[5]; spec.signal.b = KINDS[k].b.grid[4]; }),
          num('a', K.a.name, () => spec.signal.a, (x) => { spec.signal.a = x; }, { min: K.a.min, max: K.a.max }), num('b', K.b.name, () => spec.signal.b, (x) => { spec.signal.b = x; }, { min: K.b.min, max: K.b.max }),
          pick('filter', 'Trade only with the long average', [[0, 'No filter'], [50, '50 days'], [100, '100 days'], [150, '150 days'], [200, '200 days']], spec.filter, (x) => { spec.filter = Number(x); })),
        h('fieldset', {}, h('legend', {}, 'When it gives up (0 means never)'), num('stop', 'Sell when it is this far under the entry price', () => spec.stop, (x) => { spec.stop = x; }, { min: 0, max: 50 }, '%'), num('trail', 'Sell when it falls this far from its best', () => spec.trail, (x) => { spec.trail = x; }, { min: 0, max: 60 }, '%'), num('maxDays', 'Longest time in a trade', () => spec.maxDays, (x) => { spec.maxDays = x; }, { min: 0, max: 400 }, 'days'), num('calm', 'Smaller positions when yearly swings pass', () => spec.calm, (x) => { spec.calm = x; }, { min: 0, max: 100 }, '%')),
        h('fieldset', {}, h('legend', {}, 'When to look again'), num('every', 'Review every', () => spec.review.every, (x) => { spec.review.every = x; }, { min: 7, max: 180 }, 'days'), num('move', 'After a move in a week of', () => spec.review.move, (x) => { spec.review.move = x; }, { min: 0, max: 50 }, '%'),
          h('div.ticks', {}, [['rates', 'Rate decisions'], ['rules', 'Laws and rulings'], ['network', 'Network upgrades'], ['news', 'Headlines']].map(([k, t]) => h('label.tick', { for: `ev-${k}` }, h('input', { id: `ev-${k}`, type: 'checkbox', checked: spec.review.events.includes(k), onchange: (e) => { spec.review.events = spec.review.events.filter((x) => x !== k).concat(e.target.checked ? [k] : []); tell(); } }), t)))),
        h('fieldset', {}, h('legend', {}, 'What would prove it wrong'), [['fall', 'It falls this far from its best', '%', 20], ['losses', 'Losing trades in a row', '', 5], ['lag', 'It is this far behind holding', '%', 30]].map(([k, t, u, d]) => { const w = spec.wrongIf.find((x) => x.kind === k); return h('div.wrong', {}, h('label.tick', { for: `w-${k}` }, h('input', { id: `w-${k}`, type: 'checkbox', checked: Boolean(w), onchange: (e) => { spec.wrongIf = spec.wrongIf.filter((x) => x.kind !== k).concat(e.target.checked ? [{ kind: k, at: d }] : []); draw(); } }), t), w && h('span.in', {}, h('input', { id: `n-${k}`, type: 'number', 'aria-label': t, value: String(w.at), oninput: (e) => { w.at = Number(e.target.value); tell(); } }), u)); })));
      tell();
    };
    draw();
    let dirty = false, warned = false; body.addEventListener('input', () => { dirty = true; warned = false; }); body.addEventListener('change', () => { dirty = true; });
    setTimeout(() => body.closest?.('dialog')?.addEventListener('cancel', (e) => { if (dirty && !warned) { e.preventDefault(); warned = true; foot.textContent = 'Press Escape again to throw your changes away.'; } }));
    return [body, h('h3', {}, 'In words'), says, h('div.foot', {}, foot, h('div.act', {}, save, btn('Cancel', close, 'quiet')))];
  });
}

export function limitsSheet(v, app) {
  sheet('Desk limits', (close) => {
    const err = h('p.err', { hidden: true, role: 'alert' }), a = field('per', 'No new trade takes one market above', v.limits.perMarket, { min: 5, max: 100 }, '%'), b = field('desk', 'Stop everything if the desk falls', v.limits.deskFall, { min: 3, max: 60 }, '%');
    return [h('p', {}, 'These hold for every live strategy together, on top of the limits in each approval. The code checks them on every order.'), a, b, err, h('div.act', {}, btn('Save', async () => { try { await app.link.do('person', 'limits', { perMarket: Number(a.querySelector('input').value), deskFall: Number(b.querySelector('input').value) }); close(); app.refresh(); } catch (e) { fail(err, e); } }, 'main'))];
  });
}

export function aiSheet(app) {
  sheet('Connect an AI', (close) => {
    const err = h('p.err', { hidden: true, role: 'alert' }), key = h('input', { id: 'key', type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: 'sk-ant-…' }), server = app.link.where === 'server';
    return [
      h('p', {}, 'Claude can then research, doubt and suggest changes. It can only put proposals on the desk. It has no way to approve or trade.'),
      app.sample && h('div.option', {}, h('h3', {}, 'Use your own Claude account'), h('p', {}, 'Works on this page without a key and counts towards your Claude plan. Claude asks you once before the first use.'), btn(app.aiVia === 'sample' ? 'In use' : 'Use it', () => { app.useSample(); close(); }, 'main')),
      app.canKey && h('div.option', {}, h('h3', {}, 'Use an Anthropic API key'), h('p', {}, server ? 'The key is kept in the memory of the app on this computer until you close it. It is not saved, logged or shown again. You can also start the app with ANTHROPIC_API_KEY set.' : 'The key stays in this tab and is gone when you close or reload it. It is not saved, and it is sent only to Anthropic.'),
        h('label.field', { for: 'key' }, h('span', {}, 'Your key'), key), h('p.fine', {}, 'Each question usually costs a few cents on your Anthropic account. The cost is shown after each one.'), h('div.act', {}, btn('Use this key', async () => { try { const k = key.value.trim(); key.value = ''; if (k.length < 20) throw new Error('That does not look like a key'); await app.useKey(k); close(); } catch (e) { fail(err, e); } }, 'main'), app.aiReady && app.aiVia !== 'sample' && btn('Forget the key', async () => { try { await app.useKey(''); close(); } catch (e) { fail(err, e); } }, 'quiet'))),
      !app.sample && !app.canKey && h('p', {}, 'This page has no way to reach an AI right now. The app you run on your own computer can, with your own key.'),
      err, (app.canKey || app.sampleWeb) && h('label.tick', { for: 'web' }, h('input', { id: 'web', type: 'checkbox', checked: app.web, onchange: (e) => { app.web = e.target.checked; } }), 'Let the researcher search the web too. Slower, and costs more.'),
    ];
  });
}
export const askSheet = (title, text, yes, run, more = null) => sheet(title, (close) => { const err = h('p.err', { hidden: true, role: 'alert' }); return [h('p', {}, text), more, err, h('div.act', {}, btn(yes, async () => { try { await run(); close(); } catch (e) { fail(err, e); } }, 'main'), btn('Cancel', close, 'quiet'))]; });
export { date, many, low };
