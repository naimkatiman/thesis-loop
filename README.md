# Thesis Loop

A paper-trading desk where agents do the whole job (research, rules, tests, practice, watching, reviews) and **nothing trades until you approve that exact version**.

It opens on a 3D survey map of one real idea. Every point is one way to set the same rule, height is how well it did, and the water is simply holding. Then you flood it with later prices that were kept back from the search.

Paper money only. There is no code here that can send an order to a broker or an exchange. Not investment advice.

## Start

You need [Node](https://nodejs.org) 20 or newer. There is nothing to install.

```
node server/index.js --replay
```

Open the address it prints. You start on 1 January 2025 and move the days yourself.

```
node server/index.js            # live prices, still paper money
node server/index.js --check    # can this computer reach the price sources?
node scripts/build.mjs          # the browser-only version, in dist/
npm test
```

## The loop

| Stage | What happens | What stops it going wrong |
|---|---|---|
| Research | Agents read prices, dated events and, if you allow it, the web. They take a side and say what speaks against it. | A thesis can only point at facts the app worked out. A made-up reference is dropped and counted. |
| Build | The thesis becomes exact rules: legs, sizes, entry, exit, stops, a review schedule and what would prove it wrong. | Rules outside the limits are refused by code. Every new idea starts paused. |
| Test | Fees, slippage, 169 settings of the same rule, later prices from 2023 on, at least 1,000 random copies, and a higher bar after every look. | Agents are never told how an idea did on the later prices. |
| Trade | 20 days of practice, then live paper money inside limits you type. | Each approval names one fingerprint, the money, two loss limits and an end date. |
| Watch | News, price moves and dates start a review. It may suggest one change. If you switch it on, a search tries 20 random rules each new day. | A change practises beside the live version for 20 days, then needs a second approval to replace it. |
| Review | Every closed trade leaves a lesson. Every finished strategy gets a write-up. The next ideas read them. | The record is a chain, so an edited line shows. |

## AI is optional

Without one, a built-in researcher and plain word matching do the work, and a recorded AI run shows what an agent writes.

With one, start the app with `ANTHROPIC_API_KEY` set or paste a key under Settings. The local app keeps it in memory only: it is not saved, logged or sent to the page. In the browser-only version it stays in that tab and goes only to Anthropic. The cost of each question is shown after it.

## How the approval works

The desk hands out three frozen objects: `person`, `agent` and `clock`. Only `person` has `sign`. Agents get the other one, so there is no function for them to call, whatever a headline or a web page talks a model into.

An approval is not a flag that could be flipped. Each day, before anything trades, the desk looks up the signed line in the record. It checks that the line still matches its own fingerprint and names this version, these terms and this end date. If not, it sells and stops. The whole record is checked when the desk opens, and whenever you press Check it. See `core/desk.js`, and `test/gate.test.js` for the attempts to get around it.

This protects against agents, hostile text and mistakes. It does not protect against someone who already controls your computer: they could rewrite the whole record.

## What the tests can and cannot tell you

- Trades fill at the daily close they were decided on, with 0.26% fees and 0.05% slippage each way. Moves inside a day are not modelled.
- The later prices are not fully blind. Ideas are written from facts about the past year, and that year is part of the later prices. Only days after an idea was written are truly new, which is what practice is for.
- An AI may remember what happened after 2023. No test can take that away, so a pass is a reason to practise, never proof.
- The markets were picked because they are large today. That flatters every result on old prices.
- Random markets were used to check the luck test itself: worthless ideas pass it no more often than they should (`test/exam.test.js`).
- The engine gives the same trades as the separate [mini-hedge-fund](https://github.com/naimkatiman/mini-hedge-fund) backtest, to nine decimals (`test/parity.test.js`).

## Files

`core/` is the whole desk, with no dependencies, and runs the same in Node and in a browser worker. `server/` is the local app. `site/` is the screen. `data/` holds the recorded prices and events.

MIT for the code. The recorded prices are **for non-commercial use only**: see [NOTICE.md](NOTICE.md).
