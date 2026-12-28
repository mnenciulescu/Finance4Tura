import { useId, useMemo, useState } from "react";
import { FieldRow, FormSheet, List, Notice, TextField, useToast } from "../../ui";
import { useSaveYearlyLog } from "../../data/mutations";
import { useOnline } from "../../app/useOnline";
import type { YearlyLogEntry } from "../../types";
import { validateForm, type EntryForm } from "./yearlyLogMath";
import f from "../money/forms/Forms.module.css";
import s from "./YearlyLog.module.css";

export interface EntryTarget { entry?: YearlyLogEntry; year?: number; category?: string }

export function EntrySheet({ target, entries, categories, onClose }: {
  target: EntryTarget | null; entries: YearlyLogEntry[]; categories: string[]; onClose: () => void;
}) {
  return (
    <EntryFormSheet
      key={target ? target.entry?.entryId ?? `new-${target.year}-${target.category}` : "closed"}
      target={target} entries={entries} categories={categories} onClose={onClose}
    />
  );
}

function EntryFormSheet({ target, entries, categories, onClose }: {
  target: EntryTarget | null; entries: YearlyLogEntry[]; categories: string[]; onClose: () => void;
}) {
  const entry = target?.entry;
  const initial = useMemo<EntryForm>(() => (entry
    ? { year: String(entry.year), category: entry.category, details: entry.details ?? "" }
    : { year: String(target?.year ?? new Date().getFullYear()), category: target?.category ?? "", details: "" }
  ), [entry, target?.year, target?.category]);
  const [form, setForm] = useState<EntryForm>(initial);
  const [error, setError] = useState<string | null>(null);
  const save = useSaveYearlyLog();
  const toast = useToast();
  const online = useOnline();
  const listId = useId();
  const set = <K extends keyof EntryForm>(k: K, v: EntryForm[K]) => setForm(p => ({ ...p, [k]: v }));

  const submit = async () => {
    setError(null);
    const problem = validateForm(form, entries, entry?.entryId);
    if (problem) { setError(problem); return; }
    try {
      await save.mutateAsync({
        id: entry?.entryId,
        body: { year: Number(form.year.trim()), category: form.category.trim(), details: form.details },
      });
      toast.show({ message: entry ? "Entry saved" : "Entry added", tone: "positive" });
      onClose();
    } catch (e: any) {
      setError(e?.response?.data?.message || e?.message || "Error saving");
    }
  };

  return (
    <FormSheet
      isOpen={!!target}
      onClose={onClose}
      title={entry ? "Edit Entry" : "New Entry"}
      submitLabel={entry ? "Save" : "Add"}
      onSubmit={submit}
      canSubmit={online}
      submitting={save.isPending}
      isDirty={JSON.stringify(form) !== JSON.stringify(initial)}
    >
      <div className={f.groups}>
        {error && <Notice>{error}</Notice>}
        <List aria-label="Entry">
          <TextField label="Year" value={form.year} onChange={v => set("year", v.replace(/\D/g, "").slice(0, 4))} inputMode="numeric" placeholder="e.g. 2026" />
          <FieldRow label="Category" htmlFor={`${listId}-category`}>
            <input
              id={`${listId}-category`}
              className={s.inlineInput}
              list={listId}
              value={form.category}
              placeholder="e.g. Finance"
              autoCapitalize="words"
              onChange={e => set("category", e.target.value)}
            />
            <datalist id={listId}>{categories.map(c => <option key={c} value={c} />)}</datalist>
          </FieldRow>
        </List>
        <List aria-label="What happened">
          <TextField label="Details" value={form.details} onChange={v => set("details", v)} placeholder="What happened this year" multiline rows={10} />
        </List>
      </div>
    </FormSheet>
  );
}
