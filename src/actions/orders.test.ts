import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionAPIContext } from "astro:actions";
import type { Db } from "@/db";
import { createTestDb } from "@/test/d1";
import { orders } from "./orders";
import { material } from "@/db";
import { materialLineCost } from "@/features/materials/materials";
import { createOrder, updateOrderStatus } from "@/features/orders/orders.server";
import { orderCreateSchema } from "@/features/orders/orders.schemas";
import { getOrderWithCustomer } from "@/features/orders/order-customer.server";
import { customers } from "./customers";

const runtime = vi.hoisted(() => ({ db: undefined as Db | undefined }));
vi.mock("astro:actions", async () => {
  const { defineAction } = await import("../../node_modules/astro/dist/actions/runtime/server.js");
  const { ActionError } = await import("../../node_modules/astro/dist/actions/runtime/client.js");
  return { defineAction, ActionError };
});
vi.mock("./_shared", () => ({
  getDb: () => runtime.db,
  requireUser: (ctx: { locals: { user: { id: string } } }) => ctx.locals.user,
}));

function context(userId = "cook") {
  return {
    [Symbol.for("astro.actionAPIContext")]: true,
    locals: { user: { id: userId } },
  } as unknown as ActionAPIContext;
}

const items = [{ recipeId: "recipe-123", batches: 1 }];
let test: ReturnType<typeof createTestDb>;

beforeEach(() => {
  test = createTestDb();
  runtime.db = test.db;
  test.sqlite.exec(`
    INSERT INTO user (id, name, email, createdAt, updatedAt) VALUES
      ('cook', 'Cook', 'cook@example.test', 1, 1),
      ('other', 'Other', 'other@example.test', 1, 1);
    INSERT INTO Recipe (id, userId, title) VALUES ('recipe-123', 'cook', 'Cookies');
    INSERT INTO "Order" (id, userId, name) VALUES ('legacy-order', 'cook', 'Legacy order');
    INSERT INTO OrderItem (id, orderId, recipeId, batches)
      VALUES ('legacy-item', 'legacy-order', 'recipe-123', 1);
  `);
});

afterEach(() => {
  vi.restoreAllMocks();
  test.sqlite.close();
});

function savedTotal(id: string) {
  return test.sqlite.prepare('SELECT totalCostCents FROM "Order" WHERE id = ?').get(id);
}

describe("saved customers", () => {
  const create = (input: { name: string; phone?: string; email?: string; deliveryAddress?: string }, userId = "cook") =>
    customers.create.orThrow.call(context(userId), input);
  const search = (query: string, limit?: number) => customers.search.orThrow.call(context(), { query, limit });

  it("validates and stores independently optional contact details", async () => {
    expect(await create({ name: "  Name only  ", phone: "  " })).toMatchObject({ name: "Name only", phone: null, email: null });
    expect(await create({ name: "Phone only", phone: " (415) 555-0100 " })).toMatchObject({ phone: "(415) 555-0100", email: null });
    expect(await create({ name: "Email only", email: " mail@example.test " })).toMatchObject({ phone: null, email: "mail@example.test" });
    await expect(create({ name: "   " })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(create({ name: "Customer", email: "not an email" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("searches literal names, email addresses and formatted phone numbers only within the account", async () => {
    const match = await create({ name: "Élodie 100%", phone: "+1 (415) 555-0100", email: "Elodie@Example.test" });
    const other = await create({ name: "Élodie Different" });
    await create({ name: "Élodie 100%", phone: "+1 (415) 555-0100", email: "Elodie@Example.test" }, "other");
    for (const query of ["ÉLODIE 100%", "%", "elodie@example", "4155550100", "415-555-0100"]) {
      expect(await search(query)).toEqual({ customers: [match], hasMore: false });
    }
    expect(await search("élodie", 1)).toEqual({ customers: [match], hasMore: true });
    expect(await search("élodie")).toEqual({ customers: [match, other], hasMore: false });
    await expect(search("  ")).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("sets and clears a default delivery address without changing the order address", async () => {
    const saved = await create({ name: "Sarah", deliveryAddress: "  10 Sample St\nApt 2  " });
    expect(saved.deliveryAddress).toBe("10 Sample St\nApt 2");
    expect(await search("Sarah")).toEqual({ customers: [saved], hasMore: false });
    expect(await search("Sample St")).toEqual({ customers: [], hasMore: false });
    expect(await create({ name: "No address" })).toMatchObject({ deliveryAddress: null });
    await expect(create({ name: "Too long", deliveryAddress: "a".repeat(1001) })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const { id } = await orders.create.orThrow.call(context(), {
      name: "Delivery", customerId: saved.id, fulfillmentMethod: "DELIVERY", deliveryAddress: "99 Order St", items,
    });
    const update = (deliveryAddress: string, userId = "cook") =>
      customers.update.orThrow.call(context(userId), { id: saved.id, deliveryAddress });
    await expect(update("20 Sample St", "other")).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await update("20 Sample St")).toMatchObject({ deliveryAddress: "20 Sample St" });
    expect(await getOrderWithCustomer(test.db, "cook", id)).toMatchObject({
      customer: { deliveryAddress: "20 Sample St" }, order: { deliveryAddress: "99 Order St" },
    });
    expect(await update("  ")).toMatchObject({ deliveryAddress: null });
  });

  it("restricts viewing, editing and attaching profiles to their owner", async () => {
    const { id } = await create({ name: "Private" }, "other");
    await expect(customers.get.orThrow.call(context(), { id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(customers.update.orThrow.call(context(), { id, name: "Wrong account" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(orders.create.orThrow.call(context(), { name: "Order", customerId: id, items })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(orders.update.orThrow.call(context(), { id: "legacy-order", name: "Order", customerId: id, items })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await customers.get.orThrow.call(context("other"), { id })).toMatchObject({ name: "Private" });
    test.sqlite.prepare('UPDATE "Order" SET customerId = ? WHERE id = ?').run(id, "legacy-order");
    expect(await getOrderWithCustomer(test.db, "cook", "legacy-order")).toMatchObject({ customer: null });
  });

  it.each(["DRAFT", "COMPLETED", "CANCELLED"] as const)("shows customer edits on a %s order without resaving it", async (status) => {
    const first = await create({ name: "Sarah" });
    const { id } = await orders.create.orThrow.call(context(), { name: "Order", customerId: first.id, items, status });
    const read = () => getOrderWithCustomer(test.db, "cook", id);
    const before = await read();
    expect(before).toMatchObject({ order: { status }, customer: { name: "Sarah", phone: null, email: null } });
    const updated = await customers.update.orThrow.call(context(), {
      id: first.id, name: "Sarah Morgan", phone: "555-0100", email: "sarah@example.test",
    });
    expect(await read()).toEqual({ order: before!.order, customer: updated });
    expect(await getOrderWithCustomer(test.db, "other", id)).toBeUndefined();
  });

  it("keeps, changes, or clears the customer link independently of the order details", async () => {
    const first = await create({ name: "First" });
    const second = await create({ name: "Second", phone: "555-0200" });
    const { id } = await orders.create.orThrow.call(context(), { name: "Order", customerId: first.id, items });
    const read = () => getOrderWithCustomer(test.db, "cook", id);
    await orders.update.orThrow.call(context(), { id, name: "Changed", items });
    expect((await read())?.customer).toEqual(first);
    await orders.update.orThrow.call(context(), { id, name: "Changed", items, customerId: second.id });
    expect((await read())?.customer).toEqual(second);
    await orders.update.orThrow.call(context(), { id, name: "Changed", items, customerId: null });
    expect(await read()).toMatchObject({ order: { customerId: null }, customer: null });
  });

  it("keeps order retries stable after a profile changes and rejects switching profiles with the same request ID", async () => {
    const first = await create({ name: "First", email: "first@example.test" });
    const second = await create({ name: "Second" });
    const requestId = crypto.randomUUID();
    const input = orderCreateSchema.parse({ name: "Order", items, customerId: first.id });
    const created = await createOrder(test.db, "cook", input, requestId);
    await customers.update.orThrow.call(context(), { id: first.id, email: "changed@example.test" });
    expect(await createOrder(test.db, "cook", input, requestId)).toEqual(created);
    await expect(createOrder(test.db, "cook", { ...input, customerId: second.id }, requestId)).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("recognizes MCP create retries recorded before the customer snapshot was removed", async () => {
    const { id: customerId } = await create({ name: "Saved customer" });
    const requestId = crypto.randomUUID();
    const legacyPayload = {
      userId: "cook", name: "Cookies", notes: null, totalCostCents: 0, customerName: null, customerContact: null,
      dueDate: null, dueTime: null, fulfillmentMethod: "PICKUP", deliveryAddress: null, status: "DRAFT",
      customerId, items, materials: [],
    };
    const bytes = new TextEncoder().encode(JSON.stringify(legacyPayload));
    const hash = Buffer.from(await crypto.subtle.digest("SHA-256", bytes)).toString("hex");
    test.sqlite.prepare('UPDATE "Order" SET customerId = ? WHERE id = ?').run(customerId, "legacy-order");
    test.sqlite.prepare("INSERT INTO McpOrderRequest (userId, requestId, orderId, requestHash) VALUES (?, ?, ?, ?)")
      .run("cook", requestId, "legacy-order", hash);

    await expect(createOrder(test.db, "cook", orderCreateSchema.parse({ name: "Cookies", items, customerId }), requestId))
      .resolves.toEqual({ id: "legacy-order" });
  });
});

describe("order totals", () => {
  it("defaults a database insert without a total to zero", () => {
    expect(savedTotal("legacy-order")).toEqual({ totalCostCents: 0 });
  });

  it.each([0, 2000, 2050])("persists an explicit total of %i cents when creating an order", async (totalCostCents) => {
    const { id } = await orders.create.orThrow.call(context(), {
      name: "Order", totalCostCents, items,
    });

    expect(savedTotal(id)).toEqual({ totalCostCents });
  });

  it("updates the total and allows it to be changed to zero", async () => {
    for (const totalCostCents of [2050, 0]) {
      await orders.update.orThrow.call(context(), { id: "legacy-order", name: "Order", totalCostCents, items });
      expect(savedTotal("legacy-order")).toEqual({ totalCostCents });
    }
  });

  it("defaults an omitted create total and preserves the saved total when update omits it", async () => {
    const { id } = await orders.create.orThrow.call(context(), {
      name: "Zero-total order", items,
    });
    expect(savedTotal(id)).toEqual({ totalCostCents: 0 });

    test.sqlite.prepare('UPDATE "Order" SET totalCostCents = ? WHERE id = ?').run(1250, "legacy-order");
    await orders.update.orThrow.call(context(), {
      id: "legacy-order", name: "Changed", items,
    });
    expect(savedTotal("legacy-order")).toEqual({ totalCostCents: 1250 });
  });

  it("does not allow another user to change an order's total", async () => {
    await expect(orders.update.orThrow.call(context("other"), {
      id: "legacy-order", name: "Order", totalCostCents: 2000, items,
    })).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(savedTotal("legacy-order")).toEqual({ totalCostCents: 0 });
  });

  it("preserves a status changed elsewhere when an edit only changes order details", async () => {
    await updateOrderStatus(test.db, "cook", { id: "legacy-order", status: "READY" });
    await orders.update.orThrow.call(context(), { id: "legacy-order", name: "New name", items });
    expect(await test.db.query.order.findFirst()).toMatchObject({ name: "New name", status: "READY" });
  });

  it("returns a safe error and rolls back an order when an item write fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    test.sqlite.exec(`CREATE TRIGGER fail_order BEFORE INSERT ON OrderItem
      BEGIN SELECT RAISE(ABORT, 'injected write failure'); END;`);

    await expect(orders.create.orThrow.call(context(), {
      name: "Failed order",
      items,
    })).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
      message: "Couldn't save the order. Check your connection and try again.",
    });
    expect(test.sqlite.prepare('SELECT * FROM "Order" WHERE name = ?').all("Failed order")).toEqual([]);
    expect(console.error).toHaveBeenCalledWith("Unexpected error in orders.create", "Details redacted");
  });
});

describe("order material snapshots", () => {
  beforeEach(async () => {
    await test.db.insert(material).values([
      { id: "labels", userId: "cook", name: "Logo labels", category: "Labels & print", usageUnit: "each", packageQuantity: 500, packagePriceCents: 625, productUrl: "https://shop.example.com/labels" },
      { id: "wrap", userId: "cook", name: "Kraft wrap", category: "Wrapping & liners", usageUnit: "ft", packageQuantity: 30, packagePriceCents: 1200 },
      { id: "private", userId: "other", name: "Private supply", category: "Bags", usageUnit: "each", packageQuantity: 10, packagePriceCents: 100 },
    ]);
  });

  function snapshots(id: string) {
    return test.sqlite.prepare("SELECT materialId, name, usageUnit, unitCostCents, quantity, productUrl FROM OrderMaterial WHERE orderId = ? ORDER BY materialId").all(id);
  }

  it("captures server prices and fractional usage without changing the customer total", async () => {
    const { id } = await orders.create.orThrow.call(context(), {
      name: "Birthday", items, totalCostCents: 5000,
      materials: [{ materialId: "labels", quantity: 24 }, { materialId: "wrap", quantity: 4.5 }],
    });
    expect(snapshots(id)).toEqual([
      { materialId: "labels", name: "Logo labels", usageUnit: "each", unitCostCents: 1.25, quantity: 24, productUrl: "https://shop.example.com/labels" },
      { materialId: "wrap", name: "Kraft wrap", usageUnit: "ft", unitCostCents: 40, quantity: 4.5, productUrl: null },
    ]);
    expect(savedTotal(id)).toEqual({ totalCostCents: 5000 });
    expect(materialLineCost(1.25, 24) + materialLineCost(40, 4.5)).toBe(210);
  });

  it("preserves saved names, units, links, and prices after catalog edits and usage changes", async () => {
    const { id } = await orders.create.orThrow.call(context(), {
      name: "Birthday", items, materials: [{ materialId: "labels", quantity: 24 }],
    });
    test.sqlite.exec("UPDATE Material SET name = 'New labels', usageUnit = 'ft', packagePriceCents = 5000, productUrl = NULL WHERE id = 'labels'");
    await orders.update.orThrow.call(context(), {
      id, name: "Updated", items, status: "COMPLETED",
      materials: [{ materialId: "labels", quantity: 0.5 }, { materialId: "wrap", quantity: 4.5 }],
    });
    expect(snapshots(id)[0]).toEqual({
      materialId: "labels", name: "Logo labels", usageUnit: "each", unitCostCents: 1.25, quantity: 0.5, productUrl: "https://shop.example.com/labels",
    });
    const fresh = await orders.create.orThrow.call(context(), {
      name: "Fresh", items, materials: [{ materialId: "labels", quantity: 1 }],
    });
    expect(snapshots(fresh.id)[0]).toMatchObject({ name: "New labels", usageUnit: "ft", unitCostCents: 10 });
  });

  it("keeps snapshots when omitted, removes deselected lines, and supports clearing all materials", async () => {
    const { id } = await orders.create.orThrow.call(context(), {
      name: "Birthday", items, materials: [{ materialId: "labels", quantity: 24 }, { materialId: "wrap", quantity: 4.5 }],
    });
    await orders.update.orThrow.call(context(), { id, name: "Renamed", items });
    expect(snapshots(id)).toHaveLength(2);
    await orders.update.orThrow.call(context(), { id, name: "Renamed", items, materials: [{ materialId: "wrap", quantity: 2 }] });
    expect(snapshots(id)).toHaveLength(1);
    expect(snapshots(id)[0]).toMatchObject({ materialId: "wrap", quantity: 2 });
    await orders.update.orThrow.call(context(), { id, name: "Renamed", items, materials: [] });
    expect(snapshots(id)).toEqual([]);
  });

  it("rejects foreign and missing materials without partially saving the order", async () => {
    for (const materialId of ["private", "missing"]) {
      await expect(orders.create.orThrow.call(context(), {
        name: "Forbidden", items, materials: [{ materialId, quantity: 1 }],
      })).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    expect(test.sqlite.prepare('SELECT id FROM "Order" WHERE name = ?').all("Forbidden")).toEqual([]);
  });

  it("rolls back order metadata, recipes, and snapshots when a material write fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    test.sqlite.exec(`CREATE TRIGGER fail_material BEFORE INSERT ON OrderMaterial
      BEGIN SELECT RAISE(ABORT, 'injected material failure'); END;`);
    await expect(orders.update.orThrow.call(context(), {
      id: "legacy-order", name: "Failed update", totalCostCents: 900, items,
      materials: [{ materialId: "labels", quantity: 2 }],
    })).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
    expect(test.sqlite.prepare('SELECT name, totalCostCents FROM "Order" WHERE id = ?').get("legacy-order"))
      .toEqual({ name: "Legacy order", totalCostCents: 0 });
    expect(test.sqlite.prepare("SELECT id FROM OrderItem WHERE orderId = ?").all("legacy-order")).toEqual([{ id: "legacy-item" }]);
  });

  it("cascades snapshot deletion with its order", async () => {
    const { id } = await orders.create.orThrow.call(context(), {
      name: "Birthday", items, materials: [{ materialId: "labels", quantity: 24 }],
    });
    const form = new FormData();
    form.set("id", id);
    await orders.delete.orThrow.call(context(), form);
    expect(snapshots(id)).toEqual([]);
  });

  it("saves the maximum 100 materials within D1's per-statement binding limit", async () => {
    const insert = test.sqlite.prepare("INSERT INTO Material (id, userId, name, category, usageUnit, packageQuantity, packagePriceCents) VALUES (?, 'cook', 'Supply', 'Bags', 'each', 500, 625)");
    const materials = Array.from({ length: 100 }, (_, index) => {
      const materialId = `supply-${index}`;
      insert.run(materialId);
      return { materialId, quantity: 0.5 };
    });
    const parameterCounts: number[] = [];
    const prepare = test.binding.prepare.bind(test.binding);
    vi.spyOn(test.binding, "prepare").mockImplementation((query) => {
      const statement = prepare(query);
      const bind = statement.bind.bind(statement);
      vi.spyOn(statement, "bind").mockImplementation((...params) => {
        parameterCounts.push(params.length);
        return bind(...params);
      });
      return statement;
    });
    const { id } = await orders.create.orThrow.call(context(), { name: "Large order", items, materials });
    expect(snapshots(id)).toHaveLength(100);
    expect(Math.max(...parameterCounts)).toBeLessThanOrEqual(100);
  });
});
