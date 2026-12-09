import { and, eq, gte } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import { expense, expenseItem, user } from "@/db/schema";
import { createTestDb } from "@/test/d1";

let test: ReturnType<typeof createTestDb>;

beforeEach(async () => {
  test = createTestDb();
  await test.db.insert(user).values([
    { id: "cook", name: "Cook", email: "cook@example.test" },
    { id: "other", name: "Other", email: "other@example.test" },
  ]);
});

afterEach(() => { test?.sqlite.close(); });

it("round-trips single-item and mixed-use purchases through the D1 adapter", async () => {
  const { db } = test;
  const single = {
    userId: "cook",
    merchant: "Mill",
    purchaseDate: "2026-11-30",
    status: "confirmed",
    currency: "USD",
    subtotalMinor: 2500,
    taxMinor: 0,
    discountMinor: 0,
    feesMinor: 0,
    transactionTotalMinor: 2500,
    businessTotalMinor: 2500,
  } as const;
  const mixed = {
    userId: "cook",
    merchant: "Market",
    purchaseDate: "2026-12-01",
    notes: "Flour for the bakery",
    source: "receipt",
    status: "confirmed",
    currency: "USD",
    subtotalMinor: 2000,
    taxMinor: 120,
    discountMinor: 50,
    feesMinor: 20,
    transactionTotalMinor: 2090,
    businessTotalMinor: 1633,
  } as const;
  const [singleRow, mixedRow] = await db.insert(expense).values([single, mixed]).returning();
  await db.insert(expense).values({ ...mixed, userId: "other" }).run();
  const bag = {
    expenseId: singleRow!.id, sortOrder: 0, name: "Flour", quantityMicros: 1_000_000,
    unitPriceMicros: 25_000_000, lineTotalMinor: 2500, isBusiness: true,
  };
  const flour = {
    expenseId: mixedRow!.id, sortOrder: 0, name: "Flour", quantityMicros: 1_250_000,
    unit: "kg", unitPriceMicros: 12_504_000, lineTotalMinor: 1563, isBusiness: true,
  };
  const snack = {
    expenseId: mixedRow!.id, sortOrder: 1, name: "Snack", quantityMicros: 1_000_000,
    unitPriceMicros: 4_370_000, lineTotalMinor: 437, isBusiness: false,
  };
  const [snackRow, bagRow, flourRow] = await db.insert(expenseItem)
    .values([snack, bag, flour]).returning();

  const purchases = await db.select().from(expense)
    .where(and(eq(expense.userId, "cook"), gte(expense.purchaseDate, "2026-11-30")))
    .orderBy(expense.purchaseDate);
  expect(purchases).toMatchObject([
    { ...single, id: singleRow!.id, source: "manual", createdAt: expect.any(Date), updatedAt: expect.any(Date) },
    { ...mixed, id: mixedRow!.id },
  ]);
  const mixedItems = await db.select().from(expenseItem)
    .where(eq(expenseItem.expenseId, mixedRow!.id)).orderBy(expenseItem.sortOrder);
  expect(mixedItems).toMatchObject([
    { ...flour, id: flourRow!.id },
    { ...snack, id: snackRow!.id, unit: null },
  ]);
  expect(await db.select().from(expenseItem).where(eq(expenseItem.expenseId, singleRow!.id)))
    .toMatchObject([{ ...bag, id: bagRow!.id, unit: null }]);
});

it("keeps incomplete draft fields null and preserves explicitly entered zeroes", async () => {
  const { db } = test;
  const [draft] = await db.insert(expense).values({ userId: "cook", source: "receipt", taxMinor: 0 })
    .returning();
  await db.insert(expenseItem).values({ expenseId: draft!.id, sortOrder: 0, lineTotalMinor: 0 }).run();

  expect(await db.select().from(expense)).toMatchObject([{
    userId: "cook", source: "receipt", status: "draft", merchant: null, purchaseDate: null,
    notes: null, currency: null, subtotalMinor: null, taxMinor: 0, discountMinor: null,
    feesMinor: null, transactionTotalMinor: null, businessTotalMinor: null,
  }]);
  expect(await db.select().from(expenseItem)).toMatchObject([{
    name: null, quantityMicros: null, unit: null, unitPriceMicros: null,
    lineTotalMinor: 0, isBusiness: null,
  }]);
});

it("requires an owner and parent and cascades deletions through the parent", async () => {
  const { db } = test;
  await expect(db.insert(expense).values({ userId: "missing" }).run())
    .rejects.toMatchObject({ cause: { message: "FOREIGN KEY constraint failed" } });
  await expect(db.insert(expenseItem).values({ expenseId: "missing", sortOrder: 0 }).run())
    .rejects.toMatchObject({ cause: { message: "FOREIGN KEY constraint failed" } });

  await db.insert(expense).values([
    { id: "removed", userId: "cook" },
    { id: "owned", userId: "cook" },
    { id: "unrelated", userId: "other" },
  ]).run();
  await db.insert(expenseItem).values([
    { expenseId: "removed", sortOrder: 0 },
    { expenseId: "owned", sortOrder: 0 },
    { expenseId: "unrelated", sortOrder: 0 },
  ]).run();

  await db.delete(expense).where(eq(expense.id, "removed")).run();
  expect(await db.select().from(expenseItem).where(eq(expenseItem.expenseId, "removed"))).toEqual([]);

  await db.delete(user).where(eq(user.id, "cook")).run();
  expect(await db.select().from(expense)).toMatchObject([{ id: "unrelated", userId: "other" }]);
  expect(await db.select().from(expenseItem)).toMatchObject([{ expenseId: "unrelated" }]);
});
