import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderApp } from "../../test/utils";
import { categoriesOf, defaultYear, hasOlder, rangeLabel, showLess, showMore, validateForm, visibleGroups } from "./yearlyLogMath";

vi.setSystemTime(new Date("2026-12-28T10:00:00Z"));
afterAll(() => vi.useRealTimers());

const e = (id: string, year: number, category: string, details = "") => ({ entryId: id, year, category, details });
const ENTRIES = [
  e("a", 2026, "Personal", "Ran a half marathon"),
  e("b", 2026, "Finance", "Savings 1,000 EUR\n- Loans: none"),
  e("c", 2026, "Home"),
  e("d", 2025, "Finance", "Savings 500 EUR"),
  e("f", 2024, "Home", "New fence"),
  e("g", 2023, "Vacations", "Seaside trip"),
  e("h", 2022, "Home", "Roof repair"),
];

let entries: any[] = [];
const createYearlyLog = vi.fn((body: any) => Promise.resolve({ ...body, entryId: "new" }));
const updateYearlyLog = vi.fn((id: string, body: any) => Promise.resolve({ ...body, entryId: id }));
vi.mock("../../api/yearlyLog", () => ({
  listYearlyLog: () => Promise.resolve(entries.map(x => ({ ...x }))),
  createYearlyLog: (b: any) => (createYearlyLog as any)(b),
  updateYearlyLog: (...a: any[]) => (updateYearlyLog as any)(...a),
  deleteYearlyLog: () => Promise.resolve({ deleted: true }),
}));

const { default: YearlyLogScreen } = await import("./YearlyLogScreen");
const shownYears = () => [...document.querySelectorAll("[data-year]")].map(el => el.getAttribute("data-year"));

beforeEach(() => { entries = ENTRIES.map(x => ({ ...x })); createYearlyLog.mockClear(); updateYearlyLog.mockClear(); });

describe("yearlyLogMath", () => {
  it("opens on the newest year with data, else this year", () => {
    expect(defaultYear(ENTRIES)).toBe(2026);
    expect(defaultYear([], new Date("2027-01-02"))).toBe(2027);
  });

  it("shows the latest year plus `back` earlier calendar years that have entries, categories A–Z", () => {
    const groups = visibleGroups(ENTRIES, 2026, 3);
    expect(groups.map(g => g.year)).toEqual([2026, 2025, 2024, 2023]);
    expect(groups[0].entries.map(x => x.category)).toEqual(["Finance", "Home", "Personal"]);
    expect(visibleGroups(ENTRIES, 2026, 0).map(g => g.year)).toEqual([2026]);
    expect(visibleGroups(ENTRIES, 2026, 6).map(g => g.year)).toEqual([2026, 2025, 2024, 2023, 2022]);
    expect(rangeLabel(2025, 2023)).toBe("2025–2023");
  });

  it("steps three years at a time, both ways, until nothing older is left", () => {
    expect(showMore(ENTRIES, 2026, 0)).toBe(3);
    expect(showMore(ENTRIES, 2026, 3)).toBe(6);
    expect(hasOlder(ENTRIES, 2026, 3)).toBe(true);
    expect(hasOlder(ENTRIES, 2026, 6)).toBe(false);
    expect(showLess(ENTRIES, 2026, 6)).toBe(3);
    expect(showLess(ENTRIES, 2026, 3)).toBe(0);
  });

  it("skips blocks of three years without entries, both ways", () => {
    const gap = [e("x", 2026, "Home"), e("y", 2018, "Home")];
    expect(showMore(gap, 2026, 0)).toBe(9);
    expect(visibleGroups(gap, 2026, 9).map(g => g.year)).toEqual([2026, 2018]);
    expect(showLess(gap, 2026, 9)).toBe(0);
  });

  it("narrows every year to one category (any case)", () => {
    const groups = visibleGroups(ENTRIES, 2026, 6, "home");
    expect(groups.map(g => [g.year, g.entries.map(x => x.entryId)])).toEqual([[2026, ["c"]], [2024, ["f"]], [2022, ["h"]]]);
    expect(categoriesOf(ENTRIES)).toEqual(["Finance", "Home", "Personal", "Vacations"]);
  });

  it("validates year, category and one entry per year and category", () => {
    expect(validateForm({ year: "", category: "A", details: "" }, [])).toMatch(/Year/);
    expect(validateForm({ year: "1800", category: "A", details: "" }, [])).toMatch(/Year/);
    expect(validateForm({ year: "2026", category: " ", details: "" }, [])).toMatch(/Category/);
    expect(validateForm({ year: "2026", category: "finance", details: "" }, ENTRIES)).toMatch(/2026 already has a Finance entry/);
    expect(validateForm({ year: "2026", category: "Finance", details: "x" }, ENTRIES, "b")).toBeNull();
  });
});

describe("Yearly Log screen", () => {
  it("shows the latest year; reveals and hides earlier years three at a time", async () => {
    renderApp(<YearlyLogScreen />);
    await screen.findByText("5 years · 7 entries");
    expect(shownYears()).toEqual(["2026"]);
    expect(screen.getByText(/Savings 1,000 EUR/)).toBeInTheDocument();
    expect(screen.getByText("No details yet.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Hide 3 Years/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Show 3 More Years 2025–2023" }));
    expect(shownYears()).toEqual(["2026", "2025", "2024", "2023"]);
    expect(screen.queryByText("Roof repair")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Show 3 More Years 2022–2020" }));
    expect(shownYears()).toEqual(["2026", "2025", "2024", "2023", "2022"]);
    expect(screen.getByText("Roof repair")).toBeInTheDocument();
    // Nothing older: no more Show; Hide All appears beside Hide.
    expect(screen.queryByRole("button", { name: /Show 3 More Years/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Hide 3 Years 2022–2020" }));
    expect(shownYears()).toEqual(["2026", "2025", "2024", "2023"]);
    fireEvent.click(screen.getByRole("button", { name: "Show 3 More Years 2022–2020" }));
    fireEvent.click(screen.getByRole("button", { name: "Hide All Earlier Years" }));
    expect(shownYears()).toEqual(["2026"]);
  });

  it("adds an entry with multi-line details for the year shown", async () => {
    renderApp(<YearlyLogScreen />);
    await screen.findByText("5 years · 7 entries");
    fireEvent.click(screen.getByRole("button", { name: "New entry" }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByLabelText("Year")).toHaveValue("2026");
    fireEvent.change(within(sheet).getByLabelText("Category"), { target: { value: "Vacations" } });
    fireEvent.change(within(sheet).getByLabelText("Details"), { target: { value: "Mountains\nSeaside" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(createYearlyLog).toHaveBeenCalledWith({ year: 2026, category: "Vacations", details: "Mountains\nSeaside" }));
  });

  it("refuses a second entry for the same year and category", async () => {
    renderApp(<YearlyLogScreen />);
    await screen.findByText("5 years · 7 entries");
    fireEvent.click(screen.getByRole("button", { name: "New entry" }));
    const sheet = await screen.findByRole("dialog");
    fireEvent.change(within(sheet).getByLabelText("Category"), { target: { value: "Home" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Add" }));
    expect(await within(sheet).findByText(/2026 already has a Home entry/)).toBeInTheDocument();
    expect(createYearlyLog).not.toHaveBeenCalled();
  });

  it("edits an entry from its card", async () => {
    renderApp(<YearlyLogScreen />);
    await screen.findByText("5 years · 7 entries");
    fireEvent.click(screen.getByText("Ran a half marathon"));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByLabelText("Category")).toHaveValue("Personal");
    fireEvent.change(within(sheet).getByLabelText("Details"), { target: { value: "Ran two half marathons" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(updateYearlyLog).toHaveBeenCalledWith("a", { year: 2026, category: "Personal", details: "Ran two half marathons" }));
  });
});
