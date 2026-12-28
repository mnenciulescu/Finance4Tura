# Year-end rollover prompt — incomes and expenses

Paste everything below the line into Claude Code, from the repo root, in
December (after 30 June, so that 31 December of next year is within the
18-month date limit). "Current year" means the year that is ending, and
"next year" means the one after it.

`scripts/year-end-rollover.mjs` implements these rules (dry run by default,
`--apply` to write); it was used for 2026 → 2027.

---

## Context

In 4TURA Home (see `CLAUDE.md`), repeating incomes and expenses are stored as
one record per occurrence, sharing a `seriesId`. My series end on
31 December of the current year. I want every series that is still running
extended to 31 December of next year, and my yearly special expenses copied
into next year, so that I can plan the whole of next year in Budget, Stats and
One-Page.

Only my own records (my Cognito user) are in scope. Never touch other users'
data.

## Rules

1. **Repeating incomes**: extend every series whose last occurrence is in
   December of the current year to 31 December of next year, with the same
   frequency and on the same day (monthly series keep their day of the month;
   a day the month doesn't have becomes its last day).
2. **Repeating expenses**: same rule as incomes.
3. **Values for next year**: if a series' occurrences have different values
   in different months of the current year, every new occurrence copies
   **December's occurrence**: summary, amount, currency and, for expenses,
   priority and special. If December was edited on its own (`isException`,
   e.g. a different amount just that month), ignore that one-off edit and use
   the series' regular values: the latest occurrence that was not edited
   individually. New expenses are `Pending`.
4. **Series that stopped earlier** in the current year (last occurrence
   before December) are **not** extended.
5. **Special one-time expenses** (`special: true`, not repeating) are copied
   to the same day and month of next year (29 February becomes 28 February), as
   one-time `Pending` expenses with the same summary, amount, currency,
   priority and special flag.
6. **Monthly entries added by hand**: incomes or expenses without a
   `seriesId` that look monthly (the same summary in most months of the
   current year, including December) are listed for me in the dry run. Extend
   only the ones I confirm, monthly through December of next year, on the same
   day of the month and with December's values, as one-time records again
   (no new `seriesId`), unless I ask for them to become a series.
7. **All other one-time incomes and expenses are not copied.**
8. **No duplicates**: if next year already has an occurrence of a series on a
   given date, or a copy of a special expense (same summary and date), skip it.
   Running the prompt twice must change nothing the second time.
9. **Income mapping**: when everything is written, every expense must map to
   the latest income on or before its date (`scripts/remap-expenses.mjs` or
   `remapUserExpenses` in `backend/src/lib/entrySeries.mjs`).

## How to work

1. **Read first**: `CLAUDE.md`, `backend/src/lib/entryDates.mjs`
   (`planSeriesEnd`) and `backend/src/lib/entrySeries.mjs`. Moving a series'
   end (`PUT /{id}/series` with `{ seriesEndDate }`) already generates the
   missing occurrences and copies the latest *regular* (not individually
   edited) occurrence, which is what rule 3 asks for. Check that this holds
   for each series before relying on it.
2. **Backup**: before any write, ask me to run Admin → Back Up All Tables, or
   export my Incomes and Expenses to a local JSON file outside the repo.
3. **Dry run**: build the full plan without writing anything, and show me:
   - each series to extend: type, summary, frequency, current end, December's
     amount and currency, and how many occurrences will be added;
   - the series not extended because they stopped earlier (summary, last date);
   - for series whose December was edited on its own: December's value and
     the regular value that will be used instead;
   - the special expenses to copy (old date → new date, summary, amount);
   - the entries that look monthly but were added one by one (summary,
     months found, December's amount), for me to confirm one by one;
   - the entries skipped as duplicates;
   - totals: new incomes, new expenses.
   Also flag anything that doesn't fit the rules (for example a series with no
   December occurrence but an end date in December) and ask me about it.
4. **Wait for my confirmation**, then write, using batches of 25 and
   retrying unprocessed items.
5. **Verify** against the live tables: the counts match the plan, every
   extended series has `seriesEndDate` = 31 December of next year on all its
   occurrences, no duplicate dates in a series, and every expense is mapped
   correctly.

## Navigation check

Make sure I can move between years for incomes and expenses everywhere,
including next year, **before** next year has started:

- Money → Budget: the year menu (it was capped at the current year), the
  period pager, and the Today button.
- Money → Stats: the year menu and the monthly chart for next year.
- One-Page: the shared year menu, the Budget period picker, and Budget
  Statistics.
- Today still shows the current period.
- Deep links `/money/expense/:id` and `/money/income/:id` to next year's
  entries open the right year.

Fix whatever blocks this, add or update tests, run `npm run check`, the
Playwright tests and the backend tests, then commit, push and deploy as
described in `CLAUDE.md`, and confirm the deploy landed. If the rollover
needs a script, put it in `scripts/` and document it in `CLAUDE.md`.

## Report

At the end, tell me in short: what was added (counts per type), what was
skipped and why, what was fixed in navigation, the test results, and anything
I should check by hand.
