// Bars on disk, and what each position needs.
//
// Two places hold bars, in the same layout:
//   <data>/bars/   what you downloaded yourself (fetch-bars.js). Never in git.
//   demo/bars/     made-up bars for the demo trades (demo/make-demo.js). In git.
// A symbol uses the demo bars only while <data>/bars has nothing at all for it, so real and made-up bars never mix.
//
//   daily/<SYM>.json   { from, to, fetched, bars: [[date, o, h, l, c, v], ...] }
//   hour/<SYM>.json    { from, to, fetched, bars: [[wallSec, o, h, l, c, v], ...] }   clock hours, 04:00-20:00 New York
//   m30/<SYM>.json     same, 30-min (optional; your own data). Hours are built from it when it exists.
//   1m/<SYM>/<date>.json   [[wallSec, o, h, l, c, v], ...]   (04:00-20:00; [] = no trading that day)
//
// A day with hourly bars but no 1-min file gets stand-in minutes from lib/expand.js (marked `interpolated`).
const fs = require("fs"), path = require("path");
const C = require("../config");
const T = require("./time");
const X = require("./expand");

const safeSym = s => String(s).toUpperCase().replace(/[^A-Z0-9.\-]/g, "_");
const paths = root => ({
  daily: s => path.join(root, "daily", `${safeSym(s)}.json`),
  hour: s => path.join(root, "hour", `${safeSym(s)}.json`),
  m30: s => path.join(root, "m30", `${safeSym(s)}.json`),
  minuteDir: s => path.join(root, "1m", safeSym(s)),
  minute: (s, d) => path.join(root, "1m", safeSym(s), `${d}.json`),
});
const file = paths(C.BARS), demoFile = paths(C.DEMO_BARS);     // `file` = your own downloads (what fetch-bars.js writes)
const readJSON = f => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return null; } };
function writeJSON(f, v) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = f + ".tmp"; fs.writeFileSync(tmp, JSON.stringify(v)); fs.renameSync(tmp, f);
}
const exists = f => { try { fs.statSync(f); return true; } catch (e) { return false; } };

// Which symbols each place holds anything for (folder listings, kept for two seconds: a list of thousands of
// positions then costs a handful of directory reads instead of several file checks per symbol)
const listed = new Map();
function symbolsIn(root) {
  const h = listed.get(root); if (h && Date.now() - h.at < 2000) return h.set;
  const set = new Set();
  for (const kind of ["daily", "hour", "m30", "1m"]) {
    try { for (const x of fs.readdirSync(path.join(root, kind))) set.add(kind === "1m" ? x : x.replace(/.json$/, "")); } catch (e) { /* no folder yet */ }
  }
  listed.set(root, { at: Date.now(), set }); return set;
}
// Does <data>/bars hold anything for this symbol? Then the demo bars are out of the picture for it.
const hasReal = s => symbolsIn(C.BARS).has(safeSym(s));
const NONE = { f: null, demo: false };
const src = s => (hasReal(s) ? { f: file, demo: false } : symbolsIn(C.DEMO_BARS).has(safeSym(s)) ? { f: demoFile, demo: true } : NONE);

// parsed files are cached until their modification time changes
const cache = new Map();
function cached(key, f, make) {
  let m; try { m = fs.statSync(f).mtimeMs; } catch (e) { return null; }
  const h = cache.get(key); if (h && h.m === m) return h.v;
  const v = make(readJSON(f)); cache.set(key, { m, v }); return v;
}

function daily(sym) {
  const { f, demo } = src(sym); if (!f) return null;
  const j = cached("d|" + f.daily(sym), f.daily(sym), x => x);
  return j ? { from: j.from, to: j.to, bars: j.bars, demo } : null;
}
// Clock-hour bars: from the 30-min file when there is one, else the hourly file
function hour(sym) {
  const { f, demo } = src(sym); if (!f) return null;
  const fromM30 = cached("h30|" + f.m30(sym), f.m30(sym), j => j && { from: j.from, to: j.to, bars: X.aggregate(j.bars, 3600) });
  if (fromM30) return { ...fromM30, demo };
  const j = cached("h|" + f.hour(sym), f.hour(sym), x => x);
  return j ? { from: j.from, to: j.to, bars: j.bars, demo } : null;
}
// hour bars grouped by day: { date: [bars] }
function hoursByDay(sym) {
  const { f } = src(sym); if (!f) return {};
  const key = exists(f.m30(sym)) ? f.m30(sym) : f.hour(sym);
  return cached("hd|" + key, key, () => {
    const out = {}, h = hour(sym);
    for (const b of h ? h.bars : []) { const d = new Date(b[0] * 1000).toISOString().slice(0, 10); (out[d] = out[d] || []).push(b); }
    return out;
  }) || {};
}
// 30-min bars: the file, else built from the stand-in minutes (so the 30-min opening range and RVOL baselines have something)
function m30(sym) {
  const { f, demo } = src(sym); if (!f) return null;
  const j = cached("m|" + f.m30(sym), f.m30(sym), x => x);
  if (j) return { from: j.from, to: j.to, bars: j.bars, demo };
  const key = f.hour(sym);
  const made = cached("mx|" + key, key, h => h && { from: h.from, to: h.to, bars: X.aggregate(X.expandDay(sym, h.bars), 1800) });
  return made ? { ...made, demo, interpolated: true } : null;
}
// One day of 1-min bars: the file, else stand-in minutes from that day's hours
function minute(sym, date) {
  const { f, demo } = src(sym); if (!f) return null;
  const j = readJSON(f.minute(sym, date));
  if (j) return { bars: j, demo };
  const hs = hoursByDay(sym)[date];
  return hs && hs.length ? { bars: X.expandDay(sym, hs), demo, interpolated: true } : null;
}
// Days that can be replayed for a symbol: 1-min files plus days covered by hourly bars
function minuteDays(sym) {
  const { f } = src(sym); if (!f) return new Set();
  const set = new Set(Object.keys(hoursByDay(sym)));
  try { for (const x of fs.readdirSync(f.minuteDir(sym))) if (x.endsWith(".json")) set.add(x.slice(0, 10)); } catch (e) { /* no 1-min folder */ }
  return set;
}
// Days with real 1-min files in <data>/bars (what fetch-bars.js --minutes still has to get)
function minuteFiles(sym) {
  try { return new Set(fs.readdirSync(file.minuteDir(sym)).filter(x => x.endsWith(".json")).map(x => x.slice(0, 10))); }
  catch (e) { return new Set(); }
}

// What a position needs, capped at `yesterday` = the last day whose bars are final (T.lastFinalDay(): today from
// 20:30 New York, else yesterday).
function needs(p, yesterday = T.lastFinalDay()) {
  const closed = !!p.exitDate;
  const last = p.lastDate;
  const cap = d => (d > yesterday ? yesterday : d);
  // `enough`: a file reaching the last replay day is complete (else recent trades would re-fetch daily as "yesterday" moves)
  const daily = { from: T.addDays(p.firstDate, -C.DAILY_BACK_DAYS), to: cap(T.addDays(last, C.DAILY_AFTER_DAYS)), enough: cap(T.tradingDays(last, C.MINUTE_OPEN_DAYS + 1)) };
  const hour = { from: T.addDays(p.firstDate, -C.HOUR_BACK_DAYS), to: cap(closed ? T.tradingDays(last, C.MINUTE_PAD_DAYS) : T.tradingDays(last, C.MINUTE_OPEN_DAYS)) };
  // replay days: the whole hold when it is short, else a window around each action day
  const endAll = closed ? T.tradingDays(last, C.MINUTE_PAD_DAYS) : T.tradingDays(last, C.MINUTE_OPEN_DAYS);
  let days = T.weekdaysBetween(T.tradingDays(p.firstDate, -C.MINUTE_PAD_DAYS), endAll);
  if (days.length > C.MINUTE_SPAN_MAX + 2 * C.MINUTE_PAD_DAYS) {
    const set = new Set();
    for (const d of p.actionDays) for (const x of T.weekdaysBetween(T.tradingDays(d, -C.MINUTE_PAD_DAYS), T.tradingDays(d, 1))) set.add(x);
    for (const x of T.weekdaysBetween(T.tradingDays(p.firstDate, -C.MINUTE_PAD_DAYS), T.tradingDays(p.firstDate, 2))) set.add(x);
    if (!closed) for (const x of T.weekdaysBetween(last, T.tradingDays(last, C.MINUTE_OPEN_DAYS))) set.add(x);
    days = [...set].sort();
  }
  return { daily, hour, minute: days.filter(d => d <= yesterday) };
}

// How much of a position's bars are on disk (for the picker and the "no bars yet" message)
// (`bySym`: pass one Map for a whole list, so each symbol's files are looked at once)
function coverage(p, bySym = new Map()) {
  const n = needs(p);
  let s = bySym.get(p.ticker);
  if (!s) { const dj = daily(p.ticker); s = { d: dj && { from: dj.from, to: dj.to, demo: dj.demo }, md: minuteDays(p.ticker) }; bySym.set(p.ticker, s); }
  const d = s.d, md = s.md;
  const have = n.minute.filter(x => md.has(x)).length;
  return { daily: !!(d && d.from <= p.firstDate && d.to >= T.addDays(p.firstDate, -1)), minute: have, minuteNeeded: n.minute.length,
    entryDay: md.has(p.firstDate), demo: !!(d && d.demo) };
}

module.exports = { file, readJSON, writeJSON, daily, hour, m30, minute, minuteDays, minuteFiles, needs, coverage, safeSym, hasReal };
