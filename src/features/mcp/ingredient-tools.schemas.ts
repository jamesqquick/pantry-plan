import { z } from "zod";
import { COST_BASIS_UNITS, INGREDIENT_UNITS, PURCHASE_UNITS, VOLUME_UNITS } from "@/db/schema/enums";
import {
  ingredientCreateSchema,
  ingredientDisplayUnitSchema,
  ingredientIdSchema,
  ingredientMeasurementSchemas,
  ingredientUpdateSchema,
  validateDerivedMeasurements,
} from "@/features/ingredients/ingredients.schemas";

export const ingredientIdToolSchema = ingredientIdSchema.extend({
  id: ingredientIdSchema.shape.id.max(100).describe("Catalog ingredient ID from search_ingredients."),
}).strict();

const measurements = {
  purchasePrice: ingredientMeasurementSchemas.purchasePrice.nullish().describe("Purchase price in dollars, not cents."),
  purchaseQuantity: ingredientMeasurementSchemas.purchaseQuantity.nullish(),
  volumeAmount: ingredientMeasurementSchemas.volumeAmount.nullish(),
  volumeWeightGrams: ingredientMeasurementSchemas.volumeWeightGrams.nullish(),
  gramsPerEach: ingredientMeasurementSchemas.gramsPerEach.nullish(),
};

export const createIngredientToolSchema = ingredientCreateSchema.safeExtend({
  ...measurements,
  preferredDisplayUnit: ingredientDisplayUnitSchema.default("AUTO"),
}).strict();

const { baseIngredientId: _baseIngredientId, ...editFields } = ingredientUpdateSchema.shape;
export const editIngredientToolSchema = z.strictObject({
  ...editFields,
  ...measurements,
  id: ingredientIdToolSchema.shape.id,
  name: editFields.name.optional(),
}).superRefine(validateDerivedMeasurements);

export const ingredientIdOutputSchema = z.object({ id: z.string() }).strict();

export const ingredientDetailsOutputSchema = ingredientIdOutputSchema.extend({
  source: z.enum(["global", "custom"]),
  name: z.string(),
  normalizedName: z.string(),
  baseIngredientId: z.string().nullable(),
  category: z.string().nullable(),
  subcategory: z.string(),
  defaultUnit: z.enum(INGREDIENT_UNITS).nullable(),
  costBasisUnit: z.enum(COST_BASIS_UNITS),
  estimatedCentsPerBasisUnit: z.number().nullable(),
  purchasePriceCents: z.number().nullable(),
  purchaseQuantity: z.number().nullable(),
  purchaseUnit: z.enum(PURCHASE_UNITS).nullable(),
  volumeAmount: z.number().nullable(),
  volumeUnit: z.enum(VOLUME_UNITS).nullable(),
  volumeWeightGrams: z.number().nullable(),
  gramsPerCup: z.number().nullable(),
  gramsPerEach: z.number().nullable(),
  cupsPerEach: z.number().nullable(),
  conversionConfidence: z.string(),
  costConfidence: z.string(),
  preferredDisplayUnit: ingredientDisplayUnitSchema,
  notes: z.string().nullable(),
});
