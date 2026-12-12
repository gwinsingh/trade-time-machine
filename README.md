# Time Machine

Replay a trader's trades bar by bar, the way they happened.

You see the daily chart as it stood that morning and an intraday chart that plays forward from pre-market, one bar
at a time. The trader's entries, adds, trims, exits and stop appear only when the replay reaches them. Next to the
charts are the reason given for each action, and that day's focus list and market read.

In **Your call** mode the replay stops just before the trade. You mark your own entry, stop and exits, then reveal
what the trader did and compare the two in R.

![Replay of a breakout entry with the trader's actions and notes](docs/screenshots/replay.png)

![A later day of the same kind of trade: the stop-out](docs/screenshots/swing-day.png)

The bars in the screenshots are the made-up demo bars described below.

## Try it (no setup, no key)

You need [Node.js](https://nodejs.org) 16 or newer. There is nothing to install.

```
git clone https://github.com/gwinsingh/trade-time-machine.git
cd trade-time-machine
node server.js
```

Open <http://127.0.0.1:8795>. Seven demo trades are ready to replay: pick a trader, then a trade.

## What is in the repository

| | |
|---|---|
| **Trade ledgers** (`ledgers/`) | Kristjan Kullamägi (Qullamaggie): 10,047 actions in 2,232 positions over 464 stream days, October 2019 to November 2022. Martin Luk: one stream day (20 October 2026), 13 actions in 9 positions. |
| **Made-up demo bars** (`demo/bars/`) | Invented daily and hourly bars for seven of those trades (ZS, FSLY, BE and NCLH in 2020; SLV twice and COIN in 2026), plus QQQ and SPY. |
| **A download script** (`fetch-bars.js`) | One command that gets the real bars with your own free Alpaca key. |
| **The viewer** (`viewer/`, `server.js`, `lib/`) | Plain JavaScript, no dependencies, no build step. |

### About the ledgers

The ledgers were put together from the two traders' **public YouTube live streams**: what was said, and what was on
screen. Each action links to its video at that moment.

- They are a reading of those streams, made with the help of an AI model, and **they contain errors**. Each row has
  a confidence (`high`, `medium`, `low`) and says whether it came from the screen, from speech, or both. Many rows
  have a time but no price; the viewer marks those as approximate.
- The `reason`, `market_read` and `rules_said` fields are short summaries in other words, not quotations.
- This project is **not affiliated with, endorsed by, or reviewed by** either trader. The ledgers are for study.
  Nothing here is trading advice.

The format is described in [docs/LEDGER.md](docs/LEDGER.md), so you can add a ledger of your own trades.

### About the demo bars

**The demo bars are not market data.** They are a seeded random walk, steered through a few rough price levels written
by hand in [`demo/trades.json`](demo/trades.json) and through the prices the trader stated on stream (the entry, a
stop-out). So a demo chart has the broad shape of the real move and the trader's markers sit on the candles, but every
open, high, low, close and volume is invented. Do not draw conclusions about a real stock from them.

`node demo/make-demo.js` rebuilds them and always gives the same files.

Real market data is not included because data vendors do not allow it to be redistributed.

## Real bars with your own key

Alpaca's free plan covers US stocks back to 2016, which is enough for almost every trade here.

1. Create a free account at <https://alpaca.markets>. A paper-trading account is enough, and its key cannot place
   real orders. Under **API Keys**, generate a key.
2. Give the key to the script in one of two ways:
   - set `APCA_API_KEY_ID` and `APCA_API_SECRET_KEY` in your terminal, or
   - save `{"keyId": "…", "secretKey": "…"}` as `.time-machine/alpaca.json` in your home folder.
3. Run it:

```
node fetch-bars.js
```

That downloads daily and hourly bars for the seven demo trades (about 400 calls, three minutes). The viewer then uses
the real bars for those symbols and stops using the made-up ones.

More:

```
node fetch-bars.js --minutes                    # also 1-min bars for the replay days: the full replay
node fetch-bars.js --trader=qulla --year=2020   # every 2020 position of one trader
node fetch-bars.js --only=TSLA                  # positions whose id or ticker matches
node fetch-bars.js --trader=all --plan          # say what "everything" would download, and download nothing
```

It can be stopped and run again: what is already on disk is skipped.

**The bars you download are licensed to you, for your own use.** They go to `data/`, which git ignores. Do not commit
or share them, and do not put the viewer on the public internet with them.

### Daily and hourly bars only: what you get

The replay runs on 1-min bars. When a day has hourly bars but no 1-min bars, the server builds **stand-in minutes**:
each hour is filled with 60 one-minute bars that keep that hour's open, high, low, close and volume exactly, with an
invented path in between (`lib/expand.js`). The chart label says "stand-in minutes" and a note above the charts says
what you are looking at. This is good for following a swing trade day by day. For judging an intraday entry to the
minute, download the real minutes with `--minutes`.

## The viewer

- **Trade picker:** a trader, then positions, with filters by setup, side, year and outcome, a ticker or setup
  search, and "bars fetched only" (on at first, so you see the trades that have bars). ◐ = made-up demo bars,
  ● = your own downloaded bars, ○ = none yet.
- **Layouts** (key L): intraday over daily and 60-min; 1-min next to 5-min; stock next to index; and wider desks.
  Drag the gaps between charts to resize them.
- **Charts:** white up and black down candles; EMA 9 and 20, SMA 50 and 200, session VWAP, prior-day high, low and
  close; pre-market and after-hours included. Nothing on any chart is later than the replay cursor.
- **Studies:** a table with the 14-day average range, how much of it today has used, the 30-minute opening range
  against its average, the gap, pre-market relative volume and cumulative relative volume, all as of the replay time.
- **Replay:** play, pause, step, speed (1 to 120 bars a second), 1-min or 5-min, start time, a scrubber, previous and
  next day of the position.
- **Markers:** green for entry and add, red for trim and exit, grey for stop; the stop shows as a line while the
  position is open. Actions with no time or no price are drawn as approximate.
- **Your call** (key Y): described above. Your attempts are saved in `data/marks/`.
- **Splits:** when you download real bars, the script also saves each symbol's splits, and every chart shows prices
  as they were on the replay day.
- **Keys:** Space, ← →, ↑ ↓ (speed), T (1-min / 5-min), L, I (QQQ / SPY), F (focus), G (full screen), [ ] (day),
  Y, R, 1 2 3, ? (help).

Links to a moment: `?trader=qulla&id=<position id>&date=2020-05-29&t=10:45`, or `?sym=ZS&date=2020-05-29` for a
chart-only day of any symbol you have bars for.

## Settings

| Variable | Default | What |
|---|---|---|
| `TM_PORT` | `8795` | the port on 127.0.0.1 |
| `TM_DATA` | `data` in this folder | your downloads, marks and logs |
| `APCA_API_KEY_ID`, `APCA_API_SECRET_KEY` | | your Alpaca key (or the JSON file above; `ALPACA_KEYS` to move it) |

The server listens on 127.0.0.1 only and has no login. To use it from your own phone or tablet, use a private
network, for example `tailscale serve --bg --https=8795 http://127.0.0.1:8795`.

## Files

| File | What it does |
|---|---|
| `config.js` | the traders and their ledger folders, the data folder, how many bars each position needs |
| `server.js` | the viewer's files and a small JSON API |
| `fetch-bars.js`, `lib/alpaca.js` | the download |
| `lib/ledger.js` | reads a ledger and links actions into positions |
| `lib/bars.js` | where bars are found (your downloads first, else the demo bars) and what each position needs |
| `lib/expand.js` | stand-in minutes from hourly bars |
| `lib/rvol.js` | the pre-market relative-volume definition, shared by Node and the page |
| `lib/frames.js` | optional: show your own screen captures of a stream next to the charts (none are included) |
| `demo/` | the demo trade list, the generator and the made-up bars |
| `test/smoke.js` | a quick check of the ledgers, the demo bars and the stand-in minutes |

## Status

Written for one person's study, on Windows, and used there. It is plain Node with no dependencies and should run
anywhere Node does; macOS and Linux are untested.

## Licence and credits

- The code is under the [MIT licence](LICENSE).
- Charts are drawn with [TradingView Lightweight Charts™](https://github.com/tradingview/lightweight-charts)
  (Apache-2.0), included in `viewer/vendor/` with its licence. See [NOTICE](NOTICE).
- "Qullamaggie" and the traders' names belong to them. Stream content belongs to its creators; this repository holds
  no video, audio, screenshots or transcripts.
