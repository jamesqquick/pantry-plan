import { z } from "zod";

export const customerIdSchema = z.string().trim().min(1).max(100);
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

export const customerCreateSchema = z.strictObject(fields);
export const customerUpdateSchema = customerCreateSchema.partial().extend({ id: customerIdSchema })
  .refine(({ name, phone, email }) => [name, phone, email].some((value) => value !== undefined), {
    message: "Supply at least one customer field to edit.",
  });
export const customerSearchSchema = z.strictObject({
  query: z.string().trim().min(1).max(254),
  limit: z.number().int().min(1).max(25).default(10),
});
export const customerProfileSchema = z.strictObject({
  id: customerIdSchema,
  name: z.string(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
});

export type CustomerProfile = z.infer<typeof customerProfileSchema>;
