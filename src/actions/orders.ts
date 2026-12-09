import { ActionError, defineAction } from "astro:actions";
import {
  orderCreateSchema,
  orderUpdateSchema,
  orderStatusUpdateSchema,
  orderIdSchema,
} from "@/features/orders/orders.schemas";
import { OrderError } from "@/features/orders/orders.errors";
import {
  createOrder,
  deleteOrder,
  updateOrder,
  updateOrderStatus,
} from "@/features/orders/orders.server";
import { getDb, requireUser } from "./_shared";
import { withSafeActionError } from "./action-error";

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
        { redactCause: true },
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
          return updateOrder(getDb(), user.id, { ...input, notes: input.notes ?? null });
        }),
        { redactCause: true },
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
    handler: (input, ctx) => withOrderActionError(async () => {
      const user = requireUser(ctx);
      return deleteOrder(getDb(), user.id, input.id);
    }),
  }),
};
