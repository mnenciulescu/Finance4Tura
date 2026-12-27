/**
 * Date rules for creating / editing incomes and expenses
 * (`checkEntryDates` in lib/entryDates.mjs, used by both handlers).
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { addMonthsIso, checkEntryDates, entryLimits, todayRo } from "../lib/entryDates.mjs";

const TODAY = "2026-12-27";

describe("entry date limits", () => {
  test("from 1 January of this year to 18 months after today", () => {
    assert.deepEqual(entryLimits(TODAY), { min: "2026-01-01", max: "2028-06-27" });
  });

  test("month arithmetic clamps to the month's last day", () => {
    assert.equal(addMonthsIso("2026-08-31", 18), "2028-02-29");
    assert.equal(addMonthsIso("2027-08-31", 18), "2029-02-28");
    assert.equal(addMonthsIso("2026-01-15", 1), "2026-02-15");
  });

  test("today is Romanian time, not UTC", () => {
    // 31 Dec 23:30 UTC is already 1 Jan in Bucharest.
    assert.equal(todayRo(new Date("2026-12-31T23:30:00Z")), "2027-01-01");
  });
});

describe("checkEntryDates — create", () => {
  test("accepts dates inside the limits, including next year", () => {
    assert.equal(checkEntryDates({ date: "2026-01-01" }, null, TODAY), null);
    assert.equal(checkEntryDates({ date: "2027-09-15" }, null, TODAY), null);
    assert.equal(checkEntryDates({ date: "2028-06-27" }, null, TODAY), null);
  });

  test("rejects a date before this year or beyond 18 months", () => {
    assert.match(checkEntryDates({ date: "2025-12-31" }, null, TODAY), /between 01\.01\.2026 and 27\.06\.2028/);
    assert.match(checkEntryDates({ date: "2028-06-28" }, null, TODAY), /between/);
  });

  test("series end: on or after the date, at most 18 months ahead", () => {
    assert.equal(checkEntryDates({ date: "2026-12-01", seriesEndDate: "2028-06-27" }, null, TODAY), null);
    assert.match(checkEntryDates({ date: "2026-12-01", seriesEndDate: "2028-06-28" }, null, TODAY), /on or before 27\.06\.2028/);
    assert.match(checkEntryDates({ date: "2026-12-01", seriesEndDate: "2026-11-30" }, null, TODAY), /on or after the date/);
  });

  test("rejects malformed dates", () => {
    assert.match(checkEntryDates({ date: "27.12.2026" }, null, TODAY), /YYYY-MM-DD/);
  });
});

describe("checkEntryDates — edit", () => {
  const old = { date: "2025-03-10", seriesEndDate: "2025-12-10" };

  test("an unchanged older date is not re-checked, so its series end can move", () => {
    assert.equal(checkEntryDates({ date: "2025-03-10", seriesEndDate: "2027-12-10" }, old, TODAY), null);
    assert.equal(checkEntryDates({ seriesEndDate: "2027-12-10" }, old, TODAY), null);
  });

  test("a changed date must be inside the limits", () => {
    assert.match(checkEntryDates({ date: "2025-03-11" }, old, TODAY), /between/);
    assert.equal(checkEntryDates({ date: "2027-03-11" }, old, TODAY), null);
  });

  test("the series end cannot be before the occurrence being edited", () => {
    assert.match(checkEntryDates({ seriesEndDate: "2025-03-09" }, old, TODAY), /on or after/);
  });
});
