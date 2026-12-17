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

export function canEditExpense(expense: NonNullable<Awaited<ReturnType<typeof loadExpensePage>>>) {
  return expense.status === "confirmed" && expense.currency === "USD" && expense.totalMinor !== null;
}
