import { ActionSheet, Button, ContextMenu, EmptyState, PullDownMenu, SwipeActions } from "../../ui";
import type { YearlyLogEntry } from "../../types";
import { rangeLabel, showLess, showMore, STEP_YEARS } from "./yearlyLogMath";
import type { YearlyLogViewState } from "./useYearlyLogView";
import { EntrySheet } from "./EntrySheet";
import s from "./YearlyLog.module.css";

/** The year and category pull-down menus. */
export function YearlyLogMenus({ view }: { view: YearlyLogViewState }) {
  return (
    <>
      <PullDownMenu label={`Year: ${view.latest}`} text={view.latest} items={view.yearItems} appearance="text" />
      <PullDownMenu
        label={view.category ? `Category: ${view.category}` : "Category: All"}
        icon="filter"
        items={view.categoryItems}
        appearance={view.category ? "circle" : "icon"}
      />
    </>
  );
}

/** Year sections, the previous-years toggle, the form and the delete prompt. */
export function YearlyLogBody({ view, inset }: { view: YearlyLogViewState; inset?: boolean }) {
  const { entries, groups, latest, back, canShowMore, category } = view;
  // The years the next "Show" adds and the next "Hide" removes.
  const nextBack = showMore(entries, latest, back, category);
  const prevBack = showLess(entries, latest, back, category);

  if (entries.length === 0) {
    return (
      <>
        <EmptyState
          icon="yearlyLog"
          title="No entries yet"
          message="Note what mattered each year — home, finance, vacations — and see how it changes."
          action={<Button variant="tinted" icon="plus" onClick={view.openNew}>Add Entry</Button>}
        />
        <Dialogs view={view} />
      </>
    );
  }

  return (
    <div className={[s.body, inset ? s.inset : ""].join(" ")}>
      {groups.map((g, i) => (
        <section key={g.year} className={s.year} data-year={g.year} aria-labelledby={`ylog-${g.year}`}>
          <h3 id={`ylog-${g.year}`} className={[s.yearTitle, i > 0 ? s.yearPrevious : ""].join(" ")}>
            {g.year}
            {category && <span className={s.yearCategory}> · {category}</span>}
          </h3>
          {g.entries.length === 0 ? (
            <p className={s.none}>
              {category ? `No ${category} entry for ${g.year}.` : `Nothing logged for ${g.year} yet.`}
            </p>
          ) : (
            g.entries.map(e => (
              <EntryCard
                key={e.entryId}
                entry={e}
                onEdit={() => view.openEdit(e)}
                onDelete={() => view.remove(e)}
                onRequestDelete={() => view.requestDelete(e)}
              />
            ))
          )}
        </section>
      ))}

      <div className={s.toggleRow}>
        {back > 0 && (
          <Button variant="gray" size="medium" icon="chevronUp" onClick={view.less}>
            Hide {STEP_YEARS} Years <span className={s.toggleYears}>{rangeLabel(latest - prevBack - 1, latest - back)}</span>
          </Button>
        )}
        {canShowMore && (
          <Button variant="gray" size="medium" icon="chevronDown" onClick={view.more}>
            Show {STEP_YEARS} More Years <span className={s.toggleYears}>{rangeLabel(latest - back - 1, latest - nextBack)}</span>
          </Button>
        )}
        {back > STEP_YEARS && (
          <Button variant="plain" size="medium" onClick={view.hideAll}>Hide All Earlier Years</Button>
        )}
        {!canShowMore && back === 0 && <p className={s.none}>No entries before {latest}.</p>}
      </div>
      <Dialogs view={view} />
    </div>
  );
}

function Dialogs({ view }: { view: YearlyLogViewState }) {
  const { toDelete } = view;
  return (
    <>
      <EntrySheet target={view.form} entries={view.entries} categories={view.categories} onClose={view.closeForm} />
      <ActionSheet
        isOpen={!!toDelete}
        onClose={view.cancelDelete}
        title={toDelete ? `Delete ${toDelete.category} ${toDelete.year}?` : ""}
        message="This cannot be undone."
        actions={[{ label: "Delete Entry", destructive: true, onAction: () => toDelete && view.remove(toDelete) }]}
      />
    </>
  );
}

/** One entry: category and its details; tap to edit, swipe or long-press for Edit / Delete. */
function EntryCard({ entry, onEdit, onDelete, onRequestDelete }: {
  entry: YearlyLogEntry; onEdit: () => void; onDelete: () => void; onRequestDelete: () => void;
}) {
  const label = `${entry.category} ${entry.year}`;
  return (
    <article className={s.card} data-entry={entry.entryId}>
      <SwipeActions
        actions={[
          { label: "Edit", icon: "pencil", onAction: onEdit },
          { label: "Delete", icon: "trash", destructive: true, onAction: onDelete },
        ]}
      >
        <ContextMenu
          label={`Actions for ${label}`}
          items={[
            { id: "edit", label: "Edit", icon: "pencil", onAction: onEdit },
            { id: "delete", label: "Delete", icon: "trash", destructive: true, onAction: onRequestDelete },
          ]}
        >
          <button type="button" className={s.cardInner} onClick={onEdit}>
            <span className={s.category}>{entry.category}</span>
            {entry.details
              ? <span className={s.details}>{entry.details}</span>
              : <span className={s.empty}>No details yet.</span>}
          </button>
        </ContextMenu>
      </SwipeActions>
    </article>
  );
}
