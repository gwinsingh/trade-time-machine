# Ledger format

A ledger is a folder with up to three JSON files. Add a trader in `config.js` that points at the folder, and the
viewer lists it. The files are re-read whenever they change.

## actions.json (required)

An array with one object per thing the trader did.

| Field | Type | Meaning |
|---|---|---|
| `date` | `"YYYY-MM-DD"` | trading day (New York) |
| `ny_time` | `"HH:MM"` or `null` | New York clock time; `null` when not known (drawn as approximate) |
| `ticker` | string | symbol as traded that day |
| `side` | `"long"` or `"short"` | |
| `action` | `entry`, `add`, `trim`, `exit`, `stop_out`, `stop_move`, `held` | `held` = seen in the book that day, nothing done |
| `shares` | number or `null` | |
| `price` | number or `null` | price as traded (not split-adjusted) |
| `price_range` | `[low, high]` | optional: use when only a window of prices is known |
| `stop` | number or `null` | the stop in force after this action |
| `pnl_usd` | number or `null` | result of this trim or exit, when stated |
| `setup` | string | short name of the setup |
| `reason` | string | why, in a sentence or two |
| `size_note` | string | free text about size |
| `sources` | array | where the row came from, for example `["screen", "speech"]` |
| `confidence` | `high`, `medium`, `low` | how sure the row is; `"approx time"` marks a time that was estimated |
| `stream` | string or `null` | `<YYYYMMDD>_<video id>` of the stream it was read from |
| `video_time` | `"H:MM:SS"` or `null` | where in that video |

Optional, for a ledger of your own trades:

| Field | Meaning |
|---|---|
| `pos` | a position key. When **every** action has one, actions are grouped by it instead of being linked by ticker and side. Use it when the same ticker is held in two accounts at once. |
| `book`, `account` | kept apart when linking; `book` adds a filter to the list |
| `r` | the position's result in R, shown on its exit |
| `notes`, `time_window`, `time_note` | shown in the notes panel |

Actions are linked into positions: an `entry` opens one, `exit` or `stop_out` closes it, everything between on the
same ticker and side belongs to it. A position's id is `<first date>_<ticker>_<side>_<HHMM>`.

## days.json (optional)

An object keyed by date:

```json
{
  "2020-05-29": {
    "stream": "20200529_<video id>",
    "focus_list": ["ZS", "BIG"],
    "scan": ["CRWD"],
    "positions_start": ["TSLA"],
    "positions_end": ["TSLA", "ZS"],
    "market_read": "A sentence or two.",
    "rules_said": ["One rule per item."],
    "watching": [{ "ticker": "OKTA", "note": "why" }],
    "avoid": [{ "ticker": "XYZ", "note": "why" }]
  }
}
```

## streams.json (optional)

`{ "<stream id>": { "date": "YYYY-MM-DD", "ny_at_video0": "HH:MM:SS" } }`: the New York time at the first second of
the video. It is only used to place your own screen captures on the clock (`lib/frames.js`).
