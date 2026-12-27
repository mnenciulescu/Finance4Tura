import { randomUUID } from "crypto";
import { BatchWriteCommand, ScanCommand } from "@aws-sdk/lib-dynamodb";
import { docClient } from "./dynamo.mjs";
import { pickIncome, planSeriesEnd } from "./entryDates.mjs";

/**
 * Moving the last occurrence of an income / expense series (DynamoDB side of
 * `planSeriesEnd`), and re-mapping a user's expenses after incomes change.
 */

const BATCH_SIZE = 25;

/** Every item matching the filter, across pages. */
export async function scanAll(TableName, FilterExpression, ExpressionAttributeValues, ExpressionAttributeNames) {
  const out = [];
  let ExclusiveStartKey;
  do {
    const res = await docClient.send(new ScanCommand({ TableName, FilterExpression, ExpressionAttributeValues, ExpressionAttributeNames, ExclusiveStartKey }));
    out.push(...(res.Items ?? []));
    ExclusiveStartKey = res.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return out;
}

/** Puts and deletes in batches of 25, retrying what DynamoDB leaves unprocessed. */
export async function batchWrite(TableName, { put = [], del = [] }) {
  const requests = [
    ...put.map(Item => ({ PutRequest: { Item } })),
    ...del.map(Key => ({ DeleteRequest: { Key } })),
  ];
  for (let i = 0; i < requests.length; i += BATCH_SIZE) {
    let pending = requests.slice(i, i + BATCH_SIZE);
    for (let attempt = 0; pending.length; attempt++) {
      if (attempt > 6) throw new Error("DynamoDB kept requests unprocessed");
      if (attempt) await new Promise(r => setTimeout(r, 50 * 2 ** attempt));
      const res = await docClient.send(new BatchWriteCommand({ RequestItems: { [TableName]: pending } }));
      pending = res.UnprocessedItems?.[TableName] ?? [];
    }
  }
}

const seriesItems = (table, seriesId, userId) =>
  scanAll(table, "seriesId = :sid AND userId = :uid", { ":sid": seriesId, ":uid": userId });

const userItems = (table, userId) => scanAll(table, "userId = :uid", { ":uid": userId });

const mapping = inc => ({
  mappedIncomeId: inc?.incomeId ?? null,
  mappedIncomeSummary: inc?.summary ?? null,
  mappedIncomeDate: inc?.date ?? null,
});

/** Moves an expense series' end to `newEnd`: removes later occurrences, adds missing ones (Pending, mapped). */
export async function applyExpenseSeriesEnd(seriesId, userId, newEnd) {
  const items = await seriesItems("Expenses", seriesId, userId);
  const plan = planSeriesEnd(items, newEnd);
  if (!plan.template) return { added: 0, removed: 0 };
  const incomes = plan.addDates.length ? await userItems("Incomes", userId) : [];
  const { isException: _x, ...template } = plan.template;
  const added = plan.addDates.map(date => ({
    ...template,
    expenseId: randomUUID(),
    date,
    status: "Pending",
    seriesEndDate: newEnd,
    ...mapping(pickIncome(incomes, date)),
  }));
  const kept = plan.keep.filter(i => i.seriesEndDate !== newEnd).map(i => ({ ...i, seriesEndDate: newEnd }));
  await batchWrite("Expenses", { put: [...kept, ...added], del: plan.remove.map(i => ({ expenseId: i.expenseId })) });
  return { added: added.length, removed: plan.remove.length };
}

/**
 * Moves an income series' end to `newEnd`, then re-maps the user's expenses,
 * since incomes appeared or disappeared.
 */
export async function applyIncomeSeriesEnd(seriesId, userId, newEnd, dayOfWeek) {
  const items = await seriesItems("Incomes", seriesId, userId);
  const plan = planSeriesEnd(items, newEnd);
  if (!plan.template) return { added: 0, removed: 0, remapped: 0 };
  const { isException: _x, ...template } = plan.template;
  const added = plan.addDates.map(date => ({ ...template, incomeId: randomUUID(), date, dayOfWeek: dayOfWeek(date), seriesEndDate: newEnd }));
  const kept = plan.keep.filter(i => i.seriesEndDate !== newEnd).map(i => ({ ...i, seriesEndDate: newEnd }));
  await batchWrite("Incomes", { put: [...kept, ...added], del: plan.remove.map(i => ({ incomeId: i.incomeId })) });
  const remapped = added.length || plan.remove.length ? await remapUserExpenses(userId) : 0;
  return { added: added.length, removed: plan.remove.length, remapped };
}

/** Re-resolves every expense of the user to the latest income on or before its date; writes only changes. */
export async function remapUserExpenses(userId) {
  const [incomes, expenses] = await Promise.all([userItems("Incomes", userId), userItems("Expenses", userId)]);
  const changed = [];
  for (const e of expenses) {
    const m = mapping(pickIncome(incomes, e.date));
    if (m.mappedIncomeId !== (e.mappedIncomeId ?? null) || m.mappedIncomeSummary !== (e.mappedIncomeSummary ?? null) || m.mappedIncomeDate !== (e.mappedIncomeDate ?? null)) {
      changed.push({ ...e, ...m });
    }
  }
  await batchWrite("Expenses", { put: changed });
  return changed.length;
}
