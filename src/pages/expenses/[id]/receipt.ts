import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { createDb } from "@/db";
import { hasExpenseAccess } from "@/features/expenses/expense-access.server";
import {
  ExpenseReceiptError,
  getExpenseReceipt,
  hasOwnedExpense,
  MAX_EXPENSE_RECEIPT_BYTES,
  removeExpenseReceipt,
  serveExpenseReceipt,
  uploadExpenseReceipt,
} from "@/features/expenses/expense-receipts.server";

export const prerender = false;
const MAX_RECEIPT_REQUEST_BYTES = MAX_EXPENSE_RECEIPT_BYTES + 64 * 1024;

const responseHeaders = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

function notFound() {
  return new Response("Not found", {
    status: 404,
    headers: { ...responseHeaders, "X-Robots-Tag": "noindex" },
  });
}

function redirectToExpense(id: string, result: string, returnTo: "detail" | "edit" = "detail") {
  return new Response(null, {
    status: 303,
    headers: {
      ...responseHeaders,
      Location: `/expenses/${encodeURIComponent(id)}${returnTo === "edit" ? "/edit" : ""}?${result}`,
    },
  });
}

class ReceiptRequestTooLargeError extends Error {
  constructor() {
    super("Expense receipt request exceeds the upload limit.");
    this.name = "ReceiptRequestTooLargeError";
  }
}

async function boundedFormData(request: Request) {
  const contentType = request.headers.get("content-type");
  if (!request.body || !contentType?.toLowerCase().startsWith("multipart/form-data;")) {
    throw new ExpenseReceiptError("invalid_file");
  }

  const reader = request.body.getReader();
  let size = 0;
  let bodyTooLarge = false;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) {
        controller.close();
        return;
      }
      size += value.byteLength;
      if (size > MAX_RECEIPT_REQUEST_BYTES) {
        bodyTooLarge = true;
        const error = new ReceiptRequestTooLargeError();
        controller.error(error);
        try {
          await reader.cancel(error);
        } catch {
          // The request stream is already errored; its body is not parsed further.
        }
        return;
      }
      controller.enqueue(value);
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });

  try {
    return await new Response(body, { headers: { "Content-Type": contentType } }).formData();
  } catch (cause) {
    if (bodyTooLarge) throw new ReceiptRequestTooLargeError();
    throw new ExpenseReceiptError("invalid_file", { cause });
  }
}

async function canManage(locals: App.Locals, id: string) {
  return !!locals.user && await hasExpenseAccess(locals) && await hasOwnedExpense(createDb(env.DB), locals.user.id, id);
}

export const GET: APIRoute = async ({ params, locals }) => {
  const id = params.id;
  if (!id || !locals.user || !await hasExpenseAccess(locals)) return notFound();

  try {
    const receipt = await getExpenseReceipt(createDb(env.DB), locals.user.id, id);
    if (!receipt) return notFound();
    return await serveExpenseReceipt(env.EXPENSE_RECEIPTS, receipt);
  } catch {
    console.error("Could not serve private expense receipt");
    return new Response("Receipt unavailable", { status: 503, headers: responseHeaders });
  }
};

export const HEAD: APIRoute = async ({ params, locals }) => {
  const id = params.id;
  if (!id || !locals.user || !await hasExpenseAccess(locals)) return notFound();

  try {
    const receipt = await getExpenseReceipt(createDb(env.DB), locals.user.id, id);
    if (!receipt) return notFound();
    return await serveExpenseReceipt(env.EXPENSE_RECEIPTS, receipt, true);
  } catch {
    console.error("Could not check private expense receipt");
    return new Response(null, { status: 503, headers: responseHeaders });
  }
};

export const POST: APIRoute = async ({ params, locals, request, url }) => {
  const id = params.id;
  if (!id || !locals.user || !await hasExpenseAccess(locals)) return notFound();

  const returnTo = url.searchParams.get("returnTo") === "edit" ? "edit" : "detail";
  const db = createDb(env.DB);
  try {
    if (!await canManage(locals, id)) return notFound();
    const contentLength = Number(request.headers.get("content-length"));
    if (Number.isFinite(contentLength) && contentLength > MAX_RECEIPT_REQUEST_BYTES) {
      await request.body?.cancel().catch(() => undefined);
      return redirectToExpense(id, "receiptError=too_large");
    }

    const form = await boundedFormData(request);
    if (form.get("intent") === "remove") {
      await removeExpenseReceipt(db, locals.user.id, id);
      return redirectToExpense(id, "receipt=removed", returnTo);
    }
    if (form.get("intent") !== "upload") return redirectToExpense(id, "receiptError=invalid_file", returnTo);

    const files = form.getAll("receipt");
    const [file] = files;
    if (files.length !== 1 || !(file instanceof File)) return redirectToExpense(id, "receiptError=invalid_file", returnTo);
    await uploadExpenseReceipt(db, env.EXPENSE_RECEIPTS, locals.user.id, id, file);
    return redirectToExpense(id, "receipt=uploaded", returnTo);
  } catch (error) {
    if (error instanceof ExpenseReceiptError && error.code === "not_found") return notFound();
    if (error instanceof ExpenseReceiptError) return redirectToExpense(id, `receiptError=${error.code}`, returnTo);
    if (error instanceof ReceiptRequestTooLargeError) return redirectToExpense(id, "receiptError=too_large", returnTo);
    console.error("Could not update private expense receipt");
    return new Response("Receipt update unavailable", { status: 503, headers: responseHeaders });
  }
};
