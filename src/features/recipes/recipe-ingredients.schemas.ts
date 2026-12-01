import { z } from "zod";
import { requiredIngredientMeasurementsSchema } from "./ingredient-measurements";

const MAX_INGREDIENT_LINE_DISPLAY = 500;
const MAX_INGREDIENT_LINE_RAW = 1_000;
const MAX_LINES_PER_RECIPE = 200;

export const MAX_INGREDIENT_SECTION_NAME = 100;
export const ingredientSectionNameSchema = z.string().trim().min(1).max(MAX_INGREDIENT_SECTION_NAME).nullish();
export const ingredientSectionOrderMessage = "Put ingredients without a section before the first section.";

export function unsectionedIngredientsComeFirst(items: readonly { sectionName?: string | null }[]) {
  const firstSection = items.findIndex((item) => item.sectionName);
  return firstSection < 0 || items.slice(firstSection).every((item) => Boolean(item.sectionName));
}

export function ingredientsInSortOrderHaveLeadingUnsectioned(
  items: readonly { sectionName?: string | null; sortOrder: number }[],
) {
  return unsectionedIngredientsComeFirst([...items].sort((a, b) => a.sortOrder - b.sortOrder));
}

export const recipeIngredientItemSchema = z.object({
  id: z.string().max(100).optional(),
  /** When empty/null, line is stored as unmapped (excluded from cost/totals). */
  ingredientId: z.string().min(1).max(100).optional().or(z.literal("")),
  ...requiredIngredientMeasurementsSchema.shape,
  /** Ingredient line without quantity/unit; editable. */
  displayText: z
    .string()
    .min(1, "Ingredient line is required")
    .max(MAX_INGREDIENT_LINE_DISPLAY),
  /** Full raw line (e.g. from import); optional. */
  rawText: z.string().max(MAX_INGREDIENT_LINE_RAW).optional().nullable(),
  sectionName: ingredientSectionNameSchema,
  sortOrder: z.coerce.number().int().min(0),
});

export const setRecipeIngredientsSchema = z.object({
  recipeId: z.string().min(1, "Recipe id is required"),
  items: z.array(recipeIngredientItemSchema).max(MAX_LINES_PER_RECIPE)
    .refine(ingredientsInSortOrderHaveLeadingUnsectioned, ingredientSectionOrderMessage),
});

export const recipeIdOnlySchema = z.object({
  recipeId: z.string().min(1, "Recipe id is required"),
});

export type RecipeIngredientItemInput = z.infer<typeof recipeIngredientItemSchema>;
export type SetRecipeIngredientsInput = z.infer<typeof setRecipeIngredientsSchema>;
export type RecipeIdOnlyInput = z.infer<typeof recipeIdOnlySchema>;
