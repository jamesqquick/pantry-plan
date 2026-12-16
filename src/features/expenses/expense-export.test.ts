import { afterEach, beforeEach, expect, it } from "vitest";
import { createTestDb } from "@/test/d1";
import {
  EXPENSE_CSV_ROW_LIMIT,
  streamConfirmedBusinessExpenseCsv,
} from "./expense-export.server";

let db: ReturnType<typeof createTestDb>;

beforeEach(() => {
  db = createTestDb();
  db.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES
      ('cook', 'Cook', 'cook@example.test'), ('other', 'Other', 'other@example.test');
    INSERT INTO ExpenseCategory (id, userId, name, normalizedName) VALUES
      ('ingredients', 'cook', 'Ingredients', 'ingredients'),
      ('dairy', 'cook', 'Dairy', 'dairy'),
      ('personal', 'cook', 'Personal', 'personal');
    INSERT INTO Expense (id, userId, merchant, purchaseDate, status, currency, transactionTotalMinor, businessTotalMinor)
    VALUES
      ('purchase', 'cook', 'Pantry Market', '2026-12-01', 'confirmed', 'USD', 6000, 4500),
      ('personal-only', 'cook', 'Personal Shop', '2026-12-02', 'confirmed', 'USD', 1200, 0),
      ('draft', 'cook', 'Draft Shop', '2026-12-03', 'draft', 'USD', NULL, NULL),
      ('foreign', 'other', 'Private Shop', '2026-12-01', 'confirmed', 'USD', 900, 900);
    INSERT INTO ExpenseItem (id, expenseId, sortOrder, name, categoryId, isBusiness, allocatedTotalMinor) VALUES
      ('flour-line', 'purchase', 0, 'Flour', 'ingredients', 1, 3500),
      ('butter-line', 'purchase', 1, 'Butter', 'dairy', 1, 1000),
      ('personal-line', 'purchase', 2, 'personal-only search marker', 'personal', 0, 1500),
      ('personal-shop-line', 'personal-only', 0, 'Personal item', 'personal', 0, 1200),
      ('draft-line', 'draft', 0, 'Draft item', 'ingredients', 1, NULL),
      ('foreign-line', 'foreign', 0, 'Private item', NULL, 1, 900);
  `);
});

afterEach(() => db.sqlite.close());

async function csvFor(userId: string, filters?: unknown, sort?: unknown) {
  const stream = await streamConfirmedBusinessExpenseCsv(db.db, userId, filters, sort);
  const bytes = await new Response(stream).arrayBuffer();
  return new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
}

it("exports one filtered row per confirmed purchase from business allocations only", async () => {
  expect(db.sqlite.prepare("SELECT allocatedTotalMinor FROM ExpenseItem WHERE id = 'flour-line'").get())
    .toEqual({ allocatedTotalMinor: 3500 });
  const csv = await csvFor("cook", {
    search: "personal-only search marker",
    categoryId: "ingredients",
    startDate: "2026-12-01",
    endDate: "2026-12-02",
  }, "oldest");

  expect(csv.trimEnd().split("\r\n")).toHaveLength(2);
  expect(csv).toContain('"2026-12-01","Pantry Market","Flour; Butter","Ingredients; Dairy","45.00","USD"');
  expect(csv).not.toContain("personal-only search marker");
});

it("keeps the export purchase-level and excludes drafts, personal-only purchases, and other owners", async () => {
  const csv = await csvFor("cook");
  expect(csv.trimEnd().split("\r\n")).toHaveLength(2);
  expect(csv).toContain("Pantry Market");
  expect(csv).not.toContain("Draft Shop");
  expect(csv).not.toContain("Personal Shop");
  expect(csv).not.toContain("Private Shop");
});

it("preserves the selected purchase sort order", async () => {
  db.sqlite.exec(`
    INSERT INTO Expense (id, userId, merchant, purchaseDate, status, currency)
    VALUES ('older-purchase', 'cook', 'Older Shop', '2026-11-30', 'confirmed', 'USD');
    INSERT INTO ExpenseItem (id, expenseId, sortOrder, name, isBusiness, allocatedTotalMinor)
    VALUES ('older-line', 'older-purchase', 0, 'Butter', 1, 500);
  `);

  const oldest = await csvFor("cook", {}, "oldest");
  const newest = await csvFor("cook", {}, "newest");
  expect(oldest.indexOf("Older Shop")).toBeLessThan(oldest.indexOf("Pantry Market"));
  expect(newest.indexOf("Pantry Market")).toBeLessThan(newest.indexOf("Older Shop"));
});

it("quotes CSV values and neutralizes spreadsheet formulas in the streamed download", async () => {
  db.sqlite.prepare("UPDATE Expense SET merchant = ? WHERE id = 'purchase'")
    .run('=HYPERLINK("https://example.test","open")');
  db.sqlite.prepare("UPDATE ExpenseItem SET name = ? WHERE id = 'flour-line'").run("\t=1+1");
  db.sqlite.prepare("UPDATE ExpenseCategory SET name = ? WHERE id = 'ingredients'").run("Bakery, goods");
  const csv = await csvFor("cook");

  expect(csv.startsWith("\uFEFF\"Purchase date\"")).toBe(true);
  expect(csv).toContain(`"'=HYPERLINK(""https://example.test"",""open"")"`);
  expect(csv).toContain(`"'\t=1+1; Butter"`);
  expect(csv).toContain('"Bakery, goods; Dairy"');
});

it("returns a clear error rather than truncating exports over 10,000 purchases", async () => {
  db.sqlite.exec(`
    WITH RECURSIVE numbers(number) AS (
      SELECT 1 UNION ALL SELECT number + 1 FROM numbers WHERE number < ${EXPENSE_CSV_ROW_LIMIT + 1}
    )
    INSERT INTO Expense (id, userId, merchant, purchaseDate, status, currency)
    SELECT printf('large-%05d', number), 'cook', 'Market', '2026-12-01', 'confirmed', 'USD' FROM numbers;
    WITH RECURSIVE numbers(number) AS (
      SELECT 1 UNION ALL SELECT number + 1 FROM numbers WHERE number < ${EXPENSE_CSV_ROW_LIMIT + 1}
    )
    INSERT INTO ExpenseItem (id, expenseId, sortOrder, name, isBusiness, allocatedTotalMinor)
    SELECT printf('large-line-%05d', number), printf('large-%05d', number), 0, 'Item', 1, 100 FROM numbers;
  `);

  await expect(streamConfirmedBusinessExpenseCsv(db.db, "cook")).rejects.toMatchObject({
    name: "ExpenseExportError",
    code: "too_many",
    message: expect.stringContaining("10,000"),
  });
});
