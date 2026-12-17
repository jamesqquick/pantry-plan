import { afterEach, beforeEach, expect, it } from "vitest";
import { createTestDb } from "@/test/d1";
import { EXPENSE_CSV_ROW_LIMIT, streamConfirmedExpenseCsv } from "./expense-export.server";
import { getExpenseSummary } from "./expenses.server";

let db: ReturnType<typeof createTestDb>;

beforeEach(() => {
  db = createTestDb();
  db.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES
      ('cook', 'Cook', 'cook@example.test'), ('other', 'Other', 'other@example.test');
    INSERT INTO ExpenseCategory (id, userId, name, normalizedName) VALUES
      ('ingredients', 'cook', 'Ingredients', 'ingredients'),
      ('dairy', 'cook', 'Dairy', 'dairy');
    INSERT INTO Expense (id, userId, merchant, purchaseDate, status, currency, totalMinor, categoryId, notes)
    VALUES
      ('purchase', 'cook', 'Pantry Market', '2026-12-01', 'confirmed', 'USD', 4500, 'ingredients', 'personal-only search marker'),
      ('second', 'cook', 'Personal Shop', '2026-12-02', 'confirmed', 'USD', 1200, NULL, NULL),
      ('draft', 'cook', 'Draft Shop', '2026-12-03', 'draft', 'USD', NULL, 'ingredients', NULL),
      ('foreign', 'other', 'Private Shop', '2026-12-01', 'confirmed', 'USD', 900, NULL, NULL);
  `);
});

afterEach(() => db.sqlite.close());

async function csvFor(userId: string, filters?: unknown, sort?: unknown) {
  const stream = await streamConfirmedExpenseCsv(db.db, userId, filters, sort);
  const bytes = await new Response(stream).arrayBuffer();
  return new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
}

it("exports one row and the full amount per confirmed purchase using shared filters", async () => {
  const filters = {
    search: "personal-only search marker", categoryId: "ingredients",
    startDate: "2026-12-01", endDate: "2026-12-02",
  };
  const csv = await csvFor("cook", filters, "oldest");

  expect(csv.trimEnd().split("\r\n")).toHaveLength(2);
  expect(csv).toContain('"2026-12-01","Pantry Market","Ingredients","personal-only search marker","45.00","USD"');
  expect(csv).not.toContain("Personal Shop");
  await expect(getExpenseSummary(db.db, "cook", filters)).resolves.toEqual({
    count: 1, totals: [{ currency: "USD", totalMinor: 4500, count: 1 }],
  });
});

it("includes every confirmed purchase once and excludes drafts and other owners", async () => {
  const csv = await csvFor("cook");
  expect(csv.trimEnd().split("\r\n")).toHaveLength(3);
  expect(csv).toContain("Pantry Market");
  expect(csv).toContain("Personal Shop");
  expect(csv).not.toContain("Draft Shop");
  expect(csv).not.toContain("Private Shop");
  await expect(getExpenseSummary(db.db, "cook")).resolves.toEqual({
    count: 2, totals: [{ currency: "USD", totalMinor: 5700, count: 2 }],
  });
});

it("preserves the selected purchase sort order", async () => {
  db.sqlite.exec(`
    INSERT INTO Expense (id, userId, merchant, purchaseDate, status, currency, totalMinor)
    VALUES ('older-purchase', 'cook', 'Older Shop', '2026-11-30', 'confirmed', 'USD', 500);
  `);

  const oldest = await csvFor("cook", {}, "oldest");
  const newest = await csvFor("cook", {}, "newest");
  expect(oldest.indexOf("Older Shop")).toBeLessThan(oldest.indexOf("Pantry Market"));
  expect(newest.indexOf("Pantry Market")).toBeLessThan(newest.indexOf("Older Shop"));
});

it("quotes CSV values and neutralizes spreadsheet formulas", async () => {
  db.sqlite.prepare("UPDATE Expense SET merchant = ? WHERE id = 'purchase'")
    .run('=HYPERLINK("https://example.test","open")');
  db.sqlite.prepare("UPDATE Expense SET notes = ? WHERE id = 'purchase'").run("\t=1+1");
  db.sqlite.prepare("UPDATE ExpenseCategory SET name = ? WHERE id = 'ingredients'").run("Bakery, goods");
  const csv = await csvFor("cook");

  expect(csv.startsWith("\uFEFF\"Purchase date\"")).toBe(true);
  expect(csv).toContain(`"'=HYPERLINK(""https://example.test"",""open"")"`);
  expect(csv).toContain(`"Bakery, goods","'\t=1+1"`);
});

it("returns a clear error rather than truncating exports over 10,000 purchases", async () => {
  db.sqlite.exec(`
    WITH RECURSIVE numbers(number) AS (
      SELECT 1 UNION ALL SELECT number + 1 FROM numbers WHERE number < ${EXPENSE_CSV_ROW_LIMIT + 1}
    )
    INSERT INTO Expense (id, userId, merchant, purchaseDate, status, currency, totalMinor)
    SELECT printf('large-%05d', number), 'cook', 'Market', '2026-12-01', 'confirmed', 'USD', 100 FROM numbers;
  `);

  await expect(streamConfirmedExpenseCsv(db.db, "cook")).rejects.toMatchObject({
    name: "ExpenseExportError",
    code: "too_many",
    message: expect.stringContaining("10,000"),
  });
});

it("does not export a confirmed purchase without a saved total", async () => {
  db.sqlite.exec(`
    INSERT INTO Expense (id, userId, merchant, purchaseDate, status, currency)
    VALUES ('missing-total', 'cook', 'Incomplete', '2026-12-04', 'confirmed', 'USD');
  `);
  await expect(csvFor("cook")).rejects.toMatchObject({ code: "incomplete" });
});
