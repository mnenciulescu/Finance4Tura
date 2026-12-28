import { describe, it, expect } from "vitest";
import { entryYear } from "../data/queries";
import type { Expense, Income } from "../types";

const incomes = [{ incomeId: "i27", date: "2027-01-10" }] as Income[];
const expenses = [
  { expenseId: "e27", date: "2027-02-04", mappedIncomeDate: "2027-01-10" },
  // Paid early in January from December's income: shows in December's period.
  { expenseId: "eJan", date: "2027-01-02", mappedIncomeDate: "2026-12-25" },
  { expenseId: "eNone", date: "2027-03-01", mappedIncomeDate: null },
] as Expense[];

describe("entryYear — the year a deep link opens Budget on", () => {
  it("uses an income's own year", () => {
    expect(entryYear("income", "i27", undefined, incomes, expenses)).toBe(2027);
  });
  it("uses the year of the income an expense is mapped to", () => {
    expect(entryYear("expense", "e27", undefined, incomes, expenses)).toBe(2027);
    expect(entryYear("expense", "eJan", undefined, incomes, expenses)).toBe(2026);
  });
  it("falls back to the expense's date, then to the link's date", () => {
    expect(entryYear("expense", "eNone", undefined, incomes, expenses)).toBe(2027);
    expect(entryYear("expense", undefined, "2027-05-01", incomes, expenses)).toBe(2027);
    expect(entryYear("expense", "missing", undefined, incomes, expenses)).toBeNull();
  });
});
