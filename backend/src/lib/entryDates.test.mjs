import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { pickIncome, planSeriesEnd } from "./entryDates.mjs";
import { docClient } from "./dynamo.mjs";
import { applyExpenseSeriesEnd, applyIncomeSeriesEnd } from "./entrySeries.mjs";

const monthly = (dates, end, extra = {}) =>
  dates.map((date, i) => ({ id: `e${i}`, date, repeatFrequency: "monthly", seriesEndDate: end, amount: 10, ...extra }));

describe("planSeriesEnd", () => {
  test("a later end adds the missing occurrences on the series' own day", () => {
    const items = monthly(["2026-10-15", "2026-11-15", "2026-12-15"], "2026-12-31");
    const plan = planSeriesEnd(items, "2027-03-20");
    assert.deepEqual(plan.addDates, ["2027-01-15", "2027-02-15", "2027-03-15"]);
    assert.deepEqual(plan.remove, []);
    assert.equal(plan.template.date, "2026-12-15");
  });

  test("an earlier end removes the occurrences after it", () => {
    const items = monthly(["2026-10-15", "2026-11-15", "2026-12-15"], "2026-12-31");
    const plan = planSeriesEnd(items, "2026-11-20");
    assert.deepEqual(plan.remove.map(i => i.date), ["2026-12-15"]);
    assert.deepEqual(plan.addDates, []);
    assert.equal(plan.keep.length, 2);
  });

  test("anchors on the first regular occurrence, ignoring a moved exception; deleted occurrences are not recreated", () => {
    const items = [
      ...monthly(["2026-09-05", "2026-11-05"], "2026-11-30"),
      { id: "x", date: "2026-10-09", isException: true, repeatFrequency: "monthly", seriesEndDate: "2026-11-30", amount: 99 },
    ];
    const plan = planSeriesEnd(items, "2027-01-31");
    assert.deepEqual(plan.addDates, ["2026-12-05", "2027-01-05"]);
    assert.equal(plan.template.amount, 10); // copies a regular occurrence, not the exception
  });

  test("weekly and daily series continue after the old end, not after the last remaining record", () => {
    const weekly = [{ date: "2026-12-01", repeatFrequency: "weekly", seriesEndDate: "2026-12-29" }];
    assert.deepEqual(planSeriesEnd(weekly, "2027-01-12").addDates, ["2027-01-05", "2027-01-12"]);
    const daily = [{ date: "2026-12-30", repeatFrequency: "daily", seriesEndDate: "2026-12-31" }];
    assert.deepEqual(planSeriesEnd(daily, "2027-01-02").addDates, ["2027-01-01", "2027-01-02"]);
  });

  test("an empty series plans nothing", () => {
    assert.equal(planSeriesEnd([], "2027-01-01").template, null);
  });
});

test("pickIncome takes the latest income on or before the date", () => {
  const incomes = [{ incomeId: "a", date: "2026-11-01" }, { incomeId: "b", date: "2026-12-01" }];
  assert.equal(pickIncome(incomes, "2026-12-15").incomeId, "b");
  assert.equal(pickIncome(incomes, "2026-11-30").incomeId, "a");
  assert.equal(pickIncome(incomes, "2026-10-01"), null);
});

/** A fake DynamoDB: tables of items, Scan by userId / seriesId, BatchWrite. */
function fakeDb(tables) {
  const keyOf = { Expenses: "expenseId", Incomes: "incomeId" };
  const orig = docClient.send;
  docClient.send = async (cmd) => {
    const name = cmd.constructor.name, inp = cmd.input;
    if (name === "ScanCommand") {
      const v = inp.ExpressionAttributeValues;
      return { Items: tables[inp.TableName].filter(i => i.userId === v[":uid"] && (!v[":sid"] || i.seriesId === v[":sid"])) };
    }
    if (name === "BatchWriteCommand") {
      for (const [t, reqs] of Object.entries(inp.RequestItems)) for (const r of reqs) {
        const k = keyOf[t];
        if (r.PutRequest) { tables[t] = tables[t].filter(i => i[k] !== r.PutRequest.Item[k]); tables[t].push(r.PutRequest.Item); }
        if (r.DeleteRequest) tables[t] = tables[t].filter(i => i[k] !== r.DeleteRequest.Key[k]);
      }
      return { UnprocessedItems: {} };
    }
    throw new Error(`unexpected ${name}`);
  };
  return () => { docClient.send = orig; };
}

describe("applying a new series end", () => {
  test("expenses: added occurrences are Pending, mapped and carry the new end; later ones are removed", async () => {
    const tables = {
      Incomes: [{ incomeId: "i1", userId: "u", date: "2026-12-01", summary: "Salary" }, { incomeId: "i2", userId: "u", date: "2027-01-01", summary: "Salary Jan" }],
      Expenses: [
        { expenseId: "a", seriesId: "s", userId: "u", date: "2026-11-10", status: "Completed", repeatFrequency: "monthly", isRepeatable: true, seriesEndDate: "2026-12-31", summary: "Rent" },
        { expenseId: "b", seriesId: "s", userId: "u", date: "2026-12-10", status: "Completed", repeatFrequency: "monthly", isRepeatable: true, seriesEndDate: "2026-12-31", summary: "Rent" },
        { expenseId: "z", seriesId: "other", userId: "u", date: "2026-12-10", summary: "Other" },
      ],
    };
    const restore = fakeDb(tables);
    try {
      const res = await applyExpenseSeriesEnd("s", "u", "2027-02-10");
      assert.deepEqual(res, { added: 2, removed: 0 });
      const series = tables.Expenses.filter(e => e.seriesId === "s").sort((x, y) => x.date.localeCompare(y.date));
      assert.deepEqual(series.map(e => e.date), ["2026-11-10", "2026-12-10", "2027-01-10", "2027-02-10"]);
      assert.ok(series.every(e => e.seriesEndDate === "2027-02-10"));
      assert.equal(series[2].status, "Pending");
      assert.equal(series[2].mappedIncomeId, "i2");
      assert.equal(series[2].summary, "Rent");
      assert.equal(series[0].status, "Completed");

      const back = await applyExpenseSeriesEnd("s", "u", "2026-11-30");
      assert.deepEqual(back, { added: 0, removed: 3 });
      assert.deepEqual(tables.Expenses.filter(e => e.seriesId === "s").map(e => e.date), ["2026-11-10"]);
      assert.equal(tables.Expenses.find(e => e.expenseId === "z").summary, "Other");
    } finally { restore(); }
  });

  test("incomes: the end moves and expenses are re-mapped to the incomes that now exist", async () => {
    const tables = {
      Incomes: [
        { incomeId: "i1", seriesId: "s", userId: "u", date: "2026-11-01", repeatFrequency: "monthly", isRepeatable: true, seriesEndDate: "2026-12-31", summary: "Salary" },
        { incomeId: "i2", seriesId: "s", userId: "u", date: "2026-12-01", repeatFrequency: "monthly", isRepeatable: true, seriesEndDate: "2026-12-31", summary: "Salary" },
      ],
      Expenses: [{ expenseId: "e", userId: "u", date: "2027-01-20", mappedIncomeId: "i2", mappedIncomeSummary: "Salary", mappedIncomeDate: "2026-12-01" }],
    };
    const restore = fakeDb(tables);
    try {
      const res = await applyIncomeSeriesEnd("s", "u", "2027-01-31", () => "Friday");
      assert.equal(res.added, 1);
      assert.equal(res.remapped, 1);
      const jan = tables.Incomes.find(i => i.date === "2027-01-01");
      assert.equal(tables.Expenses[0].mappedIncomeId, jan.incomeId);
      assert.equal(jan.dayOfWeek, "Friday");

      const res2 = await applyIncomeSeriesEnd("s", "u", "2026-11-15", () => "x");
      assert.equal(res2.removed, 2);
      assert.equal(tables.Expenses[0].mappedIncomeId, "i1");
    } finally { restore(); }
  });
});
