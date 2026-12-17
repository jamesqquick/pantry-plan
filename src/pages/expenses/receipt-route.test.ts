import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/d1";
import { createReceiptBucket } from "@/test/receipt-bucket";
import {
  getExpenseReceipt,
  MAX_EXPENSE_RECEIPT_BYTES,
  uploadExpenseReceipt,
} from "@/features/expenses/expense-receipts.server";
import { GET, POST } from "./[id]/receipt";

const runtime = vi.hoisted(() => ({ env: {} as Cloudflare.Env }));
const access = vi.hoisted(() => ({
  allowed: true,
  check: vi.fn(async () => true),
}));
vi.mock("cloudflare:workers", () => runtime);
vi.mock("@/features/expenses/expense-access.server", () => ({
  hasExpenseAccess: access.check,
}));

let db: ReturnType<typeof createTestDb>;
let storage: ReturnType<typeof createReceiptBucket>;

beforeEach(() => {
  db = createTestDb();
  storage = createReceiptBucket();
  runtime.env.DB = db.binding;
  runtime.env.EXPENSE_RECEIPTS = storage.bucket;
  access.allowed = true;
  access.check.mockImplementation(async () => access.allowed);
  db.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES
      ('cook', 'Cook', 'cook@example.test'), ('other', 'Other', 'other@example.test');
    INSERT INTO Expense (id, userId, status, currency) VALUES ('purchase', 'cook', 'confirmed', 'USD');
  `);
});

afterEach(() => {
  vi.restoreAllMocks();
  db.sqlite.close();
});

function context(userId: string, request = new Request("https://quickpantry.app/expenses/purchase/receipt")) {
  return {
    params: { id: "purchase" },
    locals: {
      user: { id: userId, email: `${userId}@example.test`, emailVerified: true, role: "USER" },
      session: null,
    } as App.Locals,
    url: new URL(request.url),
    request,
  } as unknown as Parameters<typeof GET>[0];
}

function receiptForm() {
  const form = new FormData();
  form.set("intent", "upload");
  form.set("receipt", new File(["%PDF-1.7 private receipt"], "receipt.pdf", { type: "application/pdf" }));
  return form;
}

it("requires the expense beta gate and hides another owner's receipt", async () => {
  await uploadExpenseReceipt(db.db, storage.bucket, "cook", "purchase", new File(["%PDF-1.7"], "r.pdf", {
    type: "application/pdf",
  }));
  const get = vi.spyOn(storage.bucket, "get");

  access.allowed = false;
  expect((await GET(context("cook"))).status).toBe(404);
  access.allowed = true;
  expect((await GET(context("other"))).status).toBe(404);
  expect(get).not.toHaveBeenCalled();
});

it("only lets the owner upload and serves an authorized attachment as a private download", async () => {
  const put = vi.spyOn(storage.bucket, "put");
  const foreignRequest = new Request("https://quickpantry.app/expenses/purchase/receipt", {
    method: "POST",
    body: receiptForm(),
  });
  expect((await POST(context("other", foreignRequest))).status).toBe(404);
  expect(put).not.toHaveBeenCalled();

  const ownerRequest = new Request("https://quickpantry.app/expenses/purchase/receipt", {
    method: "POST",
    body: receiptForm(),
  });
  const saved = await POST(context("cook", ownerRequest));
  expect(saved.status).toBe(303);
  expect(saved.headers.get("Location")).toBe("/expenses/purchase?receipt=uploaded");

  const receipt = await getExpenseReceipt(db.db, "cook", "purchase");
  const download = await GET(context("cook"));
  expect(download.status).toBe(200);
  expect(download.headers.get("Cache-Control")).toBe("private, no-store");
  expect(download.headers.get("Content-Disposition")).toBe('attachment; filename="receipt.pdf"');
  expect(download.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(await download.text()).toBe("%PDF-1.7 private receipt");
  expect(receipt?.storageKey).toBeTruthy();
});

it("returns to the edit page after receipt uploads", async () => {
  const request = new Request("https://quickpantry.app/expenses/purchase/receipt?returnTo=edit", {
    method: "POST",
    body: receiptForm(),
  });

  const response = await POST(context("cook", request));

  expect(response.status).toBe(303);
  expect(response.headers.get("Location")).toBe("/expenses/purchase/edit?receipt=uploaded");
});

it("removes the metadata reference before redirecting so access is revoked", async () => {
  await uploadExpenseReceipt(db.db, storage.bucket, "cook", "purchase", new File(["%PDF-1.7"], "r.pdf", {
    type: "application/pdf",
  }));
  const form = new FormData();
  form.set("intent", "remove");
  const request = new Request("https://quickpantry.app/expenses/purchase/receipt?returnTo=edit", { method: "POST", body: form });

  const response = await POST(context("cook", request));

  expect(response.headers.get("Location")).toBe("/expenses/purchase/edit?receipt=removed");
  expect(await getExpenseReceipt(db.db, "cook", "purchase")).toBeNull();
});

it("bounds multipart bodies when content-length is absent", async () => {
  const request = new Request("https://quickpantry.app/expenses/purchase/receipt", {
    method: "POST",
    headers: { "Content-Type": "multipart/form-data; boundary=large-request" },
    body: new Blob([new Uint8Array(MAX_EXPENSE_RECEIPT_BYTES + 64 * 1024 + 1)]),
  });
  expect(request.headers.has("content-length")).toBe(false);

  const response = await POST(context("cook", request));

  expect(response.status).toBe(303);
  expect(response.headers.get("Location")).toBe("/expenses/purchase?receiptError=too_large");
  expect(storage.objects.size).toBe(0);
});
