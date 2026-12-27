import { DateField, FieldRow, List, Picker, Toggle } from "../../../ui";
import type { Frequency as RepeatFrequency } from "../../../types";
import { FREQUENCY_OPTIONS } from "./options";
import { defaultSeriesEnd } from "./validation";
import s from "./Forms.module.css";

export interface RepeatForm {
  date: string;
  isRepeatable: boolean;
  repeatFrequency: RepeatFrequency;
  seriesEndDate: string;
}

/**
 * Repeat settings of the expense / income sheets. Creating: Repeat toggle,
 * Frequency and Ends. Editing a repeating entry: the frequency (fixed) and
 * **Ends** — the last occurrence — which can move earlier (later occurrences
 * are removed) or later (missing ones are added), for the whole series.
 */
export function RepeatFields({
  kind, isEdit, form, onChange, minDate, maxDate, error,
}: {
  kind: "expense" | "income";
  isEdit: boolean;
  form: RepeatForm;
  onChange: (patch: Partial<RepeatForm>) => void;
  minDate: string;
  maxDate: string;
  error?: string;
}) {
  if (isEdit && !form.isRepeatable) return null;
  const ends = (
    <DateField
      label="Ends"
      value={form.seriesEndDate}
      onChange={v => onChange({ seriesEndDate: v })}
      minValue={form.date || minDate}
      maxValue={maxDate}
      error={error}
    />
  );

  if (isEdit) {
    return (
      <>
        <List aria-label="Repeat">
          <FieldRow label="Repeats">
            <span className={s.readonly}>{FREQUENCY_OPTIONS.find(o => o.value === form.repeatFrequency)?.label ?? form.repeatFrequency}</span>
          </FieldRow>
          {ends}
        </List>
        <p className={s.mapping}>Ends is the last occurrence. Moving it adds or removes occurrences after it, for the whole series.</p>
      </>
    );
  }

  return (
    <List aria-label="Repeat">
      <FieldRow label="Repeat">
        <Toggle
          label={kind === "expense" ? "Repeating expense" : "Repeating income"}
          isSelected={form.isRepeatable}
          onChange={on => onChange({ isRepeatable: on, ...(on && !form.seriesEndDate ? { seriesEndDate: defaultSeriesEnd(form.date) } : {}) })}
        />
      </FieldRow>
      {form.isRepeatable && (
        <>
          <Picker label="Frequency" value={form.repeatFrequency} options={FREQUENCY_OPTIONS} onChange={v => onChange({ repeatFrequency: v })} />
          {ends}
        </>
      )}
    </List>
  );
}
