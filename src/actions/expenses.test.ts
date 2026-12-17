import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ActionAPIContext } from "astro:actions";
import { createTestDb } from "@/test/d1";
import { createExpenseCategory } from "@/features/expenses/expense-categories.server";
import { expenses } from "./expenses";

const runtime = vi.hoisted(() => ({
  env: { DB: undefined as D1Database | undefined, FLAGS: undefined as Pick<Flagship, "getBooleanValue"> | undefined },
  getBooleanValue: vi.fn<Flagship["getBooleanValue"]>(),
}));
vi.mock("cloudflare:workers", () => runtime);
vi.mock("astro:actions", async () => {
  const { defineAction } = await import("../../node_modules/astro/dist/actions/runtime/server.js");
  const { ActionError } = await import("../../node_modules/astro/dist/actions/runtime/client.js");
  return { defineAction, ActionError };
});

function context(userId: string | null = "cook", emailVerified = true, email = `${userId}@example.test`) {
  return {
    [Symbol.for("astro.actionAPIContext")]: true,
    locals: { user: userId ? { id: userId, email, emailVerified } : null },
  } as unknown as ActionAPIContext;
}

let test: ReturnType<typeof createTestDb>;
beforeEach(() => {
  test = createTestDb();
  runtime.env.DB = test.binding;
  runtime.getBooleanValue.mockReset().mockResolvedValue(true);
  runtime.env.FLAGS = { getBooleanValue: runtime.getBooleanValue };
  test.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('cook', 'Cook', 'cook@example.test'), ('other', 'Other', 'other@example.test');
  `);
});
afterEach(() => {
  vi.restoreAllMocks();
  test.sqlite.close();
});

const values = {
  merchant: "Market",
  purchaseDate: "2026-11-30",
  currency: "USD",
  totalMinor: 200,
  categoryId: "default-ingredients",
  notes: "Bakery supplies",
};

it("targets normalized email without requiring verification and blocks accounts without the flag", async () => {
  runtime.getBooleanValue.mockImplementation(async (_key, fallback, targeting) =>
    targeting?.email === "cook@example.test" ? true : fallback,
  );
  const owner = context("cook", false, " COOK@Example.test ");
  const saved = await expenses.create.orThrow.call(owner, { ...values, requestId: "beta" });
  const before = await expenses.get.orThrow.call(owner, saved);
  expect(runtime.getBooleanValue).toHaveBeenCalledExactlyOnceWith("expense-tracking", false, { email: "cook@example.test" });

  const denied = context("other");
  const version = { ...saved, revision: before.revision };
  const prepare = vi.spyOn(test.binding, "prepare");
  const outcomes = await Promise.allSettled([
    expenses.list.orThrow.call(denied, {}),
    expenses.get.orThrow.call(denied, saved),
    expenses.create.orThrow.call(denied, { ...values, requestId: "beta" }),
    expenses.edit.orThrow.call(denied, { ...values, ...version }),
    expenses.confirm.orThrow.call(denied, version),
    expenses.delete.orThrow.call(denied, version),
  ]);
  expect(outcomes).toHaveLength(6);
  for (const outcome of outcomes) expect(outcome).toMatchObject({ status: "rejected", reason: { code: "NOT_FOUND" } });
  expect(prepare).not.toHaveBeenCalled();
});

it.each(["missing", "failure"])("fails closed when expense access is %s", async (mode) => {
  if (mode === "missing") runtime.env.FLAGS = undefined;
  if (mode === "failure") runtime.getBooleanValue.mockRejectedValue(new TypeError("Binding unavailable"));
  await expect(expenses.list.orThrow.call(context(), {})).rejects.toMatchObject({ code: "NOT_FOUND" });
  expect(runtime.getBooleanValue).toHaveBeenCalledTimes(mode === "failure" ? 1 : 0);
});

it("confirms a draft using its one saved amount without changing other costing data", async () => {
  const ctx = context();
  const { id } = await expenses.create.orThrow.call(ctx, {
    ...values, requestId: "draft", status: "draft",
  });
  const draft = await expenses.get.orThrow.call(ctx, { id });
  expect(draft).toMatchObject({ status: "draft", totalMinor: 200, categoryName: "Ingredients" });
  await expenses.confirm.orThrow.call(ctx, { id, revision: draft.revision });
  const confirmed = await expenses.get.orThrow.call(ctx, { id });
  expect(confirmed).toMatchObject({ status: "confirmed", totalMinor: 200, categoryId: "default-ingredients" });
  await expect(expenses.confirm.orThrow.call(ctx, { id, revision: confirmed.revision }))
    .rejects.toMatchObject({ code: "CONFLICT" });
});

it("blocks signed-out access and keeps expenses, categories, and revisions owner-scoped", async () => {
  const ctx = context();
  const { id } = await expenses.create.orThrow.call(ctx, { ...values, requestId: "mine" });
  const { revision } = await expenses.get.orThrow.call(ctx, { id });
  await expect(expenses.list.orThrow.call(context(null), {})).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  expect(await expenses.list.orThrow.call(context("other"), {})).toEqual([]);
  await expect(expenses.get.orThrow.call(context("other"), { id })).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(expenses.edit.orThrow.call(context("other"), { ...values, id, revision }))
    .rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(expenses.confirm.orThrow.call(context("other"), { id, revision })).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(expenses.delete.orThrow.call(context("other"), { id, revision })).rejects.toMatchObject({ code: "NOT_FOUND" });

  const other = await expenses.create.orThrow.call(context("other"), { ...values, requestId: "other" });
  const otherRevision = (await expenses.get.orThrow.call(context("other"), other)).revision;
  const category = await createExpenseCategory(test.db, "cook", "Wholesale");
  await expect(expenses.edit.orThrow.call(context("other"), {
    ...values, ...other, revision: otherRevision, categoryId: category.id,
  })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  expect(await expenses.get.orThrow.call(context("other"), other)).toMatchObject({ revision: otherRevision });
});

it("validates dates, totals, owner-controlled fields, and category selection at the action boundary", async () => {
  const input = { ...values, requestId: "boundary" };
  const invalidInputs = [
    { ...input, purchaseDate: "2026-02-30" },
    { ...input, userId: "other" },
    { ...input, totalMinor: -1 },
    { ...input, totalMinor: 1.5 },
    { ...input, source: "receipt" },
    { ...input, itemName: "Flour" },
    { ...input, categoryId: "default-ingredients", newCategoryName: "Bakery" },
  ];
  for (const invalid of invalidInputs) await expect(expenses.create.orThrow.call(context(), invalid)).rejects.toThrow();
  expect(await expenses.list.orThrow.call(context(), {})).toEqual([]);
});

it("deduplicates concurrent creates and prevents late retries from recreating deleted expenses", async () => {
  const ctx = context();
  const input = { ...values, requestId: "dedupe", status: "confirmed" as const };
  const [first, retry] = await Promise.all([
    expenses.create.orThrow.call(ctx, input),
    expenses.create.orThrow.call(ctx, input),
  ]);
  expect(first).toEqual(retry);
  await expect(expenses.create.orThrow.call(ctx, { ...input, merchant: "Different" }))
    .rejects.toMatchObject({ code: "CONFLICT" });
  const [saved] = await expenses.list.orThrow.call(ctx, {});
  expect(await expenses.list.orThrow.call(ctx, {})).toHaveLength(1);
  await expenses.delete.orThrow.call(ctx, { id: first.id, revision: saved!.revision });
  await expect(expenses.create.orThrow.call(ctx, input)).rejects.toMatchObject({ code: "NOT_FOUND" });
  expect(await expenses.list.orThrow.call(ctx, {})).toEqual([]);
});

it("rejects stale concurrent edits and deletes", async () => {
  const ctx = context();
  const { id } = await expenses.create.orThrow.call(ctx, { ...values, requestId: "race" });
  const before = await expenses.get.orThrow.call(ctx, { id });
  const edit = (merchant: string, totalMinor: number) => expenses.edit.orThrow.call(ctx, {
    ...values, id, revision: before.revision, merchant, totalMinor,
  });
  const results = await Promise.allSettled([edit("First Market", 300), edit("Second Market", 400)]);
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  expect(results.find((result) => result.status === "rejected")).toMatchObject({ reason: { code: "CONFLICT" } });
  const after = await expenses.get.orThrow.call(ctx, { id });
  expect([300, 400]).toContain(after.totalMinor);
  await expect(expenses.delete.orThrow.call(ctx, { id, revision: before.revision }))
    .rejects.toMatchObject({ code: "CONFLICT" });
  expect(await expenses.get.orThrow.call(ctx, { id })).toEqual(after);
});
