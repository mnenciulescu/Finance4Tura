/**
 * year-end-rollover.mjs
 * Rolls one user's incomes and expenses into next year
 * (rules: Documentation/Year_End_Rollover_Prompt.md).
 *
 *  - Repeating series whose last occurrence is in December of this year are
 *    extended to 31 December of next year: same frequency, continuing from the
 *    last occurrence (a monthly series keeps that day; a day a month does not
 *    have becomes its last day). Values: the latest occurrence not edited on
 *    its own; if every occurrence was edited, December's. Expenses Pending.
 *    Every occurrence of the series gets seriesEndDate = 31 Dec next year.
 *  - Special one-time expenses are copied to the same day next year
 *    (29 Feb → 28 Feb), Pending.
 *  - Other one-time entries are not copied. One-time entries that look monthly
 *    (same summary in ≥ 9 months, December included) are only listed.
 *  - Dates that already exist (series) or summary + date (specials) are
 *    skipped, so running it twice changes nothing.
 *  - Finally every expense of the user is re-mapped to its income.
 *
 * Dry run by default; --apply writes.
 *   node scripts/year-end-rollover.mjs [--user nenciulescu] [--year 2027]
 *        [--include "Stock Market"]...   extend the series with an occurrence of this summary even
 *                                        without a December occurrence; new ones use this summary
 *        [--apply]
 */

import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";

process.env.AWS_REGION ??= "eu-central-1";
const require = createRequire(new URL("../backend/package.json", import.meta.url));
const { CognitoIdentityProviderClient, AdminGetUserCommand } = require("@aws-sdk/client-cognito-identity-provider");
const lib = p => import(new URL(`../backend/src/lib/${p}`, import.meta.url));
const { scanAll, batchWrite, remapUserExpenses } = await lib("entrySeries.mjs");
const { expandDates } = await lib("expandDates.mjs");

const POOL = "eu-central-1_CD7AdBFwQ";
const args = process.argv.slice(2);
const opt = name => { const i = args.indexOf(name); return i === -1 ? undefined : args[i + 1]; };
const include = args.flatMap((a, i) => (a === "--include" ? [args[i + 1].toLowerCase()] : []));
const APPLY = args.includes("--apply");
const USER = opt("--user") ?? "nenciulescu";
const NEXT = Number(opt("--year") ?? new Date().getFullYear() + 1);
const CUR = NEXT - 1;
const END = `${NEXT}-12-31`;

const DOW = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const dayOfWeek = iso => DOW[new Date(`${iso}T00:00:00Z`).getUTCDay()];
const sameDayNextYear = iso => {
  const [, m, d] = iso.split("-");
  return m === "02" && d === "29" ? `${NEXT}-02-28` : `${NEXT}-${m}-${d}`;
};
const money = i => `${i.amount} ${i.currency}`;

const cognito = new CognitoIdentityProviderClient({});
const user = await cognito.send(new AdminGetUserCommand({ UserPoolId: POOL, Username: USER }));
const userId = user.UserAttributes.find(a => a.Name === "sub").Value;
const mine = t => scanAll(t, "userId = :uid", { ":uid": userId });
const [incomes, expenses] = await Promise.all([mine("Incomes"), mine("Expenses")]);
console.log(`${USER}: ${incomes.length} incomes, ${expenses.length} expenses. Rolling ${CUR} → ${NEXT}${APPLY ? "" : " (dry run)"}.\n`);

function planTable(items, key, isExpense) {
  const series = new Map();
  for (const i of items) if (i.isRepeatable && i.seriesId) series.set(i.seriesId, [...(series.get(i.seriesId) ?? []), i]);
  const put = [], extended = [], stopped = [], dup = [];
  for (const its of series.values()) {
    its.sort((a, b) => a.date.localeCompare(b.date));
    const last = its.at(-1);
    const named = its.find(i => include.includes(i.summary.toLowerCase()));
    const name = named?.summary ?? last.summary;
    if (!last.date.startsWith(`${CUR}-12`) && !named) {
      if (last.date.startsWith(String(CUR))) stopped.push(`${name} (last ${last.date}${last.seriesEndDate?.startsWith(`${CUR}-12`) ? `, ends ${last.seriesEndDate}: no December occurrence` : ""})`);
      continue;
    }
    const regular = its.filter(i => !i.isException);
    const { isException: _x, ...template } = (regular.length ? regular : its).at(-1);
    if (named) template.summary = named.summary; // --include names the series (one occurrence may be renamed)
    const dec = its.filter(i => i.date.startsWith(`${CUR}-12`)).at(-1);
    const have = new Set(its.map(i => i.date));
    const dates = expandDates(last.date, END, last.repeatFrequency).filter(d => d > `${CUR}-12-31`);
    const fresh = dates.filter(d => !have.has(d));
    dup.push(...dates.filter(d => have.has(d)).map(d => `${name} ${d}`));
    for (const date of fresh) {
      put.push({
        ...template, [key]: randomUUID(), date, seriesEndDate: END,
        ...(isExpense ? { status: "Pending", mappedIncomeId: null, mappedIncomeSummary: null, mappedIncomeDate: null } : { dayOfWeek: dayOfWeek(date) }),
      });
    }
    put.push(...its.filter(i => i.seriesEndDate !== END).map(i => ({ ...i, seriesEndDate: END })));
    const note = !regular.length ? " (every occurrence edited: the latest one's value)"
      : dec?.isException && money(dec) !== money(template) ? ` (December edited on its own: ${money(dec)})` : "";
    extended.push(`${name.padEnd(26)} ${last.repeatFrequency} from ${fresh[0] ?? "-"}  ${money(template)}${isExpense ? ` ${template.priority}${template.special ? " ★" : ""}` : ""}  +${fresh.length}${note}`);
  }
  return { put, extended, stopped, dup, added: put.filter(p => !items.some(i => i[key] === p[key])).length };
}

const inc = planTable(incomes, "incomeId", false);
const exp = planTable(expenses, "expenseId", true);

// Special one-time expenses → same day next year.
const specials = [];
for (const e of expenses) {
  if (e.isRepeatable || !e.special || !e.date.startsWith(String(CUR))) continue;
  const date = sameDayNextYear(e.date);
  if (expenses.some(x => x.summary === e.summary && x.date === date)) { exp.dup.push(`★ ${e.summary} ${date}`); continue; }
  const id = randomUUID();
  const { isException: _x, mappedIncomeId: _a, mappedIncomeSummary: _b, mappedIncomeDate: _c, ...copy } = e;
  specials.push({ ...copy, expenseId: id, seriesId: id, date, status: "Pending", seriesEndDate: null });
}

// One-time entries that look monthly: listed only.
const monthly = [];
for (const [label, items] of [["income", incomes], ["expense", expenses]]) {
  const groups = new Map();
  for (const i of items) if (!i.isRepeatable && i.date.startsWith(String(CUR))) {
    const k = i.summary.trim().toLowerCase();
    groups.set(k, [...(groups.get(k) ?? []), i]);
  }
  for (const its of groups.values()) {
    const months = new Set(its.map(i => i.date.slice(5, 7)));
    if (months.size >= 9 && months.has("12")) monthly.push(`${label} ${its[0].summary}: months ${[...months].sort().join(",")}`);
  }
}

const show = (title, list) => { console.log(`${title} (${list.length})`); list.forEach(l => console.log(`  ${l}`)); console.log(); };
show("Income series to extend", inc.extended);
show("Expense series to extend", exp.extended);
show("Series not extended (stopped before December)", [...inc.stopped, ...exp.stopped]);
show("Special expenses to copy", specials.map(s => `${s.summary.padEnd(26)} → ${s.date}  ${money(s)} ${s.priority}`));
show("One-time entries that look monthly (not copied; confirm by hand)", monthly);
show("Skipped as duplicates", [...inc.dup, ...exp.dup]);
console.log(`New incomes: ${inc.added} · new expenses: ${exp.added + specials.length} (${exp.added} series + ${specials.length} special)`);

if (!APPLY) { console.log("\nDry run: nothing written. Add --apply to write."); process.exit(0); }

await batchWrite("Incomes", { put: inc.put });
await batchWrite("Expenses", { put: [...exp.put, ...specials] });
const remapped = await remapUserExpenses(userId);
console.log(`\nWritten. Re-mapped ${remapped} expenses.`);
