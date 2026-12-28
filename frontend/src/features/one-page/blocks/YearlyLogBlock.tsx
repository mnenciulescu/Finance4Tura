import { IconButton, LoadingState, Notice } from "../../../ui";
import { YearlyLogBody, YearlyLogMenus } from "../../yearly-log/YearlyLogView";
import { useYearlyLogView } from "../../yearly-log/useYearlyLogView";
import { Block } from "../Block";

/** Yearly Log on One-Page: the phone's screen in a block, under HQ Statistics. */
export function YearlyLogBlock() {
  const view = useYearlyLogView();
  const { query, entries, years } = view;
  return (
    <Block
      id="yearlyLog"
      title="Yearly Log"
      subtitle={query.data && `${years.length} ${years.length === 1 ? "year" : "years"} · ${entries.length}`}
      actions={
        <>
          {entries.length > 0 && <YearlyLogMenus view={view} />}
          <IconButton icon="plus" label="New yearly log entry" onClick={view.openNew} />
        </>
      }
    >
      {query.isError && <Notice>Could not load the yearly log.</Notice>}
      {query.isPending
        ? <LoadingState label="Loading yearly log…" height={200} retrying={query.failureCount > 0} />
        : <YearlyLogBody view={view} />}
    </Block>
  );
}
