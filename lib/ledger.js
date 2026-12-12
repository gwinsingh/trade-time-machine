// Reads a trader's ledger (actions.json + days.json + streams.json) and links actions into positions, keeping every
// action on its position. Nothing is hard-coded: a ledger is re-read whenever its files change. Format: docs/LEDGER.md.
const fs = require("fs"), path = require("path");
const { TRADERS } = require("../config");

const readJSON = (f, dflt) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return dflt; } };
const cache = new Map();   // trader → { key, value }

function mtimeKey(files) { return files.map(f => { try { return fs.statSync(f).mtimeMs; } catch (e) { return 0; } }).join("|"); }

function load(traderId) {
  const t = TRADERS[traderId];
  if (!t) throw new Error(`unknown trader ${traderId}`);
  const files = ["actions.json", "days.json", "streams.json"].map(f => path.join(t.ledger, f));
  const key = mtimeKey(files), hit = cache.get(traderId);
  if (hit && hit.key === key) return hit.value;
  const actions = readJSON(files[0], []), days = readJSON(files[1], {}), streams = readJSON(files[2], {});
  const value = { trader: traderId, actions, days, streams, positions: link(traderId, actions) };
  cache.set(traderId, { key, value });
  return value;
}

const OPENERS = ["entry", "add", "trim", "exit", "stop_out"];
// A ledger whose actions carry `pos` (for example the same ticker in two accounts at once) is grouped by it: one position per
// `pos`, actions in file order, status from the last action, id = a slug of `pos`. Ledgers without it are linked below.
function linkByPos(traderId, actions) {
  const groups = new Map();
  actions.forEach((a, i) => {
    const t = String(a.ticker || "").toUpperCase(); if (!/^[A-Z][A-Z0-9.\-]{0,9}$/.test(t)) return;
    (groups.get(a.pos) || groups.set(a.pos, []).get(a.pos)).push({ ...a, ticker: t, side: a.side === "short" ? "short" : "long", i });
  });
  const out = [], seen = new Map();
  for (const [pos, acts] of groups) {
    const f = acts[0];
    const p = { trader: traderId, pos, ticker: f.ticker, side: f.side, setup: f.setup || "", firstDate: f.date, openedTime: f.ny_time || null,
      entrySeen: f.action === "entry", entryPrice: f.action === "entry" ? f.price : null, entryShares: f.action === "entry" ? f.shares : null,
      stop: f.stop ?? null, adds: 0, trims: 0, pnl: null, status: "open", exitDate: null, exitTime: null, exitPrice: null,
      actions: acts, book: f.book || null, account: f.account || null, r: null };
    for (const a of acts) {
      if (!p.setup && a.setup) p.setup = a.setup;
      if (p.r == null && a.r != null && isFinite(a.r)) p.r = +a.r;
      if (a.action === "add") p.adds++;
      if (a.action === "trim") p.trims++;
      if (a.pnl_usd != null && ["trim", "exit", "stop_out"].includes(a.action)) p.pnl = (p.pnl || 0) + a.pnl_usd;
      if (a.action === "stop_move" && a.stop != null) p.stop = a.stop;
    }
    const last = acts[acts.length - 1];
    if (last.action === "exit" || last.action === "stop_out") {
      Object.assign(p, { status: last.action === "stop_out" ? "stopped" : "closed", exitDate: last.date, exitTime: last.ny_time || null, exitPrice: last.price ?? null });
    } else if (!p.entrySeen) p.status = "entry not seen";
    const dates = [...new Set(acts.map(a => a.date))].sort();
    p.lastDate = dates[dates.length - 1]; p.actionDays = dates; p.year = +p.firstDate.slice(0, 4);
    p.outcome = p.pnl != null ? (p.pnl > 0 ? "win" : p.pnl < 0 ? "loss" : "flat") : p.status === "stopped" ? "stopped" : p.status === "closed" ? "closed" : "open/unknown";
    let id = String(pos).replace(/[^A-Za-z0-9.\-]+/g, "_");
    const n = (seen.get(id) || 0) + 1; seen.set(id, n); if (n > 1) id += `_${n}`;
    p.id = id; out.push(p);
  }
  out.sort((a, b) => (a.firstDate + (a.openedTime || "99")).localeCompare(b.firstDate + (b.openedTime || "99")));
  return out;
}
function link(traderId, actions) {
  if (actions.length && actions.every(a => a.pos != null && a.pos !== "")) return linkByPos(traderId, actions);
  const rows = actions.map((a, i) => ({ ...a, ticker: String(a.ticker || "").toUpperCase(), i }))
    .filter(a => /^[A-Z][A-Z0-9.\-]{0,9}$/.test(a.ticker))
    .sort((a, b) => (a.date + (a.ny_time || "99")).localeCompare(b.date + (b.ny_time || "99")));
  const open = new Map(), out = [];
  const close = (k, status) => { const p = open.get(k); if (status) p.status = status; out.push(p); open.delete(k); };
  for (const a of rows) {
    // rows without a side (mostly "held") belong to whichever side of that ticker is open; else long
    const sk = s => `${a.ticker}|${s}|${a.book || ""}|${a.account || ""}`;
    if (a.side !== "long" && a.side !== "short") a.side = open.has(sk("short")) && !open.has(sk("long")) ? "short" : "long";
    // a trader with several books / accounts (`book`, `account` on the actions) keeps them apart
    const k = `${a.ticker}|${a.side}|${a.book || ""}|${a.account || ""}`;
    if (a.action === "entry" && open.has(k)) close(k, open.get(k).status === "carried in" ? "carried in" : "re-entered (no exit seen)");
    if (!open.has(k)) {
      if (!OPENERS.includes(a.action) && a.action !== "held") continue;   // a lone stop_move with nothing open
      open.set(k, { trader: traderId, ticker: a.ticker, side: a.side, setup: a.setup || "", firstDate: a.date, openedTime: a.ny_time || null,
        entrySeen: a.action === "entry", entryPrice: a.action === "entry" ? a.price : null, entryShares: a.action === "entry" ? a.shares : null,
        stop: a.stop ?? null, adds: 0, trims: 0, pnl: null, status: a.action === "entry" ? "open" : a.action === "held" ? "carried in" : "entry not seen",
        exitDate: null, exitTime: null, exitPrice: null, actions: [], book: a.book || null, account: a.account || null, r: null });
    }
    const p = open.get(k);
    p.actions.push(a);
    if (!p.setup && a.setup) p.setup = a.setup;
    if (p.r == null && a.r != null && isFinite(a.r)) p.r = +a.r;
    if (a.action === "add") p.adds++;
    if (a.action === "trim") p.trims++;
    if (a.pnl_usd != null && ["trim", "exit", "stop_out"].includes(a.action)) p.pnl = (p.pnl || 0) + a.pnl_usd;
    if (a.action === "stop_move" && a.stop != null) p.stop = a.stop;
    if (a.action === "exit" || a.action === "stop_out") {
      Object.assign(p, { exitDate: a.date, exitTime: a.ny_time || null, exitPrice: a.price ?? null });
      close(k, a.action === "stop_out" ? "stopped" : "closed");
    }
  }
  for (const k of [...open.keys()]) close(k);
  const seen = new Map();
  for (const p of out) {
    const dates = [...new Set(p.actions.map(a => a.date))].sort();
    p.lastDate = dates[dates.length - 1];
    p.actionDays = dates;
    p.year = +p.firstDate.slice(0, 4);
    p.outcome = p.pnl != null ? (p.pnl > 0 ? "win" : p.pnl < 0 ? "loss" : "flat") : p.status === "stopped" ? "stopped" : p.status === "closed" ? "closed" : "open/unknown";
    let id = `${p.firstDate}_${p.ticker}_${p.side}_${(p.openedTime || "na").replace(":", "")}`;
    const n = (seen.get(id) || 0) + 1; seen.set(id, n); if (n > 1) id += `_${n}`;
    p.id = id;
  }
  out.sort((a, b) => (a.firstDate + (a.openedTime || "99")).localeCompare(b.firstDate + (b.openedTime || "99")));
  return out;
}

module.exports = { load, readJSON };
