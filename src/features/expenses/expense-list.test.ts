import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { createElement, type ComponentType } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DateRangePicker } from "@/components/ui/DateRangePicker";
import { ListSearchField } from "@/components/ui/ListSearchField";
import { ReceiptDropzone } from "@/components/expenses/ReceiptDropzone";
import { currentMonthRange, parseExpenseListUrl } from "./expense-filters";
import { createTestDb } from "@/test/d1";
import ExpensesPage from "@/pages/expenses/index.astro";
import ExpenseDetailPage from "@/pages/expenses/[id]/index.astro";
import ExpenseEditPage from "@/pages/expenses/[id]/edit.astro";
import { listExpenses } from "./expenses.server";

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
        html: component === DateRangePicker || component === ListSearchField || component === ReceiptDropzone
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

function page(userId: string | null = "cook", id?: string, query = "") {
  return astro.renderToResponse(id ? ExpenseDetailPage : ExpensesPage, {
    request: new Request(`https://quickpantry.app/expenses${id ? `/${id}` : ""}${query}`),
    params: id ? { id } : undefined,
    locals: {
      user: userId ? { id: userId, email: `${userId}@example.test` } : null,
      session: null,
    } as App.Locals,
    partial: false,
  });
}

function editPage(userId: string, id: string) {
  return astro.renderToResponse(ExpenseEditPage, {
    request: new Request(`https://quickpantry.app/expenses/${id}/edit`),
    params: { id },
    locals: {
      user: { id: userId, email: `${userId}@example.test` },
      session: null,
    } as App.Locals,
    partial: false,
  });
}

function insertExpense(values: {
  id: string; userId?: string; merchant?: string; date?: string | null; totalMinor?: number | null;
  status?: "draft" | "confirmed"; categoryId?: string | null; notes?: string | null;
}) {
  const { id, userId = "cook", merchant = "Market", date, totalMinor = 1000, status = "confirmed", categoryId = null, notes = null } = values;
  db.sqlite.prepare(`
    INSERT INTO Expense (id, userId, merchant, purchaseDate, status, currency, totalMinor, categoryId, notes)
    VALUES (?, ?, ?, ?, ?, 'USD', ?, ?, ?)
  `).run(id, userId, merchant, date === undefined ? currentMonthRange().startDate : date, status, totalMinor, categoryId, notes);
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
  expect(html).toContain("This month");
  expect(html).toContain("No confirmed expenses for this period.");
  expect(html).toContain('name="allTime" value="1"');
  expect(html).not.toContain("Clear search and filters");
  expect(html).toMatch(/href="\/expenses\/new"[^>]*>New expense/);
});

it("defaults list, summary, and CSV to the local month and excludes drafts from totals", async () => {
  const { startDate, endDate } = currentMonthRange();
  insertExpense({ id: "first", merchant: "Flour Mill", date: startDate, totalMinor: 2475, categoryId: "default-ingredients" });
  insertExpense({ id: "second", merchant: "Market", date: endDate, totalMinor: 5000, categoryId: "default-supplies" });
  insertExpense({ id: "draft", merchant: "Unconfirmed", date: startDate, totalMinor: 9000, status: "draft" });
  insertExpense({ id: "outside", merchant: "Old Shop", date: "2000-01-01", totalMinor: 9000 });
  insertExpense({ id: "foreign", userId: "other", merchant: "Private Shop", date: startDate, totalMinor: 10000 });

  const html = await (await page()).text();
  expect(html).toContain("$74.75");
  expect(html).toContain("2 purchases");
  expect(html).toContain("Unconfirmed");
  expect(html).not.toContain("Old Shop");
  expect(html).not.toContain("Private Shop");
  const [rangeStart, rangeEnd] = [
    html.match(/name="startDate"[^>]*value="([^"]+)"/)?.[1],
    html.match(/name="endDate"[^>]*value="([^"]+)"/)?.[1],
  ];
  expect([rangeStart, rangeEnd]).toEqual([startDate, endDate]);
  const exportHref = html.match(/href="([^"]+)"[^>]*>Download CSV/)?.[1]?.replaceAll("&amp;", "&");
  expect(exportHref).toBe(`/expenses/export.csv?startDate=${startDate}&endDate=${endDate}`);
});

it("renders purchase-level detail and hides records from other owners", async () => {
  insertExpense({ id: "purchase", merchant: "Flour Mill", totalMinor: 2475, categoryId: "default-ingredients" });
  expect(await (await page()).text()).toContain('href="/expenses/purchase"');
  const response = await page("cook", "purchase");
  expect(response.status).toBe(200);
  const html = await response.text();
  expect(html).toContain("Flour Mill");
  expect(html).toContain("Ingredients");
  expect(html).toContain("$24.75");
  expect(html).toContain('href="/expenses/purchase/edit"');
  expect(html).toContain("Attach a receipt");
  expect(html).not.toContain("Items");
  expect((await page("other", "purchase")).status).toBe(404);
});

it("offers draft editing even when purchase details are incomplete", async () => {
  insertExpense({ id: "incomplete-draft", merchant: "", date: null, totalMinor: null, status: "draft" });

  const detail = await page("cook", "incomplete-draft");
  const detailHtml = await detail.text();
  expect(detailHtml).toContain('href="/expenses/incomplete-draft/edit"');
  expect(detailHtml).toContain("Edit expense");

  const edit = await editPage("cook", "incomplete-draft");
  const editHtml = await edit.text();
  expect(edit.status).toBe(200);
  expect(editHtml).toContain("saving changes won’t confirm this expense");
});

it("applies current search, category, and date filters consistently", async () => {
  insertExpense({ id: "matches", merchant: "Farm Shop", date: "2026-12-02", totalMinor: 1000, categoryId: "default-ingredients", notes: "organic flour" });
  insertExpense({ id: "wrong-category", merchant: "Farm Shop", date: "2026-12-02", totalMinor: 2000, categoryId: "default-supplies", notes: "organic flour" });
  insertExpense({ id: "wrong-date", merchant: "Farm Shop", date: "2026-12-04", totalMinor: 3000, categoryId: "default-ingredients", notes: "organic flour" });
  insertExpense({ id: "notes-search", merchant: "Local Store", date: "2026-12-02", totalMinor: 4000, categoryId: "default-ingredients", notes: "organic flour" });
  insertExpense({ id: "foreign", userId: "other", merchant: "Farm Shop", date: "2026-12-02", totalMinor: 5000, categoryId: "default-ingredients", notes: "organic flour" });

  const filters = {
    search: "organic flour", categoryId: "default-ingredients", startDate: "2026-12-01", endDate: "2026-12-03",
  };
  const rows = await listExpenses(db.db, "cook", filters);
  expect(rows.map(({ id }) => id).sort()).toEqual(["matches", "notes-search"]);

  const query = `?${new URLSearchParams(filters)}`;
  const html = await (await page("cook", undefined, query)).text();
  expect(html).toContain('href="/expenses/matches"');
  expect(html).toContain('href="/expenses/notes-search"');
  expect(html).not.toContain('href="/expenses/wrong-category"');
  expect(html).not.toContain('href="/expenses/wrong-date"');
  expect(html).not.toContain('href="/expenses/foreign"');
  expect(html).toContain("$50.00");
  expect(html).toContain("2 purchases");
  const exportHref = html.match(/href="([^"]+)"[^>]*>Download CSV/)?.[1]?.replaceAll("&amp;", "&");
  expect(exportHref).toBe("/expenses/export.csv?search=organic+flour&categoryId=default-ingredients&startDate=2026-12-01&endDate=2026-12-03");
});

it("supports explicit all-time mode and stable total/date sorting", async () => {
  insertExpense({ id: "old", merchant: "Old", date: "2020-01-01", totalMinor: 1000 });
  insertExpense({ id: "new", merchant: "New", date: currentMonthRange().startDate, totalMinor: 3000 });
  insertExpense({ id: "draft", merchant: "Draft", date: currentMonthRange().startDate, totalMinor: 9000, status: "draft" });
  const ids = async (sort: string) => (await listExpenses(db.db, "cook", { sort, allTime: true })).map(({ id }) => id);
  expect(await ids("highest")).toEqual(["draft", "new", "old"]);
  expect(await ids("oldest")).toEqual(["old", "new", "draft"]);

  const html = await (await page("cook", undefined, "?allTime=1")).text();
  expect(html).toContain("All time");
  expect(html).toContain('href="/expenses/export.csv?allTime=1"');
  expect(html).toContain("2 purchases");
  expect(html).toContain("Old");
});

it("ignores invalid URL filters and rejects NULs in direct filter inputs", async () => {
  for (const query of ["?page=0", "?page=402", "?sort=nope", "?search=one&search=two"]) {
    const response = await page("cook", undefined, query);
    expect(response.status).toBe(200);
  }
  const reversed = parseExpenseListUrl(new URLSearchParams("?search=flour&startDate=2026-12-31&endDate=2026-12-01"));
  expect(reversed).toMatchObject({ startDate: "2026-12-31", endDate: undefined });
  expect(() => listExpenses(db.db, "cook", { search: "flour\0mill" })).toThrow();
  const response = await page("cook", undefined, "?search=flour%00mill");
  expect(await response.text()).not.toContain("Clear search and filters");
});

it("renders an accessible error state when expense queries fail", async () => {
  vi.spyOn(db.binding, "prepare").mockImplementation(() => { throw new TypeError("Private connection detail"); });
  vi.spyOn(console, "error").mockImplementation(() => {});
  const response = await page();
  expect(response.status).toBe(503);
  const html = await response.text();
  expect(html).toContain("Couldn’t load expenses");
  expect(html).toContain("Summary unavailable");
  expect(html).not.toContain("Private connection detail");
});
