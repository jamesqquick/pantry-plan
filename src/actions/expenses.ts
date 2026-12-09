import { ActionError, defineAction, type ActionAPIContext } from "astro:actions";
import { ZodError } from "zod";
import { type Db } from "@/db";
import { DatabaseTimeoutError } from "@/lib/database-timeout";
import { hasExpenseAccess } from "@/features/expenses/expense-access.server";
import { ExpenseCalculationError } from "@/features/expenses/expense-totals";
import {
  confirmExpense, createExpense, deleteExpense, editExpense, ExpenseError, getExpense, listExpenses,
} from "@/features/expenses/expenses.server";
import {
  expenseCreateSchema, expenseEditSchema, expenseGetSchema, expenseListSchema, expenseVersionSchema,
} from "@/features/expenses/expenses.schemas";
import { getDb, requireUser, throwNotFound } from "./_shared";

function expenseAction<Input, Result>(
  operation: string,
  run: (db: Db, userId: string, input: Input) => Result,
) {
  return async (input: Input, context: ActionAPIContext): Promise<Awaited<Result>> => {
    const user = requireUser(context);
    if (!await hasExpenseAccess(context.locals)) throwNotFound();
    try {
      return await run(getDb(), user.id, input);
    } catch (error) {
      if (error instanceof DatabaseTimeoutError) throw error;
      if (error instanceof ExpenseError) {
        const code = error.code === "not_found" ? "NOT_FOUND"
          : ["stale", "request_conflict", "invalid_state"].includes(error.code) ? "CONFLICT" : "BAD_REQUEST";
        throw new ActionError({ code, message: error.message });
      }
      if (error instanceof ZodError) {
        throw new ActionError({ code: "BAD_REQUEST", message: "Check the expense details and try again." });
      }
      if (error instanceof ExpenseCalculationError) {
        throw new ActionError({ code: "BAD_REQUEST", message: error.message });
      }
      // D1 errors can include SQL parameters containing private purchase details.
      console.error(`Unexpected error in expenses.${operation}`);
      throw new ActionError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Couldn't complete the expense request. Try again.",
      });
    }
  };
}

export const expenses = {
  list: defineAction({ input: expenseListSchema, handler: expenseAction("list", listExpenses) }),
  get: defineAction({ input: expenseGetSchema, handler: expenseAction("get", getExpense) }),
  create: defineAction({ input: expenseCreateSchema, handler: expenseAction("create", createExpense) }),
  edit: defineAction({ input: expenseEditSchema, handler: expenseAction("edit", editExpense) }),
  confirm: defineAction({ input: expenseVersionSchema, handler: expenseAction("confirm", confirmExpense) }),
  delete: defineAction({ input: expenseVersionSchema, handler: expenseAction("delete", deleteExpense) }),
};
