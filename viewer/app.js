/* Time Machine viewer: replay another trader's trades bar by bar.
   Times are "wall seconds" (New York clock treated as UTC), so charts label bars in New York time.
   Nothing on any chart is later than the replay cursor S.t: the daily and 60-min charts build today's candle from
   the 1-min bars revealed so far. */
"use strict";
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const api = (p, opt) => fetch(p, opt).then(r => r.json());
const SPEEDS = [1, 2, 4, 8, 15, 30, 60, 120];
const COL = { e9: "#000000", e20: "#0080FF", s50: "#9E9E9E", s200: "#A9B9F5", vwap: "#1E3FBF", lvl: "#E98482",
  dMa: ["#464646", "#808080", "#B0B0B0", "#D0D0D0"], volUp: "#63BAA8", volDn: "#E98482", buy: "#00A000", sell: "#E00000",
  other: "#F0A000", you: "#8E24AA", stop: "#FF0000" };

const S = { traders: [], trader: null, positions: [], pos: null, replayDays: [], days: {}, date: null,
  sd: {}, ctx: {}, panels: [], layout: "focus", idx: "QQQ", min: [], timeline: [], frames: [], marksSaved: {},
  t: 0, tf: 1, playing: false, speed: 3, mode: "watch", pauseAt: null, revealed: false,
  marks: [], tool: null, ycSide: "long", follow: true, splits: {}, hover: null };

// ---------- time ----------
const wall = (date, hhmm = "00:00") => { const [y, m, d] = date.split("-").map(Number), [h, mi, s] = String(hhmm).split(":").map(Number); return Date.UTC(y, m - 1, d, h || 0, mi || 0, s || 0) / 1000; };
const hhmm = w => new Date(w * 1000).toISOString().slice(11, 16);
const minOfDay = w => Math.floor((w % 86400) / 60);
const dateOf = w => new Date(w * 1000).toISOString().slice(0, 10);
const dow = d => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(d + "T12:00:00Z").getUTCDay()];
const actWall = a => a.ny_time ? wall(a.date, a.ny_time) : null;

// ---------- indicators (causal: value i uses bars ≤ i) ----------
function ema(v, n) { const k = 2 / (n + 1); let e = null; return v.map(x => (e = e == null ? x : x * k + e * (1 - k))); }
function sma(v, n) { let s = 0; return v.map((x, i) => { s += x; if (i >= n) s -= v[i - n]; return i >= n - 1 ? s / n : null; }); }
const line = (times, vals, from = 0) => times.slice(from).map((t, i) => vals[i + from] == null ? { time: t } : { time: t, value: vals[i + from] });

// ---------- charts: configurable layouts of panels ----------
// A panel = [symbol, kind, tf, grid-area]. symbol "stock" = the trade's ticker, "index" = QQQ or SPY (the chip that is on).
// kind intra (tf 1, 5 or "main" = the 1m/5m toggle), daily or hour. Every panel is cut at the replay cursor.
const LAYOUTS = {
  focus: { label: "Intraday · daily · 60-min", cols: "1fr 1fr", rows: "62% 38%",
    panels: [["stock", "intra", "main", "1/1/2/3"], ["stock", "daily", null, "2/1/3/2"], ["stock", "hour", null, "2/2/3/3"]] },
  dual: { label: "1-min + 5-min", cols: "1fr 1fr", rows: "62% 38%",
    panels: [["stock", "intra", 1, "1/1/2/2"], ["stock", "intra", 5, "1/2/2/3"], ["stock", "daily", null, "2/1/3/2"], ["stock", "hour", null, "2/2/3/3"]] },
  index: { label: "Stock + index", cols: "1fr 1fr", rows: "62% 38%",
    panels: [["stock", "intra", "main", "1/1/2/2"], ["index", "intra", "main", "1/2/2/3"], ["stock", "daily", null, "2/1/3/2"], ["index", "daily", null, "2/2/3/3"]] },
  desk: { label: "Desk: 1m + 5m + index", cols: "1fr 1fr 1fr", rows: "58% 42%",
    panels: [["stock", "intra", 1, "1/1/2/2"], ["stock", "intra", 5, "1/2/2/3"], ["index", "intra", 5, "1/3/2/4"],
      ["stock", "daily", null, "2/1/3/2"], ["stock", "hour", null, "2/2/3/3"], ["index", "daily", null, "2/3/3/4"]] },
  wide: { label: "Wide: 1m tall + 5m, 60m, daily, index", cols: "2fr 1fr 1fr", rows: "50% 50%",
    panels: [["stock", "intra", "main", "1/1/3/2"], ["stock", "intra", 5, "1/2/2/3"], ["stock", "hour", null, "1/3/2/4"],
      ["index", "intra", 5, "2/2/3/3"], ["stock", "daily", null, "2/3/3/4"]] },
  ultra: { label: "Ultra-wide: stock + index × 1m, 5m, 60m, daily", cols: "1fr 1fr 1fr 1fr", rows: "55% 45%",
    panels: [["stock", "intra", 1, "1/1/2/2"], ["stock", "intra", 5, "1/2/2/3"], ["stock", "hour", null, "1/3/2/4"], ["stock", "daily", null, "1/4/2/5"],
      ["index", "intra", 1, "2/1/3/2"], ["index", "intra", 5, "2/2/3/3"], ["index", "hour", null, "2/3/3/4"], ["index", "daily", null, "2/4/3/5"]] },
};
const PRIOR_DAYS = 2;   // sessions before the replay day shown on every intraday chart (after-hours and pre-market included)
const INDEXES = ["QQQ", "SPY"];
const LW = LightweightCharts;
function makeChart(el, timeVisible) {
  const c = LW.createChart(el, { autoSize: true, layout: { background: { color: "#FFFFFF" }, textColor: "#222", fontSize: 11 },
    grid: { vertLines: { color: "#F2F2F2" }, horzLines: { color: "#F2F2F2" } }, crosshair: { mode: 0 },
    rightPriceScale: { borderColor: "#CCC", scaleMargins: { top: 0.08, bottom: 0.22 } },
    timeScale: { borderColor: "#CCC", timeVisible, secondsVisible: false, rightOffset: 4 } });
  const candle = c.addCandlestickSeries({ upColor: "#FFFFFF", downColor: "#000000", borderUpColor: "#000000", borderDownColor: "#000000",
    wickUpColor: "#000000", wickDownColor: "#000000", priceLineVisible: false });
  const vol = c.addHistogramSeries({ priceFormat: { type: "volume" }, priceScaleId: "vol", lastValueVisible: false, priceLineVisible: false });
  c.priceScale("vol").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
  // indicators never stretch the price scale: it fits the visible candles, and a far-away MA simply runs off-screen
  const mk = (color, w = 1) => c.addLineSeries({ color, lineWidth: w, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
    autoscaleInfoProvider: () => null });
  return { c, candle, vol, mk, lines: {}, priceLines: [] };
}
function buildLayout(name) {
  for (const p of S.panels) p.ch.c.remove();
  const L = LAYOUTS[name] || LAYOUTS.focus; name = LAYOUTS[name] ? name : "focus";
  S.layout = name; try { localStorage.tmLayout = name; } catch (e) {}
  const box = $("#charts"); box.innerHTML = "";
  S.split = savedSplit(name, L); applySplit(box);
  S.panels = L.panels.map(([sym, kind, tf, area]) => {
    const el = document.createElement("div"); el.className = "chart"; el.style.gridArea = area;
    el.innerHTML = `<div class="label"></div>${kind === "intra" ? '<div class="studies hidden"></div>' : ""}<div class="empty hidden"></div>`; box.appendChild(el);
    const ch = makeChart(el, kind !== "daily");
    const cols = [COL.e9, COL.e20, COL.s50, COL.s200];   // the same colours on every timeframe
    Object.assign(ch.lines, { e9: ch.mk(cols[0]), e20: ch.mk(cols[1]), s50: ch.mk(cols[2]), s200: ch.mk(cols[3]) });
    if (kind === "intra") ch.lines.vwap = ch.mk(COL.vwap, 2);
    const p = { sym, kind, tf, el, ch, key: "", at: 0 };
    if (kind === "intra" && sym === "stock") ch.c.subscribeClick(param => onChartClick(param, p));
    ch.c.subscribeCrosshairMove(param => syncCrosshair(p, param));
    el.addEventListener("mouseenter", () => { S.hover = p; });
    el.addEventListener("mouseleave", () => { if (S.hover === p) { S.hover = null; clearSync(p); } });
    return p;
  });
  $("#layout").value = name;
  placeSplitters();
  if (S.pos && S.date) { setEmptyMsgs(); render(true); fitIntra(); }
}
// ---------- crosshair sync: the crosshair on one chart shows at the same time on the others (TradingView style) ----------
// Only the chart under the mouse drives the others. Same symbol: the same price; another symbol: that bar's close.
const dayKey = t => typeof t === "object" && t ? `${t.year}-${String(t.month).padStart(2, "0")}-${String(t.day).padStart(2, "0")}` : t;
function clearSync(src) { for (const q of S.panels) if (q !== src) q.ch.c.clearCrosshairPosition(); }
function syncCrosshair(src, param) {
  if (S.hover !== src) return;
  if (!SET.sync || param.time == null || !param.point) return clearSync(src);
  const t = dayKey(param.time), price = src.ch.candle.coordinateToPrice(param.point.y);
  for (const q of S.panels) {
    if (q === src) continue;
    const times = q.times || [];
    let at = null;
    if (q.kind === "daily") { const d = typeof t === "string" ? t : dateOf(t); at = barTimeAtOrBefore(times, d); if (at !== d) at = null; }
    else {
      const w = typeof t === "string" ? wall(t, "15:59") : t, span = q.kind === "hour" ? 3600 : tfOf(q) * 60;
      at = barTimeAtOrBefore(times, w); if (at != null && (w - at >= span || dateOf(at) !== dateOf(w))) at = null;
    }
    if (at == null) { q.ch.c.clearCrosshairPosition(); continue; }
    const px = symOf(q) === symOf(src) && price != null ? price : q.closes[times.indexOf(at)];
    q.ch.c.setCrosshairPosition(px, at, q.ch.candle);
  }
}
// ---------- settings (gear): kept on this device ----------
const SET = { sync: true, splitAdj: true, follow: true };
try { Object.assign(SET, JSON.parse(localStorage.tmSet || "{}")); } catch (e) {}
const saveSET = () => { try { localStorage.tmSet = JSON.stringify(SET); } catch (e) {} };
// ---------- splits: every chart shows prices as they were on the replay day (what a screen showed that day) ----------
// Stored bars are raw (as traded that day) or already adjusted to a later date (older files), so two steps:
// 1. continuity: at each split inside a series, a jump of about the split ratio means the bars before it are raw:
//    they are scaled to the later side. A series already adjusted there shows no jump and is left alone.
// 2. anchor: the replay day's 1-min bars are as traded (they match the ledger), so a daily / 30-min / 60-min series is
//    scaled by the split ratio that brings its bar before the day in line with the prior session's 1-min close.
// Volume is divided by the same factor. Only split ratios are ever applied, never a fitted number.
const scaleBar = (b, k) => [b[0], b[1] * k, b[2] * k, b[3] * k, b[4] * k, Math.round(b[5] / k), ...b.slice(6)];
const spRatio = x => x.old_rate / x.new_rate;
function joinSplits(bars, splits, dayOfBar) {
  let out = bars, n = 0;
  for (const x of [...splits].sort((a, b) => b.ex_date.localeCompare(a.ex_date))) {
    const q = spRatio(x), i = out.findIndex(b => dayOfBar(b) >= x.ex_date);
    if (i <= 0 || !(out[i][1] > 0) || !(out[i - 1][4] > 0)) continue;
    // only next-door sessions say anything about the split (a file with a gap around it is left to the anchor)
    if (Date.parse(dayOfBar(out[i])) - Date.parse(dayOfBar(out[i - 1])) > 7 * 864e5) continue;
    const r = out[i][1] / out[i - 1][4];
    if (Math.abs(Math.log(r / q)) < Math.abs(Math.log(r))) { out = out.map((b, j) => j < i ? scaleBar(b, q) : b); n++; }
  }
  return { bars: out, n };
}
function splitCandidates(splits) {
  const qs = splits.slice(0, 6).map(spRatio), out = new Set();
  for (let m = 1; m < 1 << qs.length; m++) { let k = 1; qs.forEach((q, i) => { if (m & (1 << i)) k *= q; }); out.add(k); out.add(1 / k); }
  return [...out];
}
function anchorTo(bars, ref, refClose, cands) {
  if (!(ref > 0) || !(refClose > 0)) return { bars, k: 1 };
  const err = k => Math.abs(Math.log(ref / (refClose * k)));
  if (err(1) < 0.1) return { bars, k: 1 };
  const best = cands.reduce((a, k) => err(k) < err(a) ? k : a, 1);
  return err(best) < 0.1 ? { bars: bars.map(b => scaleBar(b, best)), k: best } : { bars, k: 1 };
}
function adjustDay(sym, date, raw) {
  const all = S.splits[sym] || [];
  if (!SET.splitAdj || !all.length) return { ...raw, adjusted: 0 };
  // only splits up to the replay day are joined; one after it is undone by the anchor (a later file adjusted for it)
  const splits = all.filter(x => x.ex_date <= date), cands = splitCandidates(all);
  let adjusted = 0;
  // 1-min: the sessions before the day join on to the replay day (its prices are the reference)
  const j = joinSplits(raw.prevMin.concat(raw.min), splits, b => dateOf(b[0]));
  adjusted += j.n;
  const prevMin = j.bars.slice(0, raw.prevMin.length), min = j.bars.slice(raw.prevMin.length);
  const dayStart = wall(date);
  // reference: the prior session's last 1-min close before 16:00 (else the replay day's first open)
  const prevRth = prevMin.filter(b => minOfDay(b[0]) < 960);
  const refBar = prevRth.length ? prevRth[prevRth.length - 1] : null;
  const ref = refBar ? refBar[4] : min.length ? min[0][1] : null;
  const fix = (series, dayOfBar, pick) => {
    if (!series || !series.bars || !series.bars.length) return series;
    const c = joinSplits(series.bars, splits, dayOfBar);
    const b = pick(c.bars), a = anchorTo(c.bars, ref, b ? b[4] : null, cands);
    adjusted += c.n + (a.k !== 1 ? 1 : 0);
    return c.n || a.k !== 1 ? { ...series, bars: a.bars } : series;
  };
  const lastBefore = (bars, ok) => { let r = null; for (const b of bars) { if (!ok(b)) break; r = b; } return r; };
  const atRef = () => bars => refBar ? lastBefore(bars, b => b[0] <= refBar[0]) : lastBefore(bars, b => b[0] < dayStart);
  const daily = fix(raw.daily, b => b[0], bars => lastBefore(bars, b => b[0] < date && (!refBar || b[0] <= dateOf(refBar[0]))));
  const m30 = fix(raw.m30, b => dateOf(b[0]), atRef());
  const hour = fix(raw.hour, b => dateOf(b[0]), atRef());
  return { ...raw, min, prevMin, daily, m30, hour, adjusted };   // raw.interp / raw.demo ride along
}
const adjNote = d => d && d.adjusted ? ` · split-adjusted to ${S.date}` : "";
// ---------- splitters: drag the gaps between panels; sizes are kept per layout on this device ----------
const fr = t => t.split(/\s+/).map(x => parseFloat(x));
function savedSplit(name, L) {
  let s = null; try { s = JSON.parse(localStorage.tmSplit || "{}")[name]; } catch (e) {}
  const c = fr(L.cols), r = fr(L.rows);
  return s && s.cols && s.cols.length === c.length && s.rows.length === r.length ? s : { cols: c, rows: r };
}
function applySplit(box = $("#charts")) {
  box.style.gridTemplateColumns = S.split.cols.map(x => `minmax(0, ${x}fr)`).join(" ");
  box.style.gridTemplateRows = S.split.rows.map(x => `minmax(0, ${x}fr)`).join(" ");
}
function saveSplit() { try { const all = JSON.parse(localStorage.tmSplit || "{}"); all[S.layout] = S.split; localStorage.tmSplit = JSON.stringify(all); } catch (e) {} }
function placeSplitters() {
  const box = $("#charts"); box.querySelectorAll(".splitter").forEach(x => x.remove());
  if (matchMedia("(max-width: 900px)").matches) return;
  const B = box.getBoundingClientRect(), made = new Set();
  for (const p of S.panels) {
    const [r1, c1, r2, c2] = p.el.style.gridArea.split("/").map(x => parseInt(x));
    const R = p.el.getBoundingClientRect();
    if (c2 - 1 < S.split.cols.length) mk("col", c2 - 2, R.right - B.left, R.top - B.top, R.height);   // gap to the right of the panel
    if (r2 - 1 < S.split.rows.length) mk("row", r2 - 2, R.bottom - B.top, R.left - B.left, R.width); // gap below it
  }
  function mk(kind, i, at, from, len) {
    const key = `${kind}${i}|${Math.round(from)}`; if (made.has(key)) return; made.add(key);
    const h = document.createElement("div"); h.className = `splitter ${kind}`; h.title = "Drag to resize (double-click: reset)";
    if (kind === "col") Object.assign(h.style, { left: `${at - 1}px`, top: `${from}px`, height: `${len}px` });
    else Object.assign(h.style, { top: `${at - 1}px`, left: `${from}px`, width: `${len}px` });
    h.onmousedown = e => startDrag(e, kind, i);
    h.ondblclick = () => { S.split = { cols: fr(LAYOUTS[S.layout].cols), rows: fr(LAYOUTS[S.layout].rows) }; saveSplit(); applySplit(); requestAnimationFrame(placeSplitters); };
    box.appendChild(h);
  }
}
function startDrag(e, kind, i) {
  e.preventDefault();
  const arr = kind === "col" ? S.split.cols : S.split.rows, box = $("#charts").getBoundingClientRect();
  const px = (kind === "col" ? box.width : box.height) - 4 * (arr.length + 1), sum = arr.reduce((a, b) => a + b, 0);
  const start = kind === "col" ? e.clientX : e.clientY, a0 = arr[i], b0 = arr[i + 1], min = sum * 0.06;
  document.body.classList.add("dragging");
  const move = ev => {
    const d = ((kind === "col" ? ev.clientX : ev.clientY) - start) / px * sum;
    const a = Math.max(min, Math.min(a0 + b0 - min, a0 + d)); arr[i] = a; arr[i + 1] = a0 + b0 - a; applySplit();
  };
  const up = () => { document.removeEventListener("mousemove", move); document.removeEventListener("mouseup", up); document.body.classList.remove("dragging"); saveSplit(); placeSplitters(); };
  document.addEventListener("mousemove", move); document.addEventListener("mouseup", up);
}
// ---------- focus mode: hide the trade list and / or the notes panel; full screen ----------
const HIDE = { left: false, right: false };
try { Object.assign(HIDE, JSON.parse(localStorage.tmHide || "{}")); } catch (e) {}
function applyHide() {
  $("#app").classList.toggle("no-left", HIDE.left); $("#app").classList.toggle("no-right", HIDE.right);
  $("#b-left").classList.toggle("on", !HIDE.left); $("#b-right").classList.toggle("on", !HIDE.right);
  try { localStorage.tmHide = JSON.stringify(HIDE); } catch (e) {}
  requestAnimationFrame(placeSplitters);
}
function toggleFocus() { const both = HIDE.left && HIDE.right; HIDE.left = HIDE.right = !both; applyHide(); }
function toggleFull() { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => {}); }
function setPriceLines(ch, lines) {
  for (const l of ch.priceLines) ch.candle.removePriceLine(l);
  ch.priceLines = lines.filter(l => l && l.price != null && isFinite(l.price)).map(l => ch.candle.createPriceLine({ price: l.price, color: l.color,
    lineWidth: l.width || 1, lineStyle: l.style ?? 2, axisLabelVisible: true, title: l.title }));
}
// keep the zoom the user chose, but follow the right edge
function follow(ch, n, defaultWidth) {
  const ts = ch.c.timeScale(), r = ts.getVisibleLogicalRange();
  const width = r && isFinite(r.to - r.from) && r.to - r.from > 5 ? r.to - r.from : defaultWidth;
  ts.setVisibleLogicalRange({ from: n - width + 4, to: n + 4 });
}
const symOf = p => p.sym === "stock" ? (S.pos && S.pos.ticker) : S.idx;
const dataOf = p => S.sd[symOf(p)];
const tfOf = p => p.tf === "main" ? S.tf : p.tf;
function fitIntra() {
  for (const p of S.panels) if (p.kind === "intra") {
    const d = dataOf(p); if (!d) continue;
    // opening view: the last 150 (1-min) / 90 (5-min) bars; before the open, from the prior session's 15:30, so its
    // after-hours move and the pre-market are both in view
    const sec = tfOf(p) * 60, bars = agg(d.prevMin, sec).concat(agg(d.min.filter(b => b[0] <= S.t), sec)), n = bars.length;
    let from = n - (sec === 60 ? 150 : 90);
    if (minOfDay(S.t) < 570 && d.prevMin.length) {
      const at = wall(dateOf(d.prevMin[d.prevMin.length - 1][0]), "15:30"), i = bars.findIndex(b => b[0] >= at);
      if (i >= 0) from = Math.min(from, i);
    } else if (minOfDay(S.t) >= 570) {   // after the open (and the 11:00 / 16:00 review starts): the whole session from 09:00
      const at = wall(S.date, "09:00"), i = bars.findIndex(b => b[0] >= at);
      if (i >= 0) from = Math.min(from, i);
    }
    p.ch.c.timeScale().setVisibleLogicalRange({ from, to: n + 4 });
  }
}

// ---------- his actions ----------
const isLong = a => (a.side || "long") === "long";
// role → colour (entry/add green, trim/exit red, stop grey); direction → shape (buy ▲ below the bar, sell/short ▼ above)
const ROLE_COL = { open: "#00A000", close: "#E00000", stop: "#757575" };
function roleOf(a) {
  if (a.action === "entry" || a.action === "add") return "open";
  if (a.action === "trim" || a.action === "exit") return "close";
  if (a.action === "stop_out" || a.action === "stop_move") return "stop";
  return null;
}
// approximate: no time, no price, or a time estimated from the bars (a ledger can mark a row with confidence "approx time")
const estTime = a => a.confidence === "approx time";
const isApprox = a => !a.ny_time || estTime(a) || (a.price == null && !a.price_range);
function markerOf(a, withText = true) {
  const role = roleOf(a); if (!role) return null;
  const LS = isLong(a) ? "L" : "S";
  if (a.action === "stop_move") return { position: isLong(a) ? "belowBar" : "aboveBar", color: ROLE_COL.stop, shape: "circle", text: withText ? `${LS} stop→${a.stop ?? ""}` : "" };
  const buy = (role === "open") === isLong(a);
  const word = { entry: "entry", add: "add", trim: "trim", exit: "exit", stop_out: "stopped" }[a.action];
  const px = a.price != null ? ` @${a.price}` : a.price_range ? ` @${a.price_range[0]}–${a.price_range[1]}` : "";
  return { position: buy ? "belowBar" : "aboveBar", color: ROLE_COL[role], shape: buy ? "arrowUp" : "arrowDown",
    text: withText ? `${isApprox(a) ? "≈ " : ""}${LS} ${word}${a.shares ? " " + fmtSh(a.shares) : ""}${px}` : "" };
}
function actKind(a) {
  const opening = a.action === "entry" || a.action === "add";
  const closing = ["trim", "exit", "stop_out"].includes(a.action);
  if (!opening && !closing) return "other";
  return (opening === isLong(a)) ? "buy" : "sell";
}
const fmtSh = n => n == null ? "" : n >= 1000 ? `${+(n / 1000).toFixed(1)}k` : String(n);
function actLabel(a) {
  const verb = { entry: isLong(a) ? "BUY" : "SHORT", add: "ADD", trim: "TRIM", exit: isLong(a) ? "SELL" : "COVER", stop_out: "STOPPED", stop_move: "STOP→", held: "HELD" }[a.action] || a.action.toUpperCase();
  const px = a.price != null ? `@${a.price}` : a.price_range ? `@${a.price_range[0]}–${a.price_range[1]}` : "";
  return `${verb}${a.shares ? " " + fmtSh(a.shares) : ""}${a.action === "stop_move" && a.stop != null ? a.stop : ""}${px ? " " + px : ""}`;
}
// which of his actions may be shown at the cursor
function visibleActs() {
  if (!S.pos) return [];
  const hideToday = S.mode === "yourcall" && !S.revealed;
  return S.pos.actions.filter(a => {
    if (a.date < S.date) return true;
    if (a.date > S.date || hideToday) return false;
    const w = actWall(a); return w == null ? true : w <= S.t;
  });
}
function barTimeAtOrBefore(times, w) { let lo = 0, hi = times.length - 1, ans = null; while (lo <= hi) { const m = (lo + hi) >> 1; if (times[m] <= w) { ans = times[m]; lo = m + 1; } else hi = m - 1; } return ans; }
function markersFor(acts, times, snap) {
  const out = [];
  for (const a of acts) {
    if (a.action === "held") continue;
    const w = snap(a); if (w == null) continue;
    const bt = barTimeAtOrBefore(times, w); if (bt == null) continue;
    const m = markerOf(a); if (m) out.push({ time: bt, ...m });
  }
  return out;
}
function youMarkers(times, snap) {
  return S.marks.filter(m => m.type !== "stop").map(m => {
    const bt = barTimeAtOrBefore(times, snap(m)); if (bt == null) return null;
    const buy = (m.type === "entry") === (S.ycSide === "long");
    return { time: bt, position: buy ? "belowBar" : "aboveBar", color: COL.you, shape: m.type === "entry" ? (buy ? "arrowUp" : "arrowDown") : "square", text: `YOU ${m.type} ${m.price.toFixed(2)}` };
  }).filter(Boolean);
}
// stop in force at the cursor
function currentStop() {
  let stop = null, open = false;
  for (const a of visibleActs()) {
    if (a.action === "entry" || a.action === "add" || a.action === "held") open = true;
    if (a.stop != null) stop = a.stop;
    if (a.action === "exit" || a.action === "stop_out") open = false;
  }
  return open ? stop : null;
}

// ---------- studies, live at the replay time ----------
// ATR(14) = mean daily high−low over the 14 sessions before the day (the journal's ADR). Lines at 80% / 100% of it up
//   from the day's low, regular session (the up side only).
// 30m OR = mean 09:30–10:00 range over the last N sessions (from 30-min bars). One line one 30m OR up from the opening
//   range's low.
// RVOL (cum) = volume from 09:30 so far / the average of the last N sessions up to the same clock time.
// Pre-market RVOL = lib/rvol.js (window.PMRVOL, served at /lib/rvol.js): one definition for Node and the page.
//   counts 0), with a floor of max(5,000 sh, 0.25% of those sessions' mean daily volume); raw = without the floor.
// Earlier sessions come from 30-min bars; the bucket the clock is in counts in proportion (exact at :00 / :30).
const ST = { table: true, atr: true, or: true, n: 20 };
try { Object.assign(ST, JSON.parse(localStorage.tmStudies || "{}")); } catch (e) {}
const saveST = () => { try { localStorage.tmStudies = JSON.stringify(ST); } catch (e) {} };
const baseCache = new Map();
const avg = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN;
function baselines(sym, d) {
  const k = `${sym}|${S.date}|${ST.n}|${d && d.m30 ? d.m30.bars.length : 0}`;
  if (baseCache.has(k)) return baseCache.get(k);
  const out = { adr: NaN, or30: NaN, sessions: [], n: 0 };
  const db = d && d.daily ? d.daily.bars.filter(b => b[0] < S.date).slice(-14) : [];
  if (db.length >= 5) out.adr = avg(db.map(b => b[2] - b[3]));
  const dayStart = wall(S.date), byDay = new Map();
  for (const b of (d && d.m30 ? d.m30.bars : [])) {
    if (b[0] >= dayStart) break;
    const dt = dateOf(b[0]); (byDay.get(dt) || byDay.set(dt, []).get(dt)).push(b);
  }
  const days = [...byDay.keys()].filter(dt => byDay.get(dt).some(b => minOfDay(b[0]) === 570)).sort().slice(-ST.n);
  out.sessions = days.map(dt => byDay.get(dt)); out.n = days.length;
  if (out.n >= 5) out.or30 = avg(out.sessions.map(bs => bs.find(b => minOfDay(b[0]) === 570)).map(b => b[2] - b[3]));
  // pre-market RVOL: the prior PMRVOL.SESSIONS trading sessions (daily bars) inside the 30-min file's range
  const m30From = d && d.m30 && d.m30.bars.length ? dateOf(d.m30.bars[0][0]) : null;
  const pmN = window.PMRVOL ? PMRVOL.SESSIONS : 20;
  const pmDays = m30From ? (d.daily ? d.daily.bars : []).filter(b => b[0] < S.date && b[0] >= m30From).slice(-pmN) : [];
  out.pm = pmDays.map(b => byDay.get(b[0]) || []);
  out.pmDayVol = pmDays.length ? avg(pmDays.map(b => b[5])) : 0;
  baseCache.set(k, out); return out;
}
// volume of one day's 30-min bars between two clock minutes; a bucket cut by `hi` counts in proportion
function volBetween(bs, lo, hi) {
  let v = 0;
  for (const b of bs) { const m = minOfDay(b[0]); if (m < lo || m >= hi) continue; v += m + 30 <= hi ? b[5] : b[5] * (hi - m) / 30; }
  return v;
}
function studyNow(sym, d) {
  const r = revealedOf(d); if (!r.length) return null;
  const B = baselines(sym, d), o = { adr: B.adr, or30: B.or30, n: B.n };
  const now = minOfDay(r[r.length - 1][0]) + 1;          // the bar at the cursor is complete
  const rth = r.filter(b => { const m = minOfDay(b[0]); return m >= 570 && m < 960; });
  const pm = r.filter(b => { const m = minOfDay(b[0]); return m >= 240 && m < 570; });
  const pd = priorDayOf(d), px = r[r.length - 1][4];
  if (rth.length) {
    o.open = rth[0][1]; o.hi = Math.max(...rth.map(b => b[2])); o.lo = Math.min(...rth.map(b => b[3]));
    const orb = rth.filter(b => minOfDay(b[0]) < 600);
    if (orb.length) { o.orH = Math.max(...orb.map(b => b[2])); o.orL = Math.min(...orb.map(b => b[3])); o.orDone = now >= 600; }
  }
  if (isFinite(o.adr) && o.adr > 0) {
    if (pd) { o.gap = ((rth.length ? o.open : px) - pd.c) / o.adr; o.gapPre = !rth.length; }
    if (rth.length) { o.used = (o.hi - o.lo) / o.adr; o.up80 = o.lo + 0.8 * o.adr; o.up100 = o.lo + o.adr; o.dn80 = o.hi - 0.8 * o.adr; o.dn100 = o.hi - o.adr; }
  }
  if (window.PMRVOL && B.pm.length >= 5) {
    const pmCut = Math.min(now, 570);
    const r = PMRVOL.pmRvol(pm.filter(b => minOfDay(b[0]) < pmCut).reduce((s, b) => s + b[5], 0), B.pm.map(bs => volBetween(bs, 240, pmCut)), B.pmDayVol);
    o.pmRvol = r.rvol; o.pmRaw = r.raw; o.pmFloored = r.floored; o.pmN = r.sessions;
  }
  if (B.n >= 5) {
    if (now > 570) {
      const base = avg(B.sessions.map(bs => volBetween(bs, 570, Math.min(now, 960))));
      o.rvol = base > 0 ? rth.reduce((s, b) => s + b[5], 0) / base : NaN;
    }
  }
  return o;
}
function studyLines(o) {
  if (!o) return [];
  const L = [];
  if (ST.atr && o.up100 != null) L.push(
    { price: o.up80, color: "#F29900", title: "80% ATR", style: 2, width: 1 }, { price: o.up100, color: "#E53935", title: "100% ATR", style: 0, width: 2 });
  if (ST.or && o.orH != null && isFinite(o.or30)) L.push({ price: o.orL + o.or30, color: "#7B1FA2", title: "30m OR", style: 1, width: 1 });
  return L;
}
function studyTable(o) {
  const f = (v, dg = 2) => v != null && isFinite(v) ? v.toFixed(dg) : "–";
  const x = v => v != null && isFinite(v) ? v.toFixed(2) + "×" : "–";
  if (!o) return "";
  const orToday = o.orH != null ? `${f(o.orH - o.orL)}${isFinite(o.or30) ? ` (${x((o.orH - o.orL) / o.or30)})` : ""}${o.orDone ? "" : " forming"}` : "–";
  const rows = [["ATR(14) range", f(o.adr)], ["Range used", o.used != null ? Math.round(o.used * 100) + "%" : "–"],
    [`30m OR (${o.n}d)`, f(o.or30)], ["30m OR today", orToday],
    [o.gapPre ? "Gap (ATR) pre-mkt" : "Gap (ATR)", o.gap != null ? (o.gap >= 0 ? "+" : "") + o.gap.toFixed(2) : "–"],
    [`Pre-mkt RVOL (${o.pmN || 20}d)`, x(o.pmRvol) + (o.pmFloored && o.pmRaw != null ? ` (raw ${o.pmRaw}×)` : "")], [`RVOL (cum, ${o.n}d)`, x(o.rvol)]];
  return `<table>${rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join("")}</table>`;
}

// ---------- rendering ----------
function agg(bars, sec) {
  const out = [];
  for (const b of bars) {
    const k = Math.floor(b[0] / sec) * sec, l = out[out.length - 1];
    if (l && l[0] === k) { l[2] = Math.max(l[2], b[2]); l[3] = Math.min(l[3], b[3]); l[4] = b[4]; l[5] += b[5]; }
    else out.push([k, b[1], b[2], b[3], b[4], b[5]]);
  }
  return out;
}
const revealedOf = d => d ? d.min.filter(b => b[0] <= S.t) : [];
const revealed = () => revealedOf(S.sd[S.pos.ticker]);
const toCandle = b => ({ time: b[0], open: b[1], high: b[2], low: b[3], close: b[4] });
const volColor = b => b[4] >= b[1] ? COL.volUp : COL.volDn;    // green / red volume on every timeframe
function priorDayOf(d) {
  if (!d || !d.daily || !d.daily.bars.length) return null;
  let p = null; for (const b of d.daily.bars) { if (b[0] < S.date) p = b; else break; }
  return p && { h: p[2], l: p[3], c: p[4] };
}
// last revealed price and its change from the prior close (pre-market included)
function liveChange(d) {
  const r = revealedOf(d), pd = priorDayOf(d);
  if (!r.length || !pd) return null;
  const px = r[r.length - 1][4];
  return { px, pct: (px / pd.c - 1) * 100, pre: minOfDay(r[r.length - 1][0]) < 570 };
}
const fmtPct = x => `${x >= 0 ? "+" : ""}${x.toFixed(2)}%`;

function renderIntra(p) {
  const d = dataOf(p), ch = p.ch, tf = tfOf(p), sec = tf * 60, stock = p.sym === "stock", sym = symOf(p);
  const lc = liveChange(d);
  p.el.querySelector(".label").textContent = `${sym} ${tf}-min${d && d.interp ? " (stand-in minutes from 60-min bars)" : ""} · EMA 9/20 · SMA 50/200 · VWAP${lc ? ` · ${lc.px.toFixed(2)} ${fmtPct(lc.pct)}${lc.pre ? " pre-market" : ""}` : ""}${adjNote(d)}`;
  if (!d || !d.min.length) return;
  // the sessions before the replay day run on continuously (after-hours, then pre-market), as on a live chart
  const prev = agg(d.prevMin, sec), today = agg(revealedOf(d), sec), all = prev.concat(today);
  const closes = all.map(b => b[4]), times = all.map(b => b[0]);
  p.times = times; p.closes = closes;
  const e9 = ema(closes, 9), e20 = ema(closes, 20), s50 = sma(closes, 50), s200 = sma(closes, 200);
  const tt = times.slice(prev.length);
  let pv = 0, vv = 0, day = "";   // VWAP per session, 09:30-16:00
  const vw = all.map(b => { const m = minOfDay(b[0]), dt = dateOf(b[0]); if (dt !== day) { day = dt; pv = vv = 0; }
    if (m < 570 || m >= 960) return null; pv += (b[2] + b[3] + b[4]) / 3 * b[5]; vv += b[5]; return vv ? pv / vv : null; });
  ch.candle.setData(all.map(toCandle));
  ch.vol.setData(all.map(b => ({ time: b[0], value: b[5], color: volColor(b) })));
  ch.lines.e9.setData(line(times, e9)); ch.lines.e20.setData(line(times, e20));
  ch.lines.s50.setData(line(times, s50)); ch.lines.s200.setData(line(times, s200));
  ch.lines.vwap.setData(line(times, vw));
  const pd = priorDayOf(d);
  const levels = [pd && { price: pd.h, color: COL.lvl, title: "PDH" }, pd && { price: pd.l, color: COL.lvl, title: "PDL" }, pd && { price: pd.c, color: COL.lvl, title: "PDC", style: 1 }];
  if (stock) {
    const snap = a => { const w = a.wall != null ? a.wall : actWall(a); return w == null ? null : Math.floor(w / sec) * sec; };
    const first = all.length ? dateOf(all[0][0]) : S.date;
    const acts = visibleActs().filter(a => a.date >= first && a.date <= S.date);
    ch.candle.setMarkers(markersFor(acts, times, snap).concat(youMarkers(tt, snap)).sort((a, b) => a.time - b.time));
    const yourStop = [...S.marks].reverse().find(m => m.type === "stop");
    levels.push({ price: currentStop(), color: COL.stop, title: "his stop", width: 2, style: 0 },
      yourStop && { price: yourStop.price, color: COL.you, title: "your stop", width: 2, style: 0 });
    // an action whose price he said but not the time: a price line on its day, labelled as approximate
    for (const a of acts) if (a.date === S.date && !a.ny_time && a.price != null && roleOf(a)) {
      const m = markerOf(a), when = /pre-?market/i.test(a.reason || "") ? ", pre-market" : /after[- ]hours/i.test(a.reason || "") ? ", after hours" : "";
      levels.push({ price: a.price, color: m.color, title: `≈ ${isLong(a) ? "long" : "short"} ${a.action === "entry" ? "" : a.action + " "}${a.price}${when}, time not said`, style: 2, width: 1 });
    }
  }
  // studies: ATR / 30m OR lines on every intraday panel, the numbers table once per symbol
  const sn = studyNow(sym, d), tb = p.el.querySelector(".studies");
  levels.push(...studyLines(sn));
  const first = S.panels.find(q => q.kind === "intra" && symOf(q) === sym) === p;
  const html = ST.table && first ? studyTable(sn) : "";
  tb.classList.toggle("hidden", !html); if (html && tb.innerHTML !== html) tb.innerHTML = html;
  setPriceLines(ch, levels);
  if (S.follow && all.length) follow(ch, all.length, tf === 1 ? 150 : 90);
}
function renderDaily(p, force) {
  const d = dataOf(p), ch = p.ch, stock = p.sym === "stock", sym = symOf(p);
  const lc = liveChange(d);
  p.el.querySelector(".label").textContent = `${sym} daily as of the replay time${lc ? ` · ${lc.px.toFixed(2)} ${fmtPct(lc.pct)}${lc.pre ? " pre-market" : ""}` : ""}${adjNote(d)}`;
  if (!d || !d.daily || !d.daily.bars.length) return;
  const rev = revealedOf(d);
  const hist = d.daily.bars.filter(b => b[0] < S.date);
  const rth = rev.filter(b => { const m = minOfDay(b[0]); return m >= 570 && m < 960; });
  const bars = hist.slice();
  if (rth.length) bars.push([S.date, rth[0][1], Math.max(...rth.map(b => b[2])), Math.min(...rth.map(b => b[3])), rth[rth.length - 1][4], rth.reduce((s, b) => s + b[5], 0)]);
  const key = `${S.date}|${sym}|${bars.length}|${bars.length && bars[bars.length - 1].join(",")}|${S.mode}${S.revealed}|${lc && lc.pre ? lc.px : ""}`;
  if (!force && key === p.key) return; p.key = key;
  const closes = bars.map(b => b[4]), times = bars.map(b => b[0]);
  p.times = times; p.closes = closes;
  ch.candle.setData(bars.map(b => ({ time: b[0], open: b[1], high: b[2], low: b[3], close: b[4] })));
  ch.vol.setData(bars.map(b => ({ time: b[0], value: b[5], color: volColor(b) })));
  ch.lines.e9.setData(line(times, ema(closes, 9))); ch.lines.e20.setData(line(times, ema(closes, 20)));
  ch.lines.s50.setData(line(times, sma(closes, 50))); ch.lines.s200.setData(line(times, sma(closes, 200)));
  // before the open there is no candle for today yet: the pre-market price shows as a dashed line with its gap
  setPriceLines(ch, [lc && lc.pre && { price: lc.px, color: lc.pct >= 0 ? "#1a7f37" : "#c62828", title: `pre-mkt ${fmtPct(lc.pct)}`, style: 2 }]);
  const mk = [];
  if (stock) {
    const tIdx = new Set(times);
    for (const a of visibleActs()) {
      if (a.action === "held" || a.action === "stop_move" || !tIdx.has(a.date)) continue;
      const m = markerOf(a, false); if (m) mk.push({ time: a.date, ...m });
    }
  }
  const seen = new Set(); ch.candle.setMarkers(mk.filter(m => { const k = m.time + m.color; if (seen.has(k)) return false; seen.add(k); return true; }));
  if (force) ch.c.timeScale().setVisibleLogicalRange({ from: bars.length - 130, to: bars.length + 3 });
}
function renderHour(p, force) {
  const d = dataOf(p), ch = p.ch, sym = symOf(p);
  p.el.querySelector(".label").textContent = `${sym} 60-min as of the replay time · 04:00–20:00${adjNote(d)}`;
  if (!d || !d.hour || !d.hour.bars.length) return;
  const dayStart = wall(S.date), inHours = w => { const m = minOfDay(w); return m >= 240 && m < 1200; };   // 04:00-20:00
  const hist = d.hour.bars.filter(b => b[0] < dayStart && inHours(b[0]));
  const today = agg(revealedOf(d).filter(b => inHours(b[0])), 3600);
  const bars = hist.concat(today);
  const key = `${S.date}|${sym}|${bars.length}|${bars.length && bars[bars.length - 1].join(",")}|${S.mode}${S.revealed}`;
  if (!force && key === p.key) return; p.key = key;
  const closes = bars.map(b => b[4]), times = bars.map(b => b[0]);
  p.times = times; p.closes = closes;
  ch.candle.setData(bars.map(toCandle));
  ch.vol.setData(bars.map(b => ({ time: b[0], value: b[5], color: volColor(b) })));
  ch.lines.e9.setData(line(times, ema(closes, 9))); ch.lines.e20.setData(line(times, ema(closes, 20)));
  ch.lines.s50.setData(line(times, sma(closes, 50))); ch.lines.s200.setData(line(times, sma(closes, 200)));
  const snap = a => { const w = actWall(a); return w == null ? null : Math.floor(w / 3600) * 3600; };
  ch.candle.setMarkers(p.sym === "stock" ? markersFor(visibleActs(), times, snap).map(m => ({ ...m, text: "" })) : []);
  if (force) ch.c.timeScale().setVisibleLogicalRange({ from: bars.length - 100, to: bars.length + 3 });
}
function renderChips() {
  $("#idx").innerHTML = INDEXES.map(s => {
    const lc = liveChange(S.sd[s]);
    return `<button data-idx="${s}" class="${s === S.idx ? "on" : ""}" title="Show ${s} in the index panels (layouts Stock + index and Desk)">${s} ${lc ? `<span class="${lc.pct >= 0 ? "win" : "loss"}">${fmtPct(lc.pct)}</span>` : '<span class="muted">–</span>'}</button>`;
  }).join("");
}

let lastPanel = 0;
function render(force) {
  if (!S.pos || !S.date) return;
  $("#clock").textContent = `${hhmm(S.t)} ET`;
  $("#scrub").value = Math.max(0, Math.min(960, minOfDay(S.t) - 240));
  const now = performance.now(), slow = force || !S.playing || now - lastPanel > 300;
  for (const p of S.panels) {
    if (p.kind === "intra") renderIntra(p);
    else if (slow || p.kind === "daily" && !p.key) (p.kind === "daily" ? renderDaily : renderHour)(p, force);
  }
  if (slow) { lastPanel = now; renderPanel(); renderChips(); }
}

// ---------- side panel ----------
function renderPanel() {
  const p = S.pos; if (!p) return;
  if (p.symday) { $("#p-trade").innerHTML = `<h3>Chart only</h3><div class="muted">${esc(p.ticker)} on ${esc(p.firstDate)}: no trade on it, just the charts (deep link ?sym=&amp;date=).</div>`; renderDay(); renderScreen(); return; }
  const vis = new Set(visibleActs());
  const shown = p.actions.filter(a => vis.has(a) && a.action !== "held");
  const held = p.actions.filter(a => vis.has(a) && a.action === "held");
  const hidden = p.actions.filter(a => !vis.has(a) && a.action !== "held").length;
  const acts = (p.entrySeen || p.symday ? "" : `<div class="act stop"><div class="h">Entry not seen: held from before ${esc(p.firstDate)}</div></div>`) + shown.map(a => {
    const k = roleOf(a) || "other";
    const approx = !a.ny_time && a.price == null && !a.price_range ? " · ≈ time and price not said" : !a.ny_time ? " · ≈ time not said"
      : estTime(a) ? ` · ≈ time${a.time_window ? ` (traded ${a.time_window})` : ""}` : a.price == null && !a.price_range ? " · ≈ price not said" : "";
    return `<div class="act ${k}"><div class="h">${esc(a.date === S.date ? "" : a.date + " ")}${esc(a.ny_time || "")}${a.ny_time ? " · " : ""}${esc(actLabel(a))}${approx}${a.r != null && (roleOf(a) === "stop" || a.action === "exit") ? ` · ${a.r >= 0 ? "+" : ""}${(+a.r).toFixed(2)}R` : ""}${a.stop != null && a.action !== "stop_move" ? ` · stop ${a.stop}` : ""}${a.pnl_usd != null ? ` · ${a.pnl_usd >= 0 ? "+" : ""}$${Math.round(a.pnl_usd).toLocaleString()}` : ""}</div>
      ${a.setup ? `<div class="r"><b>${esc(a.setup)}</b></div>` : ""}<div class="r">${esc(a.reason || "")}</div>
      ${a.notes ? `<div class="r"><i>${esc(a.notes)}</i></div>` : ""}
      <div class="muted r">${esc([a.book, a.account, a.process && "process " + a.process, estTime(a) && a.time_note && "time " + a.time_note, a.size_note, a.ny_window && "window " + a.ny_window, a.confidence && !estTime(a) && a.confidence + " confidence", (a.sources || []).join("+")].filter(Boolean).join(" · "))}${videoLink(a)}</div></div>`;
  }).join("") + (held.length ? `<div class="act other"><div class="h">held on ${held.length} day${held.length > 1 ? "s" : ""} so far (last ${held[held.length - 1].date})</div></div>` : "")
    + (hidden ? `<div class="act future"><div class="h">${hidden} more action${hidden > 1 ? "s" : ""} hidden until the replay gets there</div></div>` : "");
  const spoil = S.mode === "yourcall" && !S.revealed;
  $("#p-trade").innerHTML = `<h3>His trade</h3>
    <div class="kv"><span class="muted">Ticker</span><b>${esc(p.ticker)} ${spoil ? "" : esc(p.side)}</b>
    <span class="muted">Setup</span><span>${spoil ? "<i>hidden in your-call mode</i>" : esc(p.setup || "–")}</span>
    <span class="muted">Opened</span><span>${esc(p.firstDate)} ${spoil ? "" : esc(p.openedTime || "")}${p.entrySeen ? "" : " (entry not seen)"}</span>
    <span class="muted">Outcome</span><span>${spoil ? "<i>hidden</i>" : esc(outcomeText(p))}</span></div>${acts}
    <div class="legend"><span style="color:${ROLE_COL.open}">▲▼ entry / add</span> <span style="color:${ROLE_COL.close}">▲▼ trim / exit</span> <span style="color:${ROLE_COL.stop}">▲▼● stop</span>
      <span class="muted">· ▲ below the bar = buy, ▼ above = sell / short · L / S = his side · ≈ = time or price not said</span></div>`;
  renderDay(); renderScreen();
}
function outcomeText(p) {
  return [p.status, p.r != null ? `${p.r >= 0 ? "+" : ""}${p.r.toFixed(2)}R` : null, p.pnl != null ? `${p.pnl >= 0 ? "+" : ""}$${Math.round(p.pnl).toLocaleString()}` : null, p.exitDate ? `closed ${p.exitDate} ${p.exitTime || ""}` : null, `${p.adds} adds, ${p.trims} trims`].filter(Boolean).join(" · ");
}
function renderDay() {
  const d = S.days[S.date], el = $("#p-day div");
  if (!d) { el.innerHTML = `<span class="muted">No stream notes for ${S.date}.</span>`; return; }
  const chips = (xs, hl) => `<div class="chips">${(xs || []).map(x => `<span class="${hl && String(x).toUpperCase().startsWith(S.pos.ticker) ? "hl" : ""}">${esc(x)}</span>`).join("") || '<span class="muted">–</span>'}</div>`;
  const afterClose = minOfDay(S.t) >= 960;
  const list = xs => (xs || []).map(x => `<li><b>${esc(x.ticker)}</b> ${esc(x.note)}</li>`).join("");
  el.innerHTML = `<div class="r"><b>Market read:</b> ${esc(d.market_read || "–")}</div>
    <div><b>Focus list</b>${chips(d.focus_list, true)}</div>
    ${d.scan && d.scan.length ? `<div><b>Scan</b>${chips(d.scan, true)}</div>` : ""}
    <div><b>Positions at the start</b>${chips(d.positions_start, true)}</div>
    <div><b>Positions at the end</b>${afterClose ? chips(d.positions_end, true) : '<div class="muted">shown after the close</div>'}</div>
    ${d.watching && d.watching.length ? `<details><summary>Watching (${d.watching.length})</summary><ul>${list(d.watching)}</ul></details>` : ""}
    ${d.avoid && d.avoid.length ? `<details><summary>Avoiding (${d.avoid.length})</summary><ul>${list(d.avoid)}</ul></details>` : ""}
    ${d.rules_said && d.rules_said.length ? `<details><summary>Rules he said (${d.rules_said.length})</summary><ul>${d.rules_said.map(r => `<li>${esc(r)}</li>`).join("")}</ul></details>` : ""}`;
}
function nearestFrame(kind) { let best = null; for (const f of S.frames) if (f.kind === kind && f.wall <= S.t + 30) best = f; return best; }
// a link to the public stream an action was read from, at that moment (stream ids are <date>_<video id>)
function videoLink(a) {
  const t = S.traders.find(x => x.id === S.trader) || {};
  if (!a.video_time) return "";
  const id = a.stream && t.video ? String(a.stream).split("_").slice(1).join("_") : "";
  const sec = String(a.video_time).split(":").map(Number).reduce((s, x) => s * 60 + x, 0);
  return id ? ` · <a href="${esc(t.video + encodeURIComponent(id))}&t=${sec}s" target="_blank" rel="noopener noreferrer">video ${esc(a.video_time)}</a>` : ` · video ${esc(a.video_time)}`;
}
function renderScreen() {
  const box = $("#p-screen .shots");
  if (!S.frames.length) { box.innerHTML = `<span class="muted">${S.pos && S.pos.symday ? "Chart only: no trader's screen." : !(S.traders.find(t => t.id === S.trader) || {}).streams ? "No screen captures: none are included. Each action links to its video." : `No screen captures for ${S.date}.`}</span>`; $("#screen-time").textContent = ""; return; }
  const r = nearestFrame("right"), l = nearestFrame("left"), f = nearestFrame("full");
  const shown = (r || l) ? [l, r].filter(Boolean) : f ? [f] : [];
  if (!shown.length) { box.innerHTML = `<span class="muted">The stream starts at ${hhmm(S.frames[0].wall)} ET.</span>`; $("#screen-time").textContent = ""; return; }
  const key = shown.map(x => x.url).join("|");
  if (box.dataset.key === key) return;
  box.dataset.key = key; box.classList.toggle("wide", !(r || l));
  const ref = shown[shown.length - 1];
  $("#screen-time").textContent = `at ${hhmm(ref.wall)} ET (video ${Math.floor(ref.sec / 3600)}:${String(Math.floor(ref.sec / 60) % 60).padStart(2, "0")}:${String(ref.sec % 60).padStart(2, "0")})`;
  box.innerHTML = shown.map(x => `<img src="${x.url}" alt="${x.kind} crop" loading="lazy">`).join("");
  box.querySelectorAll("img").forEach(img => img.onclick = () => openLightbox());
}
function openLightbox() {
  const f = nearestFrame("full"), r = nearestFrame("right"), l = nearestFrame("left");
  const imgs = [f, l, r].filter(Boolean);
  $("#lightbox .lb-inner").innerHTML = imgs.map(x => `<img src="${x.url}" title="${x.kind} at ${hhmm(x.wall)} ET">`).join("");
  $("#lightbox").classList.remove("hidden");
}

// ---------- replay ----------
function buildTimeline() {
  if (S.min.length) S.timeline = S.min.map(b => b[0]);
  else { const z = wall(S.date, "04:00"); S.timeline = Array.from({ length: 960 }, (_, i) => z + i * 60); }   // no bars yet: the clock still runs, so the screen + notes replay
}
function setT(w) { S.t = w; render(); }
function nextBarTime(after) { for (const x of S.timeline) if (x > after) return x; return null; }
function prevBarTime(before) { let p = null; for (const x of S.timeline) { if (x >= before) break; p = x; } return p; }
function step(dir = 1) {
  if (dir > 0) {
    let n;
    if (S.tf === 5) { const bucket = Math.floor(S.t / 300) * 300 + 300; n = null; for (const x of S.timeline) if (x > S.t && x < bucket + 300) n = x; if (n == null) n = nextBarTime(S.t); }
    else n = nextBarTime(S.t);
    if (n == null) { pause(); return false; }
    if (hitPause(n)) { setT(prevBarTime(S.pauseAt) ?? S.t); pausedForCall(); return false; }
    setT(n); return true;
  }
  const p = prevBarTime(S.tf === 5 ? Math.floor(S.t / 300) * 300 : S.t); if (p != null) setT(p); return true;
}
// the your-call pause fires once; after it, play runs on (his actions stay hidden until Reveal)
const hitPause = n => S.mode === "yourcall" && S.pauseAt && !S.pauseDone && !S.revealed && S.t < S.pauseAt && n >= S.pauseAt;
function pausedForCall() { S.pauseDone = true; pause(); ycMsg("Paused before his trade. Your call: mark entry, stop and exits (keys 1 2 3), play on if you like, then Reveal (R)."); }
let timer = null, acc = 0;
function play() {
  if (!S.pos) return; S.playing = true; $("#b-play").textContent = "❚❚ Pause"; acc = 0;
  clearInterval(timer);
  timer = setInterval(() => { acc += SPEEDS[S.speed] * 0.05; let moved = false, guard = 0; while (acc >= 1 && guard++ < 200) { acc -= 1; if (!stepMinute()) return; moved = true; } if (moved) render(); }, 50);
}
function stepMinute() {   // play always advances in 1-min bars; the 5-min chart builds its candle live
  const n = nextBarTime(S.t);
  if (n == null) { pause(); return false; }
  if (hitPause(n)) { pausedForCall(); return false; }
  S.t = n; return true;
}
function stopTimer() { S.playing = false; clearInterval(timer); $("#b-play").textContent = "▶ Play"; }
function pause() { stopTimer(); render(true); }

// ---------- loading ----------
async function loadTraders() {
  S.traders = await api("/api/traders");
  $("#trader").innerHTML = S.traders.map(t => `<option value="${t.id}">${esc(t.name)} · ${t.positions} positions</option>`).join("");
}
async function loadPositions(trader) {
  S.trader = trader; $("#trader").value = trader;
  S.positions = await api(`/api/positions?trader=${trader}`);
  const count = (key) => { const m = new Map(); for (const p of S.positions) { const k = key(p); if (k) m.set(k, (m.get(k) || 0) + 1); } return [...m].sort((a, b) => b[1] - a[1]); };
  $("#f-setup").innerHTML = `<option value="">All setups</option>` + count(p => (p.setup || "").toLowerCase()).slice(0, 60).map(([k, n]) => `<option value="${esc(k)}">${esc(k)} (${n})</option>`).join("");
  $("#f-year").innerHTML = `<option value="">All years</option>` + count(p => String(p.year)).sort().map(([k, n]) => `<option>${k}</option>`).join("");
  $("#f-outcome").innerHTML = `<option value="">Any outcome</option>` + count(p => p.outcome).map(([k, n]) => `<option value="${esc(k)}">${esc(k)} (${n})</option>`).join("");
  const books = count(p => p.book);
  $("#f-book").innerHTML = `<option value="">All books</option>` + books.map(([k, n]) => `<option value="${esc(k)}">${esc(k)} (${n})</option>`).join("");
  $("#f-book").classList.toggle("hidden", !books.length);
  S.marksSaved = await api(`/api/marks?trader=${trader}`);
  renderList();
}
function filtered() {
  const q = $("#q").value.trim().toLowerCase(), setup = $("#f-setup").value, side = $("#f-side").value, year = $("#f-year").value, oc = $("#f-outcome").value;
  const barsOnly = $("#f-bars").checked, carried = $("#f-carried").checked, book = $("#f-book").value;
  return S.positions.filter(p => (!q || p.ticker.toLowerCase().startsWith(q) || (p.setup || "").toLowerCase().includes(q))
    && (!setup || (p.setup || "").toLowerCase() === setup) && (!side || p.side === side) && (!year || String(p.year) === year)
    && (!oc || p.outcome === oc) && (!book || p.book === book) && (!barsOnly || p.bars.entryDay) && (carried || p.entrySeen || p.status !== "carried in"));
}
function renderList() {
  const sort = $("#sort").value;
  let ps = filtered().slice();
  // top winners / losers: by R where the ledger has it, else by the dollars he said
  const val = p => p.r != null ? p.r : p.pnl;
  if (sort === "win") ps = ps.filter(p => val(p) != null && val(p) > 0).sort((a, b) => val(b) - val(a));
  else if (sort === "loss") ps = ps.filter(p => val(p) != null && val(p) < 0).sort((a, b) => val(a) - val(b));
  else if (sort !== "old") ps.reverse();
  $("#count").textContent = `${ps.length} of ${S.positions.length} positions · ${S.positions.filter(p => p.bars.entryDay).length} with bars`
    + (sort === "win" || sort === "loss" ? (S.positions.some(p => p.r != null) ? " · by R" : ` · only positions whose $ P&L he said (most winners are trimmed out without a total)`) : "");
  $("#list").innerHTML = ps.slice(0, 1500).map(p => {
    const oc = p.r != null ? `<span class="${p.r >= 0 ? "win" : "loss"}">${p.r >= 0 ? "+" : "−"}${Math.abs(p.r).toFixed(2)}R</span>`
      : p.pnl != null ? `<span class="${p.pnl >= 0 ? "win" : "loss"}">${p.pnl >= 0 ? "+" : "−"}$${Math.abs(Math.round(p.pnl)).toLocaleString()}</span>` : `<span class="muted">${esc(p.outcome)}</span>`;
    const tries = (S.marksSaved[p.id] || []).length;
    return `<li data-id="${esc(p.id)}" class="${S.pos && S.pos.id === p.id ? "sel" : ""}"><span class="muted">${p.firstDate}</span>
      <span><span class="tk">${esc(p.ticker)}</span> <span class="muted">${p.side === "short" ? "short" : "long"}${p.openedTime ? " " + p.openedTime : ""}</span>${tries ? ` <span title="your calls saved">✎${tries}</span>` : ""}</span>
      <span>${oc} <span class="dot" title="${!p.bars.entryDay ? "no bars yet" : p.bars.demo ? "demo: made-up bars" : "bars on disk"}">${!p.bars.entryDay ? "○" : p.bars.demo ? "◐" : "●"}</span></span>
      <span class="setup muted">${esc([p.setup, p.account].filter(Boolean).join(" · "))}</span></li>`;
  }).join("");
}
async function openPosition(id, date, symday) {
  stopTimer();
  const j = symday ? await api(`/api/symday?sym=${encodeURIComponent(symday)}&date=${date}`) : await api(`/api/position?trader=${S.trader}&id=${encodeURIComponent(id)}`);
  if (j.error) return;
  S.date = null; S.pos = j.position; S.replayDays = j.replayDays; S.days = j.days;
  S.mode = "watch"; S.revealed = false; S.marks = []; S.pauseAt = null; $("#yc").classList.add("hidden"); $("#p-compare").classList.add("hidden"); $("#b-yourcall").classList.remove("on");
  $$("#list li").forEach(li => li.classList.toggle("sel", li.dataset.id === id));
  const p = S.pos; setTitle();
  $("#day").innerHTML = S.replayDays.map(d => `<option value="${d.date}">${d.date} ${dow(d.date)}${d.date === p.firstDate ? " · entry" : ""}${p.actionDays.includes(d.date) && d.date !== p.firstDate ? " · action" : ""}${d.fetched ? "" : " · no bars"}</option>`).join("");
  // daily + 60-min for the stock; daily for both indexes (index files are shared by every position, loaded once)
  const syms = [p.ticker, ...INDEXES.filter(s => s !== p.ticker)];
  await Promise.all(syms.map(async s => {
    const idx = INDEXES.includes(s) && s !== p.ticker;
    if (idx && S.ctx[s]) return;
    const [daily, hour, m30, splits] = await Promise.all([api(`/api/daily?sym=${s}`), api(`/api/hour?sym=${s}`), api(`/api/m30?sym=${s}`), api(`/api/splits?sym=${s}`)]);
    S.ctx[s] = { daily, hour, m30 }; S.splits[s] = Array.isArray(splits) ? splits : [];
  }));
  if (date && /^\d{4}-\d\d-\d\d$/.test(date) && !S.replayDays.some(d => d.date === date)) {
    S.replayDays = S.replayDays.concat({ date, fetched: true }).sort((a, b) => a.date.localeCompare(b.date));
    $("#day").innerHTML = S.replayDays.map(d => `<option value="${d.date}">${d.date} ${dow(d.date)}${d.date === p.firstDate ? " · entry" : ""}${p.actionDays.includes(d.date) && d.date !== p.firstDate ? " · action" : ""}${d.fetched ? "" : " · no bars"}</option>`).join("");
  }
  await openDay(date && S.replayDays.some(d => d.date === date) ? date : p.firstDate);
}
// 1-min bars for a day plus the PRIOR_DAYS sessions before it, 04:00-20:00: shown on the intraday charts (the after-hours
// and pre-market moves included), and the EMAs warm up on them, as on a live chart
async function dayBars(sym, date) {
  const m = await api(`/api/minute?sym=${sym}&date=${date}`);
  const ctx = S.ctx[sym] || {};
  const prev = []; let d = date;
  for (let i = 0; i < 10 && prev.length < PRIOR_DAYS; i++) {   // step back over weekends and holidays
    d = new Date(Date.parse(d + "T12:00:00Z") - 864e5).toISOString().slice(0, 10);
    if ([0, 6].includes(new Date(d + "T12:00:00Z").getUTCDay())) continue;
    const r = await api(`/api/minute?sym=${sym}&date=${d}`);
    if (r.bars && r.bars.length) prev.unshift(r.bars);
  }
  return adjustDay(sym, date, { min: m.bars || [], prevMin: prev.flat(), interp: !!m.interpolated, demo: !!(m.demo || (ctx.daily && ctx.daily.demo)),
    ...(S.ctx[sym] ? ctx : { daily: { bars: [] }, hour: { bars: [] }, m30: { bars: [] } }) });
}
async function openDay(date) {
  stopTimer();
  S.date = date; $("#day").value = date; for (const p of S.panels) p.key = "";
  history.replaceState(null, "", location.pathname + "#" + (S.pos.symday ? `sym/${S.pos.ticker}/${date}` : `${S.trader}/${S.pos.id}/${date}`));
  const syms = [S.pos.ticker, ...INDEXES.filter(s => s !== S.pos.ticker)];
  const [fr, ...ds] = await Promise.all([S.pos.symday ? [] : api(`/api/frames?trader=${S.trader}&date=${date}`), ...syms.map(s => dayBars(s, date))]);
  S.sd = {}; syms.forEach((s, i) => { S.sd[s] = ds[i]; });
  S.min = S.sd[S.pos.ticker].min; S.frames = Array.isArray(fr) ? fr : [];
  buildTimeline();
  showDataNote();
  for (const p of S.panels) { p.ch.candle.setData([]); p.ch.vol.setData([]); Object.values(p.ch.lines).forEach(l => l.setData([])); }
  setEmptyMsgs();
  const start = wall(date, $("#start").value);
  S.t = barTimeAtOrBefore(S.timeline, start) ?? S.timeline[0] - 60;
  if (S.mode === "yourcall") setDefaultPause();
  render(true);
  fitIntra();
}
// what the bars on screen are: made-up demo bars, stand-in minutes, or the real thing (then nothing is shown)
function showDataNote() {
  const d = S.sd[S.pos.ticker] || {}, el = $("#data-note"), has = d.min && d.min.length;
  const cmd = S.pos.symday ? "node fetch-bars.js" : `node fetch-bars.js --only=${S.pos.id}`;
  let html = "";
  if (has && d.demo) html = `<b>Demo: made-up bars.</b> ${S.pos.demoTrade ? "Shaped like this trade, but invented" : "They were not built for this trade, so his prices will not line up"}. Real bars with your own free Alpaca key: <code>${esc(cmd)}</code>`;
  else if (has && d.interp) html = `Real daily and hourly bars; the 1-min bars are <b>stand-ins</b> built from the hourly bars. For real minutes: <code>${esc(cmd)} --minutes</code>`;
  el.classList.toggle("hidden", !html); el.classList.toggle("demo", !!(has && d.demo)); el.innerHTML = html;
}
function setEmptyMsgs() {
  const cmd = S.pos.symday ? "node fetch-bars.js" : `node fetch-bars.js --only=${S.pos.id}`;
  const why = S.date < "2016-01-04" ? `<br><span class="muted">${S.date.slice(0, 4)} is before 2016, where Alpaca's free history starts.</span>` : "";
  for (const p of S.panels) {
    const d = dataOf(p), sym = symOf(p), e = p.el.querySelector(".empty");
    const has = p.kind === "intra" ? d && d.min.length : p.kind === "daily" ? d && d.daily && d.daily.bars.length : d && d.hour && d.hour.bars.length;
    const what = p.kind === "intra" ? "1-min" : p.kind === "daily" ? "Daily" : "60-min";
    const html = has ? "" : `<div><b>No ${what} bars yet</b> for ${esc(sym)}${p.kind === "intra" ? " on " + S.date : ""}.`
      + (p.kind === "intra" && p.sym === "stock" ? "<br>The replay clock still runs, so his screen and notes play along." : "")
      + `<br><br><code>${esc(cmd)}</code>${why}</div>`;
    e.classList.toggle("hidden", !html); if (html) e.innerHTML = html;
  }
}

// ---------- your call ----------
function ycMsg(s) { $("#yc-msg").textContent = s; }
function setDefaultPause() {
  const todays = S.pos.actions.filter(a => a.date === S.date && a.ny_time && a.action !== "held").map(actWall).sort((a, b) => a - b);
  const w = todays.length ? todays[0] - 120 : wall(S.date, "09:29");
  S.pauseAt = w; $("#yc-pause").value = hhmm(w);
}
function enterYourCall() {
  if (!S.pos) return;
  S.mode = "yourcall"; S.revealed = false; S.pauseDone = false; S.marks = []; S.tool = null;
  S.ycSide = S.pos.side === "short" ? "short" : "long";
  $$("#yc-side button").forEach(b => b.classList.toggle("on", b.dataset.side === S.ycSide));
  $$("#yc-tool button").forEach(b => b.classList.remove("on"));
  $("#yc").classList.remove("hidden"); $("#b-yourcall").classList.add("on"); $("#p-compare").classList.add("hidden");
  setDefaultPause();
  if (S.t >= S.pauseAt) setT(barTimeAtOrBefore(S.timeline, wall(S.date, $("#start").value)) ?? S.timeline[0]);
  $("#pos-title").textContent = `${S.pos.ticker} · ${S.date} · your call`; $("#pos-sub").textContent = "his time, setup and result are hidden until you reveal";
  ycMsg(`His actions are hidden. The replay pauses at ${hhmm(S.pauseAt)}: press Space to play.`);
  render(true);
}
function setTitle() { const p = S.pos; if (p.symday) { $("#pos-title").textContent = `${p.ticker} · ${p.firstDate}`; $("#pos-sub").textContent = "chart only, no trade"; return; } $("#pos-title").textContent = `${p.ticker} ${p.side} · ${p.firstDate}${p.openedTime ? " " + p.openedTime : ""}`; $("#pos-sub").textContent = `${p.setup || ""} · ${outcomeText(p)}`; }
function leaveYourCall() { setTitle(); S.mode = "watch"; S.pauseAt = null; S.tool = null; $("#yc").classList.add("hidden"); $("#b-yourcall").classList.remove("on"); S.panels.forEach(p => p.el.classList.remove("tool")); render(true); }
function setTool(t) { S.tool = S.tool === t ? null : t; $$("#yc-tool button").forEach(b => b.classList.toggle("on", b.dataset.tool === S.tool)); S.panels.forEach(p => p.el.classList.toggle("tool", !!S.tool && p.kind === "intra" && p.sym === "stock")); }
function onChartClick(param, panel) {
  if (S.mode !== "yourcall" || !S.tool || !param.point) return;
  const price = panel.ch.candle.coordinateToPrice(param.point.y);
  if (price == null || !isFinite(price)) return;
  // you decide now: every mark is stamped with the replay time, whatever bar was clicked
  S.marks.push({ type: S.tool, price: +price.toFixed(price < 5 ? 4 : 2), wall: S.t, time: hhmm(S.t) });
  if (S.tool !== "exit") setTool(S.tool === "entry" ? "stop" : null);
  ycMsg(S.marks.map(m => `${m.type} ${m.price} at ${m.time}`).join(" · "));
  render(true);
}
// price of his action: the stated price, else the middle of the frame window's range, else the 1-min close at his time (estimate)
function hisPrice(a) {
  if (a.price != null) return { px: a.price, est: false };
  if (a.price_range) return { px: (a.price_range[0] + a.price_range[1]) / 2, est: true };
  const w = actWall(a); if (w == null || a.date !== S.date) return null;
  const b = [...S.min].reverse().find(x => x[0] <= w); return b ? { px: b[4], est: true } : null;
}
function lastPrice() { const r = revealed(); return r.length ? r[r.length - 1][4] : null; }
function compare() {
  const dir = S.ycSide === "long" ? 1 : -1;
  const ent = S.marks.find(m => m.type === "entry"), stp = [...S.marks].reverse().find(m => m.type === "stop"), exits = S.marks.filter(m => m.type === "exit");
  const now = lastPrice();
  const res = { you: null, his: null };
  if (ent && stp) {
    const risk = Math.abs(ent.price - stp.price);
    const xs = exits.length ? exits.map(e => e.price) : [now];
    const avg = xs.reduce((s, x) => s + x, 0) / xs.length;
    res.you = { entry: ent.price, stop: stp.price, exit: avg, open: !exits.length, risk, r: risk ? (avg - ent.price) * dir / risk : null };
  }
  const acts = S.pos.actions.filter(a => a.date === S.date);
  const hEnt = acts.find(a => a.action === "entry" || a.action === "add") || null;
  const hOut = acts.filter(a => ["trim", "exit", "stop_out"].includes(a.action) && actWall(a) != null && actWall(a) <= S.t);
  if (hEnt) {
    const hd = isLong(hEnt) ? 1 : -1, e = hisPrice(hEnt), outs = hOut.map(hisPrice).filter(Boolean);
    const exitPx = outs.length ? outs.reduce((s, x) => s + x.px, 0) / outs.length : now;
    const stop = hEnt.stop;
    const move = e && exitPx != null ? (exitPx - e.px) * hd : null;
    res.his = { entry: e, time: hEnt.ny_time, stop, exit: exitPx, open: !outs.length, est: (e && e.est) || outs.some(x => x.est),
      r: move != null && stop != null && e && Math.abs(e.px - stop) ? move / Math.abs(e.px - stop) : null,
      rInYourRisk: move != null && res.you && res.you.risk ? move / res.you.risk : null };
  }
  return res;
}
const f2 = x => x == null || !isFinite(x) ? "–" : (+x).toFixed(Math.abs(x) < 5 ? 3 : 2);
const fR = x => x == null || !isFinite(x) ? "–" : `${x >= 0 ? "+" : ""}${x.toFixed(2)}R`;
function renderCompare() {
  const c = compare(), y = c.you, h = c.his;
  const ent = S.marks.find(m => m.type === "entry");
  $("#p-compare").classList.remove("hidden");
  $("#p-compare div").innerHTML = `<table class="cmp"><tr><th></th><th>You</th><th>Him</th></tr>
    <tr><td>Side</td><td>${S.ycSide}</td><td>${esc(S.pos.side)}</td></tr>
    <tr><td>Entry</td><td>${y ? f2(y.entry) : ent ? f2(ent.price) : "–"} ${ent ? "at " + ent.time : ""}</td><td>${h && h.entry ? f2(h.entry.px) + (h.entry.est ? " (est.)" : "") : "–"} ${h && h.time ? "at " + h.time : ""}</td></tr>
    <tr><td>Stop</td><td>${y ? f2(y.stop) : "–"}</td><td>${h && h.stop != null ? f2(h.stop) : "not known"}</td></tr>
    <tr><td>Exit</td><td>${y ? f2(y.exit) + (y.open ? " (open, last price)" : "") : "–"}</td><td>${h ? f2(h.exit) + (h.open ? " (open, last price)" : "") : "–"}</td></tr>
    <tr><td>Result</td><td class="big-r">${y ? fR(y.r) : "–"}</td><td class="big-r">${h && h.r != null ? fR(h.r) : "–"}</td></tr>
    ${h && h.rInYourRisk != null ? `<tr><td colspan="3" class="muted">His move measured in your risk unit: <b>${fR(h.rInYourRisk)}</b>${h.est ? " · his prices partly estimated from the bars at his times" : ""}</td></tr>` : ""}
    ${!h ? `<tr><td colspan="3" class="muted">He took no entry or add on this day.</td></tr>` : ""}</table>
    <div class="muted">Entry time difference: ${ent && h && h.time ? Math.round((ent.wall - wall(S.date, h.time)) / 60) + " min (negative = you were earlier)" : "–"}</div>`;
  return c;
}
async function reveal() {
  if (S.mode !== "yourcall") return;
  S.revealed = true; setTitle(); const c = renderCompare(); render(true);
  ycMsg("Revealed. Your marks are saved; play on to see the rest of his trade.");
  const r = await api(`/api/marks?trader=${S.trader}`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: S.pos.id, date: S.date, pausedAt: hhmm(S.pauseAt || S.t), marks: S.marks.map(m => ({ ...m, side: S.ycSide })), result: c }) });
  if (r && r.ok) { (S.marksSaved[S.pos.id] = S.marksSaved[S.pos.id] || []).push({}); ycMsg(`Revealed and saved (attempt ${r.attempts}).`); }
}

// ---------- events ----------
function bind() {
  $("#trader").onchange = e => { S.pos = null; loadPositions(e.target.value); };
  ["#q", "#sort", "#f-setup", "#f-side", "#f-year", "#f-outcome", "#f-book", "#f-bars", "#f-carried"].forEach(s => $(s).addEventListener("input", renderList));
  $("#b-left").onclick = () => { HIDE.left = !HIDE.left; applyHide(); };
  $("#b-right").onclick = () => { HIDE.right = !HIDE.right; applyHide(); };
  $("#b-full").onclick = toggleFull;
  new ResizeObserver(() => placeSplitters()).observe($("#charts"));
  $("#list").onclick = e => { const li = e.target.closest("li"); if (li) openPosition(li.dataset.id); };
  $("#day").onchange = e => openDay(e.target.value);
  const dayStep = d => { const i = S.replayDays.findIndex(x => x.date === S.date) + d; if (S.replayDays[i]) openDay(S.replayDays[i].date); };
  $("#b-prevday").onclick = () => dayStep(-1); $("#b-nextday").onclick = () => dayStep(1);
  $("#b-play").onclick = () => S.playing ? pause() : play();
  $("#b-step").onclick = () => { pause(); step(1); }; $("#b-back").onclick = () => { pause(); step(-1); };
  $("#speed").innerHTML = SPEEDS.map((s, i) => `<option value="${i}">${s} bar${s > 1 ? "s" : ""}/s</option>`).join(""); $("#speed").value = S.speed;
  $("#speed").onchange = e => { S.speed = +e.target.value; };
  $$("#tf button").forEach(b => b.onclick = () => setTf(+b.dataset.tf));
  $("#start").onchange = () => S.pos && openDay(S.date);
  // settings panel (gear): studies, crosshair sync, follow, split adjustment
  const setPanel = open => { $("#settings").classList.toggle("hidden", !open); $("#b-set").classList.toggle("on", open); };
  $("#b-set").onclick = e => { e.stopPropagation(); setPanel($("#settings").classList.contains("hidden")); };
  document.addEventListener("click", e => { if (!e.target.closest("#settings, #b-set")) setPanel(false); });
  S.follow = SET.follow; $("#follow").checked = SET.follow; $("#s-sync").checked = SET.sync; $("#s-split").checked = SET.splitAdj;
  $("#follow").onchange = e => { S.follow = SET.follow = e.target.checked; saveSET(); };
  $("#s-sync").onchange = e => { SET.sync = e.target.checked; saveSET(); if (!SET.sync) S.panels.forEach(q => q.ch.c.clearCrosshairPosition()); };
  $("#s-split").onchange = e => { SET.splitAdj = e.target.checked; saveSET(); baseCache.clear(); if (S.pos && S.date) { const t = S.t; openDay(S.date).then(() => setT(t)); } };
  $("#layout").innerHTML = Object.entries(LAYOUTS).map(([k, l]) => `<option value="${k}">${l.label}</option>`).join("");
  $("#layout").onchange = e => buildLayout(e.target.value);
  const stSync = () => { $$("#studies button").forEach(b => b.classList.toggle("on", !!ST[b.dataset.st])); $("#stn").value = String(ST.n); };
  $("#studies").onclick = e => { const b = e.target.closest("button"); if (!b) return; ST[b.dataset.st] = !ST[b.dataset.st]; saveST(); stSync(); render(true); };
  $("#stn").onchange = e => { ST.n = +e.target.value; saveST(); render(true); };
  stSync();
  $("#idx").onclick = e => { const b = e.target.closest("button"); if (!b) return; setIdx(b.dataset.idx); };
  $("#scrub").oninput = e => { if (!S.pos) return; pause(); const w = wall(S.date, "04:00") + +e.target.value * 60; setT(barTimeAtOrBefore(S.timeline, w) ?? S.timeline[0] - 60); };
  $("#b-yourcall").onclick = () => S.mode === "yourcall" ? leaveYourCall() : enterYourCall();
  $("#yc-exit").onclick = leaveYourCall;
  $("#yc-pause").onchange = e => { if (e.target.value) { S.pauseAt = wall(S.date, e.target.value); S.pauseDone = false; } };
  $$("#yc-side button").forEach(b => b.onclick = () => { S.ycSide = b.dataset.side; $$("#yc-side button").forEach(x => x.classList.toggle("on", x === b)); render(true); });
  $$("#yc-tool button").forEach(b => b.onclick = () => setTool(b.dataset.tool));
  $("#yc-undo").onclick = () => { S.marks.pop(); ycMsg(S.marks.map(m => `${m.type} ${m.price} at ${m.time}`).join(" · ")); render(true); };
  $("#yc-reveal").onclick = reveal;
  $("#lightbox").onclick = () => $("#lightbox").classList.add("hidden");
  $("#b-help").onclick = () => $("#help").classList.toggle("hidden");
  $("#help").onclick = () => $("#help").classList.add("hidden");
  document.addEventListener("keydown", e => {
    if (e.target.matches("input[type=search], input[type=time], select") && e.key !== "Escape") return;
    const k = e.key;
    if (k === " ") { e.preventDefault(); S.playing ? pause() : play(); }
    else if (k === "ArrowRight") { e.preventDefault(); pause(); step(1); }
    else if (k === "ArrowLeft") { e.preventDefault(); pause(); step(-1); }
    else if (k === "ArrowUp") { e.preventDefault(); S.speed = Math.min(SPEEDS.length - 1, S.speed + 1); $("#speed").value = S.speed; }
    else if (k === "ArrowDown") { e.preventDefault(); S.speed = Math.max(0, S.speed - 1); $("#speed").value = S.speed; }
    else if (k === "t" || k === "T") setTf(S.tf === 1 ? 5 : 1);
    else if (k === "l" || k === "L") { const ks = Object.keys(LAYOUTS); buildLayout(ks[(ks.indexOf(S.layout) + 1) % ks.length]); }
    else if (k === "i" || k === "I") setIdx(S.idx === "QQQ" ? "SPY" : "QQQ");
    else if (k === "f" || k === "F") toggleFocus();
    else if (k === "g" || k === "G") toggleFull();
    else if (k === "[") $("#b-prevday").click();
    else if (k === "]") $("#b-nextday").click();
    else if (k === "Home") { pause(); setT(barTimeAtOrBefore(S.timeline, wall(S.date, $("#start").value)) ?? S.timeline[0]); }
    else if (k === "o" || k === "O") { pause(); setT(barTimeAtOrBefore(S.timeline, wall(S.date, "09:29")) ?? S.t); }
    else if ((k === "e" || k === "E") && S.mode === "watch" && S.pos) { const n = S.pos.actions.filter(a => a.date === S.date && actWall(a) > S.t + 120).map(actWall).sort((a, b) => a - b)[0]; if (n) { pause(); setT(barTimeAtOrBefore(S.timeline, n - 120) ?? S.t); } }
    else if (k === "y" || k === "Y") $("#b-yourcall").click();
    else if (k === "r" || k === "R") reveal();
    else if (S.mode === "yourcall" && ["1", "2", "3"].includes(k)) setTool(["entry", "stop", "exit"][+k - 1]);
    else if (k === "?") $("#help").classList.toggle("hidden");
    else if (k === "Escape") { $("#lightbox").classList.add("hidden"); $("#help").classList.add("hidden"); $("#settings").classList.add("hidden"); $("#b-set").classList.remove("on"); if (S.tool) setTool(null); }
  });
}
function setTf(tf) { S.tf = tf; $$("#tf button").forEach(b => b.classList.toggle("on", +b.dataset.tf === tf)); if (S.pos && S.date) { render(true); fitIntra(); } }

function setIdx(sym) {
  S.idx = sym; try { localStorage.tmIdx = sym; } catch (e) {}
  for (const p of S.panels) if (p.sym === "index") p.key = "";
  if (S.pos && S.date) { setEmptyMsgs(); render(true); fitIntra(); } else renderChips();
}
(async function main() {
  bind();
  try { S.idx = INDEXES.includes(localStorage.tmIdx) ? localStorage.tmIdx : "QQQ"; } catch (e) {}
  let lay = "focus"; try { lay = localStorage.tmLayout || "focus"; } catch (e) {}
  buildLayout(lay); renderChips(); applyHide();
  await loadTraders();
  // Deep links:
  //   ?trader=<id>&id=<id>|pos=<pos>[&date=D][&start=HH:MM | &t=HH:MM]   a position; t = the cursor stops there (any minute)
  //   ?trader=<id>&pos=<pos>&sym=APP&date=D&t=HH:MM                     "practice this moment": your-call mode at t
  //   ?sym=APP&date=D[&t=HH:MM | &start=HH:MM]                       a chart-only day   (&call=1 / 0 forces your-call on / off)
  const qs = new URLSearchParams(location.search);
  let [tr, id, date] = decodeURIComponent(location.hash.slice(1)).split("/");
  if (qs.get("trader")) { tr = qs.get("trader"); id = qs.get("id"); date = qs.get("date"); }
  const posKey = qs.get("pos");
  let symday = qs.get("sym") && !posKey ? qs.get("sym").toUpperCase() : !qs.get("trader") && tr === "sym" ? id : null;
  if (qs.get("sym")) date = qs.get("date");
  const st = qs.get("t") || qs.get("start");
  const practice = qs.get("call") ? qs.get("call") === "1" : !!(posKey && qs.get("sym") && qs.get("t"));
  if (st && /^\d\d:\d\d$/.test(st)) {
    if (![...$("#start").options].some(o => o.value === st)) $("#start").insertAdjacentHTML("beforeend", `<option value="${st}">start ${st}</option>`);
    $("#start").value = st;
  }
  const startTrader = S.traders.some(t => t.id === tr) ? tr : (S.traders.find(t => t.id === "ml") || S.traders[0]).id;
  await loadPositions(startTrader);
  if (posKey) { const p = S.positions.find(x => x.pos === posKey); if (p) id = p.id; else if (qs.get("sym")) symday = qs.get("sym").toUpperCase(); }
  if (date && !/^\d{4}-\d\d-\d\d$/.test(date)) date = null;
  if (symday && date) await openPosition(null, date, symday);
  else if (id && S.positions.some(p => p.id === id)) await openPosition(id, date);
  else return;
  // `t` is a clock time: the bars that have closed by t (the last one starts at t − 1 min), so
  // ?…&t=09:00 shows the scan's 09:00 numbers (pre-market RVOL included). `start` keeps the select's meaning.
  const tq = qs.get("t"), atT = () => { if (tq && /^\d\d:\d\d$/.test(tq)) setT(barTimeAtOrBefore(S.timeline, wall(S.date, tq) - 60) ?? S.timeline[0] - 60); };
  atT();
  if (practice && S.pos && !S.pos.symday) {
    enterYourCall(); atT();
    if (S.t >= S.pauseAt) S.pauseDone = true;
    ycMsg(`Practice this moment: ${S.pos.ticker} at ${tq || hhmm(S.t)} ET. His actions that day are hidden; mark your call, play on, then Reveal (R).`);
  }
  fitIntra();
})();
