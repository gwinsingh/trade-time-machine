// Optional: your own screen captures of a trader's stream for a trading day, each tagged with its New York wall time,
// so the viewer can show "what the screen looked like" at the replay time. No captures are included in this
// repository. To use your own, give the trader a `streams` folder in config.js (and `frames: "qulla"` for the
// first layout):
//  frames "qulla": <streams>/<stream>/frames/right_<sec5>.jpg + left_<sec5>.jpg, full/<sec5>.jpg  (sec5 = video second)
//         Video second -> New York: median of (ny_time - video_time) over that stream's ledger rows, else the
//         "(09:18 NY)" in the stream's events.json video_to_clock.
//  default: <streams>/<stream>/<h-mm-ss>.jpg, offset from the ledger's streams.json (ny_at_video0).
const fs = require("fs"), path = require("path");
const { TRADERS } = require("../config");
const T = require("./time");

const hms = s => { const p = String(s).split(":").map(Number); return p.reduce((a, b) => a * 60 + b, 0); };
const median = xs => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
const ls = d => { try { return fs.readdirSync(d); } catch (e) { return []; } };
const cache = new Map();

function streamsForDate(L, date) {
  const set = new Set();
  if (L.days[date] && L.days[date].stream) set.add(L.days[date].stream);
  for (const a of L.actions) if (a.date === date && a.stream) set.add(a.stream);
  for (const [s, v] of Object.entries(L.streams || {})) if (v.date === date) set.add(s);
  return [...set];
}

// New York wall seconds at video second 0
function videoZero(traderId, L, stream, date) {
  const meta = (L.streams || {})[stream];
  if (meta && meta.ny_at_video0) return T.wall(date, meta.ny_at_video0);
  const pairs = L.actions.filter(a => a.stream === stream && a.date === date && a.ny_time && a.video_time)
    .map(a => T.wall(date, a.ny_time) - hms(a.video_time));
  if (pairs.length) return median(pairs);
  try {
    const ev = JSON.parse(fs.readFileSync(path.join(TRADERS[traderId].streams, stream, "events.json"), "utf8"));
    const m = String(ev.video_to_clock || "").match(/(\d{1,2}):(\d\d)\s*NY/);
    if (m) return T.wall(date, `${m[1]}:${m[2]}`);
  } catch (e) { /* no events.json */ }
  return null;
}

function forDate(traderId, L, date) {
  const key = `${traderId}|${date}|${L.actions.length}`;
  if (cache.has(key)) return cache.get(key);
  const t = TRADERS[traderId], out = [];
  if (!t || !t.streams) return out;                     // no captures configured
  for (const stream of streamsForDate(L, date)) {
    const zero = videoZero(traderId, L, stream, date);
    if (zero == null) continue;
    const base = path.join(t.streams, stream);
    if (t.frames === "qulla") {
      for (const f of ls(path.join(base, "frames"))) {
        const m = f.match(/^(right|left)_(\d{5})\.jpg$/); if (m) out.push({ kind: m[1], wall: zero + +m[2], sec: +m[2], url: `/media/${traderId}/${stream}/frames/${f}` });
      }
      for (const f of ls(path.join(base, "full"))) {
        const m = f.match(/^(\d{5})\.jpg$/); if (m) out.push({ kind: "full", wall: zero + +m[1], sec: +m[1], url: `/media/${traderId}/${stream}/full/${f}` });
      }
    } else {
      for (const f of ls(base)) {
        const m = f.match(/^(\d+)-(\d\d)-(\d\d)\.jpg$/); if (!m) continue;
        const sec = +m[1] * 3600 + +m[2] * 60 + +m[3];
        out.push({ kind: "full", wall: zero + sec, sec, url: `/media/${traderId}/${stream}/${f}` });
      }
    }
  }
  out.sort((a, b) => a.wall - b.wall);
  cache.set(key, out);
  return out;
}

// Safe path for /media/<trader>/<stream>/<rest>: only .jpg inside that trader's streams folder
function mediaPath(traderId, rel) {
  const t = TRADERS[traderId]; if (!t || !t.streams) return null;
  const root = path.resolve(t.streams), f = path.resolve(root, rel);
  if (!f.startsWith(root + path.sep) || !/\.jpe?g$/i.test(f)) return null;
  return f;
}

module.exports = { forDate, mediaPath };
