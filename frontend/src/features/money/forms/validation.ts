import { parseAmount } from "../../../utils/parseAmount";

import { todayIso } from "../../../utils/format";

/** How far ahead a date or a series' end may be (mirrors backend lib/entryDates.mjs). */
export const MAX_MONTHS_AHEAD = 18;

/** Adds months to a YYYY-MM-DD date, clamping to the month's last day (Aug 31 + 6 → Feb 28/29). */
export function addMonthsIso(iso: string, months: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}

/**
 * Date limits for incomes and expenses: a new date from 1 January of this
 * year, any date and any series end at most 18 months after today.
 */
export const entryLimits = (today = todayIso()) => ({
  start: `${today.slice(0, 4)}-01-01`,
  end: addMonthsIso(today, MAX_MONTHS_AHEAD),
});

/** Default end for a new repeating entry: 31 December of its date's year. */
export const defaultSeriesEnd = (date: string) => `${(date || todayIso()).slice(0, 4)}-12-31`;

const dmy = (iso: string) => iso.split("-").reverse().join(".");

export interface EntryForm {
  summary: string;
  amount: string;
  date: string;
  isRepeatable: boolean;
  seriesEndDate: string;
}

export type FormErrors = Partial<Record<"summary" | "amount" | "date" | "seriesEndDate", string>>;

/**
 * `original` is the stored entry when editing. On an edit an unchanged date
 * is not re-checked (older entries stay editable); the series end ("Ends") is
 * editable on create and on edit, on or after the date and at most 18 months
 * ahead.
 */
export function validateEntry(form: EntryForm, kind: "expense" | "income", original: EntryForm | null = null, today = todayIso()): FormErrors {
  const errs: FormErrors = {};
  const { start, end } = entryLimits(today);
  if (!form.summary.trim()) errs.summary = "Summary is required.";
  const amount = parseAmount(form.amount);
  if (form.amount.trim() === "" || Number.isNaN(amount)) errs.amount = "Amount is required.";
  else if (amount <= 0) errs.amount = "Amount must be greater than 0.";
  if (!form.date) errs.date = "Date is required.";
  else if ((!original || form.date !== original.date) && (form.date < start || form.date > end)) {
    errs.date = `Date must be between ${dmy(start)} and ${dmy(end)}.`;
  }
  if (form.isRepeatable) {
    const required = !original || !!original.seriesEndDate;
    if (!form.seriesEndDate) { if (required) errs.seriesEndDate = `Series end date is required for repeating ${kind}s.`; }
    else if (form.seriesEndDate > end) errs.seriesEndDate = `Series end date must be on or before ${dmy(end)}.`;
    else if (form.date && form.seriesEndDate < form.date) errs.seriesEndDate = "Series end date must be on or after the date.";
  }
  return errs;
}

/** What an edit of a series member changes: only Ends, or other fields too. */
export function seriesEdit<T extends { isRepeatable: boolean; seriesEndDate: string }>(form: T, initial: T) {
  const endsChanged = form.isRepeatable && !!form.seriesEndDate && form.seriesEndDate !== initial.seriesEndDate;
  const others = (f: T) => JSON.stringify({ ...f, seriesEndDate: "" });
  return { endsChanged, otherChanged: others(form) !== others(initial) };
}
