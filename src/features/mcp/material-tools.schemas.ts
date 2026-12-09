import { z } from "zod";
import { MATERIAL_UNITS } from "@/features/materials/materials";
import {
  materialCreateSchema,
  materialIdSchema,
  materialUpdateSchema,
} from "@/features/materials/materials.schemas";

export const listMaterialsToolSchema = z.strictObject({
  query: z.string().trim().max(120).optional(),
  limit: z.number().int().min(1).max(50).default(20),
  offset: z.number().int().nonnegative().default(0),
});
export const materialIdToolSchema = z.strictObject({ id: materialIdSchema });
export const createMaterialToolSchema = materialCreateSchema.strict();
export const editMaterialToolSchema = materialUpdateSchema.strict();

export const materialOutputSchema = materialIdToolSchema.extend({
  name: z.string(),
  category: z.string(),
  usageUnit: z.enum(MATERIAL_UNITS),
  packageQuantity: z.number(),
  packagePriceCents: z.number().int(),
  unitCostCents: z.number().describe("Cost in cents per usage unit; can include a fraction of a cent."),
  supplier: z.string().nullable(),
  productUrl: z.string().nullable(),
  notes: z.string().nullable(),
});
export const materialListOutputSchema = z.strictObject({
  materials: z.array(materialOutputSchema),
  nextOffset: z.number().int().nonnegative().nullable(),
});
