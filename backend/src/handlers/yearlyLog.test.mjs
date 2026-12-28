import { test, describe, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { docClient } from "../lib/dynamo.mjs";
import { handler, validateEntry, sortEntries, categoryKey, MAX_DETAILS } from "./yearlyLog.mjs";

/** An in-memory YearlyLog table behind docClient.send. */
let rows;
beforeEach(() => {
  rows = new Map();
  docClient.send = async (cmd) => {
    const name = cmd.constructor.name;
    const input = cmd.input;
    if (name === "ScanCommand") {
      const uid = input.ExpressionAttributeValues[":uid"];
      return { Items: [...rows.values()].filter(r => r.userId === uid) };
    }
    if (name === "GetCommand") return { Item: rows.get(input.Key.entryId) };
    if (name === "PutCommand") { rows.set(input.Item.entryId, input.Item); return {}; }
    if (name === "DeleteCommand") { rows.delete(input.Key.entryId); return {}; }
    throw new Error(`unexpected ${name}`);
  };
});

const call = (method, { id, body, uid = "u1" } = {}) => handler({
  httpMethod: method,
  pathParameters: id ? { entryId: id } : null,
  body: body ? JSON.stringify(body) : null,
  requestContext: uid ? { authorizer: { claims: { sub: uid } } } : {},
}).then(r => ({ status: r.statusCode, body: JSON.parse(r.body), headers: r.headers }));

describe("validateEntry", () => {
  test("accepts year, category and multi-line details; trims the category and trailing space", () => {
    const { value } = validateEntry({ year: "2025", category: "  Home   Office ", details: "line 1\r\nline 2\n\n" });
    assert.deepEqual(value, { year: 2025, category: "Home Office", details: "line 1\nline 2" });
  });

  test("empty details are allowed", () => {
    assert.equal(validateEntry({ year: 2026, category: "Home" }).value.details, "");
  });

  test("rejects a bad year, a missing category and over-long details", () => {
    assert.match(validateEntry({ year: 2025.5, category: "A" }).error, /year/);
    assert.match(validateEntry({ year: 1800, category: "A" }).error, /year/);
    assert.match(validateEntry({ category: "A" }).error, /year/);
    assert.match(validateEntry({ year: 2025, category: "  " }).error, /category/);
    assert.match(validateEntry({ year: 2025, category: "A", details: 5 }).error, /details/);
    assert.match(validateEntry({ year: 2025, category: "A", details: "x".repeat(MAX_DETAILS + 1) }).error, /details/);
  });

  test("categoryKey ignores case and spacing", () => {
    assert.equal(categoryKey(" Business  Trips"), categoryKey("business trips"));
  });

  test("sortEntries: newest year first, then category A–Z", () => {
    const sorted = sortEntries([
      { year: 2024, category: "Home" }, { year: 2026, category: "Vacations" }, { year: 2026, category: "Finance" },
    ]);
    assert.deepEqual(sorted.map(e => `${e.year} ${e.category}`), ["2026 Finance", "2026 Vacations", "2024 Home"]);
  });
});

describe("handler", () => {
  test("401 without a user; no-store on every response", async () => {
    const r = await call("GET", { uid: null });
    assert.equal(r.status, 401);
    assert.equal(r.headers["Cache-Control"], "no-store");
  });

  test("create, list (own entries only, sorted), update, delete", async () => {
    const a = await call("POST", { body: { year: 2025, category: "Finance", details: "x" } });
    assert.equal(a.status, 201);
    await call("POST", { body: { year: 2026, category: "Home", details: "" } });
    await call("POST", { uid: "other", body: { year: 2026, category: "Home" } });

    const list = await call("GET");
    assert.deepEqual(list.body.map(e => `${e.year} ${e.category}`), ["2026 Home", "2025 Finance"]);

    const u = await call("PUT", { id: a.body.entryId, body: { year: 2025, category: "Finance", details: "a\nb" } });
    assert.equal(u.status, 200);
    assert.equal(u.body.details, "a\nb");
    assert.equal(u.body.createdAt, a.body.createdAt);

    assert.equal((await call("DELETE", { id: a.body.entryId })).status, 200);
    assert.equal((await call("GET")).body.length, 1);
  });

  test("409 for a second entry with the same year and category (any case); editing itself is fine", async () => {
    const a = await call("POST", { body: { year: 2025, category: "Finance" } });
    const dup = await call("POST", { body: { year: 2025, category: "finance " } });
    assert.equal(dup.status, 409);
    assert.match(dup.body.message, /2025 already has a finance entry/);
    assert.equal((await call("PUT", { id: a.body.entryId, body: { year: 2025, category: "Finance", details: "y" } })).status, 200);

    const b = await call("POST", { body: { year: 2024, category: "Finance" } });
    assert.equal((await call("PUT", { id: b.body.entryId, body: { year: 2025, category: "Finance" } })).status, 409);
  });

  test("another user's entry is not found; a bad body is 400", async () => {
    const a = await call("POST", { body: { year: 2025, category: "Home" } });
    assert.equal((await call("PUT", { uid: "other", id: a.body.entryId, body: { year: 2025, category: "Home" } })).status, 404);
    assert.equal((await call("DELETE", { uid: "other", id: a.body.entryId })).status, 404);
    assert.equal((await call("POST", { body: { year: "soon", category: "Home" } })).status, 400);
  });
});
