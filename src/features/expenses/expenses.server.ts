import { createId } from "@paralleldrive/cuid2";
import { and, asc, desc, eq, exists, getTableColumns, gte, isNull, lte, notInArray, or, sql, type SQL } from "drizzle-orm";
import { expense, expenseCategory, expenseCreateRequest, expenseItem, type Db } from "@/db";
import { chunkRows } from "@/db/chunked-insert";
import { calculateExpenseTotals } from "./expense-totals";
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
  invalid_line: "One or more lines do not belong to this expense.",
  invalid_category: "One or more expense categories are unavailable.",
  invalid_state: "Only draft expenses can be confirmed.",
  incomplete: "Enter a merchant, purchase date, and a name for every line before confirming.",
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

export function expenseFilterWhere(db: Db, userId: string, raw?: unknown) {
  const { search, merchant, categoryId, startDate, endDate, source } = expenseFiltersSchema.parse(raw);
  const matchesItem = (predicate: SQL) => exists(db.select({ id: expenseItem.id }).from(expenseItem)
    .where(and(eq(expenseItem.expenseId, expense.id), predicate)));
  const pattern = search && expenseSearchPattern(search);
  return and(
    eq(expense.userId, userId),
    pattern ? or(
      sql`${expense.merchant} LIKE ${pattern} ESCAPE '\\'`,
      matchesItem(sql`${expenseItem.name} LIKE ${pattern} ESCAPE '\\'`),
    ) : undefined,
    merchant ? sql`${expense.merchant} LIKE ${expenseSearchPattern(merchant)} ESCAPE '\\'` : undefined,
    // Category and text qualify the purchase independently; either may match a different line.
    categoryId ? matchesItem(eq(expenseItem.categoryId, categoryId)) : undefined,
    startDate ? gte(expense.purchaseDate, startDate) : undefined,
    endDate ? lte(expense.purchaseDate, endDate) : undefined,
    source ? eq(expense.source, source) : undefined,
  );
}

export function expenseOrderBy(raw?: unknown) {
  const sort = expenseSortSchema.parse(raw);
  const dateOrder = sort === "oldest"
    ? sql`${expense.purchaseDate} ASC NULLS LAST`
    : desc(expense.purchaseDate);
  const totalOrder = sort === "highest" ? desc(expense.transactionTotalMinor)
    : sort === "lowest" ? sql`${expense.transactionTotalMinor} ASC NULLS LAST` : undefined;
  return [...(totalOrder ? [totalOrder] : []), dateOrder, desc(expense.id)];
}

export function listExpenses(db: Db, userId: string, raw?: unknown) {
  const { limit, offset, sort } = expenseListSchema.parse(raw);
  return db.select().from(expense).where(expenseFilterWhere(db, userId, raw))
    .orderBy(...expenseOrderBy(sort)).limit(limit).offset(offset);
}

export async function getExpense(db: Db, userId: string, input: unknown) {
  const { id } = expenseGetSchema.parse(input);
  const owned = ownedExpense(userId, id);
  // Read the header and its lines in one snapshot, including archived labels.
  const [[header], rows] = await db.batch([
    db.select().from(expense).where(owned),
    db.select({ line: expenseItem, categoryName: sql<string | null>`${expenseCategory.name}`.as("categoryName") })
      .from(expenseItem)
      .innerJoin(expense, eq(expense.id, expenseItem.expenseId))
      .leftJoin(expenseCategory, and(
        eq(expenseCategory.id, expenseItem.categoryId),
        or(isNull(expenseCategory.userId), eq(expenseCategory.userId, userId)),
      ))
      .where(owned).orderBy(asc(expenseItem.sortOrder), asc(expenseItem.id)),
  ]);
  if (!header) throw new ExpenseError("not_found");
  return {
    ...header,
    lines: rows.map(({ line, categoryName }) => ({
      ...line, categoryName, adjustments: line.adjustments ?? undefined,
    })),
  };
}

function expenseValues(input: ExpenseEditableInput, status: "draft" | "confirmed") {
  if (status === "confirmed" && (!input.merchant || !input.purchaseDate || input.lines.some((line) => !line.name))) {
    throw new ExpenseError("incomplete");
  }
  const totals = status === "confirmed" ? calculateExpenseTotals(input) : null;
  const header = {
    status,
    merchant: input.merchant ?? null,
    purchaseDate: input.purchaseDate ?? null,
    notes: input.notes ?? null,
    currency: input.currency ?? null,
    sharedAdjustments: input.sharedAdjustments ?? null,
    reportedTotals: input.reportedTotals ?? null,
    subtotalMinor: totals?.subtotalMinor ?? null,
    taxMinor: totals?.taxMinor ?? null,
    discountMinor: totals?.discountMinor ?? null,
    feesMinor: totals?.feesMinor ?? null,
    transactionTotalMinor: totals?.transactionTotalMinor ?? null,
    businessTotalMinor: totals?.businessTotalMinor ?? null,
    revision: createId(),
  };
  const lines = input.lines.map((line, sortOrder) => ({
    id: line.id ?? createId(),
    sortOrder,
    name: line.name ?? null,
    categoryId: line.categoryId ?? null,
    quantityMicros: line.quantityMicros ?? null,
    unitPriceMicros: line.unitPriceMicros ?? null,
    unit: line.unit ?? null,
    lineTotalMinor: totals?.items[sortOrder]?.lineTotalMinor ?? line.lineTotalMinor ?? null,
    reportedLineTotalMinor: line.lineTotalMinor ?? null,
    isBusiness: line.isBusiness ?? null,
    // Keep an explicitly unknown adjustment separate from an omitted one.
    adjustments: line.adjustments === null
      ? { taxMinor: null, discountMinor: null, feesMinor: null }
      : line.adjustments ?? null,
    allocatedTotalMinor: totals?.items[sortOrder]?.allocatedTotalMinor ?? null,
  }));
  return { header, lines };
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
  const { header, lines } = expenseValues(input, input.status);
  const category = input.newCategoryName ? stageExpenseCategory(db, userId, input.newCategoryName) : undefined;
  try {
    await db.batch([
      db.insert(expenseCreateRequest).values({ userId, requestId: input.requestId, requestHash, expenseId: id }),
      db.insert(expense).values({ ...header, id, userId, source: input.source }),
      ...(category ? [category.insert] : []),
      ...chunkRows(lines, 15).map((chunk) =>
        db.insert(expenseItem).values(chunk.map((line) => ({
          ...line, expenseId: id, categoryId: category?.categoryId ?? line.categoryId,
        })))),
    ]);
    return { id };
  } catch (error) {
    // A concurrent save or a retry after a lost response may have committed this request.
    const [saved] = await db.select().from(expenseCreateRequest).where(request);
    if (!saved) return categoryWriteError(error);
    if (saved.requestHash !== requestHash) throw new ExpenseError("request_conflict");
    const [existing] = await db.select({ id: expense.id }).from(expense).where(ownedExpense(userId, saved.expenseId));
    if (!existing) throw new ExpenseError("not_found");
    return existing;
  }
}

type StoredExpense = Awaited<ReturnType<typeof getExpense>>;

async function writeExpense(
  db: Db, userId: string, current: StoredExpense, input: ExpenseEditableInput, status: "draft" | "confirmed",
) {
  const existingIds = new Set(current.lines.map((line) => line.id));
  const keptIds = input.lines.flatMap((line) => line.id === undefined ? [] : [line.id]);
  if (keptIds.some((id) => !existingIds.has(id))) throw new ExpenseError("invalid_line");

  const { header, lines } = expenseValues(input, status);
  const owned = ownedExpense(userId, current.id);
  const version = and(owned, eq(expense.revision, current.revision));
  const headerChanged = exists(db.select({ id: expense.id }).from(expense)
    .where(and(owned, eq(expense.revision, header.revision))));
  const category = input.newCategoryName ? stageExpenseCategory(db, userId, input.newCategoryName, headerChanged) : undefined;
  const child = and(eq(expenseItem.expenseId, current.id), headerChanged);
  const columns = getTableColumns(expenseItem);
  const now = new Date();
  const lineWrites = lines.map(({ id, ...values }) => {
    const line = { ...values, categoryId: category?.categoryId ?? values.categoryId };
    if (existingIds.has(id)) return db.update(expenseItem).set(line).where(and(child, eq(expenseItem.id, id)));

    const row = { ...line, id, expenseId: current.id, createdAt: now, updatedAt: now };
    // Drizzle inserts SELECT results in schema column order. Use its encoders for JSON, booleans and timestamps.
    const fields = (Object.keys(columns) as (keyof typeof columns)[])
      .map((key) => key === "categoryId" && category ? category.categoryId : sql.param(row[key], columns[key]));
    return db.insert(expenseItem).select(sql`SELECT ${sql.join(fields, sql`, `)} WHERE ${headerChanged}`);
  });

  try {
    // Child writes only run if this batch advanced the header to its unique revision.
    const [[changed]] = await db.batch([
      db.update(expense).set(header).where(version).returning({ id: expense.id, revision: expense.revision }),
      ...(category ? [category.insert] : []),
      db.delete(expenseItem).where(and(child, keptIds.length ? notInArray(expenseItem.id, keptIds) : undefined)),
      ...lineWrites,
    ]);
    if (!changed) throw new ExpenseError("stale");
    return changed;
  } catch (error) {
    return categoryWriteError(error);
  }
}

export async function editExpense(db: Db, userId: string, raw: unknown) {
  const input = expenseEditSchema.parse(raw);
  const current = await getExpense(db, userId, { id: input.id });
  if (current.revision !== input.revision) throw new ExpenseError("stale");
  return writeExpense(db, userId, current, input, current.status);
}

export async function confirmExpense(db: Db, userId: string, raw: unknown) {
  const { id, revision } = expenseVersionSchema.parse(raw);
  const current = await getExpense(db, userId, { id });
  if (current.revision !== revision) throw new ExpenseError("stale");
  if (current.status !== "draft") throw new ExpenseError("invalid_state");
  return writeExpense(db, userId, current, {
    ...current,
    lines: current.lines.map((line) => ({ ...line, lineTotalMinor: line.reportedLineTotalMinor })),
  }, "confirmed");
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
