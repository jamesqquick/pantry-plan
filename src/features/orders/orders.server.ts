import { createId } from "@paralleldrive/cuid2";
import { and, eq, inArray, sql } from "drizzle-orm";
import { mcpOrderRequest, order, orderItem, recipe, type Db } from "@/db";
import { chunkInValues } from "@/db/chunked-read";
import { chunkRows } from "@/db/chunked-insert";
import { orderMaterialStatements } from "@/features/materials/order-materials.server";
import { CustomerNotFoundError, getCustomer } from "@/features/customers/customers.server";
import { OrderError } from "./orders.errors";
import type { OrderCreateInput, OrderItemInput, OrderStatusUpdateInput, OrderUpdateInput } from "./orders.schemas";

async function ensureAllRecipesOwned(
  db: Db, userId: string, recipeIds: readonly string[],
) {
  if (new Set(recipeIds).size !== recipeIds.length) {
    throw new OrderError("BAD_REQUEST", "Add each recipe only once and set its batch count.");
  }
  for (const ids of chunkInValues(recipeIds, 1)) {
    const rows = await db.select({ id: recipe.id }).from(recipe)
      .where(and(eq(recipe.userId, userId), inArray(recipe.id, ids)));
    if (rows.length !== ids.length) {
      throw new OrderError("FORBIDDEN", "One or more recipes not found or not yours.");
    }
  }
}

function orderItemInserts(db: Db, orderId: string, items: readonly OrderItemInput[]) {
  return chunkRows(items.map(({ recipeId, batches }) => ({ orderId, recipeId, batches })), 6)
    .map((rows) => db.insert(orderItem).values(rows));
}

function validateCustomerSelection(input: Pick<OrderCreateInput, "customerId" | "customerName" | "customerContact">) {
  if (input.customerId !== undefined && (input.customerName !== undefined || input.customerContact !== undefined)) {
    throw new OrderError("BAD_REQUEST", "Use a saved customer ID or enter customer details manually, not both.");
  }
}

async function customerSnapshot(db: Db, userId: string, customerId: string) {
  try {
    const { name, phone, email } = await getCustomer(db, userId, customerId);
    return {
      customerId,
      customerName: name,
      customerPhone: phone,
      customerEmail: email,
      // Keep the old single contact field useful for older order clients.
      customerContact: email ?? phone,
    };
  } catch (error) {
    if (error instanceof CustomerNotFoundError) throw new OrderError("NOT_FOUND", error.message);
    throw error;
  }
}

export async function createOrder(db: Db, userId: string, input: OrderCreateInput, mcpRequestId?: string) {
  validateCustomerSelection(input);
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
    hash: await hashOrderRequest({
      ...values,
      // Keep old retry hashes intact and exclude mutable profile details from the hash.
      ...(input.customerId ? { customerId: input.customerId } : {}),
      items: input.items,
      materials: input.materials,
    }),
  } : null;

  if (retry) {
    const saved = await findOrderRetry(db, userId, retry);
    if (saved) return saved;
  }

  await ensureAllRecipesOwned(db, userId, input.items.map(({ recipeId }) => recipeId));
  const snapshot = input.customerId ? await customerSnapshot(db, userId, input.customerId) : {};

  const id = createId();
  const requestWrites = retry ? [db.insert(mcpOrderRequest).values({
    userId, orderId: id, requestId: retry.id, requestHash: retry.hash,
  })] : [];
  const materialWrites = await orderMaterialStatements(db, userId, id, input.materials);
  try {
    await db.batch([
      db.insert(order).values({ ...values, ...snapshot, id }),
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

type OrderPatch = Omit<Partial<OrderUpdateInput>, "id" | "notes"> & {
  id: string;
  notes?: string | null;
};

export async function updateOrder(db: Db, userId: string, input: OrderPatch) {
  validateCustomerSelection(input);
  const { id, items, materials, notes, deliveryAddress, customerId, customerName, customerContact, ...fields } = input;
  const ownedOrder = and(eq(order.id, id), eq(order.userId, userId));
  const findOwnedOrder = () => db.select({ id: order.id }).from(order).where(ownedOrder).get();
  const itemWrites = items === undefined ? [] : [
    db.delete(orderItem).where(eq(orderItem.orderId, id)),
    ...orderItemInserts(db, id, items),
  ];
  const replacingLines = items !== undefined || materials !== undefined;
  if (replacingLines && !await findOwnedOrder()) throw new OrderError("NOT_FOUND", "Order not found.");
  if (items !== undefined) {
    await ensureAllRecipesOwned(db, userId, items.map(({ recipeId }) => recipeId));
  }
  const materialWrites = materials === undefined ? [] : await orderMaterialStatements(db, userId, id, materials);
  const snapshot = customerId ? await customerSnapshot(db, userId, customerId) : null;
  const keepSnapshotIfSame = (column: typeof order["customerName" | "customerContact" | "customerPhone" | "customerEmail"], value: string | null) =>
    sql`case when ${order.customerId} = ${customerId} then ${column} else ${value} end`;
  const nameChanged = customerName === undefined ? sql`false` : sql`${order.customerName} is not ${customerName}`;
  const contactChanged = customerContact === undefined ? sql`false` : sql`${order.customerContact} is not ${customerContact}`;
  const customerFields = snapshot ? {
    customerId: snapshot.customerId,
    customerName: keepSnapshotIfSame(order.customerName, snapshot.customerName),
    customerContact: keepSnapshotIfSame(order.customerContact, snapshot.customerContact),
    customerPhone: keepSnapshotIfSame(order.customerPhone, snapshot.customerPhone),
    customerEmail: keepSnapshotIfSame(order.customerEmail, snapshot.customerEmail),
  } : customerId === null ? {
    customerId: null,
    customerName: null,
    customerContact: null,
    customerPhone: null,
    customerEmail: null,
  } : {
    customerId: customerName === undefined && customerContact === undefined ? undefined
      : sql`case when ${nameChanged} or ${contactChanged} then null else ${order.customerId} end`,
    customerName,
    customerContact,
    customerPhone: customerContact === undefined ? undefined : sql`case when ${contactChanged} then null else ${order.customerPhone} end`,
    customerEmail: customerContact === undefined ? undefined : sql`case when ${contactChanged} then null else ${order.customerEmail} end`,
  };
  const update = db.update(order).set({
    ...fields,
    ...customerFields,
    notes: notes === undefined ? undefined : notes?.trim() || null,
    // Read the current method in the write itself so an address edit cannot race a switch to pickup.
    deliveryAddress: fields.fulfillmentMethod === "PICKUP" ? null : deliveryAddress === undefined ? undefined
      : sql`case when ${fields.fulfillmentMethod ?? order.fulfillmentMethod} = 'DELIVERY' then ${deliveryAddress} else null end`,
    updatedAt: new Date(),
  }).where(ownedOrder).returning({ id: order.id });
  const [updated] = await db.batch([update, ...itemWrites, ...materialWrites]).catch(async (error) => {
    // If a delete won after validation, foreign keys roll back the child inserts.
    if (replacingLines && !await findOwnedOrder()) throw new OrderError("NOT_FOUND", "Order not found.");
    throw error;
  });
  if (!updated[0]) throw new OrderError("NOT_FOUND", "Order not found.");
  return updated[0];
}

export async function deleteOrder(db: Db, userId: string, id: string) {
  const [deleted] = await db.delete(order)
    .where(and(eq(order.id, id), eq(order.userId, userId)))
    .returning({ id: order.id });
  if (!deleted) throw new OrderError("NOT_FOUND", "Order not found.");
  return deleted;
}
