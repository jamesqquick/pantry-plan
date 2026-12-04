import { z } from "zod";

const noNullCharacters = /^[^\0]*$/;
const dateRangeMessage = "The end date must be on or after the start date.";

export const expenseFiltersSchema = z.object({
  search: z.string().trim().min(1).max(200).regex(noNullCharacters).optional(),
  merchant: z.string().trim().min(1).max(160).regex(noNullCharacters).optional(),
  categoryId: z.string().trim().min(1).max(100).optional(),
  startDate: z.iso.date().optional(),
  endDate: z.iso.date().optional(),
  source: z.enum(["manual", "receipt"]).optional(),
}).refine(({ startDate, endDate }) => !startDate || !endDate || startDate <= endDate, {
  path: ["endDate"], message: dateRangeMessage,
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

const urlSchema = expenseFiltersSchema.safeExtend({
  sort: expenseSortSchema,
  page: z.string().regex(/^[1-9]\d{0,3}$/).transform(Number)
    .pipe(z.number().max(expenseMaxPage)).optional().transform((page) => page ?? 1),
});

const urlKeys = Object.keys(urlSchema.shape) as (keyof typeof urlSchema.shape)[];
export type ExpenseFilterFormValues = Partial<Record<Exclude<keyof typeof urlSchema.shape, "page">, string>>;

export function parseExpenseListUrl(params: URLSearchParams) {
  const values = Object.fromEntries(urlKeys.map((key) => [key, params.get(key)?.trim() || undefined]));
  const formValues: ExpenseFilterFormValues = values;
  if (urlKeys.some((key) => params.getAll(key).length > 1)) {
    return { formValues, error: "Use one value per filter." } as const;
  }
  const result = urlSchema.safeParse(values);
  if (!result.success) {
    const dateError = result.error.issues.find((issue) => issue.path[0] === "endDate" && issue.code === "custom")?.message;
    return { formValues, dateError, error: dateError && result.error.issues.length === 1
      ? "Correct the date range below."
      : "Check the search filters and page number, then try again." } as const;
  }
  return { formValues: result.data, data: result.data } as const;
}

export function expenseListHref(filters: z.output<typeof urlSchema>, page = filters.page) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...filters, page })) {
    if (value === undefined || (key === "sort" && value === "newest") || (key === "page" && value === 1)) continue;
    params.set(key, String(value));
  }
  return params.size ? `/expenses?${params}` : "/expenses";
}
