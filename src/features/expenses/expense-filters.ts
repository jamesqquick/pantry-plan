import { z } from "zod";

const noNullCharacters = /^[^\0]*$/;

export const expenseFiltersSchema = z.object({
  search: z.string().trim().min(1).max(200).regex(noNullCharacters).optional(),
  merchant: z.string().trim().min(1).max(160).regex(noNullCharacters).optional(),
  categoryId: z.string().trim().min(1).max(100).optional(),
  startDate: z.iso.date().optional(),
  endDate: z.iso.date().optional(),
  source: z.enum(["manual", "receipt"]).optional(),
}).refine(({ startDate, endDate }) => !startDate || !endDate || startDate <= endDate, {
  path: ["endDate"], message: "The end date must be on or after the start date.",
});

export type ExpenseFilters = z.output<typeof expenseFiltersSchema>;

export const expenseSortSchema = z.enum(["newest", "oldest", "highest", "lowest"]).default("newest");
export const expenseSortLabels: Record<z.output<typeof expenseSortSchema>, string> = {
  newest: "Newest first",
  oldest: "Oldest first",
  highest: "Highest total",
  lowest: "Lowest total",
};

export const expensePageSize = 25;
export const expenseMaxOffset = 10_000;
export const expenseMaxPage = Math.floor(expenseMaxOffset / expensePageSize) + 1;

const { search, categoryId, startDate, endDate } = expenseFiltersSchema.shape;
const urlSchema = z.object({
  search: search.catch(undefined),
  categoryId: categoryId.catch(undefined),
  startDate: startDate.catch(undefined),
  endDate: endDate.catch(undefined),
  sort: expenseSortSchema.catch("newest"),
  page: z.string().regex(/^[1-9]\d{0,3}$/).transform(Number)
    .pipe(z.number().max(expenseMaxPage)).optional().transform((page) => page ?? 1).catch(1),
}).transform((filters) => {
  if (filters.startDate && filters.endDate && filters.endDate < filters.startDate) {
    return { ...filters, endDate: undefined, page: 1 };
  }
  return filters;
});

const urlKeys = ["search", "categoryId", "startDate", "endDate", "sort", "page"] as const;
export type ExpenseListFilters = z.output<typeof urlSchema>;

export function parseExpenseListUrl(params: URLSearchParams) {
  return urlSchema.parse(Object.fromEntries(urlKeys.map((key) => {
    const values = params.getAll(key);
    return [key, values.length === 1 ? values[0]?.trim() || undefined : undefined];
  })));
}

export function expenseListHref(filters: z.output<typeof urlSchema>, page = filters.page) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...filters, page })) {
    if (value === undefined || (key === "sort" && value === "newest") || (key === "page" && value === 1)) continue;
    params.set(key, String(value));
  }
  return params.size ? `/expenses?${params}` : "/expenses";
}
