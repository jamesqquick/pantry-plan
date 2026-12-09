import { z } from "zod";
import { expenseCalculationDraftSchema } from "./expense-totals";
import { expenseCategoryNameSchema } from "./expense-category-name";
import {
  expenseFiltersSchema, expenseMaxOffset, expensePageSize, expenseSortSchema,
} from "./expense-filters";

const id = z.string().trim().min(1).max(100);
const optionalText = (max: number) => z.string().trim().min(1).max(max).nullish();
const draftLine = expenseCalculationDraftSchema.shape.lines.element;

const editable = expenseCalculationDraftSchema.extend({
  merchant: optionalText(160),
  purchaseDate: z.iso.date().nullish(),
  notes: optionalText(4000),
  newCategoryName: expenseCategoryNameSchema.optional(),
  lines: z.array(draftLine.extend({
    id: id.optional(),
    name: optionalText(160),
    categoryId: id.nullish(),
    unit: optionalText(40),
    // No computed allocation fields may enter the write contract.
  }).strict()).max(50).refine((lines) => {
    const ids = lines.flatMap((line) => line.id === undefined ? [] : [line.id]);
    return new Set(ids).size === ids.length;
  }, "An expense line cannot appear more than once."),
});

function canAssignNewCategory(input: z.output<typeof editable>) {
  return input.newCategoryName === undefined || (input.lines.length === 1 && input.lines[0]?.categoryId == null);
}

const newCategoryError = { path: ["newCategoryName"], message: "Select one category for a single-item expense." };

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
  // Retry a failed submission with the same ID and payload.
  requestId: id,
  source: z.enum(["manual", "receipt"]).default("manual"),
  status: z.enum(["draft", "confirmed"]).default("draft"),
}).strict().refine(
  (input) => input.status === "draft" || input.source === "manual",
  { path: ["status"], message: "Save receipt expenses as drafts before confirming them." },
).refine(
  (input) => input.lines.every((line) => line.id === undefined),
  { path: ["lines"], message: "New expenses cannot include existing line IDs." },
).refine(canAssignNewCategory, newCategoryError);
// Replace the complete editable line list. Round-trip reportedLineTotalMinor
// as the lineTotalMinor input; the displayed lineTotalMinor may be calculated.
export const expenseEditSchema = editable.extend(expenseVersionSchema.shape).strict()
  .refine(canAssignNewCategory, newCategoryError);

export type ExpenseEditableInput = z.output<typeof editable>;
