import { randomUUID } from "crypto";
import { GetCommand, PutCommand, DeleteCommand, ScanCommand } from "@aws-sdk/lib-dynamodb";
import { docClient } from "../lib/dynamo.mjs";

// Yearly Log: one entry per user, year and category; `details` is free text.

const TABLE = process.env.YEARLY_LOG_TABLE || "YearlyLog";

export const MIN_YEAR = 1900;
export const MAX_YEAR = 2100;
export const MAX_CATEGORY = 60;
export const MAX_DETAILS = 20000;

const CORS = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": "*",
  "Cache-Control": "no-store",
};

const ok  = (body, statusCode = 200) => ({ statusCode, headers: CORS, body: JSON.stringify(body) });
const err = (statusCode, message)    => ({ statusCode, headers: CORS, body: JSON.stringify({ message }) });

function userId(event) {
  return event.requestContext?.authorizer?.claims?.sub;
}

/** Same category regardless of case and spacing. */
export const categoryKey = (c) => String(c ?? "").trim().replace(/\s+/g, " ").toLowerCase();

/** Validates a request body; returns `{ error }` or `{ value: { year, category, details } }`. */
export function validateEntry(body) {
  const year = Number(body?.year);
  if (!Number.isInteger(year) || year < MIN_YEAR || year > MAX_YEAR) {
    return { error: `year must be a whole number from ${MIN_YEAR} to ${MAX_YEAR}` };
  }
  const category = String(body?.category ?? "").trim().replace(/\s+/g, " ");
  if (!category) return { error: "category is required" };
  if (category.length > MAX_CATEGORY) return { error: `category is at most ${MAX_CATEGORY} characters` };
  if (body?.details != null && typeof body.details !== "string") return { error: "details must be text" };
  const details = (body?.details ?? "").replace(/\r\n/g, "\n").replace(/\s+$/, "");
  if (details.length > MAX_DETAILS) return { error: `details is at most ${MAX_DETAILS} characters` };
  return { value: { year, category, details } };
}

/** Newest year first, then category A–Z. */
export function sortEntries(items) {
  return [...items].sort((a, b) => (b.year - a.year) || a.category.localeCompare(b.category));
}

async function listOwn(uid) {
  const items = [];
  let ExclusiveStartKey;
  do {
    const r = await docClient.send(new ScanCommand({
      TableName: TABLE,
      FilterExpression: "userId = :uid",
      ExpressionAttributeValues: { ":uid": uid },
      ExclusiveStartKey,
    }));
    items.push(...(r.Items ?? []));
    ExclusiveStartKey = r.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return items;
}

/** Another entry of the user for the same year and category. */
const duplicateOf = (items, { year, category }, exceptId) =>
  items.find(i => i.entryId !== exceptId && i.year === year && categoryKey(i.category) === categoryKey(category));

const duplicateMessage = ({ year, category }) => `${year} already has a ${category} entry. Edit that one instead.`;

async function createEntry(body, uid) {
  const { error, value } = validateEntry(body);
  if (error) return err(400, error);
  if (duplicateOf(await listOwn(uid), value)) return err(409, duplicateMessage(value));
  const now = new Date().toISOString();
  const item = { entryId: randomUUID(), userId: uid, ...value, createdAt: now, updatedAt: now };
  await docClient.send(new PutCommand({ TableName: TABLE, Item: item }));
  return ok(item, 201);
}

async function updateEntry(entryId, body, uid) {
  const existing = await docClient.send(new GetCommand({ TableName: TABLE, Key: { entryId } }));
  if (!existing.Item || existing.Item.userId !== uid) return err(404, "Not found");
  const { error, value } = validateEntry(body);
  if (error) return err(400, error);
  if (duplicateOf(await listOwn(uid), value, entryId)) return err(409, duplicateMessage(value));
  const item = { ...existing.Item, ...value, updatedAt: new Date().toISOString() };
  await docClient.send(new PutCommand({ TableName: TABLE, Item: item }));
  return ok(item);
}

async function deleteEntry(entryId, uid) {
  const existing = await docClient.send(new GetCommand({ TableName: TABLE, Key: { entryId } }));
  if (!existing.Item || existing.Item.userId !== uid) return err(404, "Not found");
  await docClient.send(new DeleteCommand({ TableName: TABLE, Key: { entryId } }));
  return ok({ deleted: true });
}

export async function handler(event) {
  try {
    const uid = userId(event);
    if (!uid) return err(401, "Unauthorized");
    const method  = event.httpMethod;
    const entryId = event.pathParameters?.entryId;

    if (method === "GET"    && !entryId) return ok(sortEntries(await listOwn(uid)));
    if (method === "POST"   && !entryId) return await createEntry(JSON.parse(event.body || "{}"), uid);
    if (method === "PUT"    &&  entryId) return await updateEntry(entryId, JSON.parse(event.body || "{}"), uid);
    if (method === "DELETE" &&  entryId) return await deleteEntry(entryId, uid);

    return err(404, "Not found");
  } catch (e) {
    console.error(e);
    return err(500, e.message);
  }
}
