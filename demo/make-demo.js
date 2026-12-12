// Makes the demo bars: INVENTED daily and hourly bars for the trades listed in demo/trades.json.
//
//   node demo/make-demo.js            writes demo/bars/daily/<SYM>.json and demo/bars/hour/<SYM>.json
//
// Nothing here is market data. Each symbol is a seeded random walk that is steered through:
//   - the rough price levels written by hand in demo/trades.json ("waypoints": a date and a closing price), and
//   - the prices the trader said or showed on stream for the demo trades (from the ledger): the entry, a stop-out,
//     a price window. The bar at that time is made to include that price, and while a stated stop is in force the
//     made-up lows stay above it (below it, for a short).
// So the charts have the broad shape of the real move and the trader's markers sit on the candles, but every open,
// high, low, close and volume is made up, and the days in between are random. Run it again and you get the same
// files (the random numbers are seeded by symbol and date).
//
// For real bars, use your own Alpaca key:  node fetch-bars.js
"use strict";
const fs = require("fs"), path = require("path");
const C = require("../config");
const T = require("../lib/time");
const L = require("../lib/ledger");
const X = require("../lib/expand");

const CFG = JSON.parse(fs.readFileSync(C.DEMO_TRADES, "utf8"));
const OUT = C.DEMO_BARS;

// ---------- calendar: weekdays minus the US market's full-day holidays ----------
const iso = d => d.toISOString().slice(0, 10);
const utc = (y, m, d) => new Date(Date.UTC(y, m - 1, d));
const nth = (y, m, dow, n) => { const d = utc(y, m, 1); d.setUTCDate(1 + ((dow - d.getUTCDay() + 7) % 7) + (n - 1) * 7); return iso(d); };
const lastMon = (y, m) => { const d = utc(y, m + 1, 0); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return iso(d); };
const observed = (y, m, day) => { const d = utc(y, m, day), w = d.getUTCDay(); if (w === 6) d.setUTCDate(day - 1); if (w === 0) d.setUTCDate(day + 1); return iso(d); };
function goodFriday(y) {            // Easter (Gregorian, anonymous algorithm) minus two days
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  const dt = utc(y, month, day); dt.setUTCDate(dt.getUTCDate() - 2); return iso(dt);
}
const HOLIDAYS = new Set(["2018-12-05", "2025-01-09"]);
for (let y = 2016; y <= 2027; y++) {
  [observed(y, 1, 1), nth(y, 1, 1, 3), nth(y, 2, 1, 3), goodFriday(y), lastMon(y, 5), observed(y, 7, 4), nth(y, 9, 1, 1), nth(y, 11, 4, 4), observed(y, 12, 25)].forEach(d => HOLIDAYS.add(d));
  if (y >= 2022) HOLIDAYS.add(observed(y, 6, 19));
}
const sessions = (from, to) => T.weekdaysBetween(from, to).filter(d => !HOLIDAYS.has(d));

// ---------- random ----------
const gauss = R => { let u = 0; while (u === 0) u = R(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * R()); };
const dec = px => (px >= 1 ? 2 : 4);
const rd = (v, d) => Math.round(v * 10 ** d) / 10 ** d;

// ---------- what the ledger pins down for the demo trades ----------
// pins[sym][date] = [{ min (minute of day), price }]; floors[sym] = [{ from, to, price, side }] (a stated stop in force)
function ledgerFacts() {
  const pins = {}, floors = {}, windows = {};
  for (const t of CFG.trades) {
    const v = L.load(t.trader), p = v.positions.find(x => x.id === t.id);
    if (!p) throw new Error(`demo trade not in the ledger: ${t.trader}/${t.id}`);
    const n = { hourFrom: T.addDays(p.firstDate, -C.HOUR_BACK_DAYS), hourTo: T.tradingDays(p.lastDate, C.MINUTE_OPEN_DAYS),
      dailyFrom: T.addDays(p.firstDate, -C.DAILY_BACK_DAYS), dailyTo: T.addDays(p.lastDate, C.DAILY_AFTER_DAYS) };
    (windows[p.ticker] = windows[p.ticker] || []).push(n);
    let stop = null;
    for (const a of p.actions) {
      const price = a.price != null ? a.price : Array.isArray(a.price_range) ? (a.price_range[0] + a.price_range[1]) / 2 : null;
      if (price != null && a.action !== "held") {
        const [h, m] = (a.ny_time || "10:30").split(":").map(Number);
        ((pins[p.ticker] = pins[p.ticker] || {})[a.date] = pins[p.ticker][a.date] || []).push({ min: h * 60 + m, price });
      }
      // a stop he stated holds from that action until it is moved or the position ends (whole clock hours, since the
      // bars are hourly: from the start of the entry's hour to the start of the hour that ends it)
      if (stop && ["stop_move", "exit", "stop_out"].includes(a.action)) { stop.to = a.date; stop.toMin = a.ny_time ? +a.ny_time.slice(0, 2) * 60 : 540; (floors[p.ticker] = floors[p.ticker] || []).push(stop); stop = null; }
      if (a.stop != null && ["entry", "stop_move"].includes(a.action)) stop = { from: a.date, fromMin: a.ny_time ? +a.ny_time.slice(0, 2) * 60 : 540, price: a.stop, side: p.side };
    }
    if (stop) { stop.to = p.lastDate; stop.toMin = 960; (floors[p.ticker] = floors[p.ticker] || []).push(stop); }
  }
  return { pins, floors, windows };
}

// ---------- one symbol ----------
function build(sym, spec, facts, hourWindows) {
  const R = X.rng(X.hash("demo|" + sym));
  const wp = spec.waypoints.map(([d, c]) => ({ d, c })).sort((a, b) => a.d.localeCompare(b.d));
  const days = sessions(wp[0].d, wp[wp.length - 1].d);
  const vol = spec.vol, d2 = dec(wp[0].c);
  const pins = facts.pins[sym] || {}, floors = facts.floors[sym] || [];

  // 1. closing prices: a random bridge through the waypoints (in log price)
  const close = new Map();
  for (let k = 0; k < wp.length - 1; k++) {
    const seg = days.filter(d => d >= wp[k].d && d <= wp[k + 1].d);
    const a = Math.log(wp[k].c), b = Math.log(wp[k + 1].c), n = seg.length - 1;
    let w = 0; const walk = [0]; for (let i = 1; i <= n; i++) { w += gauss(R) * vol * 0.75; walk.push(w); }
    seg.forEach((d, i) => { const f = n ? i / n : 0; close.set(d, Math.exp(a + (b - a) * f + (walk[i] - walk[n] * f))); });
  }
  wp.forEach(p => { if (close.has(p.d)) close.set(p.d, p.c); });

  const inHours = d => hourWindows.some(w => d >= w.hourFrom && d <= w.hourTo);
  const daily = [], hour = [];
  let prev = close.get(days[0]);
  for (const d of days) {
    const cl = close.get(d), dayPins = pins[d] || [];
    const big = dayPins.length ? 2.2 : 1;
    let open = (spec.opens && spec.opens[d]) || prev * Math.exp(gauss(R) * vol * 0.35);
    const volume = Math.round(spec.volume * Math.exp(gauss(R) * 0.35) * (1 + 12 * Math.abs(Math.log(cl / prev))) * big);
    // a stated stop in force today: the made-up prices stay on the right side of it
    const guard = floors.filter(f => d >= f.from && d <= f.to);
    const clampAt = (px, min) => { for (const g of guard) { const on = (d > g.from || min >= g.fromMin) && (d < g.to || min < g.toMin); if (!on) continue; px = g.side === "short" ? Math.min(px, g.price * 0.997) : Math.max(px, g.price * 1.003); } return px; };

    if (!inHours(d)) {
      const hi = Math.max(open, cl) * (1 + Math.abs(gauss(R)) * vol * 0.45), lo = Math.min(open, cl) * (1 - Math.abs(gauss(R)) * vol * 0.45);
      daily.push([d, rd(open, d2), rd(hi, d2), rd(lo, d2), rd(cl, d2), volume]);
      prev = cl; continue;
    }
    // 2. a day inside an hourly window: prices at the 33 half-hour marks 04:00 … 20:00 (index 11 = 09:30, 24 = 16:00)
    const b = new Array(33);
    b[11] = open; b[24] = cl;
    // an overnight gap is already there when the pre-market starts at 04:00; the pre-market then drifts to the open
    const pm0 = open * Math.exp(gauss(R) * vol * 0.12);
    for (let i = 0; i <= 10; i++) b[i] = pm0 + (open - pm0) * (i / 11) + gauss(R) * open * vol * 0.04 * Math.sin(Math.PI * i / 11);
    let w = 0; const walk = [0]; for (let i = 1; i <= 13; i++) { w += gauss(R) * vol * 0.26 * big; walk.push(w); }
    for (let i = 1; i < 13; i++) { const f = i / 13; b[11 + i] = Math.exp(Math.log(open) + (Math.log(cl) - Math.log(open)) * f + (walk[i] - walk[13] * f)); }
    for (let i = 25; i <= 32; i++) b[i] = b[i - 1] * Math.exp(gauss(R) * vol * 0.03);
    // the prices he stated: the whole clock hour around that minute is held close to the stated price (its three
    // half-hour marks within 0.2%), so the stand-in minute at his time lands near the price on his marker
    const fixed = new Set([24]), tight = new Set();
    for (const p of dayPins) {
      const k0 = Math.max(0, Math.min(30, Math.floor(p.min / 60) * 2 - 8));
      for (const k of [k0, k0 + 1, k0 + 2]) { if (!fixed.has(k) || k === 24) b[k] = p.price * (1 + (R() - 0.5) * 0.004); fixed.add(k); }
      tight.add(k0); tight.add(k0 + 1);
    }
    if (fixed.has(11) && b[11] !== open) {       // the stated price moved the open: the pre-market and the session's path move with it
      const k = b[11] / open;
      for (let i = 0; i <= 10; i++) if (!fixed.has(i)) b[i] *= k;
      for (let i = 12; i < 24; i++) if (!fixed.has(i)) b[i] *= 1 + (k - 1) * (24 - i) / 13;
    }
    for (let i = 0; i <= 32; i++) if (!fixed.has(i)) b[i] = clampAt(b[i], 240 + i * 30);
    // half-hour bars, then clock hours
    const half = [];
    for (let i = 0; i < 32; i++) {
      const o = b[i], c = b[i + 1], rth = i >= 11 && i < 24, min = 240 + i * 30;
      const wick = Math.max(o, c) * vol * (rth ? 0.07 : 0.02) * big * (tight.has(i) ? 0.1 : 1);
      let hi = Math.max(o, c) + Math.abs(gauss(R)) * wick, lo = Math.min(o, c) - Math.abs(gauss(R)) * wick;
      for (const p of dayPins) if (p.min >= min && p.min < min + 30) { hi = Math.max(hi, p.price); lo = Math.min(lo, p.price); }
      const loC = clampAt(lo, min + 29), hiC = clampAt(hi, min + 29);
      lo = Math.min(o, c, Math.max(lo, loC)); hi = Math.max(o, c, Math.min(hi, hiC));
      const u = rth ? 1.6 - 1.1 * Math.sin(Math.PI * (i - 11) / 12) : 0;           // U-shaped volume through the session
      const share = rth ? 0.92 * u / 11.6 : i < 11 ? 0.05 / 11 : 0.03 / 8;
      half.push([T.wall(d) + min * 60, rd(o, d2), Math.ceil(hi * 10 ** d2 - 1e-9) / 10 ** d2, Math.floor(lo * 10 ** d2 + 1e-9) / 10 ** d2, rd(c, d2), Math.max(0, Math.round(volume * share * Math.exp(gauss(R) * 0.3)))]);
    }
    const hs = X.aggregate(half, 3600), clEnd = b[24];
    hour.push(...hs);
    // 3. the daily bar = what the viewer will show for that day: the regular session of the stand-in minutes
    const rthMin = X.expandDay(sym, hs).filter(m => { const mod = Math.floor((m[0] % 86400) / 60); return mod >= 570 && mod < 960; });
    daily.push([d, rthMin[0][1], Math.max(...rthMin.map(m => m[2])), Math.min(...rthMin.map(m => m[3])), rthMin[rthMin.length - 1][4], rthMin.reduce((s, m) => s + m[5], 0)]);
    prev = clEnd;
  }
  return { daily, hour };
}

// ---------- run ----------
const facts = ledgerFacts();
const stamp = { demo: true, note: "INVENTED bars for the demo (demo/make-demo.js). Not market data." };
let total = 0;
for (const [sym, spec] of Object.entries(CFG.symbols)) {
  // an index is drawn alongside every demo trade, so it needs hourly bars in every trade's window
  const wins = spec.context ? Object.values(facts.windows).flat() : facts.windows[sym] || [];
  const { daily, hour } = build(sym, spec, facts, wins);
  const write = (kind, bars, from, to) => {
    const f = path.join(OUT, kind, `${sym}.json`); fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify({ ...stamp, from, to, bars })); total += fs.statSync(f).size;
  };
  write("daily", daily, daily[0][0], daily[daily.length - 1][0]);
  write("hour", hour, iso(new Date(hour[0][0] * 1000)), iso(new Date(hour[hour.length - 1][0] * 1000)));
  console.log(`${sym.padEnd(5)} daily ${daily.length} bars ${daily[0][0]}..${daily[daily.length - 1][0]} · hourly ${hour.length} bars`);
}
// check: every stated price lies inside its hour's made-up range
let bad = 0;
for (const [sym, byDate] of Object.entries(facts.pins)) {
  const hb = JSON.parse(fs.readFileSync(path.join(OUT, "hour", `${sym}.json`), "utf8")).bars;
  for (const [d, ps] of Object.entries(byDate)) for (const p of ps) {
    const t = T.wall(d) + Math.floor(p.min / 60) * 3600, h = hb.find(x => x[0] === t);
    if (!h || p.price > h[2] + 1e-9 || p.price < h[3] - 1e-9) { bad++; console.log(`  check: ${sym} ${d} ${p.price} is outside its hour ${h ? h.slice(1, 5) : "(no bar)"}`); }
  }
}
console.log(`${(total / 1e6).toFixed(2)} MB in ${OUT}${bad ? ` · ${bad} stated price(s) outside their bar` : " · every stated price is inside its bar"}`);
if (bad) process.exit(1);
