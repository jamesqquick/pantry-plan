import { handle } from "@astrojs/cloudflare/handler";
import { createDb } from "./db";
import { reconcileExpenseReceipts } from "./features/expenses/expense-receipts.server";

export default {
  fetch: handle,
  scheduled(_controller, workerEnv, context) {
    context.waitUntil(
      reconcileExpenseReceipts(createDb(workerEnv.DB), workerEnv.EXPENSE_RECEIPTS).catch(() => {
        console.error("Expense receipt maintenance failed");
      }),
    );
  },
} satisfies ExportedHandler<Cloudflare.Env>;
