// The activity grid and the quota bars of the statistics: what is drawn, without the page (app.js puts it in place).

/** Six shades for the hours in which something was written. By quantile, not by size: the busiest sixth of the hours gets the
 *  strongest shade, whether it is twice or a hundred times the rest — a few very busy hours cannot flatten all the others.
 *  Returns a function: 0 for nothing, 1 … 6. Equal amounts get the same shade. */
export const STEPS = 6;
export function shadeScale(values) {
  const xs = values.filter((v) => v > 0).sort((a, b) => a - b), n = xs.length;
  return (v) => { if (!(v > 0) || !n) return 0; let upto = 0; while (upto < n && xs[upto] <= v) upto++; return Math.max(1, Math.ceil((STEPS * upto) / n)); };
}
/** The grid's columns, oldest day first: { date, weekend, known, cells: [{ hour, value, shade }] }. shade -1: the hour is still to come. */
export function activityColumns(days) {
  const shade = shadeScale(days.flatMap((d) => d.hours || []));
  return days.map((d) => {
    const [y, m, day] = d.date.split("-").map(Number), wd = new Date(y, m - 1, day).getDay();
    return { date: d.date, weekend: wd === 0 || wd === 6, known: Array.isArray(d.hours), cells: (d.hours || []).map((v, hour) => ({ hour, value: v, shade: v === null ? -1 : shade(v) })) };
  });
}
/** One account's quota: { label, w, h, near, note }. w, h: percent of the week and of five hours, null where the source has none. A figure that cannot be trusted is not given. */
export function quotaBar(b) {
  const pct = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Math.max(0, Math.min(100, Math.round(Number(v))))), age = Math.round((Number(b.ageHours) || 0) * 10) / 10;
  if (b.state !== "ok" && !(b.codex && b.state === "stale")) return { label: b.label, w: null, h: null, near: true, note: b.state === "auth" ? "auth" : "bad", age };
  const w = pct(b.w), h = b.state === "stale" ? null : pct(b.h); return { label: b.label, w, h, near: w >= 80, hNear: h >= 80, note: b.codex && age ? "old" : "", age };
}
