import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/d1";
import ExpensesPage from "@/pages/expenses/index.astro";
import ExpenseDetailPage from "@/pages/expenses/[id]/index.astro";
import ExpenseEditPage from "@/pages/expenses/[id]/edit.astro";

const runtime = vi.hoisted(() => ({ env: {} as Cloudflare.Env }));
vi.mock("cloudflare:workers", () => runtime);
vi.mock("astro:actions", () => ({ actions: {} }));
vi.mock("astro:transitions", async () => {
  const { createComponent, render } = await import("astro/compiler-runtime");
  return { ClientRouter: createComponent(() => render``) };
});
vi.mock("astro:assets", async () => {
  const { createComponent, render } = await import("astro/compiler-runtime");
  return { Font: createComponent(() => render``) };
});

let db: ReturnType<typeof createTestDb>;
let astro: AstroContainer;

beforeEach(async () => {
  db = createTestDb();
  runtime.env.DB = db.binding;
  db.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES
      ('cook', 'Cook', 'cook@example.test'), ('other', 'Other', 'other@example.test');
  `);
  astro = await AstroContainer.create();
  astro.addServerRenderer({
    name: "@astrojs/react",
    renderer: { check: async () => true, renderToStaticMarkup: async () => ({ html: "" }) },
  });
  astro.addClientRenderer({ name: "@astrojs/react", entrypoint: "@astrojs/react/client.js" });
});

afterEach(() => {
  vi.restoreAllMocks();
  db.sqlite.close();
});

function page(userId: string | null = "cook", id?: string, edit = false) {
  return astro.renderToResponse(id ? (edit ? ExpenseEditPage : ExpenseDetailPage) : ExpensesPage, {
    request: new Request(`https://quickpantry.app/expenses${id ? `/${id}${edit ? "/edit" : ""}` : ""}`),
    params: id ? { id } : undefined,
    locals: {
      user: userId ? { id: userId, email: `${userId}@example.test` } : null,
      session: null,
    } as App.Locals,
    partial: false,
  });
}

it("redirects signed-out visitors and offers manual entry when the list is empty", async () => {
  const signedOut = await page(null);
  expect(signedOut.status).toBe(302);
  expect(signedOut.headers.get("Location")).toBe("/login?next=%2Fexpenses");

  const response = await page();
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  const html = await response.text();
  expect(html).toContain("No expenses yet");
  expect(html).toMatch(/href="\/expenses\/new"[^>]*>New expense/);
});

it("links to owner-only detail and edit pages and preserves the stored line in edit props", async () => {
  db.sqlite.exec(`
    INSERT INTO Expense (id, userId, merchant, purchaseDate, status, currency, transactionTotalMinor, businessTotalMinor)
    VALUES ('purchase', 'cook', 'Flour Mill', '2026-12-01', 'confirmed', 'USD', 2475, 2475);
    INSERT INTO ExpenseItem (id, expenseId, sortOrder, name, lineTotalMinor, isBusiness, categoryId)
    VALUES ('flour-line', 'purchase', 0, 'Bread flour', 2475, 1, 'default-ingredients');
  `);
  expect(await (await page()).text()).toContain('href="/expenses/purchase"');
  const response = await page("cook", "purchase");
  expect(response.status).toBe(200);
  const html = await response.text();
  expect(html).toContain("Bread flour");
  expect(html).toContain("$24.75");
  expect(html).toContain('href="/expenses/purchase/edit"');
  const edit = await page("cook", "purchase", true);
  expect(edit.status).toBe(200);
  expect(await edit.text()).toContain("flour-line");
  expect((await page(null, "purchase")).status).toBe(302);
  expect((await page("other", "purchase")).status).toBe(404);
  expect((await page("other", "purchase", true)).status).toBe(404);
  expect((await page("cook", "missing")).status).toBe(404);
  expect((await page("cook", "x".repeat(101))).status).toBe(404);
});

it("renders only the owner's purchases, newest first, with a single total and draft status", async () => {
  db.sqlite.exec(`
    INSERT INTO Expense (id, userId, merchant, purchaseDate, source, status, transactionTotalMinor, businessTotalMinor)
    VALUES
      ('older', 'cook', 'Flour Mill', '2026-11-30', 'manual', 'confirmed', 3475, 3475),
      ('a', 'cook', 'Market', '2026-12-01', 'manual', 'confirmed', 8200, 4500),
      ('b', 'cook', 'Unknown Shop', '2026-12-01', 'receipt', 'draft', NULL, NULL),
      ('foreign', 'other', 'Private Shop', '2026-12-02', 'manual', 'confirmed', 500, 500);
  `);
  const html = await (await page()).text();
  expect(html).toMatch(/Unknown Shop[\s\S]*Market[\s\S]*Flour Mill/);
  expect(html).toMatch(/>Market<\/p>\s*<p[^>]*>\s*<time datetime="2026-12-01">Dec 1, 2026<\/time>/);
  expect(html).toContain("Receipt draft");
  expect(html).toContain("Total pending");
  expect(html).toContain("$82.00");
  expect(html).not.toContain("Business:");
  expect(html).not.toContain("$45.00");
  expect(html).not.toContain("Private Shop");
  const other = await (await page("other")).text();
  expect(other).toContain("Private Shop");
  expect(other).not.toContain("Flour Mill");
});

it("limits the list to the 25 most recent purchases", async () => {
  db.sqlite.exec(`
    WITH RECURSIVE days(day) AS (
      SELECT 1 UNION ALL SELECT day + 1 FROM days WHERE day < 26
    )
    INSERT INTO Expense (id, userId, merchant, purchaseDate)
    SELECT printf('expense-%02d', day), 'cook', printf('Shop %02d', day), printf('2026-11-%02d', day)
    FROM days;
  `);
  const html = await (await page()).text();
  expect(html).not.toContain("Shop 01");
  expect(html).toMatch(/Shop 26[\s\S]*Shop 02/);
});

it("renders a retry link when the database query fails", async () => {
  vi.spyOn(db.binding, "prepare").mockImplementation(() => { throw new TypeError("Private connection detail"); });
  vi.spyOn(console, "error").mockImplementation(() => {});
  const response = await page();
  expect(response.status).toBe(503);
  const html = await response.text();
  expect(html).toContain("Couldn’t load expenses");
  expect(html).toMatch(/href="\/expenses"[^>]*>Try again/);
  expect(html).not.toContain("Private connection detail");
});
