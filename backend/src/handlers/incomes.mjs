import { randomUUID } from "crypto";
import {
  GetCommand,
  PutCommand,
  DeleteCommand,
  ScanCommand,
  BatchWriteCommand,
} from "@aws-sdk/lib-dynamodb";
import { docClient } from "../lib/dynamo.mjs";
import { expandDates } from "../lib/expandDates.mjs";
import { checkEntryDates } from "../lib/entryDates.mjs";
import { applyIncomeSeriesEnd, batchWrite, scanAll } from "../lib/entrySeries.mjs";

const TABLE      = "Incomes";
const BATCH_SIZE = 25; // DynamoDB BatchWrite limit

const DOW = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];

/** Returns the full day-of-week name for a YYYY-MM-DD string, using UTC so the
 *  result always matches the date string regardless of server timezone. */
function dayOfWeek(dateStr) {
  const [y, m, d] = dateStr.split("-");
  return DOW[new Date(Date.UTC(+y, +m - 1, +d)).getUTCDay()];
}

const CORS = { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" };

const ok = (body, statusCode = 200) => ({
  statusCode,
  headers: CORS,
  body: JSON.stringify(body),
});

const err = (statusCode, message) => ({
  statusCode,
  headers: CORS,
  body: JSON.stringify({ message }),
});

// ─── POST /incomes ──────────────────────────────────────────────────────────
async function createIncome(body, userId) {
  const { summary, date, amount, currency = "RON", isRepeatable = false, repeatFrequency, seriesEndDate } = body;

  if (!summary || !date || amount == null) {
    return err(400, "summary, date, and amount are required");
  }
  if (Number(amount) <= 0) {
    return err(400, "amount must be greater than 0");
  }

  const dateError = checkEntryDates({ date, seriesEndDate: isRepeatable ? seriesEndDate : undefined });
  if (dateError) return err(400, dateError);

  if (!isRepeatable) {
    const incomeId = randomUUID();
    const item = { incomeId, seriesId: incomeId, summary, date, amount, currency, isRepeatable: false, userId, dayOfWeek: dayOfWeek(date) };
    await docClient.send(new PutCommand({ TableName: TABLE, Item: item }));
    return ok({ incomeId, seriesId: incomeId, count: 1 }, 201);
  }

  if (!repeatFrequency || !seriesEndDate) {
    return err(400, "repeatFrequency and seriesEndDate are required for repeatable incomes");
  }

  const dates = expandDates(date, seriesEndDate, repeatFrequency);
  if (dates.length === 0) return err(400, "seriesEndDate must be >= date");

  const seriesId = randomUUID();
  const items = dates.map((d) => ({
    incomeId: randomUUID(),
    seriesId,
    summary,
    date: d,
    amount,
    currency,
    isRepeatable: true,
    repeatFrequency,
    seriesEndDate,
    userId,
    dayOfWeek: dayOfWeek(d),
  }));

  await batchWrite(TABLE, { put: items });
  return ok({ seriesId, count: items.length }, 201);
}

// ─── GET /incomes ────────────────────────────────────────────────────────────
async function listIncomes(queryParams, userId) {
  const { from, to } = queryParams || {};
  const expressions = ["userId = :uid"];
  const names = {};
  const values = { ":uid": userId };

  if (from || to) {
    names["#date"] = "date";
    if (from) { expressions.push("#date >= :from"); values[":from"] = from; }
    if (to)   { expressions.push("#date <= :to");   values[":to"]   = to;   }
  }

  const params = {
    TableName: TABLE,
    FilterExpression: expressions.join(" AND "),
    ExpressionAttributeValues: values,
    ...(Object.keys(names).length ? { ExpressionAttributeNames: names } : {}),
  };

  const { Items = [] } = await docClient.send(new ScanCommand(params));
  Items.sort((a, b) => a.date.localeCompare(b.date));
  return ok(Items);
}

// ─── GET /incomes/{incomeId} ─────────────────────────────────────────────────
async function getIncome(incomeId, userId) {
  const { Item } = await docClient.send(new GetCommand({ TableName: TABLE, Key: { incomeId } }));
  if (!Item || Item.userId !== userId) return err(404, "Income not found");
  return ok(Item);
}

// ─── PUT /incomes/{incomeId} ─────────────────────────────────────────────────
async function updateIncome(incomeId, body, userId) {
  const { Item: existing } = await docClient.send(new GetCommand({ TableName: TABLE, Key: { incomeId } }));
  if (!existing || existing.userId !== userId) return err(404, "Income not found");

  // The series' end (last occurrence) is a series-wide change, applied below.
  const { seriesEndDate, repeatFrequency: _f, isRepeatable: _r, seriesId: _s, ...fields } = body;
  const endChange = existing.isRepeatable && seriesEndDate && seriesEndDate !== existing.seriesEndDate ? seriesEndDate : null;
  const dateError = checkEntryDates({ date: body.date, seriesEndDate: endChange ?? undefined }, existing);
  if (dateError) return err(400, dateError);

  const isPartOfSeries = existing.seriesId !== existing.incomeId;
  const mergedDate = body.date ?? existing.date;
  const updated = {
    ...existing,
    ...fields,
    incomeId,
    userId,
    dayOfWeek: dayOfWeek(mergedDate),
    ...(isPartOfSeries ? { isException: true } : {}),
  };

  await docClient.send(new PutCommand({ TableName: TABLE, Item: updated }));
  if (endChange) {
    const series = await applyIncomeSeriesEnd(existing.seriesId, userId, endChange, dayOfWeek);
    return ok({ ...updated, seriesEndDate: endChange, series });
  }
  return ok(updated);
}

// ─── PUT /incomes/{incomeId}/series ──────────────────────────────────────────
async function updateIncomeSeries(incomeId, body, userId) {
  const { Item: existing } = await docClient.send(new GetCommand({ TableName: TABLE, Key: { incomeId } }));
  if (!existing || existing.userId !== userId) return err(404, "Income not found");

  const { seriesId, date } = existing;
  const { summary, amount, currency, seriesEndDate } = body;
  const endChange = existing.isRepeatable && seriesEndDate && seriesEndDate !== existing.seriesEndDate ? seriesEndDate : null;
  const dateError = checkEntryDates({ seriesEndDate: endChange ?? undefined }, existing);
  if (dateError) return err(400, dateError);

  const Items = await scanAll(TABLE, "seriesId = :sid AND #date >= :date AND userId = :uid",
    { ":sid": seriesId, ":date": date, ":uid": userId }, { "#date": "date" });

  const updates = Items.map((item) => ({
    ...item,
    ...(summary  !== undefined ? { summary  } : {}),
    ...(amount   !== undefined ? { amount   } : {}),
    ...(currency !== undefined ? { currency } : {}),
    dayOfWeek: dayOfWeek(item.date),
  }));

  await batchWrite(TABLE, { put: updates });

  const series = endChange ? await applyIncomeSeriesEnd(seriesId, userId, endChange, dayOfWeek) : undefined;
  return ok({ updated: updates.length, ...(series ? { series } : {}) });
}

// ─── DELETE /incomes/{incomeId} ───────────────────────────────────────────────
async function deleteIncome(incomeId, queryParams, userId) {
  const deleteSeries = (queryParams?.deleteSeries === "true");

  if (!deleteSeries) {
    const { Item: existing } = await docClient.send(new GetCommand({ TableName: TABLE, Key: { incomeId } }));
    if (!existing || existing.userId !== userId) return err(404, "Income not found");
    await docClient.send(new DeleteCommand({ TableName: TABLE, Key: { incomeId } }));
    return ok({ deleted: 1 });
  }

  const { Item: existing } = await docClient.send(new GetCommand({ TableName: TABLE, Key: { incomeId } }));
  if (!existing || existing.userId !== userId) return err(404, "Income not found");

  const { Items = [] } = await docClient.send(new ScanCommand({
    TableName: TABLE,
    FilterExpression: "seriesId = :sid AND userId = :uid",
    ExpressionAttributeValues: { ":sid": existing.seriesId, ":uid": userId },
  }));

  for (let i = 0; i < Items.length; i += BATCH_SIZE) {
    const chunk = Items.slice(i, i + BATCH_SIZE).map(({ incomeId: id }) => ({
      DeleteRequest: { Key: { incomeId: id } },
    }));
    await docClient.send(new BatchWriteCommand({ RequestItems: { [TABLE]: chunk } }));
  }

  return ok({ deleted: Items.length });
}

// ─── Router ───────────────────────────────────────────────────────────────────
export const handler = async (event) => {
  try {
    const { resource, httpMethod, pathParameters, queryStringParameters, body: rawBody } = event;
    const body     = rawBody ? JSON.parse(rawBody) : {};
    const incomeId = pathParameters?.incomeId;
    const userId   = event.requestContext?.authorizer?.claims?.sub;
    if (!userId) return err(401, "Unauthorized");

    if (resource === "/incomes" && httpMethod === "POST") return await createIncome(body, userId);
    if (resource === "/incomes" && httpMethod === "GET")  return await listIncomes(queryStringParameters, userId);
    if (resource === "/incomes/{incomeId}" && httpMethod === "GET")    return await getIncome(incomeId, userId);
    if (resource === "/incomes/{incomeId}" && httpMethod === "PUT")    return await updateIncome(incomeId, body, userId);
    if (resource === "/incomes/{incomeId}" && httpMethod === "DELETE") return await deleteIncome(incomeId, queryStringParameters, userId);
    if (resource === "/incomes/{incomeId}/series" && httpMethod === "PUT") return await updateIncomeSeries(incomeId, body, userId);

    return err(404, "Route not found");
  } catch (e) {
    console.error(e);
    return err(500, e.message || "Internal server error");
  }
};
