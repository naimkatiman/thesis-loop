"""Replay Mini Hedge Fund's own Daily Breakout on our recorded prices, so our engine can be compared with it.
   python3 scripts/parity.py <mini-hedge-fund folder> > test/fixtures/mini-hedge-fund.json"""
import json, sys, datetime
sys.path.insert(0, sys.argv[1])
from hedgefund.backtest import run_backtest
from hedgefund.market import Candle, DAY
from hedgefund.strategies import DailyBreakout
import hedgefund.backtest as bt
bt.MAX_TRADES = 10**9
data = json.load(open('data/prices.json'))
start = int(datetime.datetime.fromisoformat(data['from'] + 'T00:00:00+00:00').timestamp())
out = []
for market in ('BTC', 'ETH', 'LTC'):
    for calm in (0, 0.4):
        rows = [Candle(start + i * DAY, p, p, p, p, 0.0) for i, p in enumerate(data['markets'][market]) if p]
        begin = start + 800 * DAY
        r = run_backtest({market: rows}, [DailyBreakout(vol_target=calm)], 10000.0, bars=10**9, timeframe=DAY, label='1d', start=begin, keep_curves=True)
        curve = r['sleeve_curves']['breakout1d']
        out.append({'market': market, 'calm': calm * 100, 'from': 800, 'end': curve[-1], 'middle': curve[len(curve) // 2],
                    'trades': [[t['side'], t['time'][:10], t['price']] for t in reversed(r['trades'])]})
json.dump(out, sys.stdout)
