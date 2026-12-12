// Time Machine: where everything lives.
// The trade ledgers and the made-up demo bars are in the repository. Everything you download or save yourself
// (real bars, splits, your own marks, logs) goes to the data folder, which git ignores.
//   TM_DATA   the data folder (default: ./data)
//   TM_PORT   the server's port on 127.0.0.1 (default 8795)
const path = require("path");

const ROOT = __dirname;
const DATA = path.resolve(process.env.TM_DATA || path.join(ROOT, "data"));

// One entry per trader. A ledger folder holds actions.json (+ days.json, + streams.json); the viewer rebuilds its list
// from those files on every request, so a ledger that grows needs nothing here. See docs/LEDGER.md to add your own.
//   streams (optional): a folder of your own screen captures per stream, shown next to the charts (see lib/frames.js).
//   None are included.
const TRADERS = {
  qulla: {
    name: "Kristjan Kullamägi (Qullamaggie)",
    short: "Qullamaggie",
    ledger: path.join(ROOT, "ledgers", "qulla"),
    video: "https://www.youtube.com/watch?v=",      // + the part of a stream id after the date: the source of each row
    holdStyle: "momentum swing, days to months",
  },
  ml: {
    name: "Martin Luk",
    short: "ML",
    ledger: path.join(ROOT, "ledgers", "ml"),
    video: "https://www.youtube.com/watch?v=",
    holdStyle: "swing, days to weeks",
  },
};

module.exports = {
  ROOT, DATA, TRADERS,
  BARS: path.join(DATA, "bars"),          // your downloads: daily/<SYM>.json, hour/<SYM>.json, 1m/<SYM>/<YYYY-MM-DD>.json
  DEMO_BARS: path.join(ROOT, "demo", "bars"),   // made-up bars, used for a symbol only while BARS has no file for it
  SPLITS: path.join(DATA, "splits"),      // <SYM>.json = [{ex_date, old_rate, new_rate}], saved by fetch-bars.js
  DEMO_TRADES: path.join(ROOT, "demo", "trades.json"),
  CONTEXT: ["QQQ", "SPY"],                // index context fetched with every position
  MARKS: path.join(DATA, "marks"),        // <trader>.json: your own "your call" marks
  LOGS: path.join(DATA, "logs"),
  PORT: Number(process.env.TM_PORT || 8795),
  // Bars needed per position (see lib/bars.js and fetch-bars.js)
  DAILY_BACK_DAYS: 760,        // ~2 years before the entry (SMA 200 needs ~10 months of it)
  DAILY_AFTER_DAYS: 45,        // after the last action, so later replay days still have their daily bars
  HOUR_BACK_DAYS: 120,         // 60-min context before the entry
  MINUTE_PAD_DAYS: 2,          // trading days of 1-min bars before the entry and after the exit
  MINUTE_OPEN_DAYS: 5,         // trading days after the last seen action when no exit was seen
  MINUTE_SPAN_MAX: 20,         // a hold longer than this many trading days gets 1-min bars only around its action days
};
