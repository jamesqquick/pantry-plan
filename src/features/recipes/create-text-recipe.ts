import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db";
import {
  recipe,
  recipeIngredient,
  recipeInstruction,
  recipeTag,
  tag,
} from "@/db";
import { chunkRows } from "@/db/chunked-insert";
import { recipeTitleKey } from "@/lib/search/recipe-title-key";
import type { SaveImportedRecipeTextOnlyInput } from "@/features/import/import.schemas";
import { createId } from "@paralleldrive/cuid2";
import { parseScalableIngredientLine } from "@/lib/ingredients/parse-ingredient-line-structured";
import { validateIngredientMeasurements } from "./ingredient-measurements";
import { newRecipeTagStatements } from "./recipe-tag-creation";

export class RecipeCreationError extends Error {
  constructor() {
    super("Failed to create recipe");
    this.name = "RecipeCreationError";
  }
}

export async function filterOwnedTagIds(
  db: Db,
  userId: string,
  tagIds: readonly string[],
): Promise<string[]> {
  if (tagIds.length === 0) return [];
  const owned = await db
    .select({ id: tag.id })
    .from(tag)
    .where(and(eq(tag.userId, userId), inArray(tag.id, [...tagIds])));
  return owned.map((row) => row.id);
}

export async function createTextOnlyRecipe(
  db: Db,
  userId: string,
  input: SaveImportedRecipeTextOnlyInput,
) {
  const { recipe: recipeData, ingredients } = input;
  const recipeId = createId();

  const instructionRows = recipeData.instructions.map((text, sortOrder) => ({
    recipeId,
    sortOrder,
    text: text.trim() || "—",
  }));
  const ingredientRows = ingredients.map((line, sortOrder) => {
    if (typeof line === "string") {
      const amount = parseScalableIngredientLine(line);
      return {
        recipeId,
        ingredientId: null,
        quantity: amount.kind === "scalable" ? amount.quantity : null,
        unit: amount.kind === "scalable" ? amount.unit : null,
        displayText: amount.displayText,
        rawText: line,
        sortOrder,
      };
    }

    return {
      recipeId,
      ingredientId: null,
      quantity: line.quantity,
      unit: line.unit,
      displayText: line.displayText,
      rawText: line.rawText,
      sortOrder,
    };
  });
  validateIngredientMeasurements(ingredientRows);

  const validTagIds = await filterOwnedTagIds(db, userId, recipeData.tagIds);
  const tagRows = validTagIds.map((tagId) => ({ recipeId, tagId }));

  const batchQueries = [
    db.insert(recipe).values({
      id: recipeId,
      userId,
      title: recipeData.title,
      titleSearchKey: recipeTitleKey(recipeData.title),
      sourceUrl: recipeData.sourceUrl || null,
      imageUrl: recipeData.imageUrl || null,
      servings: recipeData.servings ?? null,
      prepTimeMinutes: recipeData.prepTimeMinutes ?? null,
      cookTimeMinutes: recipeData.cookTimeMinutes ?? null,
      totalTimeMinutes: recipeData.totalTimeMinutes ?? null,
      notes: recipeData.notes ?? null,
    }),
    ...chunkRows(instructionRows, 4).map((chunk) =>
      db.insert(recipeInstruction).values(chunk),
    ),
    ...chunkRows(ingredientRows, 8).map((chunk) =>
      db.insert(recipeIngredient).values(chunk),
    ),
    ...chunkRows(tagRows, 3).map((chunk) => db.insert(recipeTag).values(chunk)),
    ...newRecipeTagStatements(db, userId, recipeId, recipeData.newTagNames ?? []),
  ];
  const statements = batchQueries as [(typeof batchQueries)[0], ...typeof batchQueries];
  await db.batch(statements);

  return { recipeId };
}
