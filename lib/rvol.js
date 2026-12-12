// Pre-market RVOL: one definition. Plain JS, no imports, so it runs in Node (require) and in the browser
// (window.PMRVOL), and both sides give the same number for the same morning.
//
//   pre-market volume = shares traded 04:00 → the clock (NY), regular session excluded
//   avg   = mean of the same window over the prior N sessions (default 20); a session with no pre-market trades counts 0
//   floor = max(FLOOR_SHARES, FLOOR_FRAC × the mean full-day volume over the same N sessions)
//   base  = max(avg, floor)
//   rvol  = today ÷ base        raw = today ÷ avg (null when avg is 0)
//
// Why a floor: a thin name with almost no pre-market history has an average near zero, and the ratio explodes
// (SNOA 2020-05-29: 31 shares a morning → 64,703×; TOO 2019 → 34,992×). Those numbers rank noise above real interest.
// The floor is the smallest pre-market a normal morning in that stock could plausibly have:
//   - FLOOR_FRAC 0.25% of the day's volume: across 63,676 stock-mornings at 09:00 (US stocks, 2016–2026) the stock's own 20-day pre-market-to-09:00 average was a median of 0.94% of its daily volume
//     (p25 0.17%, p75 2.53%), and 11% of rows had a raw RVOL over 1,000× (max 4.4 million×). A quarter of the median
//     leaves names with a normal pre-market unchanged and only lifts the denominator where the pre-market is near empty.
//   - FLOOR_SHARES 5,000: below that a pre-market is a few stray prints, not a baseline.
// Both values are in one place here; callers keep raw and floored side by side.
(function (root) {
  const FLOOR_SHARES = 5000, FLOOR_FRAC = 0.0025, SESSIONS = 20;

  // today: pre-market shares so far; prior: array of the prior sessions' pre-market shares to the same clock;
  // avgDayVol: mean full-day volume of those sessions (0/undefined if unknown: then only FLOOR_SHARES applies)
  function pmRvol(today, prior, avgDayVol) {
    const n = prior.length;
    const avg = n ? prior.reduce((s, v) => s + (v || 0), 0) / n : 0;
    const floor = Math.max(FLOOR_SHARES, FLOOR_FRAC * (avgDayVol || 0));
    const base = Math.max(avg, floor);
    const r1 = v => Math.round(v * 10) / 10;
    return { today, avg: Math.round(avg), floor: Math.round(floor), base: Math.round(base), floored: avg < floor,
      rvol: n ? r1(today / base) : null, raw: avg > 0 ? r1(today / avg) : null, sessions: n };
  }
  // shares between two clock minutes (minute of day, NY) from 1-min bars [{m, v}] or [[m, v]]
  function volBetween(bars, lo, hi) {
    let v = 0;
    for (const b of bars) { const m = Array.isArray(b) ? b[0] : b.m, x = Array.isArray(b) ? b[1] : b.v; if (m >= lo && m < hi) v += x; }
    return v;
  }
  const api = { pmRvol, volBetween, FLOOR_SHARES, FLOOR_FRAC, SESSIONS, PRE_OPEN: 240 /* 04:00 */, OPEN: 570 /* 09:30 */ };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.PMRVOL = api;
})(typeof window !== "undefined" ? window : this);
