/**
 * Income / expense form rules — the real `validateEntry` and date limits
 * (features/money/forms/validation.ts), on the phone sheets and One-Page alike.
 */
import { describe, expect, it } from "vitest";
import { addMonthsIso, defaultSeriesEnd, entryLimits, seriesEdit, validateEntry } from "../features/money/forms/validation";

const TODAY = "2026-12-27";
const base = { summary: "Rent", amount: "1200", date: "2026-12-10", isRepeatable: false, seriesEndDate: "" };
const v = (f: Partial<typeof base>, original: typeof base | null = null) => validateEntry({ ...base, ...f }, "expense", original, TODAY);

describe("date limits", () => {
  it("run from 1 January of this year to 18 months after today", () => {
    expect(entryLimits(TODAY)).toEqual({ start: "2026-01-01", end: "2028-06-27" });
  });
  it("clamp to the month's last day", () => {
    expect(addMonthsIso("2026-08-31", 18)).toBe("2028-02-29");
    expect(addMonthsIso("2026-10-31", 1)).toBe("2026-11-30");
  });
  it("a new series ends on 31 December of its year by default", () => {
    expect(defaultSeriesEnd("2027-03-04")).toBe("2027-12-31");
  });
});

describe("required fields and amount", () => {
  it("passes a valid entry", () => expect(v({})).toEqual({}));
  it("collects every missing field", () => {
    expect(v({ summary: " ", amount: "", date: "" })).toEqual({
      summary: "Summary is required.", amount: "Amount is required.", date: "Date is required.",
    });
  });
  it("rejects zero and negative amounts, accepts a comma decimal", () => {
    expect(v({ amount: "0" }).amount).toBe("Amount must be greater than 0.");
    expect(v({ amount: "-5" }).amount).toBe("Amount must be greater than 0.");
    expect(v({ amount: "0,01" })).toEqual({});
  });
});

describe("date", () => {
  it("accepts next year's dates up to the limit", () => {
    expect(v({ date: "2027-08-01" })).toEqual({});
    expect(v({ date: "2028-06-27" })).toEqual({});
  });
  it("rejects a date beyond 18 months or before this year", () => {
    expect(v({ date: "2028-06-28" }).date).toBe("Date must be between 01.01.2026 and 27.06.2028.");
    expect(v({ date: "2025-12-31" }).date).toBe("Date must be between 01.01.2026 and 27.06.2028.");
  });
  it("on an edit, an unchanged older date is fine; a changed one must be in range", () => {
    const old = { ...base, date: "2025-05-05" };
    expect(v({ date: "2025-05-05" }, old)).toEqual({});
    expect(v({ date: "2025-05-06" }, old).date).toMatch(/between/);
  });
});

describe("series end (Ends)", () => {
  const rep = { isRepeatable: true, seriesEndDate: "2027-12-10" };
  it("is required on create, and on edit when the series had one", () => {
    expect(v({ ...rep, seriesEndDate: "" }).seriesEndDate).toBe("Series end date is required for repeating expenses.");
    expect(v({ ...rep, seriesEndDate: "" }, { ...base, ...rep })).toHaveProperty("seriesEndDate");
    expect(v({ ...rep, seriesEndDate: "" }, { ...base, ...rep, seriesEndDate: "" })).toEqual({});
  });
  it("can be up to 18 months ahead, on create and on edit", () => {
    expect(v({ ...rep, seriesEndDate: "2028-06-27" })).toEqual({});
    expect(v({ ...rep, seriesEndDate: "2028-06-27" }, { ...base, ...rep })).toEqual({});
    expect(v({ ...rep, seriesEndDate: "2028-06-28" }).seriesEndDate).toBe("Series end date must be on or before 27.06.2028.");
  });
  it("cannot be before the date", () => {
    expect(v({ ...rep, seriesEndDate: "2026-12-09" }).seriesEndDate).toBe("Series end date must be on or after the date.");
  });
});

describe("seriesEdit", () => {
  const initial = { ...base, isRepeatable: true, seriesEndDate: "2026-12-31" };
  it("tells an Ends-only change from other changes", () => {
    expect(seriesEdit({ ...initial, seriesEndDate: "2027-06-30" }, initial)).toEqual({ endsChanged: true, otherChanged: false });
    expect(seriesEdit({ ...initial, amount: "1300", seriesEndDate: "2027-06-30" }, initial)).toEqual({ endsChanged: true, otherChanged: true });
    expect(seriesEdit({ ...initial, amount: "1300" }, initial)).toEqual({ endsChanged: false, otherChanged: true });
  });
});
