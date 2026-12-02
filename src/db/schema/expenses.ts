import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { cuidPk, createdAt, updatedAt } from "./_shared";
import { user } from "./users";

export const expense = sqliteTable(
  "Expense",
  {
    id: cuidPk(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    merchant: text("merchant"),
    /** Calendar date (YYYY-MM-DD), without a time zone. */
    purchaseDate: text("purchaseDate"),
    notes: text("notes"),
    source: text("source", { enum: ["manual", "receipt"] }).notNull().default("manual"),
    status: text("status", { enum: ["draft", "confirmed"] }).notNull().default("draft"),
    currency: text("currency"),
    subtotalMinor: integer("subtotalMinor"),
    taxMinor: integer("taxMinor"),
    discountMinor: integer("discountMinor"),
    feesMinor: integer("feesMinor"),
    transactionTotalMinor: integer("transactionTotalMinor"),
    businessTotalMinor: integer("businessTotalMinor"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("Expense_userId_purchaseDate_idx").on(t.userId, t.purchaseDate)]
);

export const expenseItem = sqliteTable(
  "ExpenseItem",
  {
    id: cuidPk(),
    // Items inherit ownership from their parent expense.
    expenseId: text("expenseId")
      .notNull()
      .references(() => expense.id, { onDelete: "cascade" }),
    sortOrder: integer("sortOrder").notNull(),
    name: text("name"),
    /** Quantity in millionths of the line's unit. */
    quantityMicros: integer("quantityMicros"),
    unit: text("unit"),
    /** Unit price in millionths of the expense currency's major unit. */
    unitPriceMicros: integer("unitPriceMicros"),
    lineTotalMinor: integer("lineTotalMinor"),
    isBusiness: integer("isBusiness", { mode: "boolean" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("ExpenseItem_expenseId_sortOrder_idx").on(t.expenseId, t.sortOrder)]
);

export type Expense = typeof expense.$inferSelect;
export type ExpenseItem = typeof expenseItem.$inferSelect;
