import {
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
import { cuidPk, createdAt, updatedAt } from "./_shared";
import { user } from "./users";
import { ingredient } from "./ingredients";
import type { IngredientUnit } from "./enums";

export const recipe = sqliteTable(
  "Recipe",
  {
    id: cuidPk(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    titleSearchKey: text("titleSearchKey"),
    sourceUrl: text("sourceUrl"),
    imageUrl: text("imageUrl"),
    imageStorageKey: text("imageStorageKey"),
    servings: integer("servings"),
    prepTimeMinutes: integer("prepTimeMinutes"),
    cookTimeMinutes: integer("cookTimeMinutes"),
    totalTimeMinutes: integer("totalTimeMinutes"),
    notes: text("notes"),
    isPublic: integer("isPublic", { mode: "boolean" }).notNull().default(false),
    publicSlug: text("publicSlug"),
    publishedAt: integer("publishedAt", { mode: "timestamp_ms" }),
    lastViewedAt: integer("lastViewedAt", { mode: "timestamp_ms" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("Recipe_userId_idx").on(t.userId),
    index("Recipe_userId_updatedAt_id_idx").on(t.userId, t.updatedAt, t.id),
    index("Recipe_missingTitleSearchKey_idx").on(t.userId, t.id)
      .where(sql`${t.titleSearchKey} is null`),
    index("Recipe_userId_lastViewedAt_idx").on(t.userId, t.lastViewedAt),
    uniqueIndex("Recipe_publicSlug_key").on(t.publicSlug),
  ]
);

export const recipeInstruction = sqliteTable(
  "RecipeInstruction",
  {
    id: cuidPk(),
    recipeId: text("recipeId")
      .notNull()
      .references(() => recipe.id, { onDelete: "cascade" }),
    sortOrder: integer("sortOrder").notNull(),
    text: text("text").notNull(),
  },
  (t) => [index("RecipeInstruction_recipeId_sortOrder_idx").on(t.recipeId, t.sortOrder)]
);

export const recipeIngredient = sqliteTable(
  "RecipeIngredient",
  {
    id: cuidPk(),
    recipeId: text("recipeId")
      .notNull()
      .references(() => recipe.id, { onDelete: "cascade" }),
    /**
     * Optional link to an Ingredient row. Intentionally NOT cascade-deleting
     * (matches Prisma default `ON DELETE NO ACTION`).
     */
    ingredientId: text("ingredientId").references(() => ingredient.id),
    quantity: real("quantity").notNull(),
    rawQuantityText: text("rawQuantityText"),
    unit: text("unit").notNull().$type<IngredientUnit>(),
    displayText: text("displayText").notNull(),
    rawText: text("rawText"),
    sectionName: text("sectionName"),
    sortOrder: integer("sortOrder").notNull(),
    originalQuantity: real("originalQuantity"),
    originalUnit: text("originalUnit").$type<IngredientUnit>(),
    weightGrams: real("weightGrams"),
    conversionSource: text("conversionSource"),
    conversionConfidence: text("conversionConfidence"),
    conversionNotes: text("conversionNotes"),
    parseConfidence: real("parseConfidence"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("RecipeIngredient_recipeId_sortOrder_idx").on(t.recipeId, t.sortOrder),
    index("RecipeIngredient_ingredientId_idx").on(t.ingredientId),
  ]
);

export type Recipe = typeof recipe.$inferSelect;
export type NewRecipe = typeof recipe.$inferInsert;
