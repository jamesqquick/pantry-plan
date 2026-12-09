import { z } from "zod";

export const customerIdSchema = z.string().trim().min(1).max(100);
export const MAX_DELIVERY_ADDRESS = 1_000;
const name = z.string().trim().min(1, "Customer name is required.").max(200);
const phone = z.union([
  z.literal(""),
  z.string().max(50).regex(/[0-9]/, "Enter a phone number."),
]).nullable().transform((value) => value || null);
const email = z.union([
  z.literal(""),
  z.email({ error: "Enter a valid email address." }).max(254),
]).nullable().transform((value) => value || null);

const fields = {
  name,
  phone: z.string().trim().nullable().pipe(phone).optional(),
  email: z.string().trim().nullable().pipe(email).optional(),
};

const hasChanges = ({ id: _id, ...patch }: { id: string }) =>
  Object.values(patch).some((value) => value !== undefined);
const missingChanges = { message: "Supply at least one customer field to edit." };

export const customerContactCreateSchema = z.strictObject(fields);
export const customerContactUpdateSchema = customerContactCreateSchema.partial().extend({ id: customerIdSchema })
  .refine(hasChanges, missingChanges);
export const customerCreateSchema = customerContactCreateSchema.extend({
  deliveryAddress: z.string().trim().max(MAX_DELIVERY_ADDRESS).transform((value) => value || null).nullable().optional(),
});
export const customerUpdateSchema = customerCreateSchema.partial().extend({ id: customerIdSchema })
  .refine(hasChanges, missingChanges);
export const customerSearchSchema = z.strictObject({
  query: z.string().trim().min(1).max(254),
  limit: z.number().int().min(1).max(25).default(10),
});
export const customerContactSchema = z.strictObject({
  id: customerIdSchema,
  name: z.string(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
});
export const customerProfileSchema = customerContactSchema.extend({ deliveryAddress: z.string().nullable() });

export type CustomerProfile = z.infer<typeof customerProfileSchema>;
