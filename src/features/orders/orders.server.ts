import { createId } from "@paralleldrive/cuid2";
import { and, eq, inArray, sql } from "drizzle-orm";
import { mcpOrderRequest, order, orderItem, recipe, type Db } from "@/db";
import { chunkInValues } from "@/db/chunked-read";
import { chunkRows } from "@/db/chunked-insert";
import { orderMaterialStatements } from "@/features/materials/order-materials.server";
import { OrderError } from "./orders.errors";
import type { OrderCreateInput, OrderItemInput, OrderStatusUpdateInput } from "./orders.schemas";

export async function ensureAllRecipesOwned(
  db: Db, userId: string, recipeIds: readonly string[],
) {
  for (const ids of chunkInValues([...new Set(recipeIds)], 1)) {
    const rows = await db.select({ id: recipe.id }).from(recipe)
      .where(and(eq(recipe.userId, userId), inArray(recipe.id, ids)));
    if (rows.length !== ids.length) {
      throw new OrderError("FORBIDDEN", "One or more recipes not found or not yours.");
    }
  }
}

export function orderItemInserts(db: Db, orderId: string, items: readonly OrderItemInput[]) {
  return chunkRows(items.map(({ recipeId, batches }) => ({ orderId, recipeId, batches })), 6)
    .map((rows) => db.insert(orderItem).values(rows));
}

export async function createOrder(db: Db, userId: string, input: OrderCreateInput, mcpRequestId?: string) {
  const values = {
    userId,
    name: input.name,
    notes: input.notes?.trim() || null,
    totalCostCents: input.totalCostCents,
    customerName: input.customerName ?? null,
    customerContact: input.customerContact ?? null,
    dueDate: input.dueDate ?? null,
    dueTime: input.dueTime ?? null,
    fulfillmentMethod: input.fulfillmentMethod,
    deliveryAddress: input.deliveryAddress ?? null,
    status: input.status,
  };
  const retry = mcpRequestId ? {
    id: mcpRequestId,
    hash: await hashOrderRequest({ ...values, items: input.items, materials: input.materials }),
  } : null;

  if (retry) {
    const saved = await findOrderRetry(db, userId, retry);
    if (saved) return saved;
  }

  const recipeIds = input.items.map(({ recipeId }) => recipeId);
  if (new Set(recipeIds).size !== recipeIds.length) {
    throw new OrderError("BAD_REQUEST", "Add each recipe only once and set its batch count.");
  }
  await ensureAllRecipesOwned(db, userId, recipeIds);

  const id = createId();
  const requestWrites = retry ? [db.insert(mcpOrderRequest).values({
    userId, orderId: id, requestId: retry.id, requestHash: retry.hash,
  })] : [];
  const materialWrites = await orderMaterialStatements(db, userId, id, input.materials);
  try {
    await db.batch([
      db.insert(order).values({ ...values, id }),
      ...requestWrites,
      ...orderItemInserts(db, id, input.items),
      ...materialWrites,
    ]);
  } catch (error) {
    // A concurrent call can win the unique key after the first lookup.
    if (retry) {
      const saved = await findOrderRetry(db, userId, retry);
      if (saved) return saved;
    }
    throw error;
  }
  return { id };
}

async function hashOrderRequest(payload: object) {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function findOrderRetry(db: Db, userId: string, retry: { id: string; hash: string }) {
  const [saved] = await db.select({ id: order.id, hash: mcpOrderRequest.requestHash })
    .from(mcpOrderRequest)
    .leftJoin(order, and(eq(order.id, mcpOrderRequest.orderId), eq(order.userId, mcpOrderRequest.userId)))
    .where(and(eq(mcpOrderRequest.userId, userId), eq(mcpOrderRequest.requestId, retry.id))).limit(1);
  if (!saved) return null;
  if (saved.hash !== retry.hash) {
    throw new OrderError("CONFLICT", "This request ID already belongs to a different order. Use a new request ID for a new order.");
  }
  if (!saved.id) throw new OrderError("NOT_FOUND", "The order created by this request was deleted.");
  return { id: saved.id };
}

export async function updateOrderStatus(db: Db, userId: string, { id, status }: OrderStatusUpdateInput) {
  const [saved] = await db.update(order).set({
    status,
    updatedAt: sql`CASE WHEN ${order.status} = ${status} THEN ${order.updatedAt} ELSE ${Date.now()} END`,
  }).where(and(eq(order.id, id), eq(order.userId, userId)))
    .returning({ id: order.id, status: order.status });
  if (!saved) throw new OrderError("NOT_FOUND", "Order not found.");
  return saved;
}
