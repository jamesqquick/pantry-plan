import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { customer, order, orderItem, recipe, user } from "@/db";
import { createTestDb } from "@/test/d1";
import { orderListHref, parseOrderListQuery } from "./order-list";
import { loadOrderList } from "./order-list.server";

function query(search = "") {
  return parseOrderListQuery(new URLSearchParams(search));
}

describe("order list", () => {
  let test: ReturnType<typeof createTestDb>;

  beforeEach(async () => {
    test = createTestDb();
    await test.db.insert(user).values([
      { id: "cook", name: "Cook", email: "cook@example.test" },
      { id: "other", name: "Other", email: "other@example.test" },
    ]);
  });

  afterEach(() => test.sqlite.close());

  it("sorts by due date and time by default, then breaks ties by ID and puts undated orders last", async () => {
    const rows = [
      { id: "untimed", dueDate: "2026-12-17", createdAt: new Date(1000) },
      { id: "undated", dueDate: null, createdAt: new Date(2500) },
      { id: "tie-a", dueDate: "2026-12-18", dueTime: "15:00", createdAt: new Date(2000) },
      { id: "tie-b", dueDate: "2026-12-18", dueTime: "15:00", createdAt: new Date(3000) },
      { id: "earlier", dueDate: "2026-12-18", dueTime: "09:00", createdAt: new Date(500) },
    ];
    await test.db.insert(order).values(rows.map((row) => ({ ...row, userId: "cook" })));

    for (const [params, expected] of [
      ["", ["tie-b", "tie-a", "earlier", "untimed", "undated"]],
      ["sort=due-asc", ["untimed", "earlier", "tie-b", "tie-a", "undated"]],
      ["sort=created-desc", ["tie-b", "undated", "tie-a", "untimed", "earlier"]],
      ["sort=created-asc", ["earlier", "untimed", "tie-a", "undated", "tie-b"]],
    ] as const) {
      const result = await loadOrderList(test.db, "cook", query(params));
      expect(result.orders.map(({ id }) => id)).toEqual(expected);
    }
  });

  it("searches all owned pages by order or current customer name and uses Recipes' relevance unless explicitly sorted", async () => {
    await test.db.insert(customer).values([
      { id: "linked", userId: "cook", name: "Cake Club", searchName: "cake club" },
      { id: "foreign-customer", userId: "other", name: "Cake House", searchName: "cake house" },
    ]);
    await test.db.insert(order).values([
      ...Array.from({ length: 25 }, (_, index) => ({
        id: `filler-${index}`, userId: "cook", name: "Bread", dueDate: "2026-12-20",
      })),
      { id: "fuzzy", userId: "cook", name: "Caramel Cookie", dueDate: "2026-12-19" },
      { id: "by-name", userId: "cook", name: "Cake for June", dueDate: "2026-12-18" },
      { id: "by-customer", userId: "cook", customerId: "linked", dueDate: "2026-12-17" },
      { id: "foreign-order", userId: "other", name: "Cake" },
      { id: "foreign-link", userId: "cook", customerId: "foreign-customer" },
    ]);
    await test.db.insert(recipe).values({ id: "recipe", title: "Chocolate Cake", userId: "cook" });
    await test.db.insert(orderItem).values({ id: "item", orderId: "by-customer", recipeId: "recipe", batches: 1 });
    const result = await loadOrderList(test.db, "cook", query("search=%20CaKe%20"));
    expect(result.totalCount).toBe(3);
    expect(result.orders.map(({ id }) => id)).toEqual(["by-name", "by-customer", "fuzzy"]);
    expect(result.orders[1]).toMatchObject({ customerName: "Cake Club", itemCount: 1 });
    const sorted = await loadOrderList(test.db, "cook", query("search=cake&sort=due-desc"));
    expect(sorted.orders.map(({ id }) => id)).toEqual(["fuzzy", "by-name", "by-customer"]);
  });

  it("paginates before returning rows, clamps stale links, and paginates fuzzy matches too", async () => {
    await test.db.insert(order).values(Array.from({ length: 28 }, (_, index) => ({
      id: `order-${String(index).padStart(2, "0")}`, userId: "cook",
      dueDate: "2026-12-20", name: "Chocolate truffles",
    })));
    const first = await loadOrderList(test.db, "cook", query());
    const second = await loadOrderList(test.db, "cook", query("page=90"));
    const searched = await loadOrderList(test.db, "cook", query("search=trfls&page=2"));
    expect(first).toMatchObject({ totalCount: 28, totalPages: 2 });
    expect(first.orders).toHaveLength(25);
    expect(second.query.page).toBe(2);
    expect(second.orders.map(({ id }) => id)).toEqual(["order-02", "order-01", "order-00"]);
    expect(searched.orders).toEqual(second.orders);
    expect(orderListHref(searched.query)).toBe("/orders?search=trfls&page=2");
  });

  it("combines status and fulfillment with inclusive ranges and timezone-aware presets", async () => {
    await test.db.insert(order).values([
      { id: "previous-week", userId: "cook", dueDate: "2026-12-12", status: "READY", fulfillmentMethod: "DELIVERY" },
      { id: "start", userId: "cook", dueDate: "2026-12-13", status: "READY", fulfillmentMethod: "DELIVERY" },
      { id: "end", userId: "cook", dueDate: "2026-12-19", status: "READY", fulfillmentMethod: "DELIVERY" },
      { id: "next-week", userId: "cook", dueDate: "2026-12-20", status: "READY", fulfillmentMethod: "DELIVERY" },
      { id: "wrong-status", userId: "cook", dueDate: "2026-12-13", status: "DRAFT", fulfillmentMethod: "DELIVERY" },
      { id: "wrong-method", userId: "cook", dueDate: "2026-12-13", status: "READY", fulfillmentMethod: "PICKUP" },
      { id: "undated", userId: "cook", status: "READY", fulfillmentMethod: "DELIVERY" },
    ]);
    const now = new Date("2026-12-14T01:00:00Z");
    for (const [dateFilter, expected] of [
      ["date=custom&startDate=2026-12-13&endDate=2026-12-19", ["end", "start"]],
      ["date=custom&startDate=2026-12-19", ["next-week", "end"]],
      ["date=custom&endDate=2026-12-13", ["start", "previous-week"]],
      ["date=today&tz=America%2FChicago", ["start"]],
      ["date=week&tz=America%2FChicago", ["end", "start"]],
      ["date=undated", ["undated"]],
      ["date=today&tz=invalid", []],
    ] as const) {
      const result = await loadOrderList(test.db, "cook", query(`status=READY&fulfillment=DELIVERY&${dateFilter}`), now);
      expect(result.orders.map(({ id }) => id)).toEqual(expected);
      expect(result.totalCount).toBe(expected.length);
    }
  });

  it("ignores invalid options and canonicalizes date bounds", () => {
    expect(orderListHref(query("page=01&status=bad&fulfillment=bad&date=bad&sort=bad&startDate=2026-12-19"))).toBe("/orders");
    expect(orderListHref(query("date=custom&startDate=2026-02-30&endDate=2026-12-19"))).toBe("/orders?date=custom&endDate=2026-12-19");
    expect(orderListHref(query("date=custom&startDate=2026-12-19&endDate=2026-12-18"))).toBe("/orders?date=custom&startDate=2026-12-18&endDate=2026-12-19");
  });
});
