import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderApp } from "../../test/utils";
import { categoriesOf, defaultYear, previousLabel, validateForm, visibleGroups } from "./yearlyLogMath";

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

  it("adds the previous three calendar years that have entries, categories A–Z", () => {
    const groups = visibleGroups(ENTRIES, 2026, true);
    expect(groups.map(g => g.year)).toEqual([2026, 2025, 2024, 2023]);
    expect(groups[0].entries.map(x => x.category)).toEqual(["Finance", "Home", "Personal"]);
    expect(visibleGroups(ENTRIES, 2026, false).map(g => g.year)).toEqual([2026]);
    expect(visibleGroups(ENTRIES, 2025, true).map(g => g.year)).toEqual([2025, 2024, 2023, 2022]);
    expect(previousLabel(2026)).toBe("2025–2023");
  });

  it("narrows every year to one category (any case)", () => {
    const groups = visibleGroups(ENTRIES, 2026, true, "home");
    expect(groups.map(g => [g.year, g.entries.map(x => x.entryId)])).toEqual([[2026, ["c"]], [2024, ["f"]]]);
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
  it("shows the latest year; toggles the previous three years", async () => {
    renderApp(<YearlyLogScreen />);
    await screen.findByText("5 years · 7 entries");
    expect(shownYears()).toEqual(["2026"]);
    expect(screen.getByText(/Savings 1,000 EUR/)).toBeInTheDocument();
    expect(screen.getByText("No details yet.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Show Previous 3 Years/ }));
    expect(shownYears()).toEqual(["2026", "2025", "2024", "2023"]);
    expect(screen.queryByText("Roof repair")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Hide Previous 3 Years/ }));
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
