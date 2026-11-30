import { ActionError, defineAction } from "astro:actions";
import { env } from "cloudflare:workers";
import { createId } from "@paralleldrive/cuid2";
import { and, asc, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { recipe, recipeIngredient, recipeInstruction } from "@/db";
import { chunkRows } from "@/db/chunked-insert";
import { canReadPublicRecipe, hasManagedPhoto, publicRecipeWhere, publicSourceUrl } from "@/lib/recipes/public-recipe";
import { recipePhotoHeaders } from "@/lib/recipes/recipe-photo-read";
import { recipePhotoKey, recipePhotoUrl, removeRecipePhoto } from "@/lib/recipes/recipe-photos";
import { getDb, getPhotoStorage, queueSearchSync, requireUser, throwNotFound } from "./_shared";
import { withSafeActionError } from "./action-error";

const UNAVAILABLE = "This recipe is no longer available.";

export const savePublicRecipe = defineAction({
  accept: "form",
  input: z.object({ slug: z.string().length(24).regex(/^[a-z][a-z0-9]{23}$/) }),
  handler: ({ slug }, ctx) => withSafeActionError("recipes.savePublicRecipe", "Could not save this recipe. Please try again.", async () => {
    const user = requireUser(ctx);
    const requestUrl = new URL(ctx.request.url);
    if (ctx.request.headers.get("origin") !== requestUrl.origin) {
      throw new ActionError({ code: "FORBIDDEN", message: "This request must come from Quick Pantry." });
    }
    if (!await canReadPublicRecipe(slug, env.FLAGS)) throwNotFound(UNAVAILABLE);

    const db = getDb();
    const scope = publicRecipeWhere(slug);
    const savedRecipe = () => db.select({ id: recipe.id }).from(recipe)
      .where(and(eq(recipe.userId, user.id), eq(recipe.savedFromPublicSlug, slug))).get();
    const [sourceRows, ingredients, instructions] = await db.batch([
      db.select({
        id: recipe.id,
        userId: recipe.userId,
        title: recipe.title,
        sourceUrl: recipe.sourceUrl,
        servings: recipe.servings,
        prepTimeMinutes: recipe.prepTimeMinutes,
        cookTimeMinutes: recipe.cookTimeMinutes,
        totalTimeMinutes: recipe.totalTimeMinutes,
        photoKey: sql<string | null>`case when ${hasManagedPhoto} then ${recipe.imageStorageKey} end`,
      }).from(recipe).where(scope),
      db.select({
        quantity: recipeIngredient.quantity,
        unit: recipeIngredient.unit,
        displayText: recipeIngredient.displayText,
      }).from(recipeIngredient).innerJoin(recipe, eq(recipeIngredient.recipeId, recipe.id))
        .where(and(scope, ne(recipe.userId, user.id)))
        .orderBy(asc(recipeIngredient.sortOrder), asc(recipeIngredient.id)),
      db.select({ text: recipeInstruction.text }).from(recipeInstruction)
        .innerJoin(recipe, eq(recipeInstruction.recipeId, recipe.id))
        .where(and(scope, ne(recipe.userId, user.id)))
        .orderBy(asc(recipeInstruction.sortOrder), asc(recipeInstruction.id)),
    ]);
    const [source] = sourceRows;
    if (!source) throwNotFound(UNAVAILABLE);
    if (source.userId === user.id) return { id: source.id, kind: "owned" as const };
    const existing = await savedRecipe();
    if (existing) return { id: existing.id, kind: "saved" as const };

    const copyId = createId();
    const { bucket } = getPhotoStorage();
    const sourceUrl = publicSourceUrl(source.sourceUrl, [requestUrl, new URL(env.AUTH_URL)]);
    let copyKey: string | null = null;
    try {
      if (source.photoKey) {
        const photo = await bucket.get(source.photoKey);
        if (photo) {
          const headers = recipePhotoHeaders(photo);
          if (headers) {
            // Each attempt stages its own photo. A losing save cannot remove the winner's photo.
            copyKey = recipePhotoKey(copyId);
            await bucket.put(copyKey, photo.body, {
              httpMetadata: { contentType: headers.get("content-type")!, cacheControl: "no-store" },
            });
          } else {
            await photo.body.cancel();
          }
        }
      }
    } catch (error) {
      if (copyKey) await removeRecipePhoto(bucket, copyKey);
      throw error;
    }
    const stillPublic = db.select({ id: recipe.id }).from(recipe)
      .where(and(scope, eq(recipe.id, source.id)));
    try {
      await db.batch([
        db.insert(recipe).values({
          // A revoked source fails the NOT NULL constraint and rolls back the entire batch.
          id: sql`case when exists (${stillPublic.getSQL()}) then ${copyId} end`,
          userId: user.id,
          title: source.title,
          sourceUrl,
          imageUrl: copyKey ? recipePhotoUrl(copyId) : null,
          imageStorageKey: copyKey,
          servings: source.servings,
          prepTimeMinutes: source.prepTimeMinutes,
          cookTimeMinutes: source.cookTimeMinutes,
          totalTimeMinutes: source.totalTimeMinutes,
          savedFromPublicSlug: slug,
        }),
        ...chunkRows(instructions.map((row, sortOrder) => ({ ...row, recipeId: copyId, sortOrder })), 4)
          .map((rows) => db.insert(recipeInstruction).values(rows)),
        ...chunkRows(ingredients.map((row, sortOrder) => ({ ...row, recipeId: copyId, sortOrder })), 6)
          .map((rows) => db.insert(recipeIngredient).values(rows)),
      ]);
    } catch (error) {
      // If D1 committed but the response was lost, keep the photo referenced by the saved recipe.
      const winner = await savedRecipe();
      if (winner?.id === copyId) {
        await queueSearchSync(ctx, db, [copyId]);
        return { id: copyId, kind: "saved" as const };
      }
      if (copyKey) await removeRecipePhoto(bucket, copyKey);
      if (!await stillPublic.get()) throwNotFound(UNAVAILABLE);
      if (winner) return { id: winner.id, kind: "saved" as const };
      throw error;
    }

    await queueSearchSync(ctx, db, [copyId]);
    return { id: copyId, kind: "saved" as const };
  }),
});
