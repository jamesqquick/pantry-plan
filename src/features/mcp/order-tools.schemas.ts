import { z } from "zod";
import { ORDER_FULFILLMENT_METHODS } from "@/db/schema/enums";
import { MATERIAL_UNITS } from "@/features/materials/materials";
import {
  orderCreateSchema,
  orderDateSchema,
  orderStatusSchema,
  orderTimeSchema,
  orderUpdateSchema,
} from "@/features/orders/orders.schemas";

const orderId = z.string().trim().min(1).max(100);
const orderCursorSchema = z.strictObject({
  createdAt: z.number().int().min(-8.64e15).max(8.64e15),
  orderId,
});

export const getOrderToolSchema = z.strictObject({ orderId });

export const listOrdersToolSchema = z.strictObject({
  status: orderStatusSchema.optional(),
  limit: z.number().int().min(1).max(50).default(20),
  cursor: orderCursorSchema.optional().describe("Use the previous page's nextCursor with the same status filter."),
});

export const createOrderToolSchema = orderCreateSchema.omit({ status: true }).extend({
  requestId: z.uuid().describe("Generate a new UUID for each new order. Reuse it when retrying the same order."),
  dueDate: orderDateSchema.nullable().optional().describe("Local due date in YYYY-MM-DD format."),
  dueTime: orderTimeSchema.nullable().optional().describe("Local due time in 24-hour HH:MM format."),
}).strict();

export const updateOrderStatusToolSchema = getOrderToolSchema.extend({ status: orderStatusSchema });

export const editOrderToolSchema = orderUpdateSchema.omit({ id: true, status: true }).partial().extend({
  orderId,
  notes: orderUpdateSchema.shape.notes.nullable(),
  dueDate: createOrderToolSchema.shape.dueDate,
  dueTime: createOrderToolSchema.shape.dueTime,
  items: orderUpdateSchema.shape.items.optional().describe("Replace all recipe batches. Omit to keep them."),
  materials: orderUpdateSchema.shape.materials.describe("Replace all materials. Pass [] to remove them or omit to keep them."),
}).strict().refine(({ orderId: _orderId, ...patch }) => Object.values(patch).some((value) => value !== undefined), {
  message: "Supply at least one field to edit.",
});

export const deleteOrderToolSchema = getOrderToolSchema.extend({
  confirm: z.literal(true).describe("Set only after the user explicitly confirms deletion of this order."),
});

export const orderLinkOutputSchema = z.strictObject({ orderId, orderUrl: z.url() });

export const orderStatusOutputSchema = orderLinkOutputSchema.extend({ status: orderStatusSchema });

const orderSummary = orderStatusOutputSchema.extend({
  name: z.string().nullable(),
  totalCostCents: z.number().int(),
  dueDate: z.string().nullable(),
  dueTime: z.string().nullable(),
  fulfillmentMethod: z.enum(ORDER_FULFILLMENT_METHODS),
});

export const orderListOutputSchema = z.strictObject({
  orders: z.array(orderSummary),
  nextCursor: orderCursorSchema.nullable(),
});

export const orderDetailsOutputSchema = orderSummary.extend({
  notes: z.string().nullable(),
  customerName: z.string().nullable(),
  customerContact: z.string().nullable(),
  deliveryAddress: z.string().nullable(),
  items: z.array(z.strictObject({
    recipeId: z.string(),
    recipeTitle: z.string(),
    batches: z.number(),
  })),
  materials: z.array(z.strictObject({
    materialId: z.string(),
    name: z.string(),
    usageUnit: z.enum(MATERIAL_UNITS),
    quantity: z.number(),
    unitCostCents: z.number(),
  })),
});
