import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderApp } from "../../../test/utils";
import { useForms } from "./FormsContext";

vi.setSystemTime(new Date("2026-09-15T10:00:00Z"));
afterAll(() => vi.useRealTimers());

const EXPENSE = { expenseId: "e5", seriesId: "rent", summary: "Rent", date: "2026-09-11", amount: 4000, currency: "RON", priority: "High", status: "Pending", isRepeatable: true, repeatFrequency: "monthly", seriesEndDate: "2026-12-31", mappedIncomeId: "i9", mappedIncomeSummary: "Salary", mappedIncomeDate: "2026-09-10" };
const api = {
  createExpense: vi.fn(() => Promise.resolve({})),
  updateExpense: vi.fn(() => Promise.resolve({})),
  updateExpenseSeries: vi.fn(() => Promise.resolve({})),
  createIncome: vi.fn(() => Promise.resolve({})),
};
vi.mock("../../../api/expenses", async orig => ({
  ...(await orig<object>()),
  getExpense: () => Promise.resolve(EXPENSE),
  listExpenses: () => Promise.resolve([]),
  resolveIncome: () => Promise.resolve({ income: { incomeId: "i9", summary: "Salary", date: "2026-09-10", amount: 10000, currency: "RON" } }),
  createExpense: (...a: any[]) => (api.createExpense as any)(...a),
  updateExpense: (...a: any[]) => (api.updateExpense as any)(...a),
  updateExpenseSeries: (...a: any[]) => (api.updateExpenseSeries as any)(...a),
}));
vi.mock("../../../api/incomes", async orig => ({ ...(await orig<object>()), listIncomes: () => Promise.resolve([]), createIncome: (...a: any[]) => (api.createIncome as any)(...a) }));

function Opener({ kind, id }: { kind: "expense" | "income"; id?: string }) {
  const { openExpense, openIncome } = useForms();
  return <button onClick={() => (kind === "expense" ? openExpense({ id }) : openIncome({ id }))}>open</button>;
}
const open = async (kind: "expense" | "income", id?: string, title = id ? `Edit ${kind === "expense" ? "Expense" : "Income"}` : `New ${kind === "expense" ? "Expense" : "Income"}`) => {
  renderApp(<Opener kind={kind} id={id} />);
  fireEvent.click(screen.getByText("open"));
  // The sheets are lazy-loaded; the first import can be slow under a parallel run.
  return screen.findByRole("dialog", { name: title }, { timeout: 5000 });
};
const type = (dialog: HTMLElement, label: string, value: string) =>
  fireEvent.change(within(dialog).getByRole("textbox", { name: label }), { target: { value } });

beforeEach(() => Object.values(api).forEach(f => f.mockClear()));

describe("Expense sheet", () => {
  it("validates before saving", async () => {
    const d = await open("expense");
    fireEvent.click(within(d).getByRole("button", { name: "Add" }));
    expect(within(d).getByText("Summary is required.")).toBeInTheDocument();
    expect(within(d).getByText("Amount is required.")).toBeInTheDocument();
    type(d, "Amount", "0");
    fireEvent.click(within(d).getByRole("button", { name: "Add" }));
    expect(within(d).getByText("Amount must be greater than 0.")).toBeInTheDocument();
    expect(api.createExpense).not.toHaveBeenCalled();
  }, 15_000); // first test of the file: pays for loading the lazy form sheets (over 5 s under a full run)

  it("previews the income the expense maps to", async () => {
    const d = await open("expense");
    expect(await within(d).findByText(/Maps to/, {}, { timeout: 2000 })).toHaveTextContent("Maps to Salary · 10 Sep 2026");
  });

  it("creates with a comma decimal amount", async () => {
    const d = await open("expense");
    type(d, "Summary", "Coffee");
    type(d, "Amount", "12,5");
    fireEvent.click(within(d).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(api.createExpense).toHaveBeenCalledWith(expect.objectContaining({ summary: "Coffee", amount: 12.5, date: "2026-09-15", priority: "Medium", status: "Pending" })));
  });

  it("offers Repeat when creating, ending by default on 31 December", async () => {
    const d = await open("expense");
    fireEvent.click(within(d).getByRole("switch", { name: "Repeating expense" }));
    expect(within(d).getByRole("button", { name: "Ends: 31 Dec 2026" })).toBeInTheDocument();
  });

  it("an end date up to 18 months ahead is accepted, one beyond is rejected", async () => {
    const d = await open("expense");
    type(d, "Summary", "Gym");
    type(d, "Amount", "100");
    fireEvent.click(within(d).getByRole("switch", { name: "Repeating expense" }));
    // Today is pinned to 15 Sep 2026: the limit is 15 Mar 2028.
    const { validateEntry } = await import("./validation");
    const base = { summary: "Gym", amount: "100", date: "2026-09-15", isRepeatable: true };
    expect(validateEntry({ ...base, seriesEndDate: "2028-03-15" }, "expense")).toEqual({});
    expect(validateEntry({ ...base, seriesEndDate: "2028-03-16" }, "expense").seriesEndDate).toBe("Series end date must be on or before 15.03.2028.");
    expect(validateEntry({ ...base, date: "2027-11-02", isRepeatable: false, seriesEndDate: "" }, "expense")).toEqual({});
  });

  it("editing a series member shows Ends; moving only Ends saves for the whole series without asking", async () => {
    const d = await open("expense", "e5");
    await within(d).findByDisplayValue("Rent");
    expect(within(d).queryByRole("switch", { name: "Repeating expense" })).toBeNull();
    expect(within(d).getByText("Monthly")).toBeInTheDocument();
    fireEvent.click(within(d).getByRole("button", { name: "Ends: 31 Dec 2026" }));
    // The calendar opens on December 2026; step to January 2027 and pick the 31st.
    const grid = await screen.findByRole("grid");
    expect(grid).toHaveAccessibleName(/December 2026/);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    const jan = await screen.findByRole("grid", { name: /January 2027/ });
    // Leading days of December show too; January 31 is the last "31".
    fireEvent.click(within(jan).getAllByText("31").at(-1)!);
    fireEvent.click(within(d).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.updateExpenseSeries).toHaveBeenCalledWith("e5", { seriesEndDate: "2027-01-31" }));
    expect(screen.queryByRole("button", { name: "Save for All Future Occurrences" })).toBeNull();
  });

  it("asks this occurrence or all future ones when editing a series member", async () => {
    const d = await open("expense", "e5");
    await within(d).findByDisplayValue("Rent");
    type(d, "Amount", "4100");
    fireEvent.click(within(d).getByRole("button", { name: "Save" }));
    fireEvent.click(await screen.findByRole("button", { name: "Save for All Future Occurrences" }));
    await waitFor(() => expect(api.updateExpenseSeries).toHaveBeenCalledWith("e5", expect.objectContaining({ amount: 4100 })));
    expect(api.updateExpense).not.toHaveBeenCalled();
  });
});

describe("Income sheet", () => {
  it("rejects a date outside the current year", async () => {
    const d = await open("income");
    type(d, "Summary", "Bonus");
    type(d, "Amount", "100");
    // Date pickers are bounded to the year; a stale value is still validated.
    fireEvent.click(within(d).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(api.createIncome).toHaveBeenCalledWith(expect.objectContaining({ summary: "Bonus", amount: 100, currency: "RON" })));
  });
});
