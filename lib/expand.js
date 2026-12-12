// 60-min bars -> stand-in 1-min bars, for days that have hourly bars but no 1-min file.
//
// The replay runs on 1-min bars. The demo set and the default download hold daily and hourly bars only, so the server
// fills each hour with 60 one-minute bars that open at the hour's open, close at its close, and touch its high and low
// once. The path in between is a seeded random bridge: the same hour always gives the same minutes.
//
// These minutes are NOT market data. The hour's open, high, low, close and volume are kept exactly; where inside the
// hour the high and low came, and everything between, is invented. The viewer labels such days "1-min interpolated".
// For real minutes run  node fetch-bars.js --minutes.
"use strict";

// small seeded generator (mulberry32) and a string hash for the seed
function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

const dec = (px) => (px >= 1 ? 2 : 4);
const round = (v, d) => Math.round(v * 10 ** d) / 10 ** d;

// One hour bar [wallSec, o, h, l, c, v] -> 60 bars [wallSec, o, h, l, c, v]
function expandHour(sym, bar, n = 60) {
  const [t0, O, H, L, C, V] = bar, R = rng(hash(`${sym}|${t0}`)), d = dec(L);
  if (!(H > L)) return Array.from({ length: n }, (_, i) => [t0 + i * 60, O, O, O, O, i === 0 ? V : 0]);
  // where the low and the high fall: an up hour usually makes its low first, a down hour its high first
  const early = 2 + Math.floor(R() * (n * 0.45)), late = Math.floor(n * 0.5) + Math.floor(R() * (n * 0.45));
  const lowFirst = C >= O ? R() < 0.8 : R() < 0.2;
  const iL = lowFirst ? early : late, iH = lowFirst ? late : early;
  const knots = [[0, O], [iL, L], [iH, H], [n, C]].sort((a, b) => a[0] - b[0]);
  // p[0..n]: piecewise path through the knots with noise that fades at each knot and never leaves [L, H]
  const p = new Array(n + 1), noise = (H - L) * 0.07;
  for (let k = 0; k < knots.length - 1; k++) {
    const [i0, v0] = knots[k], [i1, v1] = knots[k + 1];
    for (let i = i0; i <= i1; i++) {
      const f = i1 === i0 ? 0 : (i - i0) / (i1 - i0), env = Math.sin(Math.PI * f);
      p[i] = Math.min(H, Math.max(L, v0 + (v1 - v0) * f + (R() - 0.5) * 2 * noise * env));
    }
  }
  p[0] = O; p[n] = C; p[iL] = L; p[iH] = H;
  // volume: random weights, heavier in the minutes that make the extremes
  const w = Array.from({ length: n }, (_, i) => 0.35 + R() + (i === iL || i === iH || i + 1 === iL || i + 1 === iH ? 1.2 : 0));
  const ws = w.reduce((s, x) => s + x, 0);
  const out = []; let left = Math.round(V);
  for (let i = 0; i < n; i++) {
    const o = round(p[i], d), c = round(p[i + 1], d);
    const wick = (H - L) * 0.015;
    const hi = round(Math.min(H, Math.max(o, c) + R() * wick), d), lo = round(Math.max(L, Math.min(o, c) - R() * wick), d);
    const v = i === n - 1 ? left : Math.min(left, Math.round(V * w[i] / ws)); left -= v;
    out.push([t0 + i * 60, o, Math.max(hi, o, c), Math.min(lo, o, c), c, v]);
  }
  return out;
}

// All the hour bars of one day -> that day's 1-min bars (04:00-20:00 New York, the hours given)
const expandDay = (sym, hourBars) => hourBars.flatMap((b) => expandHour(sym, b));

// 1-min bars -> buckets of `sec` seconds
function aggregate(bars, sec) {
  const out = [];
  for (const b of bars) {
    const k = Math.floor(b[0] / sec) * sec, l = out[out.length - 1];
    if (l && l[0] === k) { l[2] = Math.max(l[2], b[2]); l[3] = Math.min(l[3], b[3]); l[4] = b[4]; l[5] += b[5]; }
    else out.push([k, b[1], b[2], b[3], b[4], b[5]]);
  }
  return out;
}

module.exports = { expandHour, expandDay, aggregate, rng, hash };
