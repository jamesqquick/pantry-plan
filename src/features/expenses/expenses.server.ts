import { createId } from "@paralleldrive/cuid2";
import { and, desc, eq, exists, gte, getTableColumns, isNull, or, sql } from "drizzle-orm";
import { expense, expenseCategory, expenseCreateRequest, type Db } from "@/db";
import { stageExpenseCategory } from "./expense-categories.server";
import { expenseFiltersSchema, expenseSortSchema } from "./expense-filters";
import {
  expenseCreateSchema, expenseEditSchema, expenseGetSchema, expenseListSchema, expenseVersionSchema,
  type ExpenseEditableInput,
} from "./expenses.schemas";

const errorMessages = {
  not_found: "Expense not found.",
  stale: "This expense has changed. Reload it before trying again.",
  request_conflict: "This save request was already used for a different expense.",
  invalid_category: "The expense category is unavailable.",
  invalid_state: "Only draft expenses can be confirmed.",
  incomplete: "Enter a merchant, purchase date, and total before confirming.",
};

export class ExpenseError extends Error {
  constructor(readonly code: keyof typeof errorMessages) {
    super(errorMessages[code]);
    this.name = "ExpenseError";
  }
}

function ownedExpense(userId: string, id: string) {
  return and(eq(expense.userId, userId), eq(expense.id, id));
}

function expenseSearchPattern(value: string) {
  return `%${value.replace(/[\\%_]/g, "\\$&")}%`;
}

export function expenseFilterWhere(userId: string, raw?: unknown) {
  const { search, categoryId, startDate, endDate, allTime } = expenseFiltersSchema.parse(raw ?? {});
  const pattern = search && expenseSearchPattern(search);
  return and(
    eq(expense.userId, userId),
    pattern ? or(
      sql`${expense.merchant} LIKE ${pattern} ESCAPE '\\'`,
      sql`${expense.notes} LIKE ${pattern} ESCAPE '\\'`,
    ) : undefined,
    categoryId ? eq(expense.categoryId, categoryId) : undefined,
    !allTime && startDate ? gte(expense.purchaseDate, startDate) : undefined,
    !allTime && endDate ? sql`${expense.purchaseDate} <= ${endDate}` : undefined,
  );
}

export function expenseOrderBy(raw?: unknown) {
  const sort = expenseSortSchema.parse(raw);
  const dateOrder = sort === "oldest"
    ? sql`${expense.purchaseDate} ASC NULLS LAST`
    : desc(expense.purchaseDate);
  const totalOrder = sort === "highest" ? desc(expense.totalMinor)
    : sort === "lowest" ? sql`${expense.totalMinor} ASC NULLS LAST` : undefined;
  return [...(totalOrder ? [totalOrder] : []), dateOrder, desc(expense.id)];
}

export function listExpenses(db: Db, userId: string, raw?: unknown) {
  const { limit, offset, sort } = expenseListSchema.parse(raw);
  return db.select().from(expense).where(expenseFilterWhere(userId, raw))
    .orderBy(...expenseOrderBy(sort)).limit(limit).offset(offset);
}

export async function getExpense(db: Db, userId: string, input: unknown) {
  const { id } = expenseGetSchema.parse(input);
  const [record] = await db.select({
    ...getTableColumns(expense),
    categoryName: sql<string | null>`${expenseCategory.name}`.as("categoryName"),
  }).from(expense).leftJoin(expenseCategory, and(
    eq(expenseCategory.id, expense.categoryId),
    or(isNull(expenseCategory.userId), eq(expenseCategory.userId, userId)),
  )).where(ownedExpense(userId, id));
  if (!record) throw new ExpenseError("not_found");
  return record;
}

function expenseValues(input: ExpenseEditableInput, status: "draft" | "confirmed") {
  if (status === "confirmed" && (!input.merchant || !input.purchaseDate || input.totalMinor === null)) {
    throw new ExpenseError("incomplete");
  }
  return {
    status,
    merchant: input.merchant ?? null,
    purchaseDate: input.purchaseDate ?? null,
    categoryId: input.categoryId ?? null,
    notes: input.notes ?? null,
    currency: input.currency,
    totalMinor: input.totalMinor,
    revision: createId(),
  };
}

function categoryWriteError(error: unknown): never {
  const seen = new Set<Error>();
  for (let cause = error; cause instanceof Error && !seen.has(cause); cause = cause.cause) {
    if (cause.message.includes("Expense category is unavailable")) throw new ExpenseError("invalid_category");
    seen.add(cause);
  }
  throw error;
}

export async function createExpense(db: Db, userId: string, raw: unknown) {
  const input = expenseCreateSchema.parse(raw);
  const request = and(eq(expenseCreateRequest.userId, userId), eq(expenseCreateRequest.requestId, input.requestId));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(input)));
  const requestHash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  const id = createId();
  const header = expenseValues(input, input.status);
  const category = input.newCategoryName ? stageExpenseCategory(db, userId, input.newCategoryName) : undefined;
  try {
    await db.batch([
      db.insert(expenseCreateRequest).values({ userId, requestId: input.requestId, requestHash, expenseId: id }),
      ...(category ? [category.insert] : []),
      db.insert(expense).values({
        ...header, id, userId, categoryId: category?.categoryId ?? input.categoryId ?? null,
      }),
    ]);
    return { id };
  } catch (error) {
    const [saved] = await db.select().from(expenseCreateRequest).where(request);
    if (!saved) return categoryWriteError(error);
    if (saved.requestHash !== requestHash) throw new ExpenseError("request_conflict");
    const [existing] = await db.select({ id: expense.id }).from(expense).where(ownedExpense(userId, saved.expenseId));
    if (!existing) throw new ExpenseError("not_found");
    return existing;
  }
}

export async function editExpense(db: Db, userId: string, raw: unknown) {
  const input = expenseEditSchema.parse(raw);
  const { id, revision } = input;
  const [current] = await db.select({
    revision: expense.revision,
    status: expense.status,
  }).from(expense).where(ownedExpense(userId, id)).limit(1);
  if (!current) throw new ExpenseError("not_found");
  if (current.revision !== revision) throw new ExpenseError("stale");
  const values = expenseValues(input, current.status);
  const currentRevision = exists(db.select({ id: expense.id }).from(expense)
    .where(and(ownedExpense(userId, id), eq(expense.revision, revision))));
  const category = input.newCategoryName
    ? stageExpenseCategory(db, userId, input.newCategoryName, currentRevision)
    : undefined;
  try {
    const update = db.update(expense).set({
      ...values,
      categoryId: category?.categoryId ?? input.categoryId ?? null,
    }).where(and(ownedExpense(userId, id), eq(expense.revision, revision)))
      .returning({ id: expense.id, revision: expense.revision });
    let changed: { id: string; revision: string } | undefined;
    if (category) {
      const [, updated] = await db.batch([category.insert, update]);
      changed = updated[0];
    } else {
      const [updated] = await db.batch([update]);
      changed = updated[0];
    }
    if (!changed) {
      const [existing] = await db.select({ id: expense.id }).from(expense).where(ownedExpense(userId, id));
      throw new ExpenseError(existing ? "stale" : "not_found");
    }
    return changed;
  } catch (error) {
    if (error instanceof ExpenseError) throw error;
    return categoryWriteError(error);
  }
}

export async function confirmExpense(db: Db, userId: string, raw: unknown) {
  const { id, revision } = expenseVersionSchema.parse(raw);
  const [current] = await db.select().from(expense).where(ownedExpense(userId, id));
  if (!current) throw new ExpenseError("not_found");
  if (current.revision !== revision) throw new ExpenseError("stale");
  if (current.status !== "draft") throw new ExpenseError("invalid_state");
  if (!current.merchant || !current.purchaseDate || current.totalMinor === null) throw new ExpenseError("incomplete");
  const [changed] = await db.update(expense).set({ status: "confirmed", revision: createId() })
    .where(and(ownedExpense(userId, id), eq(expense.revision, revision)))
    .returning({ id: expense.id, revision: expense.revision });
  if (!changed) throw new ExpenseError("stale");
  return changed;
}

export async function deleteExpense(db: Db, userId: string, raw: unknown) {
  const { id, revision } = expenseVersionSchema.parse(raw);
  const owned = ownedExpense(userId, id);
  const [removed] = await db.delete(expense).where(and(owned, eq(expense.revision, revision)))
    .returning({ id: expense.id });
  if (removed) return removed;
  const [existing] = await db.select({ id: expense.id }).from(expense).where(owned);
  throw new ExpenseError(existing ? "stale" : "not_found");
}

export async function getExpenseSummary(db: Db, userId: string, raw?: unknown) {
  const totals = await db.select({
    currency: sql<string>`coalesce(${expense.currency}, 'USD')`.as("currency"),
    totalMinor: sql<number>`coalesce(sum(${expense.totalMinor}), 0)`.as("totalMinor"),
    count: sql<number>`count(*)`.as("count"),
  }).from(expense).where(and(
    expenseFilterWhere(userId, raw),
    eq(expense.status, "confirmed"),
  )).groupBy(sql`coalesce(${expense.currency}, 'USD')`).orderBy(sql`coalesce(${expense.currency}, 'USD')`);
  return {
    count: totals.reduce((count, row) => count + row.count, 0),
    totals: totals.map(({ currency, totalMinor, count }) => ({ currency, totalMinor, count })),
  };
}
