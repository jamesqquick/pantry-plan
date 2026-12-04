import { ActionError, defineAction } from "astro:actions";
import { and, asc, eq, isNull, like, or } from "drizzle-orm";
import { z } from "zod";
import {
  ingredientCreateSchema,
  ingredientUpdateSchema,
  ingredientIdSchema,
  ingredientNameSchema,
  ingredientSearchQuerySchema,
  globalIngredientByIdSchema,
} from "@/features/ingredients/ingredients.schemas";
import { normalizeIngredientName } from "@/lib/ingredients/normalize";
import { searchIngredientCatalog } from "@/lib/ingredients/catalog";
import {
  createCatalogIngredient,
  deleteCatalogIngredient,
  IngredientCatalogError,
  updateCatalogIngredient,
} from "@/lib/ingredients/manage-catalog";
import { ingredient, type Ingredient } from "@/db";
import { getDb, queueSearchSync, requireUser } from "./_shared";
import { recipeIdsUsingIngredient } from "@/lib/search/recipe-index";

export type PickerIngredient = {
  id: string;
  name: string;
  source: "global" | "custom";
};

export type GlobalIngredientBasePrefillData = Pick<Ingredient,
  | "category" | "defaultUnit" | "costBasisUnit" | "estimatedCentsPerBasisUnit"
  | "purchasePriceCents" | "purchaseQuantity" | "purchaseUnit"
  | "volumeAmount" | "volumeUnit" | "volumeWeightGrams" | "gramsPerCup"
  | "gramsPerEach" | "preferredDisplayUnit" | "notes"
>;

const GLOBAL_BASE_SEARCH_TAKE = 25;

async function ingredientAction<T>(operation: Promise<T>): Promise<T> {
  try {
    return await operation;
  } catch (error) {
    if (!(error instanceof IngredientCatalogError)) throw error;
    throw new ActionError({ code: error.code, message: error.message });
  }
}

export const ingredients = {
  create: defineAction({
    accept: "form",
    input: ingredientCreateSchema,
    handler: (input, ctx) => {
      const user = requireUser(ctx);
      return ingredientAction(createCatalogIngredient(getDb(), user.id, input));
    },
  }),

  update: defineAction({
    accept: "form",
    input: ingredientUpdateSchema,
    handler: async (input, ctx) => {
      const user = requireUser(ctx);
      const db = getDb();
      const { id, nameChanged } = await ingredientAction(
        updateCatalogIngredient(db, { userId: user.id, canManageShared: user.role === "ADMIN" }, input),
      );
      if (nameChanged) await queueSearchSync(ctx, db, await recipeIdsUsingIngredient(db, id));
      return { id };
    },
  }),

  delete: defineAction({
    accept: "form",
    input: ingredientIdSchema,
    handler: (input, ctx) => {
      const user = requireUser(ctx);
      return ingredientAction(
        deleteCatalogIngredient(getDb(), { userId: user.id, canManageShared: user.role === "ADMIN" }, input.id),
      );
    },
  }),

  /**
   * Get-or-create an ingredient from a raw name. Used by recipe import flows
   * where a line references an ingredient that may not exist yet. Reuses
   * global rows when possible.
   */
  upsertFromName: defineAction({
    accept: "form",
    input: ingredientNameSchema,
    handler: async (input, ctx) => {
      const user = requireUser(ctx);
      const db = getDb();
      const normalizedName = normalizeIngredientName(input.name);

      const existing = await db
        .select({ id: ingredient.id, name: ingredient.name })
        .from(ingredient)
        .where(
          and(
            eq(ingredient.normalizedName, normalizedName),
            or(isNull(ingredient.userId), eq(ingredient.userId, user.id))
          )
        )
        .limit(1);
      if (existing.length > 0) {
        return existing[0]!;
      }

      const [row] = await db
        .insert(ingredient)
        .values({
          userId: user.id,
          name: input.name.trim(),
          normalizedName,
          costBasisUnit: "G",
        })
        .returning({ id: ingredient.id, name: ingredient.name });
      if (!row) {
        throw new ActionError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to upsert ingredient",
        });
      }
      return row;
    },
  }),

  /**
   * Ingredient picker — searches both global and user-owned. Empty query = [].
   * Exact normalized matches come first, with user-owned rows before global rows.
   */
  searchForPicker: defineAction({
    input: z.object({ query: ingredientSearchQuerySchema }),
    handler: async ({ query }, ctx): Promise<Array<PickerIngredient & { normalizedName: string }>> => {
      const user = requireUser(ctx);
      return searchIngredientCatalog(getDb(), user.id, query);
    },
  }),

  /** Global-only search for "create custom from global base". */
  searchGlobalForBase: defineAction({
    input: z.object({ query: ingredientSearchQuerySchema }),
    handler: async ({ query }, ctx): Promise<PickerIngredient[]> => {
      requireUser(ctx);
      if (query.length === 0) return [];
      const db = getDb();

      const rows = await db
        .select({ id: ingredient.id, name: ingredient.name })
        .from(ingredient)
        .where(
          and(
            isNull(ingredient.userId),
            or(
              like(ingredient.name, `%${query}%`),
              like(ingredient.normalizedName, `%${query}%`)
            )
          )
        )
        .orderBy(asc(ingredient.normalizedName))
        .limit(GLOBAL_BASE_SEARCH_TAKE);

      return rows.map((r) => ({
        id: r.id,
        name: r.name,
        source: "global" as const,
      }));
    },
  }),

  /** Load field values from a global ingredient to prefill the create form. */
  getGlobalBasePrefill: defineAction({
    input: globalIngredientByIdSchema,
    handler: async (input, ctx): Promise<GlobalIngredientBasePrefillData> => {
      requireUser(ctx);
      const db = getDb();
      const rows = await db
        .select({
          category: ingredient.category,
          defaultUnit: ingredient.defaultUnit,
          costBasisUnit: ingredient.costBasisUnit,
          estimatedCentsPerBasisUnit: ingredient.estimatedCentsPerBasisUnit,
          purchasePriceCents: ingredient.purchasePriceCents,
          purchaseQuantity: ingredient.purchaseQuantity,
          purchaseUnit: ingredient.purchaseUnit,
          volumeAmount: ingredient.volumeAmount,
          volumeUnit: ingredient.volumeUnit,
          volumeWeightGrams: ingredient.volumeWeightGrams,
          gramsPerCup: ingredient.gramsPerCup,
          gramsPerEach: ingredient.gramsPerEach,
          preferredDisplayUnit: ingredient.preferredDisplayUnit,
          notes: ingredient.notes,
        })
        .from(ingredient)
        .where(and(eq(ingredient.id, input.id), isNull(ingredient.userId)))
        .limit(1);
      if (rows.length === 0) {
        throw new ActionError({
          code: "NOT_FOUND",
          message: "Global ingredient not found.",
        });
      }
      return rows[0]!;
    },
  }),
};
