import type { Db } from "@/db";
import { ExpenseError, getExpense } from "./expenses.server";
import { expenseGetSchema } from "./expenses.schemas";

export async function loadExpensePage(db: Db, userId: string, id: string | undefined) {
  const input = expenseGetSchema.safeParse({ id });
  if (!input.success) return null;
  try {
    return await getExpense(db, userId, input.data);
  } catch (error) {
    if (error instanceof ExpenseError && error.code === "not_found") return null;
    throw error;
  }
}

export function getEditableExpenseLine(expense: NonNullable<Awaited<ReturnType<typeof loadExpensePage>>>) {
  const [line] = expense.lines;
  if (expense.source !== "manual" || expense.status !== "confirmed" || expense.currency !== "USD"
    || expense.lines.length !== 1 || !line?.isBusiness || line.lineTotalMinor == null
    || line.quantityMicros != null || line.unitPriceMicros != null || line.unit != null
    || line.adjustments != null || expense.reportedTotals != null
    || Object.values(expense.sharedAdjustments ?? {}).some((amount) => amount !== 0)) return null;
  return line;
}
