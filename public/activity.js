// The activity block of the home page: what is drawn, without the page (app.js puts it in place).

/** Five shades for the hours in which something was written. By quantile, not by size: the busiest fifth of the hours gets the
 *  lightest shade, whether it is twice or a hundred times the rest — a few very busy hours cannot flatten all the others.
 *  Returns a function: 0 for nothing, 1 … 5. Equal amounts get the same shade. */
export const STEPS = 5;
export function shadeScale(values) {
  const xs = values.filter((v) => v > 0).sort((a, b) => a - b), n = xs.length;
  return (v) => { if (!(v > 0) || !n) return 0; let upto = 0; while (upto < n && xs[upto] <= v) upto++; return Math.max(1, Math.ceil((STEPS * upto) / n)); };
}
/** The rows of the map, oldest day first: { date, weekend, known, share, cells: [{ hour, value, shade }] }. Hours still to come have
 *  no cell. known: false = no hourly figures for that day. share: the day's total in percent of the largest. */
export function activityRows(days) {
  const shade = shadeScale(days.flatMap((d) => d.hours || [])), max = Math.max(1, ...days.map((d) => d.out));
  return days.map((d) => {
    const [y, m, day] = d.date.split("-").map(Number), wd = new Date(y, m - 1, day).getDay();
    return { date: d.date, weekend: wd === 0 || wd === 6, known: Array.isArray(d.hours), share: (100 * d.out) / max, cells: (d.hours || []).map((value, hour) => ({ hour, value, shade: shade(value) })).filter((c) => c.value !== null) };
  });
}
/** Today against the average of the days before it: { kind: "more" | "usual" | "quiet", times }, or null with fewer than three days of use to compare with. */
export function compareDay(days) {
  const before = days.slice(0, -1), avg = before.reduce((s, d) => s + d.out, 0) / (before.length || 1);
  if (before.filter((d) => d.out > 0).length < 3) return null;
  const r = days[days.length - 1].out / avg; return { kind: r >= 1.25 ? "more" : r < 0.75 ? "quiet" : "usual", times: r >= 9.95 ? String(Math.round(r)) : r.toFixed(1) };
}
/** The machines whose hours are not in the map: they did not answer, or run a version that has no hourly figures. */
export const withoutHours = (machines) => (machines || []).filter((m) => !m.ok || !m.hours).map((m) => m.label);
/** One account's quota: { label, w, h, level, hLevel, note, age }. w, h: percent of the week and of five hours, null where the source
 *  has none or it cannot be trusted. level: "" | "high" (from 80) | "full" (from 95). note: "out" (signed out) | "bad" | "old" | "". */
const levelOf = (v) => (v >= 95 ? "full" : v >= 80 ? "high" : "");
export function quotaBar(b) {
  const pct = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Math.max(0, Math.min(100, Math.round(Number(v))))), age = Math.round((Number(b.ageHours) || 0) * 10) / 10;
  if (b.state !== "ok" && !(b.codex && b.state === "stale")) return { label: b.label, w: null, h: null, level: "", hLevel: "", note: b.state === "auth" ? "out" : "bad", age };
  const w = pct(b.w), h = b.state === "stale" ? null : pct(b.h); return { label: b.label, w, h, level: levelOf(w), hLevel: levelOf(h), note: b.codex && age ? "old" : "", age };
}
/** The sessions with the most tokens, largest first, each with its share of the largest in percent. */
export function ranked(top, n = 5) {
  const xs = [...(top || [])].filter((x) => x.tokens > 0).sort((a, b) => b.tokens - a.tokens).slice(0, n); return xs.map((x) => ({ ...x, share: (100 * x.tokens) / xs[0].tokens }));
}
/** The day the figures stand for: the chosen one, or the last (today) when none is chosen or it has left the map. { i, day, today, top, lacking }:
 *  top = the day's busiest sessions, null where no machine has such a list; lacking = the machines whose sessions are not in it. */
export function shownDay(st, date) {
  const last = st.days.length - 1, at = st.days.findIndex((d) => d.date === date), i = at < 0 ? last : at, today = i === last, day = st.days[i];
  return { i, day, today, top: today ? st.topOut : day.topOut || null, lacking: today ? [] : (st.machines || []).filter((m) => !m.ok || !m.dayTops).map((m) => m.label) };
}
