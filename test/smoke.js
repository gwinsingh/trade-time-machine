// Quick check, no network:  node test/smoke.js
// The ledgers load, every demo trade has made-up bars for its entry day, stand-in minutes keep each hour's
// open / high / low / close / volume exactly, and nothing in <data>/bars is needed.
"use strict";
const assert = require("assert"), path = require("path"), os = require("os"), fs = require("fs");
process.env.TM_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "tm-smoke-"));     // an empty data folder: demo bars only
const C = require("../config"), L = require("../lib/ledger"), B = require("../lib/bars"), X = require("../lib/expand");

const demo = JSON.parse(fs.readFileSync(C.DEMO_TRADES, "utf8"));
for (const id of Object.keys(C.TRADERS)) {
  const v = L.load(id);
  assert(v.actions.length > 0 && v.positions.length > 0, `${id}: empty ledger`);
  for (const a of v.actions) assert(/^\d{4}-\d\d-\d\d$/.test(a.date) && a.action, `${id}: bad row ${JSON.stringify(a).slice(0, 80)}`);   // a row with no readable ticker is skipped when linking
}
for (const t of demo.trades) {
  const p = L.load(t.trader).positions.find(x => x.id === t.id);
  assert(p, `demo trade missing from the ledger: ${t.id}`);
  const cov = B.coverage(p);
  assert(cov.daily && cov.entryDay && cov.demo, `${t.id}: no demo bars for the entry day`);
  const m = B.minute(p.ticker, p.firstDate);
  assert(m && m.interpolated && m.demo && m.bars.length >= 60, `${t.id}: no stand-in minutes`);
}
// stand-in minutes aggregate back to the hours they came from
for (const sym of Object.keys(demo.symbols)) {
  const h = B.hour(sym), day = new Date(h.bars[h.bars.length - 1][0] * 1000).toISOString().slice(0, 10);
  const hs = h.bars.filter(b => new Date(b[0] * 1000).toISOString().slice(0, 10) === day);
  const back = X.aggregate(B.minute(sym, day).bars, 3600);
  assert.strictEqual(back.length, hs.length, `${sym}: hour count`);
  back.forEach((b, i) => { for (const k of [0, 1, 2, 3, 4, 5]) assert(Math.abs(b[k] - hs[i][k]) < 1e-6, `${sym} ${day} hour ${i} field ${k}: ${b[k]} != ${hs[i][k]}`); });
  assert.deepStrictEqual(B.minute(sym, day).bars, B.minute(sym, day).bars, `${sym}: stand-in minutes are not repeatable`);
}
for (const ix of C.CONTEXT) assert(B.daily(ix) && B.daily(ix).demo, `${ix}: no demo index bars`);
assert.strictEqual(B.daily("NOSUCH"), null);
fs.rmSync(process.env.TM_DATA, { recursive: true, force: true });
console.log(`ok: ${Object.keys(C.TRADERS).length} ledgers, ${demo.trades.length} demo trades, ${Object.keys(demo.symbols).length} symbols`);
