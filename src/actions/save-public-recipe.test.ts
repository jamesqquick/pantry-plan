import type { ActionAPIContext } from "astro:actions";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/d1";
import { recipe, recipeIngredient, recipeInstruction, recipeTag } from "@/db";
import { eq } from "drizzle-orm";
import { recipes } from "./recipes";

const { env, queueRecipeIndexSync } = vi.hoisted(() => ({
  env: {} as Cloudflare.Env,
  queueRecipeIndexSync: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("cloudflare:workers", () => ({ env }));
vi.mock("astro:actions", async () => {
  const { defineAction } = await import("../../node_modules/astro/dist/actions/runtime/server.js");
  const { ActionError } = await import("../../node_modules/astro/dist/actions/runtime/client.js");
  return { defineAction, ActionError };
});
vi.mock("@/lib/search/recipe-index", () => ({ queueRecipeIndexSync }));

const origin = "https://quickpantry.app";
const slug = "a".repeat(24);
const sourceKey = "recipe-photos/source";
const getBooleanValue = vi.fn();
const photos = new Map<string, string>();
async function storePhoto(key: string, body: ReadableStream) {
  photos.set(key, await new Response(body).text());
}
const bucket = {
  get: vi.fn(async (key: string) => {
    const image = photos.get(key);
    return image === undefined ? null : {
      body: new Blob([image]).stream(),
      writeHttpMetadata: (headers: Headers) => {
        headers.set("Content-Type", "image/png");
        headers.set("Content-Disposition", "attachment; filename=private-filename.png");
      },
    };
  }),
  put: vi.fn(storePhoto),
  delete: vi.fn(async (key: string) => { photos.delete(key); }),
};
let test: ReturnType<typeof createTestDb>;

function save(userId: string | null = "visitor", requestOrigin = origin, inputSlug = slug) {
  const url = new URL("/_actions/recipes.savePublicRecipe", origin);
  const context = {
    [Symbol.for("astro.actionAPIContext")]: true,
    url,
    request: new Request(url, { method: "POST", headers: { origin: requestOrigin } }),
    locals: { user: userId ? { id: userId } : null },
  } as unknown as ActionAPIContext;
  const form = new FormData();
  form.set("slug", inputSlug);
  return recipes.savePublicRecipe.orThrow.call(context, form);
}

beforeEach(() => {
  test = createTestDb();
  getBooleanValue.mockReset().mockResolvedValue(true);
  queueRecipeIndexSync.mockClear();
  bucket.get.mockClear();
  bucket.put.mockReset().mockImplementation(storePhoto);
  bucket.delete.mockClear();
  photos.clear();
  photos.set(sourceKey, "photo bytes");
  Object.assign(env, { DB: test.binding, AUTH_URL: origin, FLAGS: { getBooleanValue }, RECIPE_PHOTOS: bucket });
  test.sqlite.exec(`
    INSERT INTO user (id, name, email, createdAt, updatedAt) VALUES
      ('owner', 'Owner', 'owner@example.test', 1, 1),
      ('visitor', 'Visitor', 'visitor@example.test', 1, 1);
    INSERT INTO Recipe (id, userId, title, sourceUrl, imageUrl, imageStorageKey, servings, notes, isPublic, publicSlug, publishedAt)
      VALUES ('source', 'owner', 'Soup', 'https://cooking.example.test/soup', '/recipe-photos/source', '${sourceKey}',
              4, 'Private notes', 1, '${slug}', 1);
    INSERT INTO Ingredient (id, userId, name, normalizedName, costBasisUnit, estimatedCentsPerBasisUnit)
      VALUES ('private-pantry', 'owner', 'Private name', 'private name', 'G', 12);
    INSERT INTO RecipeIngredient (id, recipeId, ingredientId, quantity, unit, displayText, rawText, sortOrder, weightGrams, conversionNotes)
      VALUES ('second', 'source', 'private-pantry', 2, 'COUNT', 'onions', 'Private text', 5, 50, 'Private conversion'),
             ('first', 'source', NULL, 0.5, 'CUP', 'broth', NULL, 3, NULL, NULL);
    UPDATE RecipeIngredient SET sectionName = 'Toppings' WHERE id = 'second';
    INSERT INTO RecipeInstruction (id, recipeId, sortOrder, text)
      VALUES ('step-b', 'source', 8, 'Serve.'), ('step-a', 'source', 5, 'Simmer.');
    INSERT INTO Tag (id, userId, name) VALUES ('private-tag', 'owner', 'Private tag');
    INSERT INTO RecipeTag (id, recipeId, tagId) VALUES ('source-tag', 'source', 'private-tag');
  `);
});

afterEach(() => {
  vi.restoreAllMocks();
  test.sqlite.close();
});

it("copies public fields and owns the photo independently of the source", async () => {
  const { id, kind } = await save();
  expect(kind).toBe("saved");
  const copied = await test.db.select().from(recipe).where(eq(recipe.id, id)).get();
  expect(copied).toMatchObject({
    userId: "visitor", title: "Soup", servings: 4, sourceUrl: "https://cooking.example.test",
    imageStorageKey: `recipe-photos/${id}`, notes: null, isPublic: false, publicSlug: null, publishedAt: null,
  });
  expect(copied?.imageUrl).toMatch(new RegExp(`^/recipe-photos/${id}\\?v=`));
  const where = eq(recipeIngredient.recipeId, id);
  expect(await test.db.select().from(recipeIngredient).where(where).orderBy(recipeIngredient.sortOrder)).toMatchObject([
    { quantity: 0.5, unit: "CUP", displayText: "broth", ingredientId: null, sectionName: null },
    { quantity: 2, unit: "COUNT", displayText: "onions", ingredientId: null, rawText: null, weightGrams: null, conversionNotes: null, sectionName: "Toppings" },
  ]);
  expect(await test.db.select({ text: recipeInstruction.text }).from(recipeInstruction)
    .where(eq(recipeInstruction.recipeId, id)).orderBy(recipeInstruction.sortOrder)).toEqual([{ text: "Simmer." }, { text: "Serve." }]);
  expect(await test.db.select().from(recipeTag).where(eq(recipeTag.recipeId, id))).toEqual([]);
  expect(bucket.put).toHaveBeenCalledWith(`recipe-photos/${id}`, expect.anything(), {
    httpMetadata: { contentType: "image/png", cacheControl: "no-store" },
  });
  await test.db.delete(recipe).where(eq(recipe.id, "source"));
  photos.delete(sourceKey);
  expect(await test.db.select().from(recipe).where(eq(recipe.id, id)).get()).toEqual(copied);
  expect(photos.get(`recipe-photos/${id}`)).toBe("photo bytes");
  expect(queueRecipeIndexSync).toHaveBeenCalledTimes(1);
});

it("authorizes the mutation and returns the existing recipe to its owner", async () => {
  await expect(save(null)).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  await expect(save("visitor", "https://other.example.test")).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(save("visitor", origin, "invalid")).rejects.toMatchObject({ code: "BAD_REQUEST" });
  await expect(save("owner")).resolves.toEqual({ id: "source", kind: "owned" });
  getBooleanValue.mockResolvedValue(false);
  await expect(save()).rejects.toMatchObject({ code: "NOT_FOUND" });
  getBooleanValue.mockResolvedValue(true);
  test.sqlite.exec("UPDATE Recipe SET isPublic = 0 WHERE id = 'source'");
  await expect(save()).rejects.toMatchObject({ code: "NOT_FOUND" });
  expect(bucket.get).not.toHaveBeenCalled();
  expect(await test.db.select().from(recipe)).toHaveLength(1);
});

it("copies without a photo or unsafe source attribution when the object is missing", async () => {
  photos.delete(sourceKey);
  test.sqlite.exec("UPDATE Recipe SET sourceUrl = 'https://cooking.example.test/soup?token=private' WHERE id = 'source'");
  const { id } = await save();
  expect(await test.db.select().from(recipe).where(eq(recipe.id, id)).get()).toMatchObject({
    sourceUrl: null, imageUrl: null, imageStorageKey: null,
  });
});

it("creates an independent private copy each time a visitor saves", async () => {
  const first = await save();
  const second = await save();
  expect(second.id).not.toBe(first.id);
  const copies = await test.db.select().from(recipe).where(eq(recipe.userId, "visitor"));
  expect(copies).toHaveLength(2);
  for (const copy of copies) {
    expect(copy.isPublic).toBe(false);
    expect(copy.imageStorageKey).toBe(`recipe-photos/${copy.id}`);
    expect(photos.get(`recipe-photos/${copy.id}`)).toBe("photo bytes");
  }
  expect(bucket.delete).not.toHaveBeenCalled();
  expect(queueRecipeIndexSync).toHaveBeenCalledTimes(2);
});

it.each(["revoke", "delete", "R2 failure", "D1 failure"])("cleans up a staged photo after %s", async (failure) => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  bucket.put.mockImplementationOnce(async (key, body) => {
    await storePhoto(key, body);
    if (failure === "revoke") test.sqlite.exec("UPDATE Recipe SET isPublic = 0 WHERE id = 'source'");
    if (failure === "delete") test.sqlite.exec("DELETE FROM Recipe WHERE id = 'source'");
    if (failure === "R2 failure") throw new Error("Simulated R2 failure");
    if (failure === "D1 failure") {
      test.sqlite.exec(`CREATE TRIGGER reject_copy BEFORE INSERT ON RecipeIngredient
        BEGIN SELECT RAISE(ABORT, 'Simulated D1 failure'); END`);
    }
  });
  await expect(save()).rejects.toMatchObject({
    code: failure === "revoke" || failure === "delete" ? "NOT_FOUND" : "INTERNAL_SERVER_ERROR",
  });
  expect(await test.db.select().from(recipe).where(eq(recipe.userId, "visitor"))).toEqual([]);
  expect([...photos.keys()]).toEqual([sourceKey]);
  expect(queueRecipeIndexSync).not.toHaveBeenCalled();
});

it("keeps the staged photo when the write committed but its response was lost", async () => {
  const batch = test.binding.batch.bind(test.binding);
  vi.spyOn(test.binding, "batch")
    .mockImplementationOnce(batch)
    .mockImplementationOnce(async (statements) => {
      await batch(statements);
      throw new Error("Simulated lost D1 response");
    });
  const result = await save();
  expect(await test.db.select().from(recipe).where(eq(recipe.id, result.id)).get()).toMatchObject({
    imageStorageKey: `recipe-photos/${result.id}`,
  });
  expect(photos.get(`recipe-photos/${result.id}`)).toBe("photo bytes");
  expect(bucket.delete).not.toHaveBeenCalled();
  expect(queueRecipeIndexSync).toHaveBeenCalledTimes(1);
});
