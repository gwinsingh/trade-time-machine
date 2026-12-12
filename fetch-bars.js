// Downloads real bars for the trades with YOUR OWN Alpaca key (free plan is enough), into the data folder.
//
//   node fetch-bars.js                              the demo trades: daily + hourly bars, splits, QQQ and SPY
//   node fetch-bars.js --minutes                    ... and 1-min bars for their replay days (the full replay)
//   node fetch-bars.js --trader=qulla --year=2020   every 2020 position of one trader
//   node fetch-bars.js --only=ZS                    positions whose id or ticker matches
//   node fetch-bars.js --trader=all                 everything (thousands of calls: start with --plan)
//   ... --plan                                      only say what would be downloaded
//   ... --limit=50  --oldest-first
//
// Key: APCA_API_KEY_ID + APCA_API_SECRET_KEY, or ~/.time-machine/alpaca.json (see lib/alpaca.js).
// Resumable: anything already on disk is skipped, so it can be stopped and run again.
//
// The downloaded bars are licensed to you by Alpaca for your own use. Do not commit or share them: the data folder
// is in .gitignore for that reason. Alpaca's free history starts in 2016.
//
// Per position: daily bars from about 2 years before the entry to 45 days after the last action; hourly bars from
// about 4 months before the entry to a few days after the exit; with --minutes, 1-min bars (04:00-20:00) from 2
// trading days before the entry to 2 after the exit (holds over 20 trading days: only around their action days).
// Needs are merged per symbol, so a symbol traded many times costs one daily and one hourly download.
const fs = require("fs"), path = require("path");
const C = require("./config");
const T = require("./lib/time");
const B = require("./lib/bars");
const L = require("./lib/ledger");
const A = require("./lib/alpaca");

const arg = (k, d) => { const a = process.argv.find(x => x === `--${k}` || x.startsWith(`--${k}=`)); return a ? (a.includes("=") ? a.split("=").slice(1).join("=") : true) : d; };
const log = (...m) => console.log(new Date().toISOString().slice(11, 19), ...m);
const FIRST = "2016-01-04";                       // where Alpaca's free history starts
const MINUTE_RUN_DAYS = 6;                        // calendar days per 1-min request (≤ 960 bars a day, 10,000 a page)

function positions() {
  const which = arg("trader"), demo = B.readJSON(C.DEMO_TRADES);
  if (!which && !arg("only") && !arg("year")) {   // default: the demo trades
    return demo.trades.map(t => L.load(t.trader).positions.find(p => p.id === t.id)).filter(Boolean);
  }
  const traders = !which || which === "all" ? Object.keys(C.TRADERS) : String(which).split(",");
  for (const t of traders) if (!C.TRADERS[t]) { console.error(`Unknown trader "${t}". Known: ${Object.keys(C.TRADERS).join(", ")}`); process.exit(1); }
  let ps = traders.flatMap(t => L.load(t).positions);
  if (arg("only")) ps = ps.filter(p => p.id.includes(arg("only")) || p.ticker === String(arg("only")).toUpperCase());
  if (arg("year")) ps = ps.filter(p => String(p.year) === String(arg("year")));
  ps.sort((a, b) => arg("oldest-first") ? a.firstDate.localeCompare(b.firstDate) : b.firstDate.localeCompare(a.firstDate));
  if (arg("limit")) ps = ps.slice(0, +arg("limit"));
  return ps;
}

// Merge every position's needs per symbol, then subtract what is on disk -> a task list
function plan(ps) {
  const today = T.lastFinalDay(), per = new Map();
  const merge = (a, b) => (!a ? { ...b } : { from: a.from < b.from ? a.from : b.from, to: a.to > b.to ? a.to : b.to });
  const add = (sym, n, asof) => {
    const s = per.get(sym) || { daily: null, hour: null, minute: new Set(), asof };
    s.daily = merge(s.daily, n.daily); s.hour = merge(s.hour, n.hour); n.minute.forEach(d => s.minute.add(d));
    per.set(sym, s);
  };
  let old = 0;
  for (const p of ps) {
    if (p.lastDate < FIRST) { old++; continue; }
    const n = B.needs(p, today);
    add(p.ticker, n, p.firstDate);
    for (const ix of C.CONTEXT) add(ix, n, null);          // the index panels, for the same days
  }
  const tasks = [];
  for (const [sym, s] of per) {
    for (const kind of ["daily", "hour"]) {
      const need = s[kind]; if (!need) continue;
      const want = { from: need.from < FIRST ? FIRST : need.from, to: need.to }; if (want.from > want.to) continue;
      const have = B.readJSON(B.file[kind](sym));
      if (have && have.from <= want.from && have.to >= want.to) continue;
      tasks.push({ kind, sym, asof: s.asof, from: have && have.from < want.from ? have.from : want.from, to: have && have.to > want.to ? have.to : want.to });
    }
    if (!fs.existsSync(path.join(C.SPLITS, `${B.safeSym(sym)}.json`)) && s.daily) tasks.push({ kind: "splits", sym, from: s.daily.from < FIRST ? FIRST : s.daily.from, to: today });
    if (arg("minutes")) {
      const have = B.minuteFiles(sym);
      const missing = [...s.minute].sort().filter(d => d >= FIRST && !have.has(d));
      let run = null;
      for (const d of missing) {
        if (run && T.addDays(run.from, MINUTE_RUN_DAYS) >= d) { run.to = d; run.days.push(d); }
        else { run = { kind: "minute", sym, asof: s.asof, from: d, to: d, days: [d] }; tasks.push(run); }
      }
    }
  }
  return { tasks, symbols: per.size, old };
}

const inSession = w => { const m = Math.floor((w % 86400) / 60); return m >= 240 && m < 1200; };   // 04:00-20:00 New York
const row = b => [T.toWall(Date.parse(b.t)), b.o, b.h, b.l, b.c, b.v];

async function run(t) {
  const fetched = new Date().toISOString(), source = "Alpaca (sip, raw prices)";
  if (t.kind === "splits") {
    const s = await A.splits(t.sym, t.from, t.to);
    B.writeJSON(path.join(C.SPLITS, `${B.safeSym(t.sym)}.json`), s);
    return log(`splits ${t.sym}: ${s.length}`);
  }
  if (t.kind === "daily") {
    const bs = (await A.bars({ symbol: t.sym, timeframe: "1Day", start: t.from, end: t.to, asof: t.asof })).map(b => [T.nyDate(Date.parse(b.t)), b.o, b.h, b.l, b.c, b.v]);
    B.writeJSON(B.file.daily(t.sym), { from: t.from, to: t.to, fetched, source, bars: bs });
    return log(`daily  ${t.sym} ${t.from}..${t.to}: ${bs.length} bars`);
  }
  if (t.kind === "hour") {
    const bs = (await A.bars({ symbol: t.sym, timeframe: "1Hour", start: t.from, end: t.to, asof: t.asof })).map(row).filter(b => inSession(b[0]));
    B.writeJSON(B.file.hour(t.sym), { from: t.from, to: t.to, fetched, source, bars: bs });
    return log(`hourly ${t.sym} ${t.from}..${t.to}: ${bs.length} bars`);
  }
  const bs = (await A.bars({ symbol: t.sym, timeframe: "1Min", start: t.from, end: t.to, asof: t.asof })).map(row).filter(b => inSession(b[0]));
  const byDay = new Map();
  for (const b of bs) { const d = T.dateOfWall(b[0]); (byDay.get(d) || byDay.set(d, []).get(d)).push(b); }
  for (const d of t.days) B.writeJSON(B.file.minute(t.sym, d), byDay.get(d) || []);
  log(`1-min  ${t.sym} ${t.from}..${t.to}: ${bs.length} bars, ${t.days.length} days`);
}

(async () => {
  const ps = positions();
  if (!ps.length) { console.error("No positions match."); process.exit(1); }
  const { tasks, symbols, old } = plan(ps);
  const n = k => tasks.filter(t => t.kind === k).length;
  const mdays = tasks.filter(t => t.kind === "minute").reduce((s, t) => s + t.days.length, 0);
  log(`${ps.length} positions, ${symbols} symbols (with ${C.CONTEXT.join(" and ")}) -> ${tasks.length} downloads: daily ${n("daily")}, hourly ${n("hour")}, splits ${n("splits")}${arg("minutes") ? `, 1-min ${n("minute")} (${mdays} symbol-days)` : ""}`);
  if (old) log(`${old} position(s) are older than ${FIRST}, where Alpaca's history starts: skipped`);
  log(`data folder: ${C.DATA}`);
  if (arg("plan")) { for (const t of tasks.slice(0, 40)) log(`  would get ${t.kind.padEnd(6)} ${t.sym} ${t.from}..${t.to}`); if (tasks.length > 40) log(`  … and ${tasks.length - 40} more`); return; }
  if (!tasks.length) return log("everything is already on disk");
  try { A.key(); } catch (e) { console.error("\n" + e.message + "\n"); process.exit(1); }
  let i = 0, failed = 0;
  for (const t of tasks) {
    i++;
    try { await run(t); } catch (e) { failed++; log(`FAILED ${t.kind} ${t.sym} ${t.from}..${t.to}: ${e.message}`); if (/refused the key/.test(e.message)) break; }
    if (i % 25 === 0) log(`progress ${i}/${tasks.length} (${A.stats.calls} calls)`);
  }
  log(`done: ${i - failed} of ${tasks.length} downloads, ${A.stats.calls} calls${failed ? `, ${failed} failed (run it again to retry)` : ""}`);
  if (!arg("minutes")) log("Days without 1-min bars replay on stand-in minutes built from the hourly bars. For real minutes: add --minutes");
  if (failed) process.exitCode = 1;
})().catch(e => { console.error("ERROR " + (e.stack || e)); process.exit(1); });
