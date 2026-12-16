import { and, asc, eq, inArray } from "drizzle-orm";
import { expense, expenseReceipt, expenseReceiptCleanup, expenseReceiptSweep, type Db } from "@/db";

export const MAX_EXPENSE_RECEIPT_BYTES = 10 * 1024 * 1024;
export const EXPENSE_RECEIPT_PREFIX = "expense-receipts/";
const CLEANUP_BATCH_SIZE = 50;
const MAX_CLEANUP_BATCHES_PER_RUN = 10;
const SWEEP_PAGE_SIZE = 1000;
const ORPHAN_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const SWEEP_ID = "expense-receipts";

const MIME_EXTENSIONS = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
} as const;

export type ExpenseReceiptContentType = keyof typeof MIME_EXTENSIONS;

const errorMessages = {
  not_found: "Expense not found.",
  invalid_file: "Choose a valid JPEG, PNG, WebP, or PDF receipt.",
  unsupported_type: "Receipt must be a JPEG, PNG, WebP, or PDF file.",
  too_large: "Receipt must be 10 MiB or smaller.",
  save_failed: "The receipt could not be saved. Your existing receipt was kept.",
};

export class ExpenseReceiptError extends Error {
  constructor(readonly code: keyof typeof errorMessages, options?: ErrorOptions) {
    super(errorMessages[code], options);
    this.name = "ExpenseReceiptError";
  }
}

export class ExpenseReceiptMaintenanceError extends Error {
  constructor(readonly operation: string, options?: ErrorOptions) {
    super(`Expense receipt maintenance failed during ${operation}.`, options);
    this.name = "ExpenseReceiptMaintenanceError";
  }
}

function ownedExpense(userId: string, expenseId: string) {
  return and(eq(expense.id, expenseId), eq(expense.userId, userId));
}

export async function hasOwnedExpense(db: Db, userId: string, expenseId: string) {
  const [row] = await db.select({ id: expense.id }).from(expense).where(ownedExpense(userId, expenseId)).limit(1);
  return !!row;
}

export async function getExpenseReceipt(db: Db, userId: string, expenseId: string) {
  const [receipt] = await db.select({
    expenseId: expenseReceipt.expenseId,
    storageKey: expenseReceipt.storageKey,
    contentType: expenseReceipt.contentType,
    size: expenseReceipt.size,
    uploadedAt: expenseReceipt.uploadedAt,
  }).from(expenseReceipt)
    .innerJoin(expense, eq(expense.id, expenseReceipt.expenseId))
    .where(ownedExpense(userId, expenseId)).limit(1);
  return receipt ?? null;
}

function sniffContentType(bytes: Uint8Array): ExpenseReceiptContentType | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes.slice(0, 8).every((byte, index) => byte === [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a][index])) {
    return "image/png";
  }
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return "image/webp";
  if (bytes.length >= 5 && String.fromCharCode(...bytes.slice(0, 5)) === "%PDF-") return "application/pdf";
  return null;
}

function receiptKey() {
  return `${EXPENSE_RECEIPT_PREFIX}${crypto.randomUUID()}`;
}

async function deleteNewObject(bucket: R2Bucket, key: string) {
  try {
    await bucket.delete(key);
  } catch {
    // The hourly orphan sweep retries cleanup without retaining receipt contents in logs.
  }
}

export async function uploadExpenseReceipt(
  db: Db,
  bucket: R2Bucket,
  userId: string,
  expenseId: string,
  file: File,
) {
  if (!await hasOwnedExpense(db, userId, expenseId)) throw new ExpenseReceiptError("not_found");
  if (file.size > MAX_EXPENSE_RECEIPT_BYTES) throw new ExpenseReceiptError("too_large");
  if (file.size === 0) throw new ExpenseReceiptError("invalid_file");

  const bytes = new Uint8Array(await file.arrayBuffer());
  const contentType = sniffContentType(bytes);
  if (!contentType) throw new ExpenseReceiptError("unsupported_type");
  const declaredType = file.type.toLowerCase();
  if (Object.hasOwn(MIME_EXTENSIONS, declaredType) && declaredType !== contentType) {
    throw new ExpenseReceiptError("invalid_file");
  }

  const storageKey = receiptKey();
  let uploaded = false;
  try {
    await bucket.put(storageKey, bytes, { httpMetadata: { contentType } });
    uploaded = true;
    await db.insert(expenseReceipt).values({
      expenseId,
      storageKey,
      contentType,
      size: file.size,
      uploadedAt: new Date(),
    }).onConflictDoUpdate({
      target: expenseReceipt.expenseId,
      set: { storageKey, contentType, size: file.size, uploadedAt: new Date() },
    });
  } catch (cause) {
    if (uploaded) {
      try {
        const [attached] = await db.select({ storageKey: expenseReceipt.storageKey }).from(expenseReceipt)
          .where(eq(expenseReceipt.expenseId, expenseId)).limit(1);
        if (attached?.storageKey === storageKey) return { expenseId, contentType, size: file.size };
        await deleteNewObject(bucket, storageKey);
      } catch {
        // Keep an uncertain object; the orphan sweep can safely remove it later.
      }
    }
    throw new ExpenseReceiptError("save_failed", { cause });
  }

  return { expenseId, contentType, size: file.size };
}

export async function removeExpenseReceipt(db: Db, userId: string, expenseId: string) {
  const owned = await hasOwnedExpense(db, userId, expenseId);
  if (!owned) throw new ExpenseReceiptError("not_found");
  const [removed] = await db.delete(expenseReceipt).where(eq(expenseReceipt.expenseId, expenseId))
    .returning({ expenseId: expenseReceipt.expenseId });
  return !!removed;
}

function receiptHeaders(contentType: ExpenseReceiptContentType, size: number) {
  return new Headers({
    "Cache-Control": "private, no-store",
    "Content-Disposition": `attachment; filename="receipt.${MIME_EXTENSIONS[contentType]}"`,
    "Content-Length": String(size),
    "Content-Security-Policy": "sandbox; default-src 'none'",
    "Content-Type": contentType,
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
  });
}

export async function serveExpenseReceipt(bucket: R2Bucket, receipt: NonNullable<Awaited<ReturnType<typeof getExpenseReceipt>>>, head = false) {
  const headers = receiptHeaders(receipt.contentType, receipt.size);
  if (head) {
    const object = await bucket.head(receipt.storageKey);
    return !object || object.size !== receipt.size
      ? new Response("Not found", { status: 404, headers: {
          "Cache-Control": "private, no-store",
          "Referrer-Policy": "no-referrer",
          "X-Content-Type-Options": "nosniff",
          "X-Robots-Tag": "noindex",
        } })
      : new Response(null, { headers });
  }
  const object = await bucket.get(receipt.storageKey);
  return !object || object.size !== receipt.size
    ? new Response("Not found", { status: 404, headers: {
        "Cache-Control": "private, no-store",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
        "X-Robots-Tag": "noindex",
      } })
    : new Response(object.body, { headers });
}

async function processCleanupQueue(db: Db, bucket: R2Bucket) {
  let removed = 0;
  for (let batch = 0; batch < MAX_CLEANUP_BATCHES_PER_RUN; batch += 1) {
    const queued = await db.select({ storageKey: expenseReceiptCleanup.storageKey })
      .from(expenseReceiptCleanup).orderBy(asc(expenseReceiptCleanup.queuedAt))
      .limit(CLEANUP_BATCH_SIZE);
    if (queued.length === 0) break;

    const keys = queued.map(({ storageKey }) => storageKey);
    await bucket.delete(keys);
    await db.delete(expenseReceiptCleanup).where(inArray(expenseReceiptCleanup.storageKey, keys));
    removed += keys.length;
  }
  return removed;
}

async function sweepOrphans(db: Db, bucket: R2Bucket, now: number) {
  let [state] = await db.select().from(expenseReceiptSweep).where(eq(expenseReceiptSweep.id, SWEEP_ID)).limit(1);
  if (!state) {
    await db.insert(expenseReceiptSweep).values({ id: SWEEP_ID, cursor: null }).onConflictDoNothing();
    [state] = await db.select().from(expenseReceiptSweep).where(eq(expenseReceiptSweep.id, SWEEP_ID)).limit(1);
  }

  const page = await bucket.list({
    prefix: EXPENSE_RECEIPT_PREFIX,
    cursor: state?.cursor ?? undefined,
    limit: SWEEP_PAGE_SIZE,
  });
  const staleKeys = page.objects
    .filter((object) => object.uploaded.getTime() < now - ORPHAN_MAX_AGE_MS)
    .map(({ key }) => key);

  const attached = new Set<string>();
  for (let offset = 0; offset < staleKeys.length; offset += CLEANUP_BATCH_SIZE) {
    const keys = staleKeys.slice(offset, offset + CLEANUP_BATCH_SIZE);
    const rows = await db.select({ storageKey: expenseReceipt.storageKey }).from(expenseReceipt)
      .where(inArray(expenseReceipt.storageKey, keys));
    for (const { storageKey } of rows) attached.add(storageKey);
  }

  const orphanKeys = staleKeys.filter((key) => !attached.has(key));
  if (orphanKeys.length > 0) await bucket.delete(orphanKeys);

  await db.update(expenseReceiptSweep).set({ cursor: page.truncated ? page.cursor : null })
    .where(eq(expenseReceiptSweep.id, SWEEP_ID));
  return orphanKeys.length;
}

export async function reconcileExpenseReceipts(db: Db, bucket: R2Bucket, now = Date.now()) {
  let removedQueued = 0;
  let removedOrphans = 0;
  let cleanupError: unknown;
  try {
    removedQueued = await processCleanupQueue(db, bucket);
  } catch (cause) {
    cleanupError = new ExpenseReceiptMaintenanceError("queued cleanup", { cause });
  }
  try {
    removedOrphans = await sweepOrphans(db, bucket, now);
  } catch (cause) {
    throw new ExpenseReceiptMaintenanceError("orphan sweep", { cause });
  }
  if (cleanupError) throw cleanupError;
  return { removedQueued, removedOrphans };
}
