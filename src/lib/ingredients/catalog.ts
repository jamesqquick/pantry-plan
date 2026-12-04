import { and, asc, desc, eq, inArray, isNull, like, or } from "drizzle-orm";
import { ingredient, type Db } from "@/db";
import { chunkInValues } from "@/db/chunked-read";
import { normalizeIngredientName } from "./normalize";

export function accessibleIngredient(userId: string) {
  return or(isNull(ingredient.userId), eq(ingredient.userId, userId));
}

export async function searchIngredientCatalog(db: Db, userId: string, query: string) {
  if (!query) return [];
  const exactName = eq(ingredient.normalizedName, normalizeIngredientName(query));
  const rows = await db
    .select({
      id: ingredient.id,
      name: ingredient.name,
      normalizedName: ingredient.normalizedName,
      userId: ingredient.userId,
    })
    .from(ingredient)
    .where(and(
      accessibleIngredient(userId),
      or(like(ingredient.name, `%${query}%`), like(ingredient.normalizedName, `%${query}%`), exactName),
    ))
    .orderBy(desc(exactName), desc(ingredient.userId), asc(ingredient.normalizedName), asc(ingredient.id))
    .limit(25);

  return rows.map(({ userId: ownerId, ...row }) => ({
    ...row,
    source: ownerId === null ? "global" as const : "custom" as const,
  }));
}

export class IngredientReferenceError extends Error {
  constructor() {
    super("An ingredient was not found or does not belong to you.");
    this.name = "IngredientReferenceError";
  }
}

export async function validateIngredientReferences(
  db: Db,
  userId: string,
  items: readonly { ingredientId?: string | null }[],
) {
  const ids = [...new Set(items.flatMap(({ ingredientId }) => ingredientId ? [ingredientId] : []))];
  for (const chunk of chunkInValues(ids, 1)) {
    const accessible = await db
      .select({ id: ingredient.id })
      .from(ingredient)
      .where(and(inArray(ingredient.id, chunk), accessibleIngredient(userId)));
    if (accessible.length !== chunk.length) throw new IngredientReferenceError();
  }
}
