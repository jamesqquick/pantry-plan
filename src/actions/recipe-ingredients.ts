import { ActionError, defineAction } from "astro:actions";
import { and, eq } from "drizzle-orm";
import { setRecipeIngredientsSchema } from "@/features/recipes/recipe-ingredients.schemas";
import { recipe, recipeIngredient } from "@/db";
import { chunkRows } from "@/db/chunked-insert";
import { getDb, queueSearchSync, requireUser } from "./_shared";

export const recipeIngredients = {
  /**
   * Replace-in-full the ingredient list for a recipe. Empty items array
   * clears all rows. Owner check: the recipe must belong to the caller.
   */
  set: defineAction({
    input: setRecipeIngredientsSchema,
    handler: async (input, ctx) => {
      const user = requireUser(ctx);
      const db = getDb();

      const existing = await db
        .select({ id: recipe.id })
        .from(recipe)
        .where(and(eq(recipe.id, input.recipeId), eq(recipe.userId, user.id)))
        .limit(1);
      if (existing.length === 0) {
        throw new ActionError({
          code: "NOT_FOUND",
          message: "Recipe not found.",
        });
      }

      const rows = input.items.map((item) => ({
        recipeId: input.recipeId,
        ingredientId: item.ingredientId || null,
        quantity: item.quantity,
        unit: item.unit,
        displayText: item.displayText.trim() || "—",
        rawText: item.rawText ?? null,
        sectionName: item.sectionName ?? null,
        sortOrder: item.sortOrder,
      }));
      await db.batch([
        db.delete(recipeIngredient).where(eq(recipeIngredient.recipeId, input.recipeId)),
        ...chunkRows(rows, 9).map((chunk) => db.insert(recipeIngredient).values(chunk)),
      ]);

      await queueSearchSync(ctx, db, [input.recipeId]);
      return { recipeId: input.recipeId };
    },
  }),
};
