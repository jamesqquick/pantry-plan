import { and, eq, gte } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import { expense, expenseCategory, user } from "@/db/schema";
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

it("stores one total and one optional category for each expense", async () => {
  const { db } = test;
  await db.insert(expenseCategory).values({
    id: "market-fees", userId: "cook", name: "Market fees", normalizedName: "market fees",
  });
  const [first, second] = await db.insert(expense).values([
    {
      userId: "cook", merchant: "Mill", purchaseDate: "2026-11-30", categoryId: "default-ingredients",
      status: "confirmed", currency: "USD", totalMinor: 2500,
    },
    {
      userId: "cook", merchant: "Market", purchaseDate: "2026-12-01", categoryId: "market-fees",
      notes: "Business purchases on this receipt", status: "confirmed", currency: "USD", totalMinor: 1633,
    },
  ]).returning();

  const purchases = await db.select().from(expense)
    .where(and(eq(expense.userId, "cook"), gte(expense.purchaseDate, "2026-11-30")))
    .orderBy(expense.purchaseDate);
  expect(purchases).toMatchObject([
    { id: first!.id, merchant: "Mill", totalMinor: 2500, categoryId: "default-ingredients", status: "confirmed" },
    { id: second!.id, merchant: "Market", totalMinor: 1633, categoryId: "market-fees", notes: "Business purchases on this receipt" },
  ]);
});

it("keeps incomplete drafts nullable and requires a valid owner and category", async () => {
  const { db } = test;
  const [draft] = await db.insert(expense).values({ userId: "cook" }).returning();
  expect(draft).toMatchObject({
    status: "draft", merchant: null, purchaseDate: null, categoryId: null,
    currency: null, totalMinor: null,
  });

  await expect(db.insert(expense).values({ userId: "missing" }).run())
    .rejects.toMatchObject({ cause: { message: "FOREIGN KEY constraint failed" } });
  await expect(db.insert(expense).values({ userId: "cook", categoryId: "missing" }).run())
    .rejects.toMatchObject({ cause: { message: "Expense category is unavailable" } });
});

it("cascades expense deletion and keeps other owners' records", async () => {
  const { db } = test;
  await db.insert(expense).values([
    { id: "removed", userId: "cook" },
    { id: "unrelated", userId: "other" },
  ]);
  await db.delete(expense).where(eq(expense.id, "removed")).run();
  await db.delete(user).where(eq(user.id, "cook")).run();

  expect(await db.select().from(expense)).toMatchObject([{ id: "unrelated", userId: "other" }]);
});
