import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import { expense, expenseCategory, expenseItem, user } from "@/db";
import { createTestDb } from "@/test/d1";
import {
  archiveExpenseCategory,
  createExpenseCategory,
  listExpenseCategories,
  renameExpenseCategory,
} from "./expense-categories.server";
import { createExpense, editExpense, getExpense } from "./expenses.server";

let test: ReturnType<typeof createTestDb>;

beforeEach(async () => {
  test = createTestDb();
  await test.db.insert(user).values([
    { id: "cook", name: "Cook", email: "cook@example.test" },
    { id: "other", name: "Other", email: "other@example.test" },
  ]);
});

afterEach(() => { test?.sqlite.close(); });

const purchase = {
  merchant: "Market",
  purchaseDate: "2026-12-01",
  currency: "USD",
  sharedAdjustments: { taxMinor: 0, discountMinor: 0, feesMinor: 0 },
  lines: [{ name: "Booth", lineTotalMinor: 4500, isBusiness: true }],
};

it("saves categories with the expense, reusing normalized matches and retrying without duplicates", async () => {
  const { db } = test;
  const input = { ...purchase, status: "confirmed", requestId: "purchase", newCategoryName: " Market  fees " };
  const saved = await createExpense(db, "cook", input);
  await expect(createExpense(db, "cook", input)).resolves.toEqual(saved);
  const current = await getExpense(db, "cook", saved);
  expect(current.lines[0]).toMatchObject({ categoryName: "Market fees" });

  const second = await createExpense(db, "cook", { ...input, requestId: "another", newCategoryName: "MARKET FEES" });
  expect((await getExpense(db, "cook", second)).lines[0]?.categoryId).toBe(current.lines[0]?.categoryId);

  await editExpense(db, "cook", {
    ...purchase, ...saved, revision: current.revision, newCategoryName: "Ｐａｃｋａｇｉｎｇ",
    lines: [{ ...purchase.lines[0], id: current.lines[0]!.id }],
  });
  expect((await getExpense(db, "cook", saved)).lines[0]).toMatchObject({
    id: current.lines[0]!.id, categoryId: "default-packaging", categoryName: "Packaging",
  });

  await expect(editExpense(db, "cook", {
    ...purchase, ...saved, revision: current.revision, newCategoryName: "Unused",
  })).rejects.toMatchObject({ code: "stale" });

  const edited = await getExpense(db, "cook", saved);
  await editExpense(db, "cook", {
    ...purchase, ...saved, revision: edited.revision, newCategoryName: "Booth rental",
    lines: [{ ...purchase.lines[0], id: edited.lines[0]!.id }],
  });
  expect((await getExpense(db, "cook", saved)).lines[0]).toMatchObject({
    id: edited.lines[0]!.id, categoryName: "Booth rental",
  });
  expect((await listExpenseCategories(db, "cook")).filter(({ userId }) => userId)).toMatchObject([
    { name: "Booth rental" }, { name: "Market fees" },
  ]);
});

it("rolls back a new category when the expense write fails and rejects archived names", async () => {
  const { db } = test;
  const archived = await createExpenseCategory(db, "cook", "Archived fees");
  await archiveExpenseCategory(db, "cook", archived.id);
  const input = { ...purchase, status: "confirmed", requestId: "purchase" };
  await expect(createExpense(db, "cook", { ...input, newCategoryName: "archived fees" }))
    .rejects.toMatchObject({ code: "invalid_category" });
  expect(await db.select().from(expense)).toEqual([]);

  test.sqlite.exec(`CREATE TRIGGER fail_expense_line BEFORE INSERT ON ExpenseItem
    BEGIN SELECT RAISE(ABORT, 'test write failure'); END;`);
  await expect(createExpense(db, "cook", { ...input, newCategoryName: "Unused" })).rejects.toThrow();
  expect(await db.select().from(expense)).toEqual([]);
  expect((await listExpenseCategories(db, "cook")).some(({ name }) => name === "Unused")).toBe(false);
});

it("shares stable read-only defaults and keeps custom categories account-scoped", async () => {
  const { db } = test;
  const defaults = await listExpenseCategories(db, "cook");
  expect(defaults.map(({ name }) => name)).toEqual([
    "Equipment", "Ingredients", "Licenses and permits", "Marketing", "Other",
    "Packaging", "Shipping and delivery", "Software and subscriptions", "Supplies", "Utilities",
  ]);
  const fixed = defaults.find(({ id }) => id === "default-ingredients");
  expect(fixed).toMatchObject({ userId: null, name: "Ingredients", archivedAt: null });
  expect(await listExpenseCategories(db, "other")).toEqual(defaults);
  expect(() => listExpenseCategories(db, "cook", { includeArchived: "false" as unknown as boolean }))
    .toThrow();

  const custom = await createExpenseCategory(db, "cook", "Market fees");
  expect(await listExpenseCategories(db, "cook")).toContainEqual(custom);
  expect(await listExpenseCategories(db, "other", { includeArchived: true })).toEqual(defaults);

  for (const id of [fixed!.id, custom.id]) {
    await expect(renameExpenseCategory(db, "other", id, "Renamed")).rejects.toMatchObject({ code: "not_found" });
    await expect(archiveExpenseCategory(db, "other", id)).rejects.toMatchObject({ code: "not_found" });
  }
});

it("validates names and enforces normalized uniqueness across concurrent writes", async () => {
  const { db } = test;
  await expect(createExpenseCategory(db, "cook", " \t ")).rejects.toThrow();
  await expect(createExpenseCategory(db, "cook", " \u200B \u200D "))
    .rejects.toThrow("Enter a visible category name.");
  await expect(createExpenseCategory(db, "cook", "ＥＱＵＩＰＭＥＮＴ")).rejects.toMatchObject({ code: "name_taken" });
  const results = await Promise.allSettled([
    createExpenseCategory(db, "cook", "  Farm \t Stand  "),
    createExpenseCategory(db, "cook", "Farm Stand"),
  ]);
  expect(results).toMatchObject([
    { status: "fulfilled", value: { name: "Farm Stand", normalizedName: "farm stand" } },
    { status: "rejected", reason: { code: "name_taken" } },
  ]);
  await expect(createExpenseCategory(db, "other", "farm stand")).resolves.toMatchObject({ userId: "other" });

  const second = await createExpenseCategory(db, "cook", "Propane");
  await expect(renameExpenseCategory(db, "cook", second.id, "  FARM  STAND  "))
    .rejects.toMatchObject({ code: "name_taken" });
  await expect(renameExpenseCategory(db, "cook", second.id, "packaging"))
    .rejects.toMatchObject({ code: "name_taken" });
  await archiveExpenseCategory(db, "cook", second.id);
  await expect(createExpenseCategory(db, "cook", "propane")).rejects.toMatchObject({ code: "name_taken" });
});

it("enforces assignment scope while retaining the category ID and label on historical items", async () => {
  const { db } = test;
  const custom = await createExpenseCategory(db, "cook", "Market fees");
  await db.insert(expense).values([
    { id: "purchase", userId: "cook" },
    { id: "other-purchase", userId: "other" },
  ]).run();
  await db.insert(expenseItem).values([
    { id: "historical", expenseId: "purchase", sortOrder: 0, categoryId: custom.id },
    { id: "unclassified", expenseId: "purchase", sortOrder: 1 },
    { id: "other-line", expenseId: "other-purchase", sortOrder: 0, categoryId: "default-ingredients" },
  ]).run();

  const unavailable = { cause: { message: "Expense category is unavailable" } };
  await expect(db.insert(expenseItem).values({
    expenseId: "other-purchase", sortOrder: 1, categoryId: custom.id,
  }).run()).rejects.toMatchObject(unavailable);
  await expect(db.update(expenseItem).set({ categoryId: custom.id })
    .where(eq(expenseItem.id, "other-line")).run()).rejects.toMatchObject(unavailable);
  await expect(db.update(expenseItem).set({ expenseId: "other-purchase" })
    .where(eq(expenseItem.id, "historical")).run()).rejects.toMatchObject(unavailable);

  await expect(renameExpenseCategory(db, "cook", custom.id, "Farm market fees")).resolves.toMatchObject({
    id: custom.id, name: "Farm market fees",
  });
  const archived = await archiveExpenseCategory(db, "cook", custom.id);
  expect(archived.archivedAt).toBeInstanceOf(Date);
  expect(await listExpenseCategories(db, "cook")).not.toContainEqual(archived);
  expect(await listExpenseCategories(db, "cook", { includeArchived: true })).toContainEqual(archived);
  expect(await listExpenseCategories(db, "other", { includeArchived: true })).not.toContainEqual(archived);
  await expect(renameExpenseCategory(db, "cook", custom.id, "New label")).rejects.toMatchObject({ code: "not_found" });

  await expect(db.insert(expenseItem).values({
    expenseId: "purchase", sortOrder: 2, categoryId: custom.id,
  }).run()).rejects.toMatchObject(unavailable);
  await expect(db.update(expenseItem).set({ categoryId: custom.id })
    .where(eq(expenseItem.id, "unclassified")).run()).rejects.toMatchObject(unavailable);
  await db.update(expenseItem).set({ categoryId: custom.id, name: "Edited line" })
    .where(eq(expenseItem.id, "historical")).run();
  expect(await db.select({ id: expenseCategory.id, name: expenseCategory.name })
    .from(expenseItem)
    .innerJoin(expenseCategory, eq(expenseItem.categoryId, expenseCategory.id))
    .where(eq(expenseItem.id, "historical")))
    .toEqual([{ id: custom.id, name: "Farm market fees" }]);

  await db.delete(user).where(eq(user.id, "cook")).run();
  expect(await db.select().from(expenseCategory).where(eq(expenseCategory.id, custom.id))).toEqual([]);
  expect(await db.select().from(expenseItem)).toMatchObject([{ id: "other-line", categoryId: "default-ingredients" }]);
});
