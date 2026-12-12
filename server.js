// Time Machine viewer server. Listens on 127.0.0.1 only and has no login.
//   node server.js          -> http://127.0.0.1:8795/
// To use it from your own phone or tablet, put it on a private network (for example
// `tailscale serve --bg --https=8795 http://127.0.0.1:8795`). Do not publish it: bars you download from a data
// vendor are licensed to you alone.
const http = require("http"), fs = require("fs"), path = require("path");
const C = require("./config");
const L = require("./lib/ledger");
const B = require("./lib/bars");
const F = require("./lib/frames");
const T = require("./lib/time");

const VIEWER = path.join(__dirname, "viewer");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".webmanifest": "application/manifest+json", ".jpg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml", ".txt": "text/plain; charset=utf-8" };

const send = (res, code, body, type = "application/json", extra = {}) => {
  res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...extra });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};
const sendFile = (res, f, cache = "no-store") => fs.readFile(f, (err, buf) => err ? send(res, 404, { error: "not found" })
  : send(res, 200, buf, TYPES[path.extname(f).toLowerCase()] || "application/octet-stream", { "Cache-Control": cache }));
const trader = q => { const t = q.get("trader"); if (!C.TRADERS[t]) throw Object.assign(new Error("unknown trader"), { code: 400 }); return t; };
const sym = q => B.safeSym(q.get("sym") || "");
const demoIds = () => { const j = B.readJSON(C.DEMO_TRADES); return new Set(((j && j.trades) || []).map(t => `${t.trader}/${t.id}`)); };

// The made-up demo bars count as "bars on disk" only for the trades they were built for.
function coverage(p, md, demo) {
  const bars = B.coverage(p, md), demoTrade = demo.has(`${p.trader}/${p.id}`);
  if (bars.demo && !demoTrade) { bars.entryDay = false; bars.minute = 0; }
  return { bars, demoTrade };
}
function positionSummary(p, md, demo) {
  const { actions, ...rest } = p;
  return { ...rest, nActions: actions.length, ...coverage(p, md, demo) };
}

function api(url, req, res) {
  const q = url.searchParams, route = url.pathname.slice(5);
  if (route === "traders") return send(res, 200, Object.entries(C.TRADERS).map(([id, t]) => {
    const v = L.load(id);
    return { id, name: t.name, short: t.short, holdStyle: t.holdStyle, streams: !!t.streams, video: t.video || null,
      positions: v.positions.length, actions: v.actions.length, days: Object.keys(v.days).length };
  }));
  if (route === "positions") {
    const v = L.load(trader(q)), md = new Map(), demo = demoIds();
    return send(res, 200, v.positions.map(p => positionSummary(p, md, demo)));
  }
  if (route === "position") {
    const t = trader(q), v = L.load(t), p = v.positions.find(x => x.id === q.get("id"));
    if (!p) return send(res, 404, { error: "no such position" });
    const n = B.needs(p), md = B.minuteDays(p.ticker);
    const replayDays = [...new Set([...n.minute, ...p.actionDays])].sort();
    const days = {}; for (const d of replayDays) if (v.days[d]) days[d] = v.days[d];
    return send(res, 200, { position: { ...p, ...coverage(p, new Map(), demoIds()) }, replayDays: replayDays.map(d => ({ date: d, fetched: md.has(d) })), days });
  }
  // a chart-only day for any symbol with bars on disk (links like ?sym=APP&date=2026-11-06): no trade, the same bar files
  if (route === "symday") {
    const s = sym(q), d = q.get("date") || "";
    if (!/^\d{4}-\d\d-\d\d$/.test(d)) return send(res, 400, { error: "date" });
    const md = B.minuteDays(s);
    const days = T.weekdaysBetween(T.tradingDays(d, -2), T.tradingDays(d, 2)).filter(x => x === d || md.has(x));
    const position = { trader: null, symday: true, id: `sym_${s}_${d}`, ticker: s, side: null, setup: "", firstDate: d, openedTime: null,
      entrySeen: true, adds: 0, trims: 0, pnl: null, status: "chart only", exitDate: null, lastDate: d, actionDays: [d], actions: [] };
    return send(res, 200, { position, replayDays: days.map(x => ({ date: x, fetched: md.has(x) })), days: {} });
  }
  if (route === "splits") {   // [] when there is no list for the symbol
    const j = B.readJSON(path.join(C.SPLITS, `${sym(q)}.json`));
    return send(res, 200, Array.isArray(j) ? j.filter(x => x && /^\d{4}-\d\d-\d\d$/.test(x.ex_date) && x.old_rate > 0 && x.new_rate > 0) : []);
  }
  if (route === "daily" || route === "hour" || route === "m30") {
    const j = B[route](sym(q));
    return send(res, 200, j || { bars: [], missing: true });
  }
  if (route === "minute") {
    const d = q.get("date") || ""; if (!/^\d{4}-\d\d-\d\d$/.test(d)) return send(res, 400, { error: "date" });
    return send(res, 200, B.minute(sym(q), d) || { bars: [], missing: true });
  }
  if (route === "frames") {
    const t = trader(q), d = q.get("date") || "";
    return send(res, 200, F.forDate(t, L.load(t), d));
  }
  if (route === "marks") {
    const t = trader(q), f = path.join(C.MARKS, `${t}.json`);
    if (req.method === "GET") return send(res, 200, B.readJSON(f) || {});
    if (req.method === "POST") {
      // same-origin only (the page itself), small bodies only
      const origin = req.headers.origin || "", host = req.headers["x-forwarded-host"] || req.headers.host || "";
      if (origin && origin.replace(/^https?:\/\//, "") !== host) return send(res, 403, { error: "origin" });
      let body = ""; req.on("data", c => { body += c; if (body.length > 200000) req.destroy(); });
      req.on("end", () => {
        let m; try { m = JSON.parse(body); } catch (e) { return send(res, 400, { error: "json" }); }
        if (!m || typeof m.id !== "string" || !Array.isArray(m.marks)) return send(res, 400, { error: "shape" });
        const all = B.readJSON(f) || {};
        (all[m.id] = all[m.id] || []).push({ saved: new Date().toISOString(), pausedAt: m.pausedAt, date: m.date, marks: m.marks.slice(0, 50), result: m.result || null, note: String(m.note || "").slice(0, 2000) });
        B.writeJSON(f, all);
        send(res, 200, { ok: true, attempts: all[m.id].length });
      });
      return;
    }
  }
  send(res, 404, { error: "no such api" });
}

const server = http.createServer((req, res) => {
  try {
    if (req.headers["tailscale-funnel-request"]) return send(res, 403, "Private viewer: not available through Funnel.", "text/plain");
    const url = new URL(req.url, "http://x");
    if (url.pathname.startsWith("/api/")) return api(url, req, res);
    // the one pre-market RVOL definition, shared by Node and the page
    if (url.pathname === "/lib/rvol.js") return sendFile(res, path.join(__dirname, "lib", "rvol.js"));
    if (url.pathname.startsWith("/media/")) {
      const [, , t, ...rest] = url.pathname.split("/");
      const f = F.mediaPath(t, decodeURIComponent(rest.join("/")));
      return f ? sendFile(res, f, "private, max-age=86400") : send(res, 404, { error: "not found" });
    }
    const rel = url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname.slice(1));
    const f = path.resolve(VIEWER, rel);
    if (!f.startsWith(VIEWER + path.sep)) return send(res, 404, { error: "not found" });
    sendFile(res, f);
  } catch (e) { send(res, e.code === 400 ? 400 : 500, { error: e.message }); }
});
server.listen(C.PORT, "127.0.0.1", () => console.log(`Time Machine: http://127.0.0.1:${C.PORT}/  (data folder ${C.DATA})`));
