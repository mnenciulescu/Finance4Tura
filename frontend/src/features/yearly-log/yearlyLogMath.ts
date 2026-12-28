import type { YearlyLogEntry } from "../../types";

/** How many years before the latest one "Show Previous Years" adds. */
export const PREVIOUS_YEARS = 3;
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

/** The previous years "Show Previous Years" reveals, newest first. */
export const previousYears = (latest: number) => Array.from({ length: PREVIOUS_YEARS }, (_, i) => latest - 1 - i);

export interface YearGroup { year: number; entries: YearlyLogEntry[] }

/**
 * The year sections to show: `latest`, then (with `withPrevious`) the
 * previous three calendar years that have entries. `category` narrows every
 * year to one category, to follow how it changed.
 */
export function visibleGroups(entries: YearlyLogEntry[], latest: number, withPrevious: boolean, category = ALL): YearGroup[] {
  const wanted = categoryKey(category);
  const pick = (year: number) => entries
    .filter(e => e.year === year && (!wanted || categoryKey(e.category) === wanted))
    .sort((a, b) => a.category.localeCompare(b.category));
  const groups: YearGroup[] = [{ year: latest, entries: pick(latest) }];
  if (withPrevious) {
    for (const year of previousYears(latest)) {
      const list = pick(year);
      if (list.length) groups.push({ year, entries: list });
    }
  }
  return groups;
}

/** "2025–2023" for the toggle label. */
export const previousLabel = (latest: number) => {
  const ys = previousYears(latest);
  return `${ys[0]}–${ys[ys.length - 1]}`;
};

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
