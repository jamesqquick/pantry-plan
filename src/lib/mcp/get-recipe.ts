import { and, asc, eq } from "drizzle-orm";
import type { Db } from "@/db";
import { ingredient, recipe, recipeIngredient, recipeInstruction, recipeTag, tag } from "@/db";
import type { McpRecipeIngredient } from "@/features/mcp/mcp.schemas";
import { ownerRecipeImageUrl } from "@/lib/recipes/recipe-photos";
import { accessibleIngredient } from "@/lib/ingredients/catalog";
import { RecipeNotFoundError } from "./recipe-errors";

export type McpRecipe = {
  id: string;
  title: string;
  sourceUrl: string | null;
  imageUrl: string | null;
  servings: number | null;
  prepTimeMinutes: number | null;
  cookTimeMinutes: number | null;
  totalTimeMinutes: number | null;
  notes: string | null;
  ingredients: McpRecipeIngredient[];
  instructions: string[];
  tags: string[];
};

export async function getMcpRecipe(
  db: Db,
  userId: string,
  recipeId: string,
  origin?: string,
): Promise<McpRecipe> {
  const rows = await db
    .select({
      id: recipe.id,
      title: recipe.title,
      sourceUrl: recipe.sourceUrl,
      imageUrl: recipe.imageUrl,
      imageStorageKey: recipe.imageStorageKey,
      servings: recipe.servings,
      prepTimeMinutes: recipe.prepTimeMinutes,
      cookTimeMinutes: recipe.cookTimeMinutes,
      totalTimeMinutes: recipe.totalTimeMinutes,
      notes: recipe.notes,
    })
    .from(recipe)
    .where(and(eq(recipe.id, recipeId), eq(recipe.userId, userId)))
    .limit(1);

  const row = rows[0];
  if (!row) throw new RecipeNotFoundError();

  const [ingredients, instructions, tags] = await Promise.all([
    db
      .select({
        lineId: recipeIngredient.id,
        ingredientId: ingredient.id,
        quantity: recipeIngredient.quantity,
        unit: recipeIngredient.unit,
        displayText: recipeIngredient.displayText,
        rawText: recipeIngredient.rawText,
        sectionName: recipeIngredient.sectionName,
      })
      .from(recipeIngredient)
      .leftJoin(ingredient, and(eq(ingredient.id, recipeIngredient.ingredientId), accessibleIngredient(userId)))
      .where(eq(recipeIngredient.recipeId, recipeId))
      .orderBy(asc(recipeIngredient.sortOrder)),
    db
      .select({ text: recipeInstruction.text })
      .from(recipeInstruction)
      .where(eq(recipeInstruction.recipeId, recipeId))
      .orderBy(asc(recipeInstruction.sortOrder)),
    db
      .select({ name: tag.name })
      .from(recipeTag)
      .innerJoin(tag, eq(tag.id, recipeTag.tagId))
      .where(and(eq(recipeTag.recipeId, recipeId), eq(tag.userId, userId)))
      .orderBy(asc(tag.name)),
  ]);

  const { imageStorageKey, ...details } = row;
  return {
    ...details,
    imageUrl: ownerRecipeImageUrl({ ...details, imageStorageKey }, origin),
    ingredients: ingredients.map(({ sectionName, ...line }) => ({
      ...line,
      ...(sectionName ? { sectionName } : {}),
    })),
    instructions: instructions.map((instruction) => instruction.text),
    tags: tags.map((tag) => tag.name),
  };
}
