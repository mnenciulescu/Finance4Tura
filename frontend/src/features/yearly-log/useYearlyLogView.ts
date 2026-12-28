import { useMemo, useState } from "react";
import { useToast, type MenuEntry } from "../../ui";
import { useYearlyLog } from "../../data/queries";
import { useDeleteYearlyLog } from "../../data/mutations";
import type { YearlyLogEntry } from "../../types";
import { ALL, categoriesOf, categoryKey, defaultYear, visibleGroups, yearsOf } from "./yearlyLogMath";

/**
 * State shared by the Yearly Log screen and its One-Page block: the latest
 * year shown (the newest with data until another is picked), the previous
 * three years toggle, the category filter, the form and the delete prompt.
 */
export function useYearlyLogView() {
  const query = useYearlyLog();
  const del = useDeleteYearlyLog();
  const toast = useToast();
  const entries = useMemo(() => query.data ?? [], [query.data]);
  const [picked, setPicked] = useState<number | null>(null);
  const [showPrevious, setShowPrevious] = useState(false);
  const [category, setCategory] = useState(ALL);
  const [form, setForm] = useState<{ entry?: YearlyLogEntry; year?: number; category?: string } | null>(null);
  const [toDelete, setToDelete] = useState<YearlyLogEntry | null>(null);

  const years = useMemo(() => yearsOf(entries), [entries]);
  const categories = useMemo(() => categoriesOf(entries), [entries]);
  const latest = picked ?? defaultYear(entries);
  const groups = useMemo(() => visibleGroups(entries, latest, showPrevious, category), [entries, latest, showPrevious, category]);
  const activeCategory = categories.find(c => categoryKey(c) === categoryKey(category)) ?? ALL;

  // Years with data plus this year, so a new year can be started.
  const menuYears = useMemo(() => [...new Set([new Date().getFullYear(), ...years])].sort((a, b) => b - a), [years]);
  const yearItems: MenuEntry[] = menuYears.map(y => ({
    id: String(y), label: String(y), selected: y === latest, onAction: () => setPicked(y),
  }));
  const categoryItems: MenuEntry[] = [
    { id: "__all", label: "All Categories", selected: !activeCategory, onAction: () => setCategory(ALL) },
    ...categories.map(c => ({ id: c, label: c, selected: c === activeCategory, onAction: () => setCategory(c) })),
  ];

  const remove = (entry: YearlyLogEntry) => {
    setToDelete(null);
    del.mutate(entry.entryId, {
      onSuccess: () => toast.show({ message: "Entry deleted", icon: "trash" }),
      onError: () => toast.show({ message: "Could not delete the entry.", tone: "negative" }),
    });
  };

  return {
    query, entries, years, categories, latest, groups, showPrevious, setShowPrevious,
    category: activeCategory, setCategory, yearItems, categoryItems,
    openNew: () => setForm({ year: latest, category: activeCategory || undefined }),
    openEdit: (entry: YearlyLogEntry) => setForm({ entry }),
    form, closeForm: () => setForm(null),
    toDelete, requestDelete: setToDelete, cancelDelete: () => setToDelete(null), remove,
  };
}

export type YearlyLogViewState = ReturnType<typeof useYearlyLogView>;

