import { and, asc, eq, exists, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { expense, expenseCategory, expenseItem, type Db } from "@/db";
import { expenseFiltersSchema, expenseSortSchema } from "./expense-filters";
import { expenseFilterWhere, expenseOrderBy } from "./expenses.server";

export const EXPENSE_CSV_ROW_LIMIT = 10_000;
const LINE_QUERY_CHUNK_SIZE = 80;

const errorMessages = {
  too_many: `This download contains more than ${EXPENSE_CSV_ROW_LIMIT.toLocaleString()} purchases. Narrow the filters and try again.`,
  incomplete: "A confirmed purchase is missing a saved business allocation. Review the expense and try again.",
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
  items: string;
  categories: string;
  businessAmount: string;
  currency: string;
};

type ConfirmedBusinessPurchase = {
  id: string;
  purchaseDate: string | null;
  merchant: string | null;
  currency: string | null;
};

async function findConfirmedBusinessPurchases(
  db: Db,
  userId: string,
  rawFilters?: unknown,
  rawSort?: unknown,
): Promise<ConfirmedBusinessPurchase[]> {
  const filters = expenseFiltersSchema.parse(rawFilters ?? {});
  const sort = expenseSortSchema.parse(rawSort);
  const hasBusinessLine: SQL = exists(db.select({ id: expenseItem.id }).from(expenseItem).where(and(
    eq(expenseItem.expenseId, expense.id),
    eq(expenseItem.isBusiness, true),
  )));
  const purchases = await db.select({
    id: expense.id,
    purchaseDate: expense.purchaseDate,
    merchant: expense.merchant,
    currency: expense.currency,
  }).from(expense).where(and(
    expenseFilterWhere(db, userId, filters),
    eq(expense.status, "confirmed"),
    hasBusinessLine,
  )).orderBy(...expenseOrderBy(sort)).limit(EXPENSE_CSV_ROW_LIMIT + 1);

  if (purchases.length > EXPENSE_CSV_ROW_LIMIT) throw new ExpenseExportError("too_many");
  return purchases;
}

function selectBusinessLines(db: Db, userId: string, ids: string[]) {
  return db.select({
    expenseId: expenseItem.expenseId,
    name: expenseItem.name,
    categoryName: sql<string | null>`${expenseCategory.name}`.as("categoryName"),
    allocatedTotalMinor: expenseItem.allocatedTotalMinor,
  }).from(expenseItem)
    .innerJoin(expense, and(eq(expense.id, expenseItem.expenseId), eq(expense.userId, userId)))
    .leftJoin(expenseCategory, and(
      eq(expenseCategory.id, expenseItem.categoryId),
      or(isNull(expenseCategory.userId), eq(expenseCategory.userId, userId)),
    ))
    .where(and(inArray(expenseItem.expenseId, ids), eq(expenseItem.isBusiness, true)))
    .orderBy(asc(expenseItem.sortOrder), asc(expenseItem.id));
}

async function rowsForPurchases(db: Db, userId: string, purchases: ConfirmedBusinessPurchase[]) {
  if (purchases.length === 0) return [];
  const purchaseIds = purchases.map(({ id }) => id);
  const lineQueries: ReturnType<typeof selectBusinessLines>[] = [];
  for (let offset = 0; offset < purchaseIds.length; offset += LINE_QUERY_CHUNK_SIZE) {
    lineQueries.push(selectBusinessLines(db, userId, purchaseIds.slice(offset, offset + LINE_QUERY_CHUNK_SIZE)));
  }
  const [firstLineQuery, ...otherLineQueries] = lineQueries;
  const lineGroups = await db.batch([firstLineQuery!, ...otherLineQueries]);

  const byPurchase = new Map(purchaseIds.map((id) => [id, {
    items: [] as string[],
    categories: [] as string[],
    businessTotalMinor: 0,
  }]));
  for (const lines of lineGroups) {
    for (const line of lines) {
      const purchase = byPurchase.get(line.expenseId);
      if (!purchase || line.allocatedTotalMinor === null) throw new ExpenseExportError("incomplete");
      if (line.name) purchase.items.push(line.name);
      const category = line.categoryName ?? "Uncategorized";
      if (!purchase.categories.includes(category)) purchase.categories.push(category);
      purchase.businessTotalMinor += line.allocatedTotalMinor;
    }
  }

  return purchases.map((purchase) => {
    const saved = byPurchase.get(purchase.id);
    if (!saved || saved.items.length === 0 || purchase.currency === null) throw new ExpenseExportError("incomplete");
    return {
      purchaseDate: purchase.purchaseDate ?? "",
      merchant: purchase.merchant ?? "",
      items: saved.items.join("; "),
      categories: saved.categories.join("; "),
      businessAmount: minorToDecimal(saved.businessTotalMinor),
      currency: purchase.currency,
    } satisfies ExpenseCsvRow;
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

const CSV_HEADER = `\uFEFF${["Purchase date", "Merchant", "Items", "Categories", "Business amount", "Currency"]
  .map(safeCell).join(",")}\r\n`;

function expenseRowToCsvLine(row: ExpenseCsvRow) {
  return [row.purchaseDate, row.merchant, row.items, row.categories, row.businessAmount, row.currency]
    .map(safeCell).join(",") + "\r\n";
}

export async function streamConfirmedBusinessExpenseCsv(
  db: Db,
  userId: string,
  rawFilters?: unknown,
  rawSort?: unknown,
): Promise<ReadableStream<Uint8Array>> {
  const purchases = await findConfirmedBusinessPurchases(db, userId, rawFilters, rawSort);
  const encoder = new TextEncoder();
  let headerPending = true;
  let purchaseOffset = 0;
  let rows: ExpenseCsvRow[] = [];
  let rowOffset = 0;

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        if (headerPending) {
          headerPending = false;
          controller.enqueue(encoder.encode(CSV_HEADER));
          return;
        }

        if (rowOffset >= rows.length && purchaseOffset < purchases.length) {
          const chunk = purchases.slice(purchaseOffset, purchaseOffset + LINE_QUERY_CHUNK_SIZE);
          purchaseOffset += chunk.length;
          rows = await rowsForPurchases(db, userId, chunk);
          rowOffset = 0;
        }

        if (rowOffset < rows.length) {
          controller.enqueue(encoder.encode(expenseRowToCsvLine(rows[rowOffset++]!)));
          return;
        }
        controller.close();
      } catch (error) {
        controller.error(error);
      }
    },
  }, { highWaterMark: 1 });
}
