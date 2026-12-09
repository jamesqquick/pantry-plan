import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { z } from "zod";
import { customer, order, orderItem, orderMaterial, recipe, type Db } from "@/db";
import { orderCustomerJoin } from "@/features/orders/order-customer.server";
import type { listOrdersToolSchema } from "@/features/mcp/order-tools.schemas";
import { summarizeOrderCosts, sumOrderMaterialCosts } from "@/features/orders/order-cost-summary";
import { loadOrderGrocery, orderGroceryItems } from "@/features/orders/order-grocery.server";
import { OrderError } from "@/features/orders/orders.errors";
import { groceryRowDisplay } from "@/lib/grocery/display-units";

const summaryColumns = {
  orderId: order.id,
  name: order.name,
  status: order.status,
  totalCostCents: order.totalCostCents,
  dueDate: order.dueDate,
  dueTime: order.dueTime,
  fulfillmentMethod: order.fulfillmentMethod,
};

export function orderLink(orderId: string, origin: string) {
  return { orderId, orderUrl: new URL(`/orders/${encodeURIComponent(orderId)}`, origin).toString() };
}

export async function listOrders(
  db: Db, userId: string, origin: string,
  { status, limit, cursor }: z.output<typeof listOrdersToolSchema>,
) {
  const rows = await db.select({ ...summaryColumns, createdAt: order.createdAt }).from(order)
    .where(and(
      eq(order.userId, userId),
      status ? eq(order.status, status) : undefined,
      cursor ? sql`(${order.createdAt}, ${order.id}) < (${cursor.createdAt}, ${cursor.orderId})` : undefined,
    ))
    .orderBy(desc(order.createdAt), desc(order.id))
    .limit(limit + 1);
  const boundary = rows.length > limit ? rows[limit - 1] : undefined;
  return {
    orders: rows.slice(0, limit).map(({ createdAt, ...row }) => ({ ...row, ...orderLink(row.orderId, origin) })),
    nextCursor: boundary ? { createdAt: boundary.createdAt.getTime(), orderId: boundary.orderId } : null,
  };
}

export async function getOrder(db: Db, userId: string, origin: string, orderId: string, canReadCustomers: boolean) {
  const ownerFilter = and(eq(order.id, orderId), eq(order.userId, userId));
  const [[details], items, materials] = await db.batch([
    db.select({
      ...summaryColumns,
      notes: order.notes,
      customerId: order.customerId,
      // D1 batch rows are keyed by SQL column name; order and customer both have a name.
      customerName: sql<string | null>`${customer.name}`.as("customerName"),
      customerPhone: customer.phone,
      customerEmail: customer.email,
      deliveryAddress: order.deliveryAddress,
    }).from(order).leftJoin(customer, canReadCustomers ? orderCustomerJoin : sql`false`).where(ownerFilter).limit(1),
    db.select({ recipeId: recipe.id, recipeTitle: recipe.title, batches: orderItem.batches })
      .from(orderItem)
      .innerJoin(order, eq(orderItem.orderId, order.id))
      .innerJoin(recipe, and(eq(orderItem.recipeId, recipe.id), eq(recipe.userId, userId)))
      .where(ownerFilter).orderBy(asc(recipe.title), asc(recipe.id)),
    db.select({
      materialId: orderMaterial.materialId,
      name: orderMaterial.name,
      usageUnit: orderMaterial.usageUnit,
      quantity: orderMaterial.quantity,
      unitCostCents: orderMaterial.unitCostCents,
    }).from(orderMaterial)
      .innerJoin(order, eq(orderMaterial.orderId, order.id))
      .where(ownerFilter).orderBy(asc(orderMaterial.name), asc(orderMaterial.materialId)),
  ]);
  if (!details) throw new OrderError("NOT_FOUND", "Order not found.");
  return {
    ...details,
    ...orderLink(orderId, origin),
    deliveryAddress: details.fulfillmentMethod === "DELIVERY" ? details.deliveryAddress : null,
    items,
    materials,
  };
}

export async function getOrderGroceryList(db: Db, userId: string, origin: string, orderId: string) {
  const ownerFilter = and(eq(order.id, orderId), eq(order.userId, userId));
  const [[details], items, materials] = await db.batch([
    db.select({ customerTotalCents: order.totalCostCents }).from(order).where(ownerFilter),
    orderGroceryItems(db, userId, orderId),
    db.select({ unitCostCents: orderMaterial.unitCostCents, quantity: orderMaterial.quantity }).from(orderMaterial)
      .innerJoin(order, eq(orderMaterial.orderId, order.id)).where(ownerFilter),
  ]);
  if (!details) throw new OrderError("NOT_FOUND", "Order not found.");

  const { grocery, unavailableRecipeCount } = await loadOrderGrocery(db, userId, items);
  const materialsCostCents = sumOrderMaterialCosts(materials);
  const { ingredientsCost, materialsCost, incomplete, total, costOutOfRange } =
    summarizeOrderCosts(grocery, materialsCostCents, materials.length > 0, unavailableRecipeCount > 0);
  return {
    ...orderLink(orderId, origin),
    ...details,
    ingredients: grocery.totals.map((row) => {
      const display = groceryRowDisplay(row);
      return {
        groupKey: row.groupKey,
        ingredientId: row.ingredientId,
        name: row.name,
        quantity: row.totalBasisQty,
        unit: row.basisUnit,
        displayQuantity: display.displayText,
        displayWarning: display.reason ?? null,
        estimatedCostCents: Number.isSafeInteger(row.estimatedCostCents) ? row.estimatedCostCents : null,
      };
    }),
    issues: {
      ...grocery.issues,
      unavailableRecipeCount,
      costOutOfRange,
      missingCost: grocery.issues.missingCost.map(({ groupKey, ingredientId, name, reason }) => ({
        groupKey, ingredientId, name, reason,
      })),
    },
    costs: {
      ingredientSubtotalCents: ingredientsCost,
      packagingSubtotalCents: materialsCost,
      knownTotalCostCents: total,
      estimatedTotalCostCents: incomplete ? null : total,
    },
  };
}
