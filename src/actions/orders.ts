import { ActionError, defineAction } from "astro:actions";
import { and, eq } from "drizzle-orm";
import {
  orderCreateSchema,
  orderUpdateSchema,
  orderStatusUpdateSchema,
  orderIdSchema,
} from "@/features/orders/orders.schemas";
import { order, orderItem } from "@/db";
import { OrderError } from "@/features/orders/orders.errors";
import {
  createOrder,
  ensureAllRecipesOwned,
  orderItemInserts,
  updateOrderStatus,
} from "@/features/orders/orders.server";
import { getDb, requireUser } from "./_shared";
import { withSafeActionError } from "./action-error";
import { orderMaterialStatements } from "@/features/materials/order-materials.server";

async function withOrderActionError<T>(action: () => Promise<T>) {
  try {
    return await action();
  } catch (error) {
    if (error instanceof OrderError) {
      throw new ActionError({ code: error.code, message: error.message });
    }
    throw error;
  }
}

export const orders = {
  /** Create an order with its initial set of recipe × batchCount items. */
  create: defineAction({
    input: orderCreateSchema,
    handler: (input, ctx) =>
      withSafeActionError(
        "orders.create",
        "Couldn't save the order. Check your connection and try again.",
        () => withOrderActionError(async () => {
          const user = requireUser(ctx);
          return createOrder(getDb(), user.id, input);
        }),
      ),
  }),

  /** Update order meta + replace items in full. */
  update: defineAction({
    input: orderUpdateSchema,
    handler: (input, ctx) =>
      withSafeActionError(
        "orders.update",
        "Couldn't save the order. Check your connection and try again.",
        () => withOrderActionError(async () => {
          const user = requireUser(ctx);
          const db = getDb();

          const existing = await db
            .select({ id: order.id })
            .from(order)
            .where(and(eq(order.id, input.id), eq(order.userId, user.id)))
            .limit(1);
          if (existing.length === 0) {
            throw new ActionError({
              code: "NOT_FOUND",
              message: "Order not found.",
            });
          }

          await ensureAllRecipesOwned(
            db,
            user.id,
            input.items.map((i) => i.recipeId)
          );

          const patch: Partial<typeof order.$inferInsert> = {
            name: input.name,
            notes: input.notes?.trim() || null,
          };
          if (input.totalCostCents !== undefined) {
            patch.totalCostCents = input.totalCostCents;
          }
          if (input.customerName !== undefined) patch.customerName = input.customerName;
          if (input.customerContact !== undefined) patch.customerContact = input.customerContact;
          if (input.dueDate !== undefined) patch.dueDate = input.dueDate;
          if (input.dueTime !== undefined) patch.dueTime = input.dueTime;
          if (input.fulfillmentMethod !== undefined) {
            patch.fulfillmentMethod = input.fulfillmentMethod;
          }
          if (input.deliveryAddress !== undefined) {
            patch.deliveryAddress = input.deliveryAddress;
          }
          if (input.status !== undefined) patch.status = input.status;

          const materialWrites = input.materials === undefined ? []
            : await orderMaterialStatements(db, user.id, input.id, input.materials);

          await db.batch([
            db.update(order).set(patch).where(eq(order.id, input.id)),
            db.delete(orderItem).where(eq(orderItem.orderId, input.id)),
            ...orderItemInserts(db, input.id, input.items),
            ...materialWrites,
          ]);

          return { id: input.id };
        }),
      ),
  }),

  /** Update only an order's status from its detail page. */
  updateStatus: defineAction({
    input: orderStatusUpdateSchema,
    handler: (input, ctx) => withOrderActionError(async () => {
      const user = requireUser(ctx);
      return updateOrderStatus(getDb(), user.id, input);
    }),
  }),

  /** Delete an order (FK cascade removes its items). */
  delete: defineAction({
    accept: "form",
    input: orderIdSchema,
    handler: async (input, ctx) => {
      const user = requireUser(ctx);
      const db = getDb();

      const existing = await db
        .select({ id: order.id })
        .from(order)
        .where(and(eq(order.id, input.id), eq(order.userId, user.id)))
        .limit(1);
      if (existing.length === 0) {
        throw new ActionError({
          code: "NOT_FOUND",
          message: "Order not found.",
        });
      }

      await db.delete(order).where(eq(order.id, input.id));
      return { id: input.id };
    },
  }),
};
