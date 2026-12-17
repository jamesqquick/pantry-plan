import { z } from "zod";
import { expenseCategoryNameSchema } from "./expense-category-name";
import {
  expenseFiltersSchema, expenseMaxOffset, expensePageSize, expenseSortSchema,
} from "./expense-filters";
import { expenseTotalSchema } from "./expense-totals";

const id = z.string().trim().min(1).max(100);
const optionalText = (max: number) => z.string().trim().min(1).max(max).nullish();
const currencySchema = z.string().regex(/^[A-Z]{3}$/).default("USD");

const editable = z.object({
  merchant: optionalText(160),
  purchaseDate: z.iso.date().nullish(),
  categoryId: id.nullish(),
  newCategoryName: expenseCategoryNameSchema.optional(),
  notes: optionalText(4000),
  currency: currencySchema,
  totalMinor: expenseTotalSchema,
}).strict().refine(
  (input) => input.newCategoryName === undefined || input.categoryId == null,
  { path: ["newCategoryName"], message: "Choose either an existing category or a new category." },
);

function confirmedExpenseIsComplete(input: z.output<typeof editable> & { status: "draft" | "confirmed" }) {
  return input.status === "draft" || Boolean(input.merchant && input.purchaseDate && input.totalMinor !== null);
}

export const expenseGetSchema = z.object({ id }).strict();
export const expenseVersionSchema = expenseGetSchema.extend({
  revision: z.string().max(100),
});
export const expenseListSchema = expenseFiltersSchema.safeExtend({
  limit: z.number().int().min(1).max(50).default(expensePageSize),
  offset: z.number().int().min(0).max(expenseMaxOffset).default(0),
  sort: expenseSortSchema,
}).strict().prefault({});
export const expenseCreateSchema = editable.extend({
  requestId: id,
  status: z.enum(["draft", "confirmed"]).default("confirmed"),
}).strict().refine(confirmedExpenseIsComplete, {
  path: ["totalMinor"], message: "Enter a merchant, purchase date, and total before confirming.",
});
export const expenseEditSchema = editable.extend(expenseVersionSchema.shape).strict();

export type ExpenseEditableInput = z.output<typeof editable>;
