import { z } from "zod";
import { INGREDIENT_UNITS } from "@/db/schema/enums";
import { ingredientSearchQuerySchema } from "@/features/ingredients/ingredients.schemas";
import { requiredIngredientMeasurementsSchema } from "@/features/recipes/ingredient-measurements";
import {
  ingredientSectionNameSchema,
  ingredientSectionOrderMessage,
  unsectionedIngredientsComeFirst,
} from "@/features/recipes/recipe-ingredients.schemas";
import { optionalHttpUrlSchema } from "@/lib/url";

const validDateStringSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
  });

const lineIdSchema = z.string().trim().min(1).max(100);
const catalogIngredientIdSchema = z.string().trim().min(1).max(100).nullable();

const mcpRecipeIngredientSchema = requiredIngredientMeasurementsSchema
  .extend({
    quantity: requiredIngredientMeasurementsSchema.shape.quantity.describe(
      "Required numeric ingredient quantity, supplied separately from displayText.",
    ),
    unit: requiredIngredientMeasurementsSchema.shape.unit.describe(
      "Required supported unit enum value, supplied separately from displayText.",
    ),
    displayText: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .describe(
        "Ingredient name or description. Supply quantity and unit in their separate fields; do not rely on extracting them from this text.",
      ),
    rawText: z
      .string()
      .max(1_000)
      .nullable()
      .optional()
      .describe("Optional original ingredient line; it does not replace quantity or unit fields."),
    sectionName: ingredientSectionNameSchema.describe("Optional ingredient section heading, such as Cookie dough. Preserve it when editing a grouped ingredient."),
    ingredientId: catalogIngredientIdSchema.optional().describe(
      "Catalog ID returned by search_ingredients. Omit or pass null to leave a new line unmapped.",
    ),
  })
  .strict();

const ingredientListDescription = "Ingredients in recipe order. Put any ingredients without a section before the first section.";

const editRecipeIngredientSchema = mcpRecipeIngredientSchema.extend({
  lineId: lineIdSchema.optional().describe(
    "Existing line ID from get_recipe for this recipe. Omit to add a new line.",
  ),
  ingredientId: catalogIngredientIdSchema.optional().describe(
    "Pass a catalog ID from search_ingredients to set the link, null to clear it, or omit to keep the link on an existing line.",
  ),
  sectionName: ingredientSectionNameSchema.describe(
    "Ingredient section heading. Omit to keep an existing line's section, or pass null to remove the line from its section.",
  ),
});

const recipeToolFields = {
  title: z.string().trim().min(1).max(500),
  sourceUrl: optionalHttpUrlSchema,
  imageUrl: optionalHttpUrlSchema,
  photoSourceUrl: z.url().startsWith("https://").max(2_048).optional().describe(
    "Public HTTPS JPEG, PNG, or WebP photo to copy into Quick Pantry (4 MB maximum). Use instead of imageUrl.",
  ),
  servings: z.number().int().min(0).optional(),
  prepTimeMinutes: z.number().int().min(0).optional(),
  cookTimeMinutes: z.number().int().min(0).optional(),
  totalTimeMinutes: z.number().int().min(0).optional(),
  ingredients: z.array(mcpRecipeIngredientSchema).min(1).max(200)
    .refine(unsectionedIngredientsComeFirst, ingredientSectionOrderMessage)
    .describe(ingredientListDescription),
  instructions: z.array(z.string().trim().min(1).max(5_000)).min(1).max(200),
  notes: z.string().max(20_000).optional(),
  tags: z.array(z.string().trim().min(1).max(100)).max(100).optional().describe(
    "Tag names in your account. Names are trimmed and duplicates ignored; existing tags are reused and missing tags are created.",
  ),
};

export const createRecipeToolSchema = z.object(recipeToolFields).strict().refine(
  (input) => !input.photoSourceUrl || !input.imageUrl,
  "Supply either photoSourceUrl or imageUrl, not both.",
);

export const getRecipeToolSchema = z
  .object({
    recipeId: z.string().trim().min(1).max(100),
  })
  .strict();

export const editRecipeToolSchema = z
  .object({
    recipeId: z.string().trim().min(1).max(100),
    title: recipeToolFields.title.optional(),
    sourceUrl: optionalHttpUrlSchema.nullable().optional(),
    imageUrl: optionalHttpUrlSchema.nullable().optional(),
    photoSourceUrl: recipeToolFields.photoSourceUrl,
    servings: recipeToolFields.servings.nullable().optional(),
    prepTimeMinutes: recipeToolFields.prepTimeMinutes.nullable().optional(),
    cookTimeMinutes: recipeToolFields.cookTimeMinutes.nullable().optional(),
    totalTimeMinutes: recipeToolFields.totalTimeMinutes.nullable().optional(),
    ingredients: z.array(editRecipeIngredientSchema).min(1).max(200)
      .refine(
        (items) => unsectionedIngredientsComeFirst(items.filter(
          (item) => item.lineId === undefined || item.sectionName !== undefined,
        )),
        ingredientSectionOrderMessage,
      )
      .describe(ingredientListDescription).optional(),
    instructions: recipeToolFields.instructions.optional(),
    notes: recipeToolFields.notes.nullable().optional(),
    tags: recipeToolFields.tags.describe(
      "Replace all recipe tags with these names. Omit to leave tags unchanged; an empty array clears all tags. Names are trimmed and duplicates ignored; existing account tags are reused and missing tags are created.",
    ),
  })
  .strict()
  .refine(
    (input) => !input.photoSourceUrl || input.imageUrl === undefined,
    "Supply either photoSourceUrl or imageUrl, not both.",
  )
  .refine(
    (input) =>
      Object.entries(input).some(
        ([key, value]) => key !== "recipeId" && value !== undefined,
      ),
    "At least one recipe field must be provided.",
  );

export type McpRecipeIngredient = z.infer<typeof recipeDetailsOutputSchema>["ingredients"][number];
export type CreateRecipeToolInput = z.infer<typeof createRecipeToolSchema>;
export type GetRecipeToolInput = z.infer<typeof getRecipeToolSchema>;
export type EditRecipeToolInput = z.infer<typeof editRecipeToolSchema>;

export const importRecipeFromUrlToolSchema = z.object({
  url: z.string().max(2_048),
}).strict();

export const searchRecipesToolSchema = z.object({
  query: z.string().trim().min(1).max(200),
  limit: z.number().int().min(1).max(25).default(10),
  tag: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe("Only return recipes with this tag name."),
}).strict();

export const searchIngredientsToolSchema = z.object({
  query: ingredientSearchQuerySchema.describe("Ingredient name or part of a name."),
}).strict();

export const searchIngredientsOutputSchema = z.object({
  ingredients: z.array(z.object({
    id: z.string(),
    name: z.string(),
    normalizedName: z.string(),
    source: z.enum(["global", "custom"]),
  }).strict()),
}).strict();

const plannedMealToolSchema = z.object({
  date: validDateStringSchema,
  mealSlot: z.enum(["BREAKFAST", "LUNCH", "DINNER"]),
  recipeId: z.string().trim().min(1),
  servings: z.number().int().min(1).optional(),
}).strict();

export const createWeeklyMealPlanToolSchema = z.object({
  weekStart: validDateStringSchema,
  meals: z.array(plannedMealToolSchema).max(100),
}).strict();

export const createdRecipeOutputSchema = z.object({
  recipeId: z.string(),
  title: z.string(),
  recipeUrl: z.url(),
}).strict();

const recipeSummaryFields = {
  id: z.string(),
  title: z.string(),
  sourceUrl: z.string().nullable(),
  imageUrl: z.string().nullable(),
  servings: z.number().nullable(),
  prepTimeMinutes: z.number().nullable(),
  cookTimeMinutes: z.number().nullable(),
  totalTimeMinutes: z.number().nullable(),
  recipeUrl: z.url(),
};

export const recipeDetailsOutputSchema = z.object({
  ...recipeSummaryFields,
  notes: z.string().nullable(),
  ingredients: z.array(z.object({
    lineId: lineIdSchema,
    ingredientId: catalogIngredientIdSchema,
    quantity: z.number(),
    unit: z.enum(INGREDIENT_UNITS),
    displayText: z.string(),
    rawText: z.string().nullable().optional(),
    sectionName: ingredientSectionNameSchema,
  }).strict()),
  instructions: z.array(z.string()),
  tags: z.array(z.string()),
}).strict();

export const searchRecipesOutputSchema = z.object({
  query: z.string(),
  tag: z.string().nullable(),
  mode: z.enum(["semantic", "title", "degraded"]),
  count: z.number().int().nonnegative(),
  recipes: z.array(z.object(recipeSummaryFields).strict()),
}).strict();

export const weeklyMealPlanOutputSchema = z.object({
  weekStart: validDateStringSchema,
  mealCount: z.number().int().nonnegative(),
  mealPlanUrl: z.url(),
}).strict();

export type CreateWeeklyMealPlanToolInput = z.infer<
  typeof createWeeklyMealPlanToolSchema
>;

export const createMcpApiKeySchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(100),
});

export const revokeMcpApiKeySchema = z.object({
  id: z.string().min(1, "Key id is required").max(100),
});
