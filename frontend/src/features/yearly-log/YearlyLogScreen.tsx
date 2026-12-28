import { useQueryClient } from "@tanstack/react-query";
import { Screen } from "../../app/Screen";
import { IconButton, Notice, ScreenSkeleton } from "../../ui";
import { keys } from "../../data/queries";
import { YearlyLogBody, YearlyLogMenus } from "./YearlyLogView";
import { useYearlyLogView } from "./useYearlyLogView";

/** Yearly Log tab: the latest year's entries, the previous three on demand. */
export default function YearlyLogScreen() {
  const qc = useQueryClient();
  const view = useYearlyLogView();
  const { query, entries, years } = view;
  return (
    <Screen
      title="Yearly Log"
      subtitle={query.isPending ? undefined : `${years.length} ${years.length === 1 ? "year" : "years"} · ${entries.length} entr${entries.length === 1 ? "y" : "ies"}`}
      onRefresh={() => qc.invalidateQueries({ queryKey: keys.yearlyLog })}
      actions={
        <>
          {entries.length > 0 && <YearlyLogMenus view={view} />}
          <IconButton icon="plus" label="New entry" onClick={view.openNew} />
        </>
      }
    >
      {query.isError && <Notice>Could not load the yearly log.</Notice>}
      {query.isPending ? <ScreenSkeleton blocks={3} /> : <YearlyLogBody view={view} inset />}
    </Screen>
  );
}
