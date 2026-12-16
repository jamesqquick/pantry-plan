import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/d1";
import { createReceiptBucket } from "@/test/receipt-bucket";
import {
  ExpenseReceiptError,
  EXPENSE_RECEIPT_PREFIX,
  getExpenseReceipt,
  MAX_EXPENSE_RECEIPT_BYTES,
  reconcileExpenseReceipts,
  removeExpenseReceipt,
  uploadExpenseReceipt,
} from "./expense-receipts.server";

let db: ReturnType<typeof createTestDb>;
let storage: ReturnType<typeof createReceiptBucket>;

beforeEach(() => {
  db = createTestDb();
  storage = createReceiptBucket();
  db.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('cook', 'Cook', 'cook@example.test');
    INSERT INTO Expense (id, userId, status, currency) VALUES ('purchase', 'cook', 'confirmed', 'USD');
  `);
});

afterEach(() => {
  vi.restoreAllMocks();
  db.sqlite.close();
});

function pdfFile(name = "receipt.pdf") {
  return new File(["%PDF-1.7\nprivate receipt"], name, { type: "application/pdf" });
}

function pngFile(name = "receipt.png") {
  return new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01])], name, {
    type: "image/png",
  });
}

function cleanupKeys() {
  return db.sqlite.prepare("SELECT storageKey FROM ExpenseReceiptCleanup ORDER BY storageKey")
    .all() as { storageKey: string }[];
}

it("stores a private receipt and queues the replaced object without losing the new attachment", async () => {
  await uploadExpenseReceipt(db.db, storage.bucket, "cook", "purchase", pdfFile());
  const original = await getExpenseReceipt(db.db, "cook", "purchase");
  expect(original).toMatchObject({ contentType: "application/pdf", size: pdfFile().size });
  expect(original?.storageKey).toMatch(new RegExp(`^${EXPENSE_RECEIPT_PREFIX}`));
  expect(storage.objects.has(original!.storageKey)).toBe(true);

  await uploadExpenseReceipt(db.db, storage.bucket, "cook", "purchase", pngFile());
  const replacement = await getExpenseReceipt(db.db, "cook", "purchase");
  expect(replacement).toMatchObject({ contentType: "image/png", size: pngFile().size });
  expect(replacement?.storageKey).not.toBe(original?.storageKey);
  expect(cleanupKeys()).toEqual([{ storageKey: original!.storageKey }]);
  expect(storage.objects.has(original!.storageKey)).toBe(true);
  expect(storage.objects.has(replacement!.storageKey)).toBe(true);
});

it("keeps the existing receipt when replacement storage fails", async () => {
  await uploadExpenseReceipt(db.db, storage.bucket, "cook", "purchase", pdfFile());
  const original = await getExpenseReceipt(db.db, "cook", "purchase");
  vi.spyOn(storage.bucket, "put").mockRejectedValueOnce(new Error("storage unavailable"));

  await expect(uploadExpenseReceipt(db.db, storage.bucket, "cook", "purchase", pngFile()))
    .rejects.toMatchObject({ code: "save_failed" });

  expect((await getExpenseReceipt(db.db, "cook", "purchase"))?.storageKey).toBe(original?.storageKey);
  expect(storage.objects.has(original!.storageKey)).toBe(true);
});

it("keeps the existing receipt when the database cannot attach a replacement", async () => {
  await uploadExpenseReceipt(db.db, storage.bucket, "cook", "purchase", pdfFile());
  const original = await getExpenseReceipt(db.db, "cook", "purchase");
  db.sqlite.exec(`
    CREATE TRIGGER reject_receipt_replacement
    BEFORE INSERT ON ExpenseReceipt
    WHEN NEW.contentType = 'image/png'
    BEGIN SELECT RAISE(ABORT, 'test failure'); END;
  `);

  await expect(uploadExpenseReceipt(db.db, storage.bucket, "cook", "purchase", pngFile()))
    .rejects.toMatchObject({ code: "save_failed" });

  expect((await getExpenseReceipt(db.db, "cook", "purchase"))?.storageKey).toBe(original?.storageKey);
  expect(storage.objects.size).toBe(1);
  expect(storage.objects.has(original!.storageKey)).toBe(true);
});

it("recognizes a replacement committed before its database response was lost", async () => {
  await uploadExpenseReceipt(db.db, storage.bucket, "cook", "purchase", pdfFile());
  const original = await getExpenseReceipt(db.db, "cook", "purchase");
  const originalPrepare = db.binding.prepare.bind(db.binding);
  let loseResponse = true;
  vi.spyOn(db.binding, "prepare").mockImplementation((query) => {
    const statement = originalPrepare(query);
    return new Proxy(statement, {
      get(target, property) {
        if (property === "run") {
          return async () => {
            const result = await target.run();
            if (loseResponse && query.toLowerCase().includes("insert into `expensereceipt`")) {
              loseResponse = false;
              throw new Error("response lost after commit");
            }
            return result;
          };
        }
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  });

  await expect(uploadExpenseReceipt(db.db, storage.bucket, "cook", "purchase", pngFile()))
    .resolves.toMatchObject({ contentType: "image/png" });

  const replacement = await getExpenseReceipt(db.db, "cook", "purchase");
  expect(replacement?.storageKey).not.toBe(original?.storageKey);
  expect(storage.objects.has(replacement!.storageKey)).toBe(true);
  expect(cleanupKeys()).toEqual([{ storageKey: original!.storageKey }]);
});

it("validates file size and actual content before storing", async () => {
  const put = vi.spyOn(storage.bucket, "put");
  const oversized = new File([new Uint8Array(MAX_EXPENSE_RECEIPT_BYTES + 1)], "large.pdf", { type: "application/pdf" });
  await expect(uploadExpenseReceipt(db.db, storage.bucket, "cook", "purchase", oversized))
    .rejects.toMatchObject({ code: "too_large" });
  await expect(uploadExpenseReceipt(db.db, storage.bucket, "cook", "purchase", new File(["not a PDF"], "x.pdf", {
    type: "application/pdf",
  }))).rejects.toMatchObject({ code: "unsupported_type" });
  await expect(uploadExpenseReceipt(db.db, storage.bucket, "cook", "purchase", new File(["%PDF-1.7"], "x.pdf", {
    type: "image/jpeg",
  }))).rejects.toMatchObject({ code: "invalid_file" });
  expect(put).not.toHaveBeenCalled();
});

it("accepts a valid receipt when the browser reports a generic MIME type", async () => {
  const genericMimeFile = new File(["%PDF-1.7\\nprivate receipt"], "receipt.pdf", {
    type: "application/octet-stream",
  });

  await uploadExpenseReceipt(db.db, storage.bucket, "cook", "purchase", genericMimeFile);

  expect((await getExpenseReceipt(db.db, "cook", "purchase"))?.contentType).toBe("application/pdf");
});

it("revokes access immediately and queues cleanup on removal and expense deletion", async () => {
  await uploadExpenseReceipt(db.db, storage.bucket, "cook", "purchase", pdfFile());
  const receipt = await getExpenseReceipt(db.db, "cook", "purchase");
  expect(await removeExpenseReceipt(db.db, "cook", "purchase")).toBe(true);
  expect(await getExpenseReceipt(db.db, "cook", "purchase")).toBeNull();
  expect(cleanupKeys()).toEqual([{ storageKey: receipt!.storageKey }]);

  await uploadExpenseReceipt(db.db, storage.bucket, "cook", "purchase", pngFile());
  const secondReceipt = await getExpenseReceipt(db.db, "cook", "purchase");
  db.sqlite.exec("DELETE FROM Expense WHERE id = 'purchase'");
  expect(db.sqlite.prepare("SELECT storageKey FROM ExpenseReceipt").all()).toEqual([]);
  expect(cleanupKeys()).toContainEqual({ storageKey: secondReceipt!.storageKey });

  db.sqlite.exec("INSERT INTO Expense (id, userId, status, currency) VALUES ('account-purchase', 'cook', 'confirmed', 'USD')");
  await uploadExpenseReceipt(db.db, storage.bucket, "cook", "account-purchase", pdfFile());
  const accountReceipt = await getExpenseReceipt(db.db, "cook", "account-purchase");
  db.sqlite.exec("DELETE FROM user WHERE id = 'cook'");
  expect(db.sqlite.prepare("SELECT storageKey FROM ExpenseReceipt WHERE expenseId = 'account-purchase'").all()).toEqual([]);
  expect(cleanupKeys()).toContainEqual({ storageKey: accountReceipt!.storageKey });
});

it("keeps attached objects past 24 hours and deletes only old unattached objects", async () => {
  const now = Date.now();
  await uploadExpenseReceipt(db.db, storage.bucket, "cook", "purchase", pdfFile());
  const attached = await getExpenseReceipt(db.db, "cook", "purchase");
  storage.objects.get(attached!.storageKey)!.uploaded = new Date(now - 26 * 60 * 60 * 1000);
  storage.objects.set(`${EXPENSE_RECEIPT_PREFIX}orphan-old`, {
    key: `${EXPENSE_RECEIPT_PREFIX}orphan-old`, bytes: new Uint8Array([1]), contentType: undefined,
    uploaded: new Date(now - 26 * 60 * 60 * 1000),
  });
  storage.objects.set(`${EXPENSE_RECEIPT_PREFIX}orphan-new`, {
    key: `${EXPENSE_RECEIPT_PREFIX}orphan-new`, bytes: new Uint8Array([1]), contentType: undefined,
    uploaded: new Date(now - 23 * 60 * 60 * 1000),
  });

  const result = await reconcileExpenseReceipts(db.db, storage.bucket, now);

  expect(result.removedOrphans).toBe(1);
  expect(storage.objects.has(attached!.storageKey)).toBe(true);
  expect(storage.objects.has(`${EXPENSE_RECEIPT_PREFIX}orphan-old`)).toBe(false);
  expect(storage.objects.has(`${EXPENSE_RECEIPT_PREFIX}orphan-new`)).toBe(true);
});

it("retains cleanup work for retry when bucket deletion fails", async () => {
  await uploadExpenseReceipt(db.db, storage.bucket, "cook", "purchase", pdfFile());
  await removeExpenseReceipt(db.db, "cook", "purchase");
  vi.spyOn(storage.bucket, "delete").mockRejectedValueOnce(new Error("temporary failure"));

  await expect(reconcileExpenseReceipts(db.db, storage.bucket)).rejects.toMatchObject({
    name: "ExpenseReceiptMaintenanceError",
    operation: "queued cleanup",
  });
  expect(cleanupKeys()).toHaveLength(1);

  await expect(reconcileExpenseReceipts(db.db, storage.bucket)).resolves.toMatchObject({ removedQueued: 1 });
  expect(cleanupKeys()).toEqual([]);
});

it("does not reveal whether a receipt exists for another owner", async () => {
  await uploadExpenseReceipt(db.db, storage.bucket, "cook", "purchase", pdfFile());
  await expect(getExpenseReceipt(db.db, "other", "purchase")).resolves.toBeNull();
  await expect(uploadExpenseReceipt(db.db, storage.bucket, "other", "purchase", pdfFile()))
    .rejects.toBeInstanceOf(ExpenseReceiptError);
});
