// Output tokens per hour of the day: 24 numbers in the machine's own time zone, as the days are.
// null in the place of the 24 numbers = this machine has no such figures (an older version, or its cache is being rebuilt);
// null in one place = that hour is still to come. Neither is a zero: a zero says that nothing was written.
export type Hours = (number | null)[];
/** The clock hour a record belongs to. In the night the clocks go back, both runs of an hour are added to the same one; when they go forward, one stays empty. */
export const hourOf = (ts: string | number): number => new Date(ts).getHours();
/** What the API says about one day of this machine's cache. `day` undefined: nothing happened that day. */
export function dayHours(day: { hours?: number[] } | undefined, cacheHasHours: boolean, isToday: boolean, now = new Date()): Hours | null {
  if (!cacheHasHours) return null;
  const h = Array.from({ length: 24 }, (_, i) => Number(day?.hours?.[i]) || 0) as Hours;
  return isToday ? h.map((v, i) => (i > now.getHours() ? null : v)) : h;
}
const valid = (h: unknown): h is Hours => Array.isArray(h) && h.length === 24;
/** Two machines' hours together. One without figures changes nothing; an hour still to come for one counts as far as the other has it. */
export function addHours(a: Hours | null | undefined, b: unknown): Hours | null {
  const x = valid(a) ? a : null; if (!valid(b)) return x; const y = b.map((v) => (v === null ? null : Number(v) || 0)); if (!x) return y;
  return x.map((v, i) => (v === null ? y[i] : y[i] === null ? v : v + (y[i] as number)));
}
/** Whether a machine's answer has hourly figures at all. */
export const hasHours = (days: any[]): boolean => (days || []).some((d) => valid(d?.hours));
