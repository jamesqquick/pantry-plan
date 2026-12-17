import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { createDb } from "@/db";
import { hasExpenseAccess } from "@/features/expenses/expense-access.server";
import { ExpenseExportError, streamConfirmedExpenseCsv } from "@/features/expenses/expense-export.server";
import { currentMonthRange, parseExpenseListUrl } from "@/features/expenses/expense-filters";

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

function exportFilename(date = new Date()) {
  const timestamp = date.toISOString()
    .replaceAll("-", "")
    .replaceAll(":", "")
    .replace("T", "-")
    .replace(".", "-");
  return `quick-pantry-expenses-${timestamp}.csv`;
}

export const GET: APIRoute = async ({ locals, url }) => {
  if (!locals.user || !await hasExpenseAccess(locals)) return errorResponse(404, "Not found");

  try {
    const parsed = parseExpenseListUrl(url.searchParams);
    const filters = !parsed.allTime && !parsed.startDate && !parsed.endDate
      ? { ...parsed, ...currentMonthRange() }
      : parsed;
    const { sort, page: _page, ...criteria } = filters;
    const csv = await streamConfirmedExpenseCsv(createDb(env.DB), locals.user.id, criteria, sort);
    return new Response(csv, {
      headers: {
        ...privateHeaders,
        "Content-Disposition": `attachment; filename="${exportFilename()}"`,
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
