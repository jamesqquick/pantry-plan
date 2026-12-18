import { and, eq, isNull, or, sql, type SQL } from "drizzle-orm";
import { expense, expenseCategory, type Db } from "@/db";
import { expenseFiltersSchema, expenseSortSchema } from "./expense-filters";
import { expenseFilterWhere, expenseOrderBy } from "./expenses.server";

export const EXPENSE_CSV_ROW_LIMIT = 10_000;

const errorMessages = {
  too_many: `This download contains more than ${EXPENSE_CSV_ROW_LIMIT.toLocaleString()} purchases. Narrow the filters and try again.`,
  incomplete: "A confirmed purchase is missing its total. Review the expense and try again.",
};

export class ExpenseExportError extends Error {
  constructor(readonly code: keyof typeof errorMessages) {
    super(errorMessages[code]);
    this.name = "ExpenseExportError";
  }
}

type ExpenseCsvRow = {
  purchaseDate: string;
  merchant: string;
  category: string;
  notes: string;
  amount: string;
  currency: string;
};

async function findConfirmedExpenses(
  db: Db,
  userId: string,
  rawFilters?: unknown,
  rawSort?: unknown,
): Promise<ExpenseCsvRow[]> {
  const filters = expenseFiltersSchema.parse(rawFilters ?? {});
  const sort = expenseSortSchema.parse(rawSort);
  const confirmed: SQL = eq(expense.status, "confirmed");
  const purchases = await db.select({
    purchaseDate: expense.purchaseDate,
    merchant: expense.merchant,
    category: sql<string | null>`${expenseCategory.name}`.as("category"),
    notes: expense.notes,
    totalMinor: expense.totalMinor,
    currency: expense.currency,
  }).from(expense).leftJoin(expenseCategory, and(
    eq(expenseCategory.id, expense.categoryId),
    or(isNull(expenseCategory.userId), eq(expenseCategory.userId, userId)),
  )).where(and(
    expenseFilterWhere(userId, filters),
    confirmed,
  )).orderBy(...expenseOrderBy(sort)).limit(EXPENSE_CSV_ROW_LIMIT + 1);

  if (purchases.length > EXPENSE_CSV_ROW_LIMIT) throw new ExpenseExportError("too_many");
  return purchases.map((purchase) => {
    if (purchase.totalMinor === null) throw new ExpenseExportError("incomplete");
    return {
      purchaseDate: purchase.purchaseDate ?? "",
      merchant: purchase.merchant ?? "",
      category: purchase.category ?? "Uncategorized",
      notes: purchase.notes ?? "",
      amount: minorToDecimal(purchase.totalMinor),
      currency: purchase.currency ?? "USD",
    };
  });
}

function minorToDecimal(amount: number) {
  if (!Number.isSafeInteger(amount) || amount < 0) throw new ExpenseExportError("incomplete");
  const minor = BigInt(amount);
  const major = minor / 100n;
  const remainder = (minor % 100n).toString().padStart(2, "0");
  return `${major}.${remainder}`;
}

function safeCell(value: string) {
  const neutralized = /^[\u0000-\u0020\uFEFF]*[=+\-@]/.test(value) ? `'${value}` : value;
  return `"${neutralized.replaceAll('"', '""')}"`;
}

const CSV_HEADER = `\uFEFF${["Purchase date", "Merchant", "Category", "Notes", "Amount", "Currency"]
  .map(safeCell).join(",")}\r\n`;

function expenseRowToCsvLine(row: ExpenseCsvRow) {
  return [row.purchaseDate, row.merchant, row.category, row.notes, row.amount, row.currency]
    .map(safeCell).join(",") + "\r\n";
}

export async function streamConfirmedExpenseCsv(
  db: Db,
  userId: string,
  rawFilters?: unknown,
  rawSort?: unknown,
): Promise<ReadableStream<Uint8Array>> {
  const rows = await findConfirmedExpenses(db, userId, rawFilters, rawSort);
  const encoder = new TextEncoder();
  let headerPending = true;
  let rowOffset = 0;

  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (headerPending) {
        headerPending = false;
        controller.enqueue(encoder.encode(CSV_HEADER));
        return;
      }
      if (rowOffset < rows.length) {
        controller.enqueue(encoder.encode(expenseRowToCsvLine(rows[rowOffset++]!)));
        return;
      }
      controller.close();
    },
  }, { highWaterMark: 1 });
}
