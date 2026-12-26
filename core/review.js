// What each trade taught, and what a finished strategy taught. Every figure comes from the trade itself.

const p1 = (v) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}%`;
export const TAGS = {
  worked: 'Worked as planned', gaveback: 'Gave most of it back', whipsaw: 'Flipped too soon', stopped: 'Stopped out', costs: 'Eaten by costs', wrong: 'The market went the other way', ended: 'Closed early',
};

export function lesson(trade) {
  const days = trade.closed - trade.opened, base = { market: trade.market, side: trade.side, day: trade.closed, pct: +trade.pct.toFixed(2), gain: +trade.gain.toFixed(2), days, exit: trade.exit, trade: trade.id, after: null };
  const was = `${trade.side === 'short' ? 'Short ' : ''}${trade.market}, ${days} day${days === 1 ? '' : 's'}, ${p1(trade.pct)} after costs`;
  const say = (tag, text) => ({ ...base, tag, was, text });
  if (trade.tag === 'gone') return say('stopped', 'The price rose so far that the short lost all the money put into it. A stop is only checked once a day, and this moved faster.');
  if (['halt', 'person', 'swap', 'end'].includes(trade.tag)) return say('ended', `Closed before its own rule said so: ${trade.whyOut.toLowerCase()}. It says little about the idea.`);
  if (trade.gain > 0) {
    if (trade.best > 10 && trade.pct < trade.best / 2) return say('gaveback', `It was ${p1(trade.best)} at its best and kept ${p1(trade.pct)}. A trailing stop would have kept more here, and cost more elsewhere.`);
    return say('worked', `It kept ${p1(trade.pct)} of ${p1(trade.best)} at its best.`);
  }
  if (days <= 5) return say('whipsaw', `In and out within ${days || 'the same'} day${days === 1 ? '' : 's'}. The signal turned before the move could start.`);
  if (trade.gain + trade.fees + (trade.borrow ?? 0) > 0) return say('costs', `The price moved the right way, but ${trade.borrow > trade.fees ? 'paying to borrow' : 'fees'} took more than the gain.`);
  if (trade.tag === 'stop' || trade.tag === 'trail') return say('stopped', `${trade.whyOut}. The worst point was ${p1(trade.worst)}.`);
  return say('wrong', `${trade.best > 0.5 ? `It was ${p1(trade.best)} at its best, then turned.` : 'It went the wrong way from the start.'} The exit rule closed it at ${p1(trade.pct)}.`);
}

/** Two weeks later: was leaving right? Added to the lesson once those prices exist. */
export function hindsight(note, price) {
  const move = (price / note.exit - 1) * 100 * (note.side === 'short' ? -1 : 1);
  return `Two weeks later the same position would have been worth ${Math.abs(move).toFixed(1)}% ${move >= 0 ? 'more' : 'less'}, so leaving ${move > 2 ? 'cost money' : move < -2 ? 'saved money' : 'changed little'}.`;
}

export const count = (lessons) => lessons.reduce((all, l) => ({ ...all, [l.tag]: (all[l.tag] ?? 0) + 1 }), {});

/** The write-up of a finished strategy: what was expected, what happened, and what the next idea should carry on. */
export function postMortem({ title, exam, runs, lessons, reason, refusals, versions }) {
  // Only the runs that carried the strategy, one after another: live ones if it ever went live, otherwise practice. A trial ran beside one of them.
  const main = runs.filter((r) => r.days > 0 && r.slot === 'run'), mode = main.some((r) => r.mode === 'live') ? 'live' : 'practice', legs = main.filter((r) => r.mode === mode), trades = legs.flatMap((r) => r.trades), wins = trades.filter((t) => t.gain > 0).length;
  const days = legs.reduce((n, r) => n + r.days, 0);
  const grew = legs.reduce((v, r) => v * (1 + r.gain / 100), 1), gain = (grew - 1) * 100;
  const hold = (legs.reduce((v, r) => v * (1 + r.hold / 100), 1) - 1) * 100; // over the same days it ran
  const tags = count(lessons), most = Object.entries(tags).filter(([t]) => t !== 'ended' && t !== 'worked').sort((a, b) => b[1] - a[1])[0];
  const next = [];
  if (tags.whipsaw >= 2) next.push({ tag: 'whipsaw', text: 'Give the signal more days before it can flip.' });
  if (tags.gaveback >= 2) next.push({ tag: 'gaveback', text: 'Try a trailing stop, and check that it helps in both halves of the past.' });
  if (tags.costs >= 2) next.push({ tag: 'costs', text: 'Trade less often. Costs took more than the moves were worth.' });
  if (exam?.ok && exam.failed) next.push({ tag: 'exam', text: `It had already failed ${exam.failed} of ${exam.checks.length} checks before it ran. Start from an idea that fails fewer.` });
  if (!trades.length) next.push({ tag: 'quiet', text: 'It never traded in this time. A rule that is rarely in the market needs much longer to judge.' });
  if (!next.length) next.push({ tag: 'time', text: 'Too few trades to learn a rule from. The honest lesson is to wait longer.' });
  return {
    title, reason, mode, days, versions, trades: trades.length, wins, gain: +gain.toFixed(2), hold: +hold.toFixed(2), fees: Math.round(legs.reduce((s, r) => s + r.fees, 0)), refusals,
    expected: exam?.ok ? { search: exam.search.sharpe, unseen: exam.unseen.sharpe, verdict: exam.verdict } : null, tags, most: most ? most[0] : null, next,
    verdict: !trades.length ? 'It never traded, so nothing was proved.' : trades.length < 10 ? `${trades.length} trade${trades.length === 1 ? ' is' : 's are'} too few to prove the idea right or wrong.`
      : gain > Math.max(0, hold) ? 'It beat both cash and holding while it ran. That is encouraging, not proof.' : 'It did not beat the better of cash and holding while it ran.',
  };
}
