import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { marshall } from "@aws-sdk/util-dynamodb";

process.env.GDRIVE_BACKUP_FOLDER_ID = "root-folder";
const { TABLES, toCsv, isCallerAdmin, handler, dynamo, ssm } = await import("./adminBackup.mjs");

const template = readFileSync(new URL("../../template.yaml", import.meta.url), "utf8");

/** Table names declared as AWS::DynamoDB::Table resources. */
function stackTables() {
  const names = [];
  const re = /Type: AWS::DynamoDB::Table\s+Properties:\s+TableName: (\S+)/g;
  for (let m; (m = re.exec(template)); ) names.push(m[1]);
  return names;
}

/** Tables the backup function may scan (its IAM policy). */
function backupScanResources() {
  const start = template.indexOf("AdminBackupFunction:");
  const block = template.slice(start, template.indexOf("Events:", start));
  return [...block.matchAll(/:table\/([A-Za-z0-9_]+)"/g)].map(m => m[1]);
}

const adminEvent = (method, path, body) => ({
  httpMethod: method,
  path,
  body: body ? JSON.stringify(body) : null,
  requestContext: { authorizer: { claims: { sub: "u1", "cognito:groups": "admin" } } },
});
const parse = res => ({ status: res.statusCode, body: JSON.parse(res.body) });

describe("backup covers every table", () => {
  test("TABLES is exactly the stack's DynamoDB tables", () => {
    const declared = stackTables();
    assert.ok(declared.length >= 13, `found ${declared.length} tables in template.yaml`);
    assert.deepEqual([...TABLES].sort(), [...declared].sort());
  });

  test("the function's IAM policy allows scanning every backed-up table", () => {
    assert.deepEqual([...backupScanResources()].sort(), [...TABLES].sort());
  });

  test("no table is listed twice", () => {
    assert.equal(new Set(TABLES).size, TABLES.length);
  });
});

describe("toCsv", () => {
  test("empty table → empty file", () => assert.equal(toCsv([]), ""));

  test("columns are the union of all keys, sorted; missing and null cells are blank", () => {
    const csv = toCsv([{ b: 1, a: "x" }, { c: true, a: null }]);
    assert.equal(csv, "a,b,c\nx,1,\n,,true");
  });

  test("quotes commas, quotes and line breaks; objects and arrays as JSON", () => {
    const csv = toCsv([{ id: "1", text: 'say "hi", ok\r\nnext', list: [{ index: 1, value: "" }], obj: { x: 1 } }]);
    const [header, row] = [csv.slice(0, csv.indexOf("\n")), csv.slice(csv.indexOf("\n") + 1)];
    assert.equal(header, "id,list,obj,text");
    assert.equal(row, '1,"[{""index"":1,""value"":""""}]","{""x"":1}","say ""hi"", ok\r\nnext"');
  });

  test("numbers and booleans keep their text form (0 and false are not blank)", () => {
    assert.equal(toCsv([{ a: 0, b: false, c: 12.5 }]), "a,b,c\n0,false,12.5");
  });
});

describe("isCallerAdmin", () => {
  const ev = (claims) => ({ requestContext: { authorizer: { claims } } });
  test("admin group in every encoding", () => {
    assert.equal(isCallerAdmin(ev({ sub: "u", "cognito:groups": "admin" })), true);
    assert.equal(isCallerAdmin(ev({ sub: "u", "cognito:groups": '["admin","x"]' })), true);
    assert.equal(isCallerAdmin(ev({ sub: "u", "cognito:groups": "x, admin" })), true);
  });
  test("denies without the group or without a user", () => {
    assert.equal(isCallerAdmin(ev({ sub: "u", "cognito:groups": "users" })), false);
    assert.equal(isCallerAdmin(ev({ sub: "u" })), false);
    assert.equal(isCallerAdmin(ev({ "cognito:groups": "admin" })), false);
    assert.equal(isCallerAdmin({}), false);
  });
});

describe("handler (DynamoDB, SSM and Google Drive stubbed)", () => {
  let realDynamo, realSsm, realFetch, uploads, folders, scans;

  beforeEach(() => {
    realDynamo = dynamo.send; realSsm = ssm.send; realFetch = globalThis.fetch;
    uploads = []; folders = []; scans = [];
    // Two pages per table: proves pagination is followed.
    dynamo.send = async (cmd) => {
      const { TableName, Select, ExclusiveStartKey } = cmd.input;
      scans.push(TableName);
      if (TableName === "Broken") throw new Error("boom");
      const page = ExclusiveStartKey ? 2 : 1;
      if (Select === "COUNT") return { Count: page === 1 ? 3 : 2, LastEvaluatedKey: page === 1 ? { k: { S: "p" } } : undefined };
      const items = page === 1 ? [{ id: "a", amount: 1 }, { id: "b", note: "x,y" }] : [{ id: "c", nested: { v: 1 } }];
      return { Items: items.map(i => marshall(i)), LastEvaluatedKey: page === 1 ? { id: { S: "b" } } : undefined };
    };
    ssm.send = async () => ({ Parameter: { Value: JSON.stringify({ client_id: "c", client_secret: "s", refresh_token: "r" }) } });
    globalThis.fetch = async (url, opts = {}) => {
      const json = (body, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body, text: async () => JSON.stringify(body) });
      if (url.startsWith("https://oauth2.googleapis.com/token")) return json({ access_token: "t" });
      if (url.includes("/drive/v3/files?q=")) {
        const name = decodeURIComponent(url).match(/name='([^']+)'/)[1];
        return json({ files: folders.includes(name) ? [{ id: "x" }] : [] });
      }
      if (url.includes("/upload/drive/v3/files/")) {
        uploads.at(-1).content = opts.body;
        return json({});
      }
      if (url.includes("/drive/v3/files?supportsAllDrives")) {
        const meta = JSON.parse(opts.body);
        if (meta.mimeType === "application/vnd.google-apps.folder") return json({ id: "folder-1", name: meta.name });
        uploads.push({ name: meta.name, parents: meta.parents });
        return json({ id: `file-${uploads.length}` });
      }
      throw new Error(`unexpected fetch ${url}`);
    };
  });

  afterEach(() => { dynamo.send = realDynamo; ssm.send = realSsm; globalThis.fetch = realFetch; });

  test("non-admins get 403 on every route", async () => {
    for (const [m, p] of [["GET", "/admin/backup/preview"], ["POST", "/admin/backup/prepare"], ["POST", "/admin/backup/run-table"]]) {
      const ev = adminEvent(m, p, {});
      ev.requestContext.authorizer.claims["cognito:groups"] = "users";
      assert.equal((await handler(ev)).statusCode, 403);
    }
    assert.equal(scans.length, 0);
  });

  test("preview counts every table across pages", async () => {
    const { status, body } = parse(await handler(adminEvent("GET", "/admin/backup/preview")));
    assert.equal(status, 200);
    assert.match(body.folderName, /^\d{4}-\d{2}-\d{2}$/);
    assert.deepEqual(body.tables.map(t => t.name), TABLES);
    assert.ok(body.tables.every(t => t.count === 5));
  });

  test("prepare creates a dated folder, picking a free name when one exists", async () => {
    const today = new Date().toISOString().slice(0, 10);
    folders.push(today);
    const { status, body } = parse(await handler(adminEvent("POST", "/admin/backup/prepare")));
    assert.equal(status, 200);
    assert.equal(body.folderName, `${today}_1`);
    assert.equal(body.folderId, "folder-1");
    assert.equal(body.folderUrl, "https://drive.google.com/drive/folders/folder-1");
  });

  test("run-table exports every row of the table to <table>.csv in the folder", async () => {
    const { status, body } = parse(await handler(adminEvent("POST", "/admin/backup/run-table", { tableName: "Expenses", folderId: "folder-1" })));
    assert.equal(status, 200);
    assert.deepEqual(body, { table: "Expenses", rows: 3, ok: true });
    assert.equal(uploads.length, 1);
    assert.equal(uploads[0].name, "Expenses.csv");
    assert.deepEqual(uploads[0].parents, ["folder-1"]);
    assert.equal(uploads[0].content, 'amount,id,nested,note\n1,a,,\n,b,,"x,y"\n,c,"{""v"":1}",');
  });

  test("a full backup run exports all tables", async () => {
    for (const tableName of TABLES) {
      const { body } = parse(await handler(adminEvent("POST", "/admin/backup/run-table", { tableName, folderId: "folder-1" })));
      assert.equal(body.ok, true, tableName);
    }
    assert.deepEqual(uploads.map(u => u.name), TABLES.map(t => `${t}.csv`));
  });

  test("run-table rejects missing fields and tables outside the stack", async () => {
    assert.equal((await handler(adminEvent("POST", "/admin/backup/run-table", { tableName: "Expenses" }))).statusCode, 400);
    const res = parse(await handler(adminEvent("POST", "/admin/backup/run-table", { tableName: "TYG_Kids", folderId: "f" })));
    assert.equal(res.status, 400);
    assert.match(res.body.message, /Unknown table/);
    assert.equal(uploads.length, 0);
  });

  test("an upload failure is reported for that table, not thrown", async () => {
    const base = globalThis.fetch;
    globalThis.fetch = async (url, opts) => (url.includes("/upload/") ? { ok: false, status: 503, text: async () => "unavailable" } : base(url, opts));
    const { status, body } = parse(await handler(adminEvent("POST", "/admin/backup/run-table", { tableName: "Incomes", folderId: "folder-1" })));
    assert.equal(status, 200);
    assert.equal(body.ok, false);
    assert.equal(body.rows, 3);
    assert.match(body.error, /503/);
  });

  test("an expired Google refresh token is reported as a 500 with a clear message (not an unhandled error)", async () => {
    const base = globalThis.fetch;
    globalThis.fetch = async (url, opts) => (url.startsWith("https://oauth2")
      ? { ok: false, status: 400, text: async () => '{"error":"invalid_grant","error_description":"Bad Request"}' }
      : base(url, opts));
    const { status, body } = parse(await handler(adminEvent("POST", "/admin/backup/prepare")));
    assert.equal(status, 500);
    assert.match(body.message, /Google Drive access has expired or was revoked/);
  });

  test("unknown route → 404", async () => {
    assert.equal((await handler(adminEvent("GET", "/admin/backup/other"))).statusCode, 404);
  });
});
