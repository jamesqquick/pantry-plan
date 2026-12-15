import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { recipe, tag, user } from "@/db";
import { fuzzyFilterRecipes } from "@/lib/search/fuzzy-recipe";
import { recipeTitleKey } from "@/lib/search/recipe-title-key";
import { createTestDb } from "@/test/d1";
import { loadRecipeList, parseRecipeListQuery, RecipeSearchBackfillRequiredError, recipeListHref } from "./recipe-list.server";

describe("recipe list", () => {
  let test: ReturnType<typeof createTestDb>;

  beforeEach(async () => {
    test = createTestDb();
    await test.db.insert(user).values([
      { id: "cook", name: "Cook", email: "cook@example.test" },
      { id: "other", name: "Other", email: "other@example.test" },
    ]);
  });

  afterEach(() => test.sqlite.close());

  const load = (params = "") => loadRecipeList(test.db, "cook", parseRecipeListQuery(new URLSearchParams(params)));

  it("filters before paging and uses ID as a tie-breaker for matching update times", async () => {
    const insertRecipe = test.sqlite.prepare('INSERT INTO Recipe (id, userId, title, createdAt, updatedAt, titleSearchKey) VALUES (?, ?, ?, ?, ?, ?)');
    const associate = test.sqlite.prepare('INSERT INTO RecipeTag (id, recipeId, tagId) VALUES (?, ?, ?)');
    await test.db.insert(tag).values([
      { id: "cake", name: "Cake", userId: "cook" },
      { id: "private", name: "Private", userId: "other" },
    ]);
    for (let i = 0; i < 75; i++) {
      const id = `recipe-${String(i).padStart(2, "0")}`;
      const title = i < 50 ? "Chocolate Cake" : "Toast";
      insertRecipe.run(id, "cook", title, 1000, 1000, recipeTitleKey(title));
      if (i < 50) associate.run(`link-${i}`, id, "cake");
    }
    insertRecipe.run("foreign", "other", "Chocolate Cake", 2000, 2000, recipeTitleKey("Chocolate Cake"));
    associate.run("foreign-link", "foreign", "cake");
    associate.run("foreign-tag-link", "recipe-00", "private");

    const first = await load();
    expect(first).toMatchObject({ total: 75, totalPages: 4, hasNext: true, allTags: [{ id: "cake", n: 50 }] });
    expect(first.recipes).toHaveLength(24);
    expect(first.recipes[0].id).toBe("recipe-74");
    expect(first.recipes.at(-1)?.id).toBe("recipe-51");

    const second = await load("search=choclate&tag=cake&page=2");
    expect(second).toMatchObject({ total: 75, totalPages: null, hasNext: true });
    expect(second.recipes).toHaveLength(24);
    expect(second.recipes[0]).toMatchObject({ id: "recipe-25", tags: [{ id: "cake", name: "Cake" }] });
    expect(second.recipes.at(-1)?.id).toBe("recipe-02");
    const last = await load("search=choclate&tag=cake&page=3");
    expect(last.hasNext).toBe(false);
    expect(last.recipes.at(-1)?.tags).toEqual([{ id: "cake", name: "Cake" }]);
    expect((await load("search=choclate&tag=cake&page=99")).recipes).toEqual([]);
    expect((await load("tag=private")).recipes).toEqual([]);
    expect((await load("search=missing")).recipes).toEqual([]);
  });

  it("invalidates older Worker edits and keeps keys written with case-only updates", async () => {
    await test.db.insert(recipe).values({
      id: "cake", title: "Crème Cake", titleSearchKey: recipeTitleKey("Crème Cake"), userId: "cook",
    });
    test.sqlite.prepare("UPDATE Recipe SET title = ?, titleSearchKey = ? WHERE id = ?")
      .run("CRÈME CAKE", recipeTitleKey("CRÈME CAKE"), "cake");
    expect(await load("search=cr%C3%A8me")).toMatchObject({ recipes: [{ id: "cake" }] });
    expect(test.sqlite.prepare("SELECT titleSearchKey FROM Recipe WHERE id = 'cake'").get())
      .toEqual({ titleSearchKey: recipeTitleKey("CRÈME CAKE") });

    test.sqlite.prepare("UPDATE Recipe SET title = ? WHERE id = ?").run("Blueberry Pie", "cake");
    expect(await load("search=cr%C3%A8me")).toMatchObject({ recipes: [] });
    expect(await load("search=blueberry")).toMatchObject({ recipes: [{ id: "cake" }] });
    expect(test.sqlite.prepare("SELECT titleSearchKey FROM Recipe WHERE id = 'cake'").get())
      .toEqual({ titleSearchKey: null });
  });

  it("keeps legacy libraries readable without running a backfill on search", async () => {
    test.sqlite.exec(`
      WITH RECURSIVE ids(n) AS (VALUES (1) UNION ALL SELECT n + 1 FROM ids WHERE n < 1200)
      INSERT INTO Recipe (id, title, userId) SELECT 'legacy-' || n, 'Chocolate Cake', 'cook' FROM ids;
    `);
    await expect(load("search=chocolate")).rejects.toBeInstanceOf(RecipeSearchBackfillRequiredError);
    expect(await load()).toMatchObject({ total: 1200, hasNext: true });
    expect(test.sqlite.prepare("SELECT count(*) AS total FROM Recipe WHERE titleSearchKey IS NULL").get())
      .toEqual({ total: 1200 });
  });

  it("matches the previous fuzzy ranking for legacy titles without changing their timestamps", async () => {
    const titles = ["Chocolate Cake", "Choco Lattice Cake", "CHOCOLATE CAKE", "İstanbul", "ΟΣ", "ΟΣΑ", "Crème Brûlée", "100% *cake*[a_b]?", "😀 custard"];
    await test.db.insert(recipe).values(titles.map((title, i) => ({
      id: String(i), title, userId: "cook", updatedAt: new Date(10_000 - i),
    })));
    const previousOrder = titles.map((title, i) => ({ id: String(i), title }));
    for (const search of ["coc", "cake", "ctc", "chocolate", "chocolat cake", "İST", "οσ", "ος", "crème", "%", "*[", "[a_b]?", "😀"]) {
      const expected = fuzzyFilterRecipes(previousOrder, search).map(({ id }) => id);
      const result = await load(new URLSearchParams({ search }).toString());
      expect(result.recipes.map(({ id }) => id)).toEqual(expected);
    }
    expect(await load()).toMatchObject({ recipes: previousOrder });
    const timestamps = await test.db.select({ id: recipe.id, updatedAt: recipe.updatedAt }).from(recipe);
    expect(timestamps.every(({ id, updatedAt }) => updatedAt.getTime() === 10_000 - Number(id))).toBe(true);
  });

  it("builds direct page links and rejects pagination values with unsafe offsets", () => {
    const query = parseRecipeListQuery(new URLSearchParams("search=+cr%C3%A8me+&tag=cake%26icing&page=2"));
    expect(recipeListHref(query)).toBe("/recipes?search=cr%C3%A8me&tag=cake%26icing&page=2");
    expect(recipeListHref({ ...query, page: 1 })).toBe("/recipes?search=cr%C3%A8me&tag=cake%26icing");
    expect(parseRecipeListQuery(new URLSearchParams("page=9007199254740991")).page).toBe(1);
  });
});
