import { createId } from "@paralleldrive/cuid2";
import type { Db } from "@/db";
import { recipe, recipeInstruction } from "@/db";
import { recipeTitleKey } from "@/lib/search/recipe-title-key";
import type { CreateRecipeToolInput } from "@/features/mcp/mcp.schemas";
import { chunkRows } from "@/db/chunked-insert";
import { validateIngredientMeasurements } from "@/features/recipes/ingredient-measurements";
import { validateIngredientReferences } from "@/lib/ingredients/catalog";
import { insertRecipeIngredientStatements } from "./recipe-ingredients";
import { mcpRecipeTagStatements } from "./recipe-tags";
import { fetchRecipePhoto, putRecipePhoto, recipePhotoKey, recipePhotoUrl, removeRecipePhoto, type RecipePhotoStorage } from "@/lib/recipes/recipe-photos";

export async function createMcpRecipe(
  db: Db,
  userId: string,
  input: CreateRecipeToolInput,
  photoStorage?: RecipePhotoStorage,
): Promise<{ recipeId: string }> {
  validateIngredientMeasurements(input.ingredients);
  await validateIngredientReferences(db, userId, input.ingredients);

  const photo = input.photoSourceUrl ? await fetchRecipePhoto(input.photoSourceUrl) : null;
  if (photo && !photoStorage) throw new RecipePhotoStorageUnavailableError();

  const recipeId = createId();
  if (photo && photoStorage) await putRecipePhoto(photoStorage.bucket, recipeId, photo.bytes, photo.contentType);
  const instructionRows = input.instructions.map((text, sortOrder) => ({
    recipeId,
    sortOrder,
    text: text.trim(),
  }));
  const statements = [
    db.insert(recipe).values({
      id: recipeId,
      userId,
      title: input.title,
      titleSearchKey: recipeTitleKey(input.title),
      sourceUrl: input.sourceUrl || null,
      imageUrl: photo ? recipePhotoUrl(recipeId) : input.imageUrl || null,
      imageStorageKey: photo ? recipePhotoKey(recipeId) : null,
      servings: input.servings ?? null,
      prepTimeMinutes: input.prepTimeMinutes ?? null,
      cookTimeMinutes: input.cookTimeMinutes ?? null,
      totalTimeMinutes: input.totalTimeMinutes ?? null,
      notes: input.notes ?? null,
    }),
    ...chunkRows(instructionRows, 4).map((chunk) =>
      db.insert(recipeInstruction).values(chunk),
    ),
    ...insertRecipeIngredientStatements(db, recipeId, input.ingredients),
    ...mcpRecipeTagStatements(db, userId, recipeId, input.tags ?? []),
  ];

  try {
    await db.batch(statements as [(typeof statements)[0], ...typeof statements]);
  } catch (error) {
    if (photo && photoStorage) await removeRecipePhoto(photoStorage.bucket, recipePhotoKey(recipeId));
    throw error;
  }
  return { recipeId };
}

export class RecipePhotoStorageUnavailableError extends Error {
  constructor() {
    super("Recipe photo storage is unavailable.");
    this.name = "RecipePhotoStorageUnavailableError";
  }
}
