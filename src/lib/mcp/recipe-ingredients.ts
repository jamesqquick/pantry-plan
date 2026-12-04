import { sql } from "drizzle-orm";
import { recipeIngredient, type Db } from "@/db";
import { chunkRows } from "@/db/chunked-insert";
import type { CreateRecipeToolInput, EditRecipeToolInput } from "@/features/mcp/mcp.schemas";
import {
  ingredientSectionOrderMessage,
  unsectionedIngredientsComeFirst,
} from "@/features/recipes/recipe-ingredients.schemas";

type IngredientInput = CreateRecipeToolInput["ingredients"][number];
type EditIngredientInput = NonNullable<EditRecipeToolInput["ingredients"]>[number];
type StoredLine = Pick<typeof recipeIngredient.$inferSelect, "id" | "ingredientId" | "sectionName">;

export class RecipeIngredientLineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RecipeIngredientLineError";
  }
}

export function resolveRecipeIngredientLines(
  items: readonly EditIngredientInput[],
  existing: readonly StoredLine[],
) {
  const existingById = new Map(existing.map((line) => [line.id, line]));
  const resolved = items.map((item) => {
    if (item.lineId === undefined) return item;
    const line = existingById.get(item.lineId);
    if (!line) {
      throw new RecipeIngredientLineError(
        "Each lineId must appear only once and belong to this recipe. Call get_recipe for current line IDs.",
      );
    }
    existingById.delete(item.lineId);
    return {
      ...item,
      ingredientId: item.ingredientId === undefined ? line.ingredientId : item.ingredientId,
      sectionName: item.sectionName === undefined ? line.sectionName : item.sectionName,
    };
  });

  if ([...existingById.values()].some((line) => line.ingredientId !== null)
    && items.some((item) => item.lineId === undefined && item.ingredientId === undefined)) {
    throw new RecipeIngredientLineError(
      "This edit would remove a linked line. Use its lineId to keep it, or explicitly set ingredientId (a catalog ID or null) on each new line.",
    );
  }
  if (!unsectionedIngredientsComeFirst(resolved)) {
    throw new RecipeIngredientLineError(ingredientSectionOrderMessage);
  }
  return resolved;
}

export const recipeIngredientSnapshot = sql<string>`json_array(
  ${recipeIngredient.id}, ${recipeIngredient.ingredientId}, ${recipeIngredient.quantity},
  ${recipeIngredient.unit}, ${recipeIngredient.displayText}, ${recipeIngredient.rawText},
  ${recipeIngredient.sectionName}, ${recipeIngredient.sortOrder}
)`;

export function recipeIngredientSnapshotMatches(recipeId: string, snapshots: readonly string[]) {
  const snapshot = `[${snapshots.join(",")}]`;
  return sql`(
    select json_group_array(json(line))
    from (
      select ${recipeIngredientSnapshot} as line
      from ${recipeIngredient}
      where ${recipeIngredient.recipeId} = ${recipeId}
      order by ${recipeIngredient.sortOrder}, ${recipeIngredient.id}
    )
  ) = ${snapshot}`;
}

export function insertRecipeIngredientStatements(
  db: Db,
  recipeId: string,
  items: readonly (IngredientInput & { lineId?: string })[],
) {
  const rows = items.map(({ lineId, ingredientId, quantity, unit, displayText, rawText, sectionName }, sortOrder) => ({
    id: lineId,
    recipeId,
    ingredientId: ingredientId ?? null,
    quantity,
    unit,
    displayText: displayText.trim(),
    rawText: rawText ?? null,
    sectionName: sectionName ?? null,
    sortOrder,
  }));
  return chunkRows(rows, 9).map((chunk) => db.insert(recipeIngredient).values(chunk));
}
