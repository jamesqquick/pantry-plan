import { and, eq, isNull, ne, notExists, sql } from "drizzle-orm";
import {
  ingredientUpdateSchema,
  type IngredientCreateInput,
  type IngredientUpdateInput,
  isPurchaseDetailsCompleteOrEmpty,
  isVolumeDetailsCompleteOrEmpty,
  PURCHASE_GROUP_ERROR,
  VOLUME_GROUP_ERROR,
} from "@/features/ingredients/ingredients.schemas";
import { normalizeIngredientName } from "@/lib/ingredients/normalize";
import { accessibleIngredient } from "@/lib/ingredients/catalog";
import { deriveIngredientPricing } from "@/lib/ingredients/pricing";
import {
  ingredient,
  ingredientCategory,
  recipeIngredient,
  type Db,
  type Ingredient,
} from "@/db";

export class IngredientCatalogError extends Error {
  constructor(
    public readonly code: "BAD_REQUEST" | "NOT_FOUND" | "CONFLICT" | "FORBIDDEN",
    message: string,
  ) {
    super(message);
    this.name = "IngredientCatalogError";
  }
}

type CatalogActor = { userId: string; canManageShared?: boolean; hideForeign?: boolean };

function ingredientOwner(ownerId: string | null) {
  return ownerId === null ? isNull(ingredient.userId) : eq(ingredient.userId, ownerId);
}

async function findIngredient(db: Db, id: string, userId?: string): Promise<Ingredient> {
  const [row] = await db.select().from(ingredient)
    .where(and(eq(ingredient.id, id), userId === undefined ? undefined : accessibleIngredient(userId)))
    .limit(1);
  if (!row) throw new IngredientCatalogError("NOT_FOUND", "Ingredient not found.");
  return row;
}

async function findWritableIngredient(db: Db, actor: CatalogActor, id: string, verb: "edit" | "delete") {
  const row = await findIngredient(db, id, actor.hideForeign ? actor.userId : undefined);
  if (row.userId === null && !actor.canManageShared) {
    throw new IngredientCatalogError(
      "FORBIDDEN", actor.hideForeign ? "Shared catalog ingredients are read-only." : "Admin role required.",
    );
  }
  if (row.userId !== null && row.userId !== actor.userId) {
    throw new IngredientCatalogError("FORBIDDEN", `You can only ${verb} your own ingredients.`);
  }
  return row;
}

export async function getCatalogIngredient(db: Db, userId: string, id: string) {
  const { userId: ownerId, createdAt: _createdAt, updatedAt: _updatedAt, ...item } = await findIngredient(db, id, userId);
  return { ...item, source: ownerId === null ? "global" as const : "custom" as const };
}

/**
 * Resolve a category string against the catalog. Returns the canonical name
 * or throws a validation error. Pass through null/empty → null.
 */
async function resolveCategoryFromCatalog(
  db: Db,
  raw: string | undefined | null
): Promise<string | null> {
  const t = typeof raw === "string" ? raw.trim() : "";
  if (!t) return null;
  const row = await db
    .select({ name: ingredientCategory.name })
    .from(ingredientCategory)
    .where(eq(ingredientCategory.name, t))
    .limit(1);
  if (row.length === 0) {
    throw new IngredientCatalogError("BAD_REQUEST", "Select a valid category from the list.");
  }
  return row[0]!.name;
}

export async function createCatalogIngredient(db: Db, userId: string, input: IngredientCreateInput) {
  const category = await resolveCategoryFromCatalog(db, input.category);
  let subcategory = "";
  if (input.baseIngredientId) {
    const [base] = await db.select({ subcategory: ingredient.subcategory }).from(ingredient)
      .where(and(eq(ingredient.id, input.baseIngredientId), isNull(ingredient.userId))).limit(1);
    if (!base) throw new IngredientCatalogError("BAD_REQUEST", "Select a valid global ingredient.");
    subcategory = base.subcategory.trim();
  }

  const [row] = await db.insert(ingredient).values({
    userId,
    name: input.name.trim(),
    normalizedName: normalizeIngredientName(input.name),
    category,
    subcategory,
    defaultUnit: input.defaultUnit ?? null,
    ...deriveIngredientPricing(input),
    gramsPerEach: input.gramsPerEach ?? null,
    preferredDisplayUnit: input.preferredDisplayUnit,
    notes: input.notes?.trim() || null,
    baseIngredientId: input.baseIngredientId ?? null,
  }).onConflictDoNothing({ target: [ingredient.userId, ingredient.normalizedName] })
    .returning({ id: ingredient.id });
  if (!row) throw new IngredientCatalogError("CONFLICT", "You already have an ingredient with this name.");
  return row;
}

export async function updateCatalogIngredient(
  db: Db,
  actor: CatalogActor,
  input: Omit<IngredientUpdateInput, "name"> & { name?: string },
) {
  const existing = await findWritableIngredient(db, actor, input.id, "edit");
  const category = input.category === undefined ? undefined : await resolveCategoryFromCatalog(db, input.category);
  const name = input.name?.trim();
  const normalizedName = name === undefined ? undefined : normalizeIngredientName(name);
  const owner = ingredientOwner(existing.userId);
  const duplicates = normalizedName === undefined ? undefined : db.select({ id: ingredient.id }).from(ingredient)
    .where(and(owner, eq(ingredient.normalizedName, normalizedName), ne(ingredient.id, input.id)));

  const purchaseDataChanged = input.purchasePrice !== undefined ||
    input.purchaseQuantity !== undefined || input.purchaseUnit !== undefined;
  const volumeDataChanged = input.volumeAmount !== undefined ||
    input.volumeUnit !== undefined || input.volumeWeightGrams !== undefined;
  const purchaseDetails = {
    purchasePrice: input.purchasePrice !== undefined
      ? input.purchasePrice
      : existing.purchasePriceCents == null ? null : existing.purchasePriceCents / 100,
    purchaseQuantity: input.purchaseQuantity !== undefined ? input.purchaseQuantity : existing.purchaseQuantity,
    purchaseUnit: input.purchaseUnit !== undefined ? input.purchaseUnit : existing.purchaseUnit,
  };
  const volumeDetails = {
    volumeAmount: input.volumeAmount !== undefined ? input.volumeAmount : existing.volumeAmount,
    volumeUnit: input.volumeUnit !== undefined ? input.volumeUnit : existing.volumeUnit,
    volumeWeightGrams: input.volumeWeightGrams !== undefined ? input.volumeWeightGrams : existing.volumeWeightGrams,
  };
  if (purchaseDataChanged && !isPurchaseDetailsCompleteOrEmpty(purchaseDetails)) {
    throw new IngredientCatalogError("BAD_REQUEST", PURCHASE_GROUP_ERROR);
  }
  if (volumeDataChanged && !isVolumeDetailsCompleteOrEmpty(volumeDetails)) {
    throw new IngredientCatalogError("BAD_REQUEST", VOLUME_GROUP_ERROR);
  }
  const validatedDetails = ingredientUpdateSchema.safeParse({
    ...input,
    name: name ?? existing.name,
    ...(purchaseDataChanged && purchaseDetails),
    ...(volumeDataChanged && volumeDetails),
  });
  if (!validatedDetails.success) {
    throw new IngredientCatalogError("BAD_REQUEST", validatedDetails.error.issues[0]!.message);
  }
  const pricing = deriveIngredientPricing({
    ...(purchaseDataChanged && purchaseDetails),
    ...(volumeDataChanged && volumeDetails),
  });

  const [updated] = await db.update(ingredient).set({
    name,
    normalizedName,
    category,
    defaultUnit: input.defaultUnit,
    ...(purchaseDataChanged && {
      purchasePriceCents: pricing.purchasePriceCents,
      purchaseQuantity: pricing.purchaseQuantity,
      purchaseUnit: pricing.purchaseUnit,
      costBasisUnit: purchaseDetails.purchaseUnit ?? existing.costBasisUnit,
      estimatedCentsPerBasisUnit: pricing.estimatedCentsPerBasisUnit,
    }),
    ...(volumeDataChanged && {
      volumeAmount: pricing.volumeAmount,
      volumeUnit: pricing.volumeUnit,
      volumeWeightGrams: pricing.volumeWeightGrams,
      gramsPerCup: pricing.gramsPerCup,
    }),
    gramsPerEach: input.gramsPerEach,
    notes: input.notes === undefined ? undefined : input.notes?.trim() || null,
    preferredDisplayUnit: input.preferredDisplayUnit,
  }).where(and(
    eq(ingredient.id, input.id),
    owner,
    name === undefined ? undefined : eq(ingredient.name, existing.name),
    duplicates ? notExists(duplicates) : undefined,
    purchaseDataChanged ? sql`(${ingredient.purchasePriceCents}, ${ingredient.purchaseQuantity}, ${ingredient.purchaseUnit})
      is (${existing.purchasePriceCents}, ${existing.purchaseQuantity}, ${existing.purchaseUnit})` : undefined,
    volumeDataChanged ? sql`(${ingredient.volumeAmount}, ${ingredient.volumeUnit}, ${ingredient.volumeWeightGrams})
      is (${existing.volumeAmount}, ${existing.volumeUnit}, ${existing.volumeWeightGrams})` : undefined,
  )).returning({ id: ingredient.id });

  if (!updated) {
    await findWritableIngredient(db, actor, input.id, "edit");
    if (duplicates && (await duplicates.limit(1)).length > 0) {
      throw new IngredientCatalogError("CONFLICT", "Another ingredient with this name already exists.");
    }
    throw new IngredientCatalogError("CONFLICT", "The ingredient changed during this edit. Reload it and try again.");
  }
  return { id: updated.id, nameChanged: name !== undefined && existing.name !== name };
}

export async function deleteCatalogIngredient(db: Db, actor: CatalogActor, id: string) {
  const existing = await findWritableIngredient(db, actor, id, "delete");
  const links = db.select({ id: recipeIngredient.id })
    .from(recipeIngredient).where(eq(recipeIngredient.ingredientId, id));
  const [deleted] = await db.delete(ingredient)
    .where(and(eq(ingredient.id, id), ingredientOwner(existing.userId), notExists(links)))
    .returning({ id: ingredient.id });
  if (!deleted) {
    await findWritableIngredient(db, actor, id, "delete");
    throw new IngredientCatalogError(
      "CONFLICT", "Cannot delete: this ingredient is used in one or more recipes. Remove it from recipes first.",
    );
  }
  return deleted;
}
