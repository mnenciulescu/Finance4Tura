/**
 * Date rules for incomes and expenses, and the plan for moving a repeating
 * series' last occurrence (its "Ends" date). Pure functions — no AWS.
 *
 * Limits: a new entry's date is from 1 January of the current year; any date
 * (and a series' end) is at most 18 months after today. "Today" is Romanian
 * time, as the app shows it, not the Lambda's UTC.
 */
import { expandDates } from "./expandDates.mjs";

export const MAX_MONTHS_AHEAD = 18;

/** Today as YYYY-MM-DD in Europe/Bucharest. */
export function todayRo(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Bucharest", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** Adds months to a YYYY-MM-DD date, clamping to the month's last day (Aug 31 + 6 → Feb 28/29). */
export function addMonthsIso(iso, months) {
  const [y, m, d] = iso.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}

/** { min, max } for entry dates on `today`. */
export function entryLimits(today = todayRo()) {
  return { min: `${today.slice(0, 4)}-01-01`, max: addMonthsIso(today, MAX_MONTHS_AHEAD) };
}

const fmt = iso => iso.split("-").reverse().join(".");
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Validates the dates of a create (`existing` absent) or an edit. On an edit
 * an unchanged date is not re-checked, so older entries stay editable; a
 * changed date must lie within the limits. The series end must be on or after
 * the (new) date and within the upper limit. Returns an error message or null.
 */
export function checkEntryDates({ date, seriesEndDate }, existing = null, today = todayRo()) {
  const { min, max } = entryLimits(today);
  if (date !== undefined && (!existing || date !== existing.date)) {
    if (!ISO.test(String(date))) return "date must be YYYY-MM-DD";
    if (date < min || date > max) return `Date must be between ${fmt(min)} and ${fmt(max)}`;
  }
  if (seriesEndDate) {
    if (!ISO.test(String(seriesEndDate))) return "seriesEndDate must be YYYY-MM-DD";
    const from = date ?? existing?.date;
    if (from && seriesEndDate < from) return "Series end date must be on or after the date";
    if (seriesEndDate > max) return `Series end date must be on or before ${fmt(max)}`;
  }
  return null;
}

/**
 * Plans moving a series' last occurrence to `newEnd`.
 *  - Occurrences after `newEnd` are removed.
 *  - When the end moves later, the missing dates are generated from the
 *    series' original anchor (its first regular occurrence) and frequency,
 *    after the current last scheduled date — so a monthly series keeps its day.
 *  - New occurrences copy the latest remaining regular occurrence (`template`).
 * `items` are the series' records ({ date, isException?, repeatFrequency, seriesEndDate }).
 */
export function planSeriesEnd(items, newEnd) {
  if (!items.length) return { remove: [], addDates: [], keep: [], template: null };
  const byDate = [...items].sort((a, b) => a.date.localeCompare(b.date));
  const regular = byDate.filter(i => !i.isException);
  const anchor = (regular[0] ?? byDate[0]).date;
  const frequency = (regular[0] ?? byDate[0]).repeatFrequency;
  const lastScheduled = byDate.reduce((m, i) => (i.seriesEndDate && i.seriesEndDate > m ? i.seriesEndDate : m), byDate.at(-1).date);

  const remove = byDate.filter(i => i.date > newEnd);
  const keep = byDate.filter(i => i.date <= newEnd);
  const existingDates = new Set(byDate.map(i => i.date));
  const addDates = newEnd > lastScheduled && frequency
    ? expandDates(anchor, newEnd, frequency).filter(d => d > lastScheduled && !existingDates.has(d))
    : [];
  const pool = keep.filter(i => !i.isException);
  const template = (pool.length ? pool : keep.length ? keep : byDate).at(-1);
  return { remove, addDates, keep, template };
}

/** The income with the latest date ≤ `date`, or null. */
export function pickIncome(incomes, date) {
  let best = null;
  for (const i of incomes) if (i.date <= date && (!best || i.date > best.date)) best = i;
  return best;
}
