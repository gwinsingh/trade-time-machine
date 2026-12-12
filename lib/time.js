// New York time helpers. Charts and replay work in "wall seconds": seconds since 1970 as if New York's clock were UTC.
// That way a chart labels bars with the New York clock, and date + "09:36" from a ledger maps to a time with no
// time-zone maths at all. Bars from a data vendor (UTC) are converted once, when they are downloaded.
const FMT = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23",
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });

function nyParts(ms) { const p = {}; for (const x of FMT.formatToParts(new Date(ms))) p[x.type] = x.value; return p; }
// UTC ms → wall seconds (New York clock).
function toWall(ms) {
  const p = nyParts(ms);
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) / 1000;
}
const nyDate = ms => { const p = nyParts(ms); return `${p.year}-${p.month}-${p.day}`; };
// "2020-05-29" + "09:36" → wall seconds
function wall(date, hhmm = "00:00") {
  const [y, m, d] = date.split("-").map(Number), [h, mi, s] = String(hhmm).split(":").map(Number);
  return Date.UTC(y, m - 1, d, h || 0, mi || 0, s || 0) / 1000;
}
const dateOfWall = w => new Date(w * 1000).toISOString().slice(0, 10);
const addDays = (date, n) => new Date(Date.UTC(...date.split("-").map((v, i) => i === 1 ? v - 1 : +v)) + n * 864e5).toISOString().slice(0, 10);
const isWeekday = date => { const d = new Date(date + "T12:00:00Z").getUTCDay(); return d > 0 && d < 6; };
// n trading days (weekdays; holidays just come back empty) before (n<0) or after (n>0) a date
function tradingDays(date, n) {
  let d = date, k = Math.abs(n); const step = n < 0 ? -1 : 1;
  while (k > 0) { d = addDays(d, step); if (isWeekday(d)) k--; }
  return d;
}
function weekdaysBetween(from, to) { const out = []; for (let d = from; d <= to; d = addDays(d, 1)) if (isWeekday(d)) out.push(d); return out; }
const todayNY = () => nyDate(Date.now());
// The last day whose bars are final: today from 20:30 New York (after-hours end 20:00), else yesterday.
function lastFinalDay(now = Date.now()) {
  const p = nyParts(now), date = `${p.year}-${p.month}-${p.day}`;
  return +p.hour * 60 + +p.minute >= 20 * 60 + 30 ? date : addDays(date, -1);
}

module.exports = { toWall, nyDate, wall, dateOfWall, addDays, isWeekday, tradingDays, weekdaysBetween, todayNY, lastFinalDay };
