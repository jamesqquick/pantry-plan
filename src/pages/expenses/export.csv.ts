import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { createDb } from "@/db";
import { hasExpenseAccess } from "@/features/expenses/expense-access.server";
import { ExpenseExportError, streamConfirmedBusinessExpenseCsv } from "@/features/expenses/expense-export.server";
import { parseExpenseListUrl } from "@/features/expenses/expense-filters";

export const prerender = false;

const privateHeaders = {
  "Cache-Control": "private, no-store",
  "Content-Type": "text/plain; charset=utf-8",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex",
};

function errorResponse(status: number, message: string) {
  return new Response(message, { status, headers: privateHeaders });
}

export const GET: APIRoute = async ({ locals, url }) => {
  if (!locals.user || !await hasExpenseAccess(locals)) return errorResponse(404, "Not found");

  try {
    const { sort, page: _page, ...filters } = parseExpenseListUrl(url.searchParams);
    const csv = await streamConfirmedBusinessExpenseCsv(createDb(env.DB), locals.user.id, filters, sort);
    return new Response(csv, {
      headers: {
        ...privateHeaders,
        "Content-Disposition": 'attachment; filename="quick-pantry-expenses.csv"',
        "Content-Type": "text/csv; charset=utf-8",
      },
    });
  } catch (error) {
    if (error instanceof ExpenseExportError) {
      return errorResponse(error.code === "too_many" ? 422 : 503, error.message);
    }
    console.error("Could not export private expenses");
    return errorResponse(503, "The expense download is unavailable. Try again.");
  }
};
