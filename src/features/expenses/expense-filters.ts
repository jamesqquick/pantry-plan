import { z } from "zod";

const noNullCharacters = /^[^\0]*$/;

export const expenseFiltersSchema = z.object({
  search: z.string().trim().min(1).max(200).regex(noNullCharacters).optional(),
  categoryId: z.string().trim().min(1).max(100).optional(),
  startDate: z.iso.date().optional(),
  endDate: z.iso.date().optional(),
  allTime: z.boolean().default(false),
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

export type ExpenseListFilters = {
  search?: string;
  categoryId?: string;
  startDate?: string;
  endDate?: string;
  allTime: boolean;
  sort: z.output<typeof expenseSortSchema>;
  page: number;
};

const { search, categoryId, startDate, endDate } = expenseFiltersSchema.shape;
const urlSchema = z.object({
  search: search.catch(undefined),
  categoryId: categoryId.catch(undefined),
  startDate: startDate.catch(undefined),
  endDate: endDate.catch(undefined),
  allTime: z.literal("1").transform(() => true).optional().catch(undefined),
  sort: expenseSortSchema.catch("newest"),
  page: z.string().regex(/^[1-9]\d{0,3}$/).transform(Number)
    .pipe(z.number().max(expenseMaxPage)).optional().transform((page) => page ?? 1).catch(1),
}).transform((filters) => {
  if (filters.startDate && filters.endDate && filters.endDate < filters.startDate) {
    return { ...filters, endDate: undefined, page: 1 };
  }
  if (filters.allTime) return { ...filters, startDate: undefined, endDate: undefined };
  return { ...filters, allTime: false };
});

const urlKeys = ["search", "categoryId", "startDate", "endDate", "allTime", "sort", "page"] as const;

function localDateValue(date: Date) {
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function currentMonthRange(now = new Date()) {
  const first = new Date(now.getFullYear(), now.getMonth(), 1);
  const last = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  return { startDate: localDateValue(first), endDate: localDateValue(last) };
}

export function parseExpenseListUrl(params: URLSearchParams) {
  const filters = urlSchema.parse(Object.fromEntries(urlKeys.map((key) => {
    const values = params.getAll(key);
    return [key, values.length === 1 ? values[0]?.trim() || undefined : undefined];
  })));
  return { ...filters, allTime: Boolean(filters.allTime) };
}

export function expenseListHref(filters: ExpenseListFilters, page = filters.page) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...filters, page })) {
    if (value === undefined || value === false || (key === "sort" && value === "newest") || (key === "page" && value === 1)) continue;
    if (key === "allTime" && value === true) params.set(key, "1");
    else if (key !== "allTime") params.set(key, String(value));
  }
  return params.size ? `/expenses?${params}` : "/expenses";
}
