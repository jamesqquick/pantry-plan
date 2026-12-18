import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/d1";
import { FormSelect } from "@/components/ui/FormSelect";
import { ReceiptDropzone } from "@/components/expenses/ReceiptDropzone";
import ExpenseDetailPage from "./[id]/index.astro";
import ExpenseEditPage from "./[id]/edit.astro";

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
    INSERT INTO user (id, name, email) VALUES ('cook', 'Cook', 'cook@example.test');
    INSERT INTO Expense (id, userId, merchant, purchaseDate, status, currency, totalMinor, categoryId)
    VALUES ('purchase', 'cook', 'Market', '2026-12-01', 'confirmed', 'USD', 1200, 'default-ingredients');
  `);
  astro = await AstroContainer.create();
  astro.addServerRenderer({
    name: "@astrojs/react",
    renderer: {
      check: async () => true,
      renderToStaticMarkup: async (component, props) => ({
        html: component === FormSelect
          ? renderToString(createElement(FormSelect, props as Parameters<typeof FormSelect>[0]))
          : component === ReceiptDropzone
            ? renderToString(createElement(ReceiptDropzone, props as Parameters<typeof ReceiptDropzone>[0]))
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

it("offers immediate receipt upload, replacement, download, and removal controls", async () => {
  const renderPage = () => astro.renderToResponse(ExpenseDetailPage, {
    request: new Request("https://quickpantry.app/expenses/purchase"),
    params: { id: "purchase" },
    locals: {
      user: { id: "cook", email: "cook@example.test" },
      session: null,
    } as App.Locals,
    partial: false,
  });

  const empty = await renderPage();
  const emptyHtml = await empty.text();
  expect(empty.status).toBe(200);
  expect(emptyHtml).toContain("Attach a receipt");
  expect(emptyHtml).toContain('role="button"');
  expect(emptyHtml).toContain('aria-label="Attach a receipt"');
  expect(emptyHtml).toContain("Drop a receipt here or browse files");
  expect(emptyHtml).toContain("application/pdf");
  expect(emptyHtml).toContain("10 MiB");
  expect(emptyHtml).not.toContain("Receipts stay private");
  expect(emptyHtml).toContain("md:grid-cols-[minmax(0,58fr)_minmax(0,42fr)]");

  db.sqlite.exec(`
    INSERT INTO ExpenseReceipt (expenseId, storageKey, contentType, size)
    VALUES ('purchase', 'expense-receipts/test-object', 'application/pdf', 1024);
  `);
  const attachedHtml = await (await renderPage()).text();
  expect(attachedHtml).toContain('href="/expenses/purchase/receipt">Download attached receipt');
  expect(attachedHtml).toContain("Replace receipt");
  expect(attachedHtml).toContain("Remove receipt");

  const editResponse = await astro.renderToResponse(ExpenseEditPage, {
    request: new Request("https://quickpantry.app/expenses/purchase/edit"),
    params: { id: "purchase" },
    locals: {
      user: { id: "cook", email: "cook@example.test" },
      session: null,
    } as App.Locals,
    partial: false,
  });
  const editHtml = await editResponse.text();
  expect(editResponse.status).toBe(200);
  expect(editHtml).toContain("/expenses/purchase/receipt?returnTo=edit");
  expect(editHtml).toContain("Drop a receipt here or browse files");
  expect(editHtml).not.toContain("Receipts stay private");
  expect(editHtml).toContain('href="/expenses/purchase/receipt?returnTo=edit">Download attached receipt');
  expect(editHtml).toContain("Replace receipt");
  expect(editHtml).toContain("Remove receipt");
  expect(editHtml).toContain("md:grid-cols-[minmax(0,58fr)_minmax(0,42fr)]");
});
