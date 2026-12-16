import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { createElement, type ComponentType } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DateRangePicker } from "@/components/ui/DateRangePicker";
import { ListSearchField } from "@/components/ui/ListSearchField";
import { createTestDb } from "@/test/d1";
import ExpensesPage from "@/pages/expenses/index.astro";
import ExpenseDetailPage from "@/pages/expenses/[id]/index.astro";
import ExpenseEditPage from "@/pages/expenses/[id]/edit.astro";
import { listExpenses } from "./expenses.server";
import { expenseFiltersSchema, parseExpenseListUrl } from "./expense-filters";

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
    renderer: {
      check: async () => true,
      renderToStaticMarkup: async (component, props) => ({
        html: component === DateRangePicker || component === ListSearchField
          ? renderToString(createElement(component as ComponentType, props))
          : "",
      }),
    },
  });
  astro.addClientRenderer({ name: "@astrojs/react", entrypoint: "@astrojs/react/client.js" });
});

afterEach(() => {
  vi.restoreAllMocks();
  db.sqlite.close();
});

function page(userId: string | null = "cook", id?: string, edit = false, query = "") {
  return astro.renderToResponse(id ? (edit ? ExpenseEditPage : ExpenseDetailPage) : ExpensesPage, {
    request: new Request(`https://quickpantry.app/expenses${id ? `/${id}${edit ? "/edit" : ""}` : ""}${query}`),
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
  expect(html).not.toContain("Clear search and filters");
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

it("preserves filters and sorting across pages and handles an empty page", async () => {
  db.sqlite.exec(`
    WITH RECURSIVE days(day) AS (
      SELECT 1 UNION ALL SELECT day + 1 FROM days WHERE day < 26
    )
    INSERT INTO Expense (id, userId, merchant, purchaseDate)
    SELECT printf('expense-%02d', day), 'cook', printf('Shop %02d', day), printf('2026-11-%02d', day)
    FROM days;
    INSERT INTO ExpenseItem (id, expenseId, sortOrder, name, categoryId)
    SELECT id || '-line', id, 0, 'Flour', 'default-ingredients' FROM Expense;
  `);
  const query = "?search=Shop&categoryId=default-ingredients&startDate=2026-11-01&endDate=2026-11-26&sort=oldest";
  const html = await (await page("cook", undefined, false, query)).text();
  expect(html).not.toContain("Shop 26");
  expect(html).toMatch(/Shop 01[\s\S]*Shop 25/);
  expect(html).toMatch(/name="search"[^>]*value="Shop"/);
  expect(html).not.toMatch(/name="(?:merchant|source)"/);
  expect(html).toMatch(/<a [^>]*href="\/expenses"[^>]*>\s*Clear search and filters\s*<\/a>/);
  expect(html).not.toContain('role="status"');
  expect(html).toMatch(/value="oldest" selected/);
  const nextHref = html.match(/href="([^"]+)" rel="next"/)?.[1]?.replaceAll("&amp;", "&");
  expect(nextHref).toBe(`/expenses${query}&page=2`);
  const exportHref = html.match(/href="([^"]+)"[^>]*>Download CSV/)?.[1]?.replaceAll("&amp;", "&");
  expect(exportHref).toBe(`/expenses/export.csv${query}`);

  const secondQuery = `${query}&page=2`;
  const second = await (await page("cook", undefined, false, secondQuery)).text();
  expect(second).toContain("Shop 26");
  expect(second).not.toContain("Shop 25");
  expect(second).not.toContain('rel="next"');
  const previousHref = second.match(/href="([^"]+)" rel="prev"/)?.[1]?.replaceAll("&amp;", "&");
  expect(previousHref).toBe(`/expenses${query}`);
  const form = second.match(/<form\b[^>]*action="\/expenses"[^>]*>[\s\S]*?<\/form>/)?.[0];
  expect(form).toMatch(/<form\b[^>]*method="get"/);
  expect(form).toMatch(/name="search"[^>]*value="Shop"/);
  expect(form).toMatch(/value="default-ingredients" selected/);
  expect(form).toMatch(/name="startDate"[^>]*value="2026-11-01"/);
  const endDate = form?.match(/<input\b[^>]*\bname="endDate"[^>]*>/)?.[0];
  expect(endDate).toContain('value="2026-11-26"');
  expect(endDate).not.toMatch(/\bmin=/);
  expect(form).toMatch(/value="oldest" selected/);
  expect(form).toMatch(/type="submit"[^>]*>Apply filters<\/button>/);
  expect(form).not.toMatch(/name="page"|data-list-search/);

  const empty = await (await page("cook", undefined, false, `${query}&page=3`)).text();
  expect(empty).toContain("No expenses on this page");
  expect(empty).toContain("Back to first page");

  const recent = await (await page()).text();
  expect(recent).not.toContain("Shop 01");
  expect(recent).toMatch(/Shop 26[\s\S]*Shop 02/);
});

it("ignores invalid URL filters and distinguishes filtered results from a new account", async () => {
  for (const query of ["?page=0", "?page=402", "?sort=nope", "?source=private", "?search=one&search=two"]) {
    const response = await page("cook", undefined, false, query);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("No expenses yet");
  }
  const reversedQuery = "?search=flour&startDate=2026-12-31&endDate=2026-12-01";
  const reversed = await page("cook", undefined, false, reversedQuery);
  expect(reversed.status).toBe(200);
  const reversedHtml = await reversed.text();
  expect(reversedHtml).not.toContain("The end date must be on or after the start date.");
  expect(reversedHtml).not.toContain("filters couldn’t be applied");
  expect(reversedHtml).toMatch(/name="search"[^>]*value="flour"/);
  expect(parseExpenseListUrl(new URLSearchParams(reversedQuery))).toMatchObject({
    startDate: "2026-12-31", endDate: undefined,
  });
  expect(expenseFiltersSchema.safeParse({ startDate: "2026-12-31", endDate: "2026-12-01" }).success).toBe(false);

  const empty = await page("cook", undefined, false, "?search=flour&categoryId=default-ingredients");
  expect(empty.status).toBe(200);
  const html = await empty.text();
  expect(html).toContain("No matching expenses");
  expect(html).not.toContain("No expenses yet");
  expect(html).toMatch(/value="default-ingredients" selected/);
});

it("rejects embedded NULs instead of matching a truncated search pattern", async () => {
  for (const key of ["search", "merchant"]) {
    expect(() => listExpenses(db.db, "cook", { [key]: "flour\0mill" })).toThrow();
  }
  const response = await page("cook", undefined, false, "?search=flour%00mill");
  expect(await response.text()).not.toContain("Clear search and filters");
});

it("combines owner-scoped merchant and item search with category and date filters", async () => {
  db.sqlite.exec(`
    INSERT INTO ExpenseCategory (id, userId, name, normalizedName, archivedAt)
    VALUES ('market-fees', 'cook', 'Market fees', 'market fees', 1000);
    INSERT INTO Expense (id, userId, merchant, notes, purchaseDate, source) VALUES
      ('item', 'cook', 'Farm Shop', NULL, '2026-12-01', 'manual'),
      ('notes', 'cook', 'Farm Shop', '100%_organic\\crop', '2026-12-02', 'manual'),
      ('merchant', 'cook', 'Farm Shop 100%_organic\\crop', NULL, '2026-12-03', 'manual'),
      ('missing-category', 'cook', 'Farm Shop 100%_organic\\crop', NULL, '2026-12-02', 'manual'),
      ('outside-dates', 'cook', 'Farm Shop 100%_organic\\crop', NULL, '2026-12-04', 'manual'),
      ('receipt', 'cook', 'Farm Shop 100%_organic\\crop', NULL, '2026-12-02', 'receipt'),
      ('wildcard', 'cook', 'Farm Shop 100XXorganiccrop', NULL, '2026-12-02', 'manual'),
      ('foreign', 'other', 'Farm Shop 100%_organic\\crop', NULL, '2026-12-02', 'manual');
    UPDATE ExpenseCategory SET archivedAt = NULL WHERE id = 'market-fees';
    INSERT INTO ExpenseItem (id, expenseId, sortOrder, name, categoryId)
    SELECT id || '-line', id, 0, 'Fee',
      CASE WHEN userId = 'cook' AND id != 'missing-category' THEN 'market-fees' ELSE 'default-ingredients' END
    FROM Expense;
    INSERT INTO ExpenseItem (id, expenseId, sortOrder, name) VALUES
      ('matches-item', 'item', 1, '100%_organic\\crop'),
      ('also-matches', 'item', 2, '100%_organic\\crop');
    UPDATE ExpenseCategory SET archivedAt = 1000 WHERE id = 'market-fees';
  `);
  const filters = {
    search: "100%_organic\\crop", merchant: "farm shop", categoryId: "market-fees",
    startDate: "2026-12-01", endDate: "2026-12-03", source: "manual",
  };
  const rows = await listExpenses(db.db, "cook", filters);
  expect(rows.map(({ id }) => id)).toEqual(["merchant", "item"]);
  const query = `?${new URLSearchParams(filters)}`;
  const html = await (await page("cook", undefined, false, query)).text();
  expect(html).toContain("Market fees (archived)");
  expect(html.match(/href="\/expenses\/item"/g)).toHaveLength(1);
  expect(html).toContain('href="/expenses/receipt"');
  expect(html).not.toContain('href="/expenses/notes"');
  expect(html).not.toContain('href="/expenses/foreign"');
});

it("sorts by date or full total with stable ties and incomplete drafts last", async () => {
  db.sqlite.exec(`
    INSERT INTO Expense (id, userId, purchaseDate, transactionTotalMinor, businessTotalMinor) VALUES
      ('a', 'cook', '2026-12-02', 5000, 5000),
      ('b', 'cook', '2026-12-02', 5000, 500),
      ('c', 'cook', '2026-12-01', 5000, 5000),
      ('small', 'cook', '2026-12-01', 1000, 1000),
      ('draft', 'cook', NULL, NULL, NULL);
  `);
  const ids = async (sort: string) => (await listExpenses(db.db, "cook", { sort })).map(({ id }) => id);
  expect(await ids("highest")).toEqual(["b", "a", "c", "small", "draft"]);
  expect(await ids("lowest")).toEqual(["small", "b", "a", "c", "draft"]);
  expect(await ids("oldest")).toEqual(["small", "c", "b", "a", "draft"]);
  expect(await ids("newest")).toEqual(["b", "a", "small", "c", "draft"]);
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
