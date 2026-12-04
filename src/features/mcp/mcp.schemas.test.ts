import { describe, expect, it } from "vitest";
import {
  createRecipeToolSchema,
  createWeeklyMealPlanToolSchema,
  editRecipeToolSchema,
  getRecipeToolSchema,
  importRecipeFromUrlToolSchema,
  recipeDetailsOutputSchema,
  searchRecipesToolSchema,
} from "./mcp.schemas";

describe("MCP tool schemas", () => {
  it("accepts a complete structured recipe", () => {
    expect(
      createRecipeToolSchema.safeParse({
        title: "Tomato Soup",
        ingredients: [
          { quantity: 2, unit: "COUNT", displayText: "cans tomatoes" },
        ],
        instructions: ["Simmer for 20 minutes"],
      }).success,
    ).toBe(true);
  });

  it("requires structured ingredients and instructions", () => {
    expect(
      createRecipeToolSchema.safeParse({
        title: "Incomplete",
        ingredients: [],
        instructions: [],
      }).success,
    ).toBe(false);
    expect(
      createRecipeToolSchema.safeParse({
        title: "Legacy",
        ingredients: ["2 cans tomatoes"],
        instructions: ["Simmer"],
      }).success,
    ).toBe(false);
    expect(
      createRecipeToolSchema.safeParse({
        title: "Internal fields",
        ingredients: [
          { displayText: "tomatoes", ingredientId: "ingredient-1" },
        ],
        instructions: ["Simmer"],
      }).success,
    ).toBe(false);
  });

  it("accepts recipe lookup by id only", () => {
    expect(getRecipeToolSchema.safeParse({ recipeId: "recipe-1" }).success).toBe(
      true,
    );
    expect(getRecipeToolSchema.safeParse({ id: "recipe-1" }).success).toBe(false);
  });

  it.each([
    {},
    { quantity: 1 },
    { unit: "TSP" },
    { quantity: null, unit: "TSP" },
    { quantity: 1, unit: null },
    { quantity: null, unit: null },
    { quantity: "1", unit: "TSP" },
    { quantity: Number.NaN, unit: "TSP" },
    { quantity: Number.POSITIVE_INFINITY, unit: "TSP" },
    { quantity: Number.NEGATIVE_INFINITY, unit: "TSP" },
    { quantity: -0.01, unit: "TSP" },
    { quantity: 1, unit: "ML" },
  ])("rejects invalid create and edit measurements: %o", (amount) => {
    const ingredients = [{ displayText: "salt to taste", ...amount }];
    expect(createRecipeToolSchema.safeParse({
      title: "Soup",
      ingredients,
      instructions: ["Season."],
    }).success).toBe(false);
    expect(editRecipeToolSchema.safeParse({
      recipeId: "recipe-1",
      ingredients,
    }).success).toBe(false);
  });

  it("accepts measured descriptions with zero, fractions, and explicit counts", () => {
    const ingredients = [
      { quantity: 1, unit: "TSP", displayText: "salt to taste", rawText: "Salt to taste" },
      { quantity: 1 / 3, unit: "CUP", displayText: "stock" },
      { quantity: 3, unit: "COUNT", displayText: "eggs" },
      { quantity: 0, unit: "PINCH", displayText: "pepper" },
    ];
    expect(createRecipeToolSchema.parse({
      title: "Soup",
      ingredients,
      instructions: ["Cook."],
    }).ingredients).toEqual(ingredients);
  });

  it("keeps unsectioned ingredients before the first header in create and edit", () => {
    const loose = { quantity: 1, unit: "TSP", displayText: "salt" };
    const grouped = { quantity: 1, unit: "CUP", displayText: "flour", sectionName: "Dough" };
    for (const ingredients of [[loose, grouped], [grouped, loose]]) {
      const valid = ingredients[0] === loose;
      expect(createRecipeToolSchema.safeParse({ title: "Bread", ingredients, instructions: ["Mix."] }).success).toBe(valid);
      expect(editRecipeToolSchema.safeParse({ recipeId: "recipe-1", ingredients }).success).toBe(valid);
    }
  });

  it("requires line IDs, catalog link fields, and measurements in recipe output", () => {
    const line = { lineId: "line-1", ingredientId: null, quantity: 1, unit: "TSP", displayText: "salt to taste" };
    const recipeOutput = {
      id: "recipe-1",
      title: "Legacy soup",
      sourceUrl: null,
      imageUrl: null,
      servings: null,
      prepTimeMinutes: null,
      cookTimeMinutes: null,
      totalTimeMinutes: null,
      notes: null,
      recipeUrl: "https://quickpantry.test/recipes/recipe-1",
      ingredients: [line],
      instructions: ["Season."],
      tags: [],
    };
    expect(recipeDetailsOutputSchema.safeParse(recipeOutput).success).toBe(true);
    expect(recipeDetailsOutputSchema.safeParse({
      ...recipeOutput,
      tags: ["Dinner", "Soup"],
    }).success).toBe(true);
    expect(recipeDetailsOutputSchema.safeParse({
      ...recipeOutput,
      tags: [{ id: "tag-1", name: "Soup" }],
    }).success).toBe(false);
    expect(recipeDetailsOutputSchema.safeParse({
      ...recipeOutput,
      ingredients: [{ ...line, quantity: null, unit: null }],
    }).success).toBe(false);
    expect(recipeDetailsOutputSchema.safeParse({
      ...recipeOutput,
      ingredients: [{ ...line, quantity: undefined, unit: undefined }],
    }).success).toBe(false);
    expect(recipeDetailsOutputSchema.safeParse({
      ...recipeOutput,
      ingredients: [{ ...line, lineId: undefined, ingredientId: undefined }],
    }).success).toBe(false);
  });

  it("supports partial edits and explicit clearing", () => {
    expect(
      editRecipeToolSchema.safeParse({
        recipeId: "recipe-1",
        servings: null,
        notes: null,
      }).success,
    ).toBe(true);
    expect(
      editRecipeToolSchema.safeParse({ recipeId: "recipe-1" }).success,
    ).toBe(false);
    expect(
      editRecipeToolSchema.safeParse({
        recipeId: "recipe-1",
        title: undefined,
      }).success,
    ).toBe(false);
    expect(
      editRecipeToolSchema.safeParse({
        recipeId: "recipe-1",
        ingredients: [],
      }).success,
    ).toBe(false);
  });

  it.each([undefined, [], [" Dinner ", "Soup", "Dinner"]])("accepts optional tag names on create and edit: %o", (tags) => {
    const created = createRecipeToolSchema.parse({
      title: "Soup",
      ingredients: [{ quantity: 1, unit: "CUP", displayText: "stock" }],
      instructions: ["Simmer."],
      tags,
    });
    const edited = editRecipeToolSchema.parse({ recipeId: "recipe-1", notes: "Updated", tags });
    const expected = tags?.map((name) => name.trim());
    expect(created.tags).toEqual(expected);
    expect(edited.tags).toEqual(expected);
  });

  it("accepts edits that only replace or clear tags", () => {
    expect(editRecipeToolSchema.safeParse({ recipeId: "recipe-1", tags: ["Soup"] }).success).toBe(true);
    expect(editRecipeToolSchema.safeParse({ recipeId: "recipe-1", tags: [] }).success).toBe(true);
    expect(editRecipeToolSchema.safeParse({ recipeId: "recipe-1", tags: undefined }).success).toBe(false);
  });

  it.each([null, "Soup", [1], [""], ["   "], ["x".repeat(101)], Array(101).fill("Soup")])("rejects invalid tags on create and edit: %o", (tags) => {
    expect(createRecipeToolSchema.safeParse({
      title: "Soup",
      ingredients: [{ quantity: 1, unit: "CUP", displayText: "stock" }],
      instructions: ["Simmer."],
      tags,
    }).success).toBe(false);
    expect(editRecipeToolSchema.safeParse({ recipeId: "recipe-1", tags }).success).toBe(false);
  });

  it("caps recipe URL input size", () => {
    expect(importRecipeFromUrlToolSchema.safeParse({ url: "https://example.com/recipe" }).success).toBe(true);
    expect(importRecipeFromUrlToolSchema.safeParse({ url: "x".repeat(2_049) }).success).toBe(false);
  });

  it("defaults and bounds recipe search limits", () => {
    expect(searchRecipesToolSchema.parse({ query: "soup" }).limit).toBe(10);
    expect(searchRecipesToolSchema.safeParse({ query: "soup", limit: 25 }).success).toBe(true);
    expect(searchRecipesToolSchema.safeParse({ query: "soup", limit: 26 }).success).toBe(false);
    expect(searchRecipesToolSchema.safeParse({ query: "   " }).success).toBe(false);
  });

  it("accepts a partial weekly plan with saved recipe ids", () => {
    expect(
      createWeeklyMealPlanToolSchema.safeParse({
        weekStart: "2026-08-30",
        meals: [
          {
            date: "2026-09-01",
            mealSlot: "DINNER",
            recipeId: "recipe-1",
            servings: 4,
          },
        ],
      }).success,
    ).toBe(true);
  });

  it("allows an empty plan and rejects custom labels", () => {
    expect(
      createWeeklyMealPlanToolSchema.safeParse({
        weekStart: "2026-08-30",
        meals: [],
      }).success,
    ).toBe(true);
    expect(
      createWeeklyMealPlanToolSchema.safeParse({
        weekStart: "2026-08-30",
        meals: [{ date: "2026-08-30", mealSlot: "LUNCH", customLabel: "Leftovers" }],
      }).success,
    ).toBe(false);
    expect(
      createWeeklyMealPlanToolSchema.safeParse({
        weekStart: "2026-08-30",
        meals: [
          {
            date: "2026-08-30",
            mealSlot: "LUNCH",
            recipeId: "recipe-1",
            customLabel: "Leftovers",
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      createWeeklyMealPlanToolSchema.safeParse({
        weekStart: "2026-02-30",
        meals: [],
      }).success,
    ).toBe(false);
  });
});
