import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ActionAPIContext } from "astro:actions";
import { createTestDb } from "@/test/d1";
import { archiveExpenseCategory, createExpenseCategory } from "@/features/expenses/expense-categories.server";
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
    INSERT INTO Ingredient (id, userId, name, normalizedName, costBasisUnit, estimatedCentsPerBasisUnit)
      VALUES ('flour', 'cook', 'Flour', 'flour', 'G', 0.4);
    INSERT INTO Material (id, userId, name, category, usageUnit, packageQuantity, packagePriceCents)
      VALUES ('box', 'cook', 'Box', 'Packaging', 'each', 10, 1000);
    INSERT INTO Recipe (id, userId, title) VALUES ('bread', 'cook', 'Bread');
    INSERT INTO "Order" (id, userId, totalCostCents) VALUES ('bread-order', 'cook', 1200);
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
  sharedAdjustments: { taxMinor: 3, discountMinor: 0, feesMinor: 0 },
  lines: [
    { name: "Flour", lineTotalMinor: 100, isBusiness: true, categoryId: "default-ingredients" },
    { name: "Snack", lineTotalMinor: 100, isBusiness: false },
  ],
};

it("targets the normalized verified email and keeps all actions closed to non-beta accounts", async () => {
  runtime.getBooleanValue.mockImplementation(async (_key, fallback, targeting) =>
    targeting?.email === "cook@example.test" ? true : fallback,
  );
  const owner = context("cook", true, " COOK@Example.test ");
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
  for (const outcome of outcomes) {
    expect(outcome).toMatchObject({ status: "rejected", reason: { code: "NOT_FOUND" } });
  }
  expect(prepare).not.toHaveBeenCalled();
});

it.each(["missing", "failure", "unverified"])("fails closed when expense access is %s", async (mode) => {
  if (mode === "missing") runtime.env.FLAGS = undefined;
  if (mode === "failure") runtime.getBooleanValue.mockRejectedValue(new TypeError("Binding unavailable"));
  await expect(expenses.list.orThrow.call(context("cook", mode !== "unverified"), {}))
    .rejects.toMatchObject({ code: "NOT_FOUND" });
  expect(runtime.getBooleanValue).toHaveBeenCalledTimes(mode === "failure" ? 1 : 0);
});

it("confirms a mixed receipt from saved inputs without updating catalog or order costing", async () => {
  const ctx = context();
  const costing = ["Ingredient", "Material", "Recipe", "Order"]
    .map((table) => test.sqlite.prepare(`SELECT * FROM "${table}" ORDER BY id`));
  const snapshot = costing.map((query) => query.all());
  const { id } = await expenses.create.orThrow.call(ctx, {
    ...values, requestId: "purchase", source: "receipt", reportedTotals: { transactionTotalMinor: 203 },
  });
  const draft = await expenses.get.orThrow.call(ctx, { id });
  expect(draft).toMatchObject({ status: "draft", transactionTotalMinor: null, reportedTotals: { transactionTotalMinor: 203 } });
  expect(draft.lines.map((line) => line.allocatedTotalMinor)).toEqual([null, null]);

  await expenses.confirm.orThrow.call(ctx, { id, revision: draft.revision });
  const confirmed = await expenses.get.orThrow.call(ctx, { id });
  expect(confirmed).toMatchObject({ status: "confirmed", transactionTotalMinor: 203, businessTotalMinor: 102 });
  expect(confirmed.lines.map(({ allocatedTotalMinor }) => allocatedTotalMinor)).toEqual([102, 101]);
  expect(confirmed.lines.map((line) => line.id)).toEqual(draft.lines.map((line) => line.id));
  await expect(expenses.confirm.orThrow.call(ctx, { id, revision: confirmed.revision }))
    .rejects.toMatchObject({ code: "CONFLICT" });
  expect(costing.map((query) => query.all())).toEqual(snapshot);
});

it("blocks signed-out access, foreign expenses, foreign lines and foreign categories", async () => {
  const ctx = context();
  const { id } = await expenses.create.orThrow.call(ctx, { ...values, requestId: "mine" });
  const { revision, lines } = await expenses.get.orThrow.call(ctx, { id });
  await expect(expenses.list.orThrow.call(context(null), {})).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  expect(await expenses.list.orThrow.call(context("other"), {})).toEqual([]);
  await expect(expenses.get.orThrow.call(context("other"), { id })).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(expenses.edit.orThrow.call(context("other"), { ...values, id, revision }))
    .rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(expenses.confirm.orThrow.call(context("other"), { id, revision })).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(expenses.delete.orThrow.call(context("other"), { id, revision })).rejects.toMatchObject({ code: "NOT_FOUND" });

  const other = await expenses.create.orThrow.call(context("other"), { ...values, requestId: "mine" });
  const otherRevision = (await expenses.get.orThrow.call(context("other"), other)).revision;
  await expect(expenses.edit.orThrow.call(context("other"), {
    ...values, ...other, revision: otherRevision, lines: [{ ...values.lines[0], id: lines[0]!.id }],
  })).rejects.toMatchObject({ code: "BAD_REQUEST" });

  const category = await createExpenseCategory(test.db, "cook", "Wholesale");
  await expect(expenses.edit.orThrow.call(context("other"), {
    ...values, ...other, revision: otherRevision, lines: [{ ...values.lines[0], categoryId: category.id }],
  })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  expect(await expenses.get.orThrow.call(context("other"), other)).toMatchObject({ revision: otherRevision });
});

it("validates dates, ownership and computed fields at the action boundary", async () => {
  const input = { ...values, requestId: "boundary" };
  for (const values of [
    { ...input, purchaseDate: "2026-02-30" },
    { ...input, userId: "other" },
    { ...input, businessTotalMinor: 999 },
    { ...input, lines: [{ ...input.lines[0], allocatedTotalMinor: 999 }] },
    { ...input, lines: Array(51).fill(input.lines[0]) },
  ]) await expect(expenses.create.orThrow.call(context(), values)).rejects.toThrow();
  expect(await expenses.list.orThrow.call(context(), {})).toEqual([]);
});

it("preserves unknown draft adjustments and rejects confirmation until corrected", async () => {
  const ctx = context();
  const line = { ...values.lines[0], adjustments: null };
  const { id } = await expenses.create.orThrow.call(ctx, { ...values, requestId: "unknown", lines: [line] });
  const { revision, lines } = await expenses.get.orThrow.call(ctx, { id });
  expect(lines[0]?.adjustments).toEqual({ taxMinor: null, discountMinor: null, feesMinor: null });
  await expect(expenses.confirm.orThrow.call(ctx, { id, revision })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  const edited = await expenses.edit.orThrow.call(ctx, {
    ...values, id, revision, lines: [{ ...values.lines[0], id: lines[0]!.id }],
  });
  await expect(expenses.confirm.orThrow.call(ctx, edited)).resolves.toMatchObject({ id });
});

it("can confirm a draft after resaving unchanged line adjustments from a read", async () => {
  const ctx = context();
  const { id } = await expenses.create.orThrow.call(ctx, { ...values, requestId: "draft-round-trip" });
  const draft = await expenses.get.orThrow.call(ctx, { id });
  const edited = await expenses.edit.orThrow.call(ctx, {
    ...values, id, revision: draft.revision,
    lines: draft.lines.map(({ id, name, isBusiness, categoryId, reportedLineTotalMinor, adjustments }) => ({
      id, name, isBusiness, categoryId, lineTotalMinor: reportedLineTotalMinor, adjustments,
    })),
  });
  await expect(expenses.confirm.orThrow.call(ctx, edited)).resolves.toMatchObject({ id });
});

it("keeps a calculated line total separate so an edit can recalculate it", async () => {
  const ctx = context();
  const line = { name: "Flour", isBusiness: true, quantityMicros: 1_000_000, unitPriceMicros: 1_000_000 };
  const { id } = await expenses.create.orThrow.call(ctx, {
    ...values, requestId: "calculated-line", status: "confirmed", lines: [line],
  });
  const { revision, lines: [saved] } = await expenses.get.orThrow.call(ctx, { id });
  expect(saved).toMatchObject({ lineTotalMinor: 100, reportedLineTotalMinor: null });
  await expenses.edit.orThrow.call(ctx, {
    ...values, id, revision,
    lines: [{ ...line, id: saved!.id, quantityMicros: 2_000_000, lineTotalMinor: saved!.reportedLineTotalMinor }],
  });
  expect(await expenses.get.orThrow.call(ctx, { id })).toMatchObject({
    transactionTotalMinor: 203, lines: [{ id: saved!.id, lineTotalMinor: 200, reportedLineTotalMinor: null }],
  });
});

it("rejects a reported total that does not match the calculated purchase", async () => {
  const ctx = context();
  const { id } = await expenses.create.orThrow.call(ctx, {
    ...values, requestId: "mismatch", reportedTotals: { transactionTotalMinor: 204 },
  });
  const before = await expenses.get.orThrow.call(ctx, { id });
  await expect(expenses.confirm.orThrow.call(ctx, { id, revision: before.revision }))
    .rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("does not match") });
  expect(await expenses.get.orThrow.call(ctx, { id })).toEqual(before);
});

it("updates retained lines in place after archive and rolls back failed batch writes", async () => {
  const ctx = context();
  const category = await createExpenseCategory(test.db, "cook", "Wholesale");
  const line = { ...values.lines[0], categoryId: category.id };
  const { id } = await expenses.create.orThrow.call(ctx, { ...values, requestId: "archived", lines: [line] });
  await archiveExpenseCategory(test.db, "cook", category.id);
  const before = await expenses.get.orThrow.call(ctx, { id });
  const retained = { ...line, id: before.lines[0]!.id, name: "Bread flour" };

  await expect(expenses.edit.orThrow.call(ctx, {
    ...values, id, revision: before.revision, merchant: "Changed", lines: [retained, line],
  })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  expect(await expenses.get.orThrow.call(ctx, { id })).toEqual(before);

  const edited = await expenses.edit.orThrow.call(ctx, {
    ...values, id, revision: before.revision, lines: [retained, values.lines[1]],
  });
  await expenses.confirm.orThrow.call(ctx, edited);
  expect(await expenses.get.orThrow.call(ctx, { id })).toMatchObject({
    status: "confirmed", lines: [{ ...retained, categoryName: "Wholesale" }, { name: "Snack" }],
  });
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
  expect(test.sqlite.prepare("SELECT * FROM ExpenseItem").all()).toEqual([]);
});

it("does not consume the create key or leave a partial expense when a child write fails", async () => {
  const ctx = context();
  const custom = await createExpenseCategory(test.db, "other", "Private category");
  const input = { ...values, requestId: "retry" };
  await expect(expenses.create.orThrow.call(ctx, {
    ...input, lines: [values.lines[0], { ...values.lines[1], categoryId: custom.id }],
  })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  expect(await expenses.list.orThrow.call(ctx, {})).toEqual([]);
  expect(test.sqlite.prepare("SELECT * FROM ExpenseItem").all()).toEqual([]);
  await expect(expenses.create.orThrow.call(ctx, input)).resolves.toMatchObject({ id: expect.any(String) });
});

it("rejects stale edits and deletes without writing any children", async () => {
  const ctx = context();
  const { id } = await expenses.create.orThrow.call(ctx, { ...values, requestId: "race", status: "confirmed" });
  const before = await expenses.get.orThrow.call(ctx, { id });
  const edit = (name: string) => expenses.edit.orThrow.call(ctx, {
    ...values, id, revision: before.revision,
    lines: [
      { ...values.lines[0], id: before.lines[0]!.id, name, lineTotalMinor: 200 },
      { name: `${name} extra`, lineTotalMinor: 50, isBusiness: true },
    ],
  });
  const results = await Promise.allSettled([edit("First"), edit("Second")]);
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  expect(results.find((result) => result.status === "rejected")).toMatchObject({ reason: { code: "CONFLICT" } });
  const after = await expenses.get.orThrow.call(ctx, { id });
  expect(after.lines).toHaveLength(2);
  expect(after.lines[0]?.id).toBe(before.lines[0]?.id);
  expect(after.lines[1]?.name).toBe(`${after.lines[0]?.name} extra`);
  expect(after.transactionTotalMinor).toBe(253);
  await expect(expenses.delete.orThrow.call(ctx, { id, revision: before.revision }))
    .rejects.toMatchObject({ code: "CONFLICT" });
  expect(await expenses.get.orThrow.call(ctx, { id })).toEqual(after);
});
