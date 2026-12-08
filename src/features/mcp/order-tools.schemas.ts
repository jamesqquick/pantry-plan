import { z } from "zod";
import { COST_BASIS_UNITS, INGREDIENT_UNITS, ORDER_FULFILLMENT_METHODS } from "@/db/schema/enums";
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
  customerId: orderCreateSchema.shape.customerId.describe("Use an ID from search_customers to attach a saved profile. A non-null ID requires customers:read in addition to orders:write. Do not also send customerName or customerContact."),
  dueDate: orderDateSchema.nullable().optional().describe("Local due date in YYYY-MM-DD format."),
  dueTime: orderTimeSchema.nullable().optional().describe("Local due time in 24-hour HH:MM format."),
}).strict();

export const updateOrderStatusToolSchema = getOrderToolSchema.extend({ status: orderStatusSchema });

export const editOrderToolSchema = orderUpdateSchema.omit({ id: true, status: true }).partial().extend({
  orderId,
  customerId: orderUpdateSchema.shape.customerId.describe("Omit to keep the saved profile link, or pass null to detach it and clear the contact snapshot. An ID from search_customers requires customers:read in addition to orders:write. Do not send customerName or customerContact with an ID. Editing either legacy field without an ID detaches the profile."),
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

const groceryLineIssueSchema = z.strictObject({
  recipeId: z.string(),
  recipeTitle: z.string(),
  displayText: z.string(),
  quantity: z.number().nullable().describe("Quantity per recipe batch."),
  unit: z.enum(INGREDIENT_UNITS).nullable(),
  batches: z.number(),
});

const estimatedCents = z.number().int();

export const orderGroceryOutputSchema = orderLinkOutputSchema.extend({
  customerTotalCents: z.number().int().describe("Amount charged to the customer."),
  ingredients: z.array(z.strictObject({
    groupKey: z.string(),
    ingredientId: z.string(),
    name: z.string(),
    quantity: z.number().describe("Unrounded consolidated quantity in the given unit."),
    unit: z.enum(["G", "CUP", "COUNT"]),
    displayQuantity: z.string().describe("Quantity and unit as shown in the web app."),
    displayWarning: z.string().nullable(),
    estimatedCostCents: estimatedCents.nullable(),
  })),
  issues: z.strictObject({
    unavailableRecipeCount: z.number().int().nonnegative(),
    costOutOfRange: z.array(z.enum(["ingredients", "packaging", "total"])),
    unmapped: z.array(groceryLineIssueSchema),
    missingQuantityOrUnit: z.array(groceryLineIssueSchema),
    cannotConvert: z.array(groceryLineIssueSchema.extend({
      kind: z.enum(["missing-conversion", "cannot-combine", "missing-ingredient"]),
      ingredientId: z.string().nullable(),
      ingredientName: z.string().optional(),
      groupKey: z.string().optional(),
      basisUnit: z.enum(COST_BASIS_UNITS).optional(),
      reason: z.string(),
    })),
    missingCost: z.array(z.strictObject({
      groupKey: z.string(),
      ingredientId: z.string(),
      name: z.string(),
      reason: z.enum(["missing-price", "missing-purchase-details", "missing-conversion"]),
    })),
  }),
  costs: z.strictObject({
    ingredientSubtotalCents: estimatedCents.nullable().describe("Sum of priced ingredient groups, or null when unavailable or outside the safe cent range."),
    packagingSubtotalCents: estimatedCents.nullable().describe("Cost at saved packaging and supply prices, or null when outside the safe cent range."),
    knownTotalCostCents: estimatedCents.nullable().describe("Total of known ingredient and packaging costs; may be partial."),
    estimatedTotalCostCents: estimatedCents.nullable().describe("Combined cost estimate, or null if any costs are unavailable."),
  }),
});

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
  customerId: z.string().nullable().describe("Linked customer profile ID, if any."),
  customerName: z.string().nullable(),
  customerContact: z.string().nullable(),
  customerPhone: z.string().nullable().describe("Phone number saved on the order, not the live customer profile."),
  customerEmail: z.string().nullable().describe("Email address saved on the order, not the live customer profile."),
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
