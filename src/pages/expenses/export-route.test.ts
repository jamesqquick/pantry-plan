import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/d1";
import { GET } from "./export.csv";

const runtime = vi.hoisted(() => ({ env: {} as Cloudflare.Env }));
const access = vi.hoisted(() => ({ allowed: true }));
vi.mock("cloudflare:workers", () => runtime);
vi.mock("@/features/expenses/expense-access.server", () => ({
  hasExpenseAccess: async () => access.allowed,
}));

let db: ReturnType<typeof createTestDb>;

beforeEach(() => {
  db = createTestDb();
  runtime.env.DB = db.binding;
  access.allowed = true;
  db.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES
      ('cook', 'Cook', 'cook@example.test'), ('other', 'Other', 'other@example.test');
    INSERT INTO Expense (id, userId, merchant, purchaseDate, status, currency) VALUES
      ('purchase', 'cook', 'Market', '2026-12-01', 'confirmed', 'USD'),
      ('foreign', 'other', 'Private Shop', '2026-12-01', 'confirmed', 'USD');
    INSERT INTO ExpenseItem (id, expenseId, sortOrder, name, isBusiness, allocatedTotalMinor) VALUES
      ('business', 'purchase', 0, 'Flour', 1, 1200),
      ('foreign-line', 'foreign', 0, 'Private item', 1, 500);
  `);
});

afterEach(() => db.sqlite.close());

function context(userId: string, search = "") {
  const url = new URL(`https://quickpantry.app/expenses/export.csv${search}`);
  return {
    locals: {
      user: { id: userId, email: `${userId}@example.test`, emailVerified: true, role: "USER" },
      session: null,
    } as App.Locals,
    url,
    request: new Request(url),
  } as Parameters<typeof GET>[0];
}

it("serves a no-store download from the current filters and owner's saved expenses", async () => {
  const response = await GET(context("cook", "?search=Market&startDate=2026-12-01"));
  const csv = await response.text();

  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  expect(response.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
  expect(response.headers.get("Content-Disposition")).toBe('attachment; filename="quick-pantry-expenses.csv"');
  expect(csv).toContain('"Market","Flour"');
  expect(csv).not.toContain("Private Shop");
});

it("returns not found when the expense feature gate is disabled", async () => {
  access.allowed = false;
  const response = await GET(context("cook"));
  expect(response.status).toBe(404);
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
});

it("limits each download to the signed-in owner's purchases", async () => {
  const csv = await (await GET(context("other"))).text();
  expect(csv).toContain("Private Shop");
  expect(csv).not.toContain("Market");
});
