// Small Alpaca market-data client (free Basic plan: full-market history from 2016, 200 calls a minute, nothing from
// the last 15 minutes). No dependencies.
//
// Your key, in one of two ways (it is never printed or logged):
//   - environment variables APCA_API_KEY_ID and APCA_API_SECRET_KEY, or
//   - a JSON file {"keyId": "...", "secretKey": "..."} at ~/.time-machine/alpaca.json (or the path in ALPACA_KEYS).
// A paper-trading account's key is enough for market data, and it cannot place real orders.
const fs = require("fs"), os = require("os"), path = require("path"), https = require("https");

const KEYFILE = process.env.ALPACA_KEYS || path.join(os.homedir(), ".time-machine", "alpaca.json");
let KEY = null;
function key() {
  if (KEY) return KEY;
  if (process.env.APCA_API_KEY_ID && process.env.APCA_API_SECRET_KEY) return (KEY = { keyId: process.env.APCA_API_KEY_ID, secretKey: process.env.APCA_API_SECRET_KEY });
  let j; try { j = JSON.parse(fs.readFileSync(KEYFILE, "utf8").replace(/^﻿/, "")); } catch (e) { j = null; }
  if (!j || !j.keyId || !j.secretKey) {
    throw Object.assign(new Error(`No Alpaca key found.\nSet APCA_API_KEY_ID and APCA_API_SECRET_KEY, or put {"keyId": "...", "secretKey": "..."} in ${KEYFILE}.\nA free key: https://alpaca.markets (create a paper account, then "API Keys").`), { noKey: true });
  }
  return (KEY = j);
}

const PER_MIN = Math.min(190, Math.max(1, Number(process.env.ALPACA_PER_MIN || 150)));   // stay under the 200/min limit
const stats = { calls: 0, retries: 0 };
let nextAt = 0;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function raw(p) {
  return new Promise((res, rej) => {
    const req = https.get({ host: "data.alpaca.markets", path: p, headers: { "APCA-API-KEY-ID": key().keyId, "APCA-API-SECRET-KEY": key().secretKey } }, r => {
      const chunks = []; r.on("data", d => chunks.push(d));
      r.on("end", () => res({ status: r.statusCode, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", rej); req.setTimeout(60000, () => req.destroy(new Error("timeout")));
  });
}

// One call: paced, retried on 429 / 5xx / network errors. Returns parsed JSON or throws with the server's message.
async function call(p) {
  for (let attempt = 0; ; attempt++) {
    const wait = nextAt - Date.now(); if (wait > 0) await sleep(wait);
    nextAt = Date.now() + 60000 / PER_MIN;
    let r;
    try { r = await raw(p); } catch (e) { if (e.noKey) throw e; r = { status: 0, body: String(e.message) }; }
    stats.calls++;
    if (r.status === 200) return JSON.parse(r.body);
    if (r.status === 0 && attempt < 10) { stats.retries++; await sleep(Math.min(60000, 3000 * (attempt + 1))); continue; }
    if ((r.status === 429 || r.status >= 500) && attempt < 6) { stats.retries++; await sleep(r.status === 429 ? 20000 : 3000 * (attempt + 1)); continue; }
    if (r.status === 401 || r.status === 403) throw new Error(`Alpaca refused the key (${r.status}): ${r.body.slice(0, 160)}`);
    throw new Error(`Alpaca ${r.status}: ${r.body.slice(0, 200)}`);
  }
}

// Bars for one symbol, all pages: [{t, o, h, l, c, v}, ...]. start / end: YYYY-MM-DD or RFC 3339.
// adjustment "raw" = prices as traded (the ledgers' prices are as traded); the viewer applies splits itself.
// asof: the date the symbol name was in use (for tickers that were later renamed or delisted).
async function bars({ symbol, timeframe, start, end, asof }) {
  const out = [];
  let tok = null;
  // the free plan refuses a request whose end falls in the last 15 minutes or in the future
  const latest = new Date(Date.now() - 16 * 60e3).toISOString().replace(/\.\d+Z$/, "Z");
  if (end.length === 10) end += "T23:59:59Z";
  if (end > latest) end = latest;
  do {
    const b = await call(`/v2/stocks/bars?symbols=${encodeURIComponent(symbol)}&timeframe=${timeframe}&start=${start}&end=${end}` +
      `&feed=sip&adjustment=raw&limit=10000${asof ? "&asof=" + asof : ""}${tok ? "&page_token=" + encodeURIComponent(tok) : ""}`);
    for (const v of Object.values(b.bars || {})) out.push(...v);
    tok = b.next_page_token;
  } while (tok);
  return out;
}

// Splits for one symbol: [{ex_date, old_rate, new_rate}]  (the endpoint takes at most about a year per request)
async function splits(symbol, start, end) {
  const out = [];
  for (let y = +start.slice(0, 4); y <= +end.slice(0, 4); y++) {
    const s = y === +start.slice(0, 4) ? start : `${y}-01-01`, e = y === +end.slice(0, 4) ? end : `${y}-12-31`;
    let tok = null;
    do {
      const b = await call(`/v1/corporate-actions?symbols=${encodeURIComponent(symbol)}&types=forward_split,reverse_split&start=${s}&end=${e}&limit=1000${tok ? "&page_token=" + encodeURIComponent(tok) : ""}`);
      const ca = b.corporate_actions || {};
      for (const k of ["forward_splits", "reverse_splits"]) for (const x of ca[k] || []) out.push({ ex_date: x.ex_date, old_rate: x.old_rate, new_rate: x.new_rate });
      tok = b.next_page_token;
    } while (tok);
  }
  return out.sort((a, b) => a.ex_date.localeCompare(b.ex_date));
}

module.exports = { bars, splits, stats, key };
