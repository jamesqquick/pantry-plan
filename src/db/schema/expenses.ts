import { isNull } from "drizzle-orm";
import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { cuidPk, createdAt, updatedAt } from "./_shared";
import { user } from "./users";
import type { ExpenseAdjustmentInput, ExpenseReportedTotalsInput } from "@/features/expenses/expense-totals";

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
    revision: text("revision").notNull().default(""),
    sharedAdjustments: text("sharedAdjustments", { mode: "json" }).$type<ExpenseAdjustmentInput>(),
    reportedTotals: text("reportedTotals", { mode: "json" }).$type<ExpenseReportedTotalsInput>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("Expense_userId_purchaseDate_idx").on(t.userId, t.purchaseDate)]
);

export const expenseCreateRequest = sqliteTable(
  "ExpenseCreateRequest",
  {
    userId: text("userId").notNull().references(() => user.id, { onDelete: "cascade" }),
    requestId: text("requestId").notNull(),
    requestHash: text("requestHash").notNull(),
    // Keep successful request IDs after expense deletion so late retries cannot recreate it.
    expenseId: text("expenseId").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.requestId] })]
);

export const expenseCategory = sqliteTable(
  "ExpenseCategory",
  {
    id: cuidPk(),
    // A null owner identifies a shared, read-only default.
    userId: text("userId").references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    normalizedName: text("normalizedName").notNull(),
    archivedAt: integer("archivedAt", { mode: "timestamp_ms" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("ExpenseCategory_userId_normalizedName_key").on(t.userId, t.normalizedName),
    uniqueIndex("ExpenseCategory_default_normalizedName_key").on(t.normalizedName).where(isNull(t.userId)),
  ]
);

export const expenseItem = sqliteTable(
  "ExpenseItem",
  {
    id: cuidPk(),
    // Items inherit ownership from their parent expense.
    expenseId: text("expenseId")
      .notNull()
      .references(() => expense.id, { onDelete: "cascade" }),
    categoryId: text("categoryId").references(() => expenseCategory.id),
    sortOrder: integer("sortOrder").notNull(),
    name: text("name"),
    /** Quantity in millionths of the line's unit. */
    quantityMicros: integer("quantityMicros"),
    unit: text("unit"),
    /** Unit price in millionths of the expense currency's major unit. */
    unitPriceMicros: integer("unitPriceMicros"),
    lineTotalMinor: integer("lineTotalMinor"),
    reportedLineTotalMinor: integer("reportedLineTotalMinor"),
    isBusiness: integer("isBusiness", { mode: "boolean" }),
    adjustments: text("adjustments", { mode: "json" }).$type<ExpenseAdjustmentInput>(),
    allocatedTotalMinor: integer("allocatedTotalMinor"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("ExpenseItem_expenseId_sortOrder_idx").on(t.expenseId, t.sortOrder),
    index("ExpenseItem_expenseId_categoryId_idx").on(t.expenseId, t.categoryId),
    index("ExpenseItem_categoryId_idx").on(t.categoryId),
  ]
);

export const expenseReceipt = sqliteTable("ExpenseReceipt", {
  expenseId: text("expenseId")
    .primaryKey()
    .references(() => expense.id, { onDelete: "cascade" }),
  storageKey: text("storageKey").notNull().unique(),
  contentType: text("contentType", { enum: ["image/jpeg", "image/png", "image/webp", "application/pdf"] }).notNull(),
  size: integer("size").notNull(),
  uploadedAt: createdAt().$type<Date>(),
});

export const expenseReceiptCleanup = sqliteTable("ExpenseReceiptCleanup", {
  storageKey: text("storageKey").primaryKey(),
  queuedAt: createdAt(),
});

export const expenseReceiptSweep = sqliteTable("ExpenseReceiptSweep", {
  id: text("id").primaryKey(),
  cursor: text("cursor"),
});

export type Expense = typeof expense.$inferSelect;
export type ExpenseCategory = typeof expenseCategory.$inferSelect;
export type ExpenseItem = typeof expenseItem.$inferSelect;
