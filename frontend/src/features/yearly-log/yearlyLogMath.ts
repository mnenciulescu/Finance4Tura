import type { YearlyLogEntry } from "../../types";

/** How many years each "Show 3 More Years" adds (and "Hide 3 Years" removes). */
export const STEP_YEARS = 3;
export const MIN_YEAR = 1900;
export const MAX_YEAR = 2100;
export const ALL = "";

/** Same category regardless of case and spacing (mirrors the backend). */
export const categoryKey = (c: string) => c.trim().replace(/\s+/g, " ").toLowerCase();

/** Years that have entries, newest first. */
export function yearsOf(entries: YearlyLogEntry[]): number[] {
  return [...new Set(entries.map(e => e.year))].sort((a, b) => b - a);
}

/** Categories used anywhere, A–Z (first spelling wins). */
export function categoriesOf(entries: YearlyLogEntry[]): string[] {
  const seen = new Map<string, string>();
  for (const e of entries) if (!seen.has(categoryKey(e.category))) seen.set(categoryKey(e.category), e.category);
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

/** The year the screen opens on: the newest with data, else this year. */
export const defaultYear = (entries: YearlyLogEntry[], today = new Date()) => yearsOf(entries)[0] ?? today.getFullYear();

const matches = (e: YearlyLogEntry, category: string) => !category || categoryKey(e.category) === categoryKey(category);

export interface YearGroup { year: number; entries: YearlyLogEntry[] }

/**
 * The year sections to show: `latest`, then the `back` calendar years before
 * it that have entries. `category` narrows every year to one category, to
 * follow how it changed.
 */
export function visibleGroups(entries: YearlyLogEntry[], latest: number, back: number, category = ALL): YearGroup[] {
  const pick = (year: number) => entries
    .filter(e => e.year === year && matches(e, category))
    .sort((a, b) => a.category.localeCompare(b.category));
  const groups: YearGroup[] = [{ year: latest, entries: pick(latest) }];
  for (let year = latest - 1; year >= latest - back; year--) {
    const list = pick(year);
    if (list.length) groups.push({ year, entries: list });
  }
  return groups;
}

/** Years before latest − back that still have entries (another "Show More" is useful). */
export const hasOlder = (entries: YearlyLogEntry[], latest: number, back: number, category = ALL) =>
  entries.some(e => e.year < latest - back && matches(e, category));

const hasIn = (entries: YearlyLogEntry[], from: number, to: number, category: string) =>
  entries.some(e => e.year <= from && e.year >= to && matches(e, category));

/**
 * The next `back` after "Show 3 More Years": three more calendar years,
 * skipping blocks of three without entries so every press shows something.
 */
export function showMore(entries: YearlyLogEntry[], latest: number, back: number, category = ALL): number {
  let next = back + STEP_YEARS;
  while (!hasIn(entries, latest - back - 1, latest - next, category) && hasOlder(entries, latest, next, category)) next += STEP_YEARS;
  return next;
}

/** The `back` after "Hide 3 Years": undoes the last step, skipping empty blocks. */
export function showLess(entries: YearlyLogEntry[], latest: number, back: number, category = ALL): number {
  let next = Math.max(0, back - STEP_YEARS);
  while (next > 0 && !hasIn(entries, latest - next + STEP_YEARS - 1, latest - next, category)) next = Math.max(0, next - STEP_YEARS);
  return next;
}

/** "2025–2023" for a block of years, newest first. */
export const rangeLabel = (from: number, to: number) => (from === to ? String(from) : `${from}–${to}`);

export interface EntryForm { year: string; category: string; details: string }

/** Client-side checks before saving; the server repeats them. */
export function validateForm(form: EntryForm, entries: YearlyLogEntry[], editingId?: string): string | null {
  const year = Number(form.year.trim());
  if (!form.year.trim() || !Number.isInteger(year) || year < MIN_YEAR || year > MAX_YEAR) {
    return `Year must be a whole number from ${MIN_YEAR} to ${MAX_YEAR}`;
  }
  if (!form.category.trim()) return "Category is required";
  const dup = entries.find(e => e.entryId !== editingId && e.year === year && categoryKey(e.category) === categoryKey(form.category));
  if (dup) return `${year} already has a ${dup.category} entry. Edit that one instead.`;
  return null;
}
