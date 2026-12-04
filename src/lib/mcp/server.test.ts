import { afterEach, describe, expect, it, vi } from "vitest";
import { WebStandardStreamableHTTPServerTransport, type CallToolResult } from "@modelcontextprotocol/server";
import type { DatabaseSync } from "node:sqlite";
import { ingredient, recipe, recipeIngredient, recipeInstruction, recipeSearchIndex, recipeTag, tag, user, type Db } from "@/db";
import { createTestDb } from "@/test/d1";
import { createdRecipeOutputSchema, recipeDetailsOutputSchema, searchIngredientsOutputSchema } from "@/features/mcp/mcp.schemas";
import { ingredientDetailsOutputSchema, ingredientIdOutputSchema } from "@/features/mcp/ingredient-tools.schemas";
import { parseRecipeFromUrl } from "@/lib/parse/parse-recipe";
import { createServer, isRecipeAiSearchEnabled, RECIPE_AI_SEARCH_FLAG, type McpSearchContext } from "./server";
import { createMcpRecipe } from "./create-recipe";

vi.mock("@/lib/parse/parse-recipe", () => ({ parseRecipeFromUrl: vi.fn() }));

const databases: DatabaseSync[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const sqlite of databases.splice(0)) sqlite.close();
});

async function callTool(db: Db, name: string, input: Record<string, unknown>, search?: McpSearchContext) {
  const server = createServer(db, "cook", "https://quickpantry.test", undefined, search);
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
  await server.connect(transport);
  try {
    const response = await transport.handleRequest(new Request("https://quickpantry.test/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-11-25",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: input } }),
    }));
    expect(response.status).toBe(200);
    const message = await response.json() as { result: CallToolResult; error?: unknown };
    expect(message.error).toBeUndefined();
    return message.result;
  } finally {
    await server.close();
  }
}

async function listTools() {
  const server = createServer(
    undefined as never,
    "user-1",
    "https://quickpantry.test",
    undefined,
  );
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
  await server.connect(transport);
  try {
    const response = await transport.handleRequest(new Request("https://quickpantry.test/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-11-25",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    }));
    expect(response.status).toBe(200);
    const message = await response.json() as {
      result: { tools: Array<{ name: string; description: string; inputSchema: unknown; outputSchema: unknown }> };
      error?: unknown;
    };
    expect(message.error).toBeUndefined();
    return message.result.tools;
  } finally {
    await server.close();
  }
}

async function setupDb() {
  const test = createTestDb();
  databases.push(test.sqlite);
  await test.db.insert(user).values({ id: "cook", name: "Cook", email: "cook@example.test" });
  return test;
}

describe("MCP recipe ingredient catalog links", () => {
  async function setupCatalog() {
    const test = await setupDb();
    const { db } = test;
    await db.insert(user).values({ id: "other", name: "Other", email: "other@example.test" });
    await db.insert(ingredient).values([
      { id: "global-flour", name: "Flour", normalizedName: "flour", costBasisUnit: "G" },
      { id: "cook-flour", name: "Flour", normalizedName: "flour", costBasisUnit: "G", userId: "cook" },
      { id: "foreign-flour", name: "Flour", normalizedName: "flour", costBasisUnit: "G", userId: "other" },
    ]);
    return test;
  }

  const flour = { quantity: 1, unit: "CUP", displayText: "flour" } as const;
  const baseRecipe = { title: "Cookies", instructions: ["Mix and bake."] };

  async function saveRecipe(db: Db, ingredients: Record<string, unknown>[]) {
    const created = await callTool(db, "create_recipe", { ...baseRecipe, ingredients });
    expect(created.isError).toBeUndefined();
    return createdRecipeOutputSchema.parse(created.structuredContent).recipeId;
  }

  async function readRecipe(db: Db, recipeId: string) {
    const result = await callTool(db, "get_recipe", { recipeId });
    expect(result.isError).toBeUndefined();
    return recipeDetailsOutputSchema.parse(result.structuredContent);
  }

  it("finds shared and own catalog entries but excludes other accounts", async () => {
    const { db } = await setupCatalog();
    const result = await callTool(db, "search_ingredients", { query: "  FLOUR  " });
    expect(result.isError).toBeUndefined();
    expect(searchIngredientsOutputSchema.parse(result.structuredContent)).toEqual({
      ingredients: [
        { id: "cook-flour", name: "Flour", normalizedName: "flour", source: "custom" },
        { id: "global-flour", name: "Flour", normalizedName: "flour", source: "global" },
      ],
    });
    expect(result.content).toMatchObject([{ text: expect.stringContaining("cook-flour") }]);
    expect((await callTool(db, "search_ingredients", { query: "  " })).structuredContent)
      .toEqual({ ingredients: [] });
  });

  it("creates a missing catalog entry, links it from a recipe, and protects it until unlinked", async () => {
    const { db } = await setupCatalog();
    const name = "Graham crackers";
    expect((await callTool(db, "search_ingredients", { query: name })).structuredContent)
      .toEqual({ ingredients: [] });
    const created = await callTool(db, "create_ingredient", { name });
    expect(created.isError).toBeUndefined();
    const { id } = ingredientIdOutputSchema.parse(created.structuredContent);
    expect((await callTool(db, "search_ingredients", { query: name })).structuredContent)
      .toMatchObject({ ingredients: [{ id, name, source: "custom" }] });
    const duplicate = await callTool(db, "create_ingredient", { name: ` ${name.toUpperCase()} ` });
    expect(duplicate.isError).toBe(true);
    expect(duplicate.content).toMatchObject([{ text: expect.stringContaining("already have") }]);

    const recipeId = await saveRecipe(db, [{ quantity: 2, unit: "COUNT", displayText: name, ingredientId: id }]);
    const [line] = (await readRecipe(db, recipeId)).ingredients;
    expect(line?.ingredientId).toBe(id);
    expect((await callTool(db, "edit_ingredient", { id, name: "Graham cracker crumbs", gramsPerEach: 8 })).isError)
      .toBeUndefined();
    expect((await readRecipe(db, recipeId)).ingredients).toEqual([line]);

    const linked = await callTool(db, "delete_ingredient", { id });
    expect(linked.isError).toBe(true);
    expect(linked.content).toMatchObject([{ text: expect.stringContaining("used in one or more recipes") }]);
    expect((await callTool(db, "edit_recipe", { recipeId, ingredients: [{ ...line, ingredientId: null }] })).isError)
      .toBeUndefined();
    expect((await callTool(db, "delete_ingredient", { id })).structuredContent).toEqual({ id });
    expect((await callTool(db, "get_ingredient", { id })).isError).toBe(true);
    expect((await readRecipe(db, recipeId)).ingredients[0]?.ingredientId).toBeNull();
  });

  it("reads shared details and hides private entries from other accounts", async () => {
    const { db } = await setupCatalog();
    const shared = await callTool(db, "get_ingredient", { id: "global-flour" });
    expect(ingredientDetailsOutputSchema.parse(shared.structuredContent)).toMatchObject({
      id: "global-flour", source: "global", name: "Flour", costBasisUnit: "G",
    });
    expect(shared.structuredContent).not.toHaveProperty("userId");
    for (const id of ["foreign-flour", "missing-flour"]) {
      for (const [tool, fields] of [
        ["get_ingredient", {}], ["edit_ingredient", { name: "Unexpected" }], ["delete_ingredient", {}],
      ] as const) {
        const result = await callTool(db, tool, { id, ...fields });
        expect(result.isError).toBe(true);
        expect(result.content).toMatchObject([{ text: "Ingredient not found." }]);
      }
    }
    for (const [tool, fields] of [["edit_ingredient", { name: "Unexpected" }], ["delete_ingredient", {}]] as const) {
      const result = await callTool(db, tool, { id: "global-flour", ...fields });
      expect(result.isError).toBe(true);
      expect(result.content).toMatchObject([{ text: "Shared catalog ingredients are read-only." }]);
    }
    expect(await db.select({ name: ingredient.name }).from(ingredient)).toEqual([
      { name: "Flour" }, { name: "Flour" }, { name: "Flour" },
    ]);
  });

  it("applies the web pricing and conversion rules to create, partial edit and explicit clearing", async () => {
    const { db } = await setupCatalog();
    const name = "Cracker crumbs";
    const measurements = {
      purchasePrice: 3, purchaseQuantity: 300, purchaseUnit: "G",
      volumeAmount: 2, volumeUnit: "CUP", volumeWeightGrams: 200,
    };
    const created = await callTool(db, "create_ingredient", { name, ...measurements });
    const { id } = ingredientIdOutputSchema.parse(created.structuredContent);

    async function details() {
      return ingredientDetailsOutputSchema.parse((await callTool(db, "get_ingredient", { id })).structuredContent);
    }
    expect(await details()).toMatchObject({
      source: "custom", purchasePriceCents: 300, estimatedCentsPerBasisUnit: 1, gramsPerCup: 100,
    });
    expect((await callTool(db, "edit_ingredient", { id, name: "Fine cracker crumbs" })).isError).toBeUndefined();
    expect((await callTool(db, "edit_ingredient", { id, purchasePrice: 6 })).isError).toBeUndefined();
    const before = await details();
    expect(before).toMatchObject({
      name: "Fine cracker crumbs", purchasePriceCents: 600, estimatedCentsPerBasisUnit: 2, gramsPerCup: 100,
    });

    for (const input of [{ name: "Bad", purchasePrice: 5 }, { name: "Bad", purchaseUnit: "TSP" }]) {
      expect((await callTool(db, "create_ingredient", input)).isError).toBe(true);
    }
    expect((await callTool(db, "edit_ingredient", { id, name: "Do not rename", volumeWeightGrams: null })).isError).toBe(true);
    const duplicate = await callTool(db, "edit_ingredient", { id, name: "Flour" });
    expect(duplicate.isError).toBe(true);
    expect(duplicate.content).toMatchObject([{ text: expect.stringContaining("already exists") }]);
    expect(await details()).toEqual(before);

    expect((await callTool(db, "edit_ingredient", {
      id, name, purchasePrice: null, purchaseQuantity: null, purchaseUnit: null,
      volumeAmount: null, volumeUnit: null, volumeWeightGrams: null,
    })).isError).toBeUndefined();
    expect(await details()).toMatchObject({
      purchasePriceCents: null, estimatedCentsPerBasisUnit: null, gramsPerCup: null,
    });
  });

  it("rejects a partial price edit when another write changes the purchase measurements", async () => {
    const { db, sqlite, binding } = await setupCatalog();
    const name = "Cracker crumbs";
    const created = await callTool(db, "create_ingredient", {
      name, purchasePrice: 3, purchaseQuantity: 300, purchaseUnit: "G",
    });
    const { id } = ingredientIdOutputSchema.parse(created.structuredContent);
    const prepare = binding.prepare.bind(binding);
    const hook = vi.spyOn(binding, "prepare").mockImplementation((query) => {
      if (query.startsWith('update "Ingredient"')) {
        sqlite.prepare('UPDATE Ingredient SET purchaseQuantity = 150, estimatedCentsPerBasisUnit = 2 WHERE id = ?').run(id);
      }
      return prepare(query);
    });
    const result = await callTool(db, "edit_ingredient", { id, name, purchasePrice: 6 });
    hook.mockRestore();
    expect(result.isError).toBe(true);
    expect(result.content).toMatchObject([{ text: expect.stringContaining("changed during this edit") }]);
    expect((await callTool(db, "get_ingredient", { id })).structuredContent).toMatchObject({
      purchasePriceCents: 300, purchaseQuantity: 150, estimatedCentsPerBasisUnit: 2,
    });
  });

  it.each([
    ["looking up linked recipes", 'select distinct "recipeId" from "RecipeIngredient"'],
    ["marking recipes dirty", 'INSERT INTO "RecipeSearchIndex"'],
  ])("lets the caller retry indexing after a rename when %s fails", async (_, failedQuery) => {
    const { db, binding } = await setupCatalog();
    const id = "cook-flour";
    const recipeId = await saveRecipe(db, [{ ...flour, ingredientId: id }]);
    const search = { env: {} as McpSearchContext["env"] };
    const prepare = binding.prepare.bind(binding);
    const hook = vi.spyOn(binding, "prepare").mockImplementation((query) => {
      if (query.trimStart().startsWith(failedQuery)) {
        throw new Error("Database unavailable");
      }
      return prepare(query);
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const input = { id, name: "Bread flour" };
    const result = await callTool(db, "edit_ingredient", input, search);
    expect(result.isError).toBeUndefined();
    expect(result.structuredContent).toEqual({ id });
    expect(result.content).toMatchObject([{ text: expect.stringContaining("Repeat the rename to retry") }]);
    expect(log).toHaveBeenCalled();
    hook.mockRestore();

    expect((await callTool(db, "get_ingredient", { id })).structuredContent).toMatchObject({ name: input.name });
    expect((await callTool(db, "edit_ingredient", input, search)).content).toEqual([
      { type: "text", text: `Updated ingredient ${id}.` },
    ]);
    expect(await db.select().from(recipeSearchIndex)).toMatchObject([{ recipeId, status: "pending" }]);
  });

  it("creates and reads links, then uses line IDs to reorder, edit, clear and set links", async () => {
    const { db } = await setupCatalog();
    const recipeId = await saveRecipe(db, [
      { ...flour, sectionName: "Dough", ingredientId: "global-flour" },
      { ...flour, sectionName: "Filling", ingredientId: "cook-flour" },
      { ...flour, sectionName: "Filling", ingredientId: null },
    ]);
    const { ingredients: [dough, filling, unmapped] } = await readRecipe(db, recipeId);
    expect([dough, filling, unmapped]).toMatchObject([
      { lineId: expect.any(String), ingredientId: "global-flour", sectionName: "Dough" },
      { lineId: expect.any(String), ingredientId: "cook-flour", sectionName: "Filling" },
      { lineId: expect.any(String), ingredientId: null, sectionName: "Filling" },
    ]);

    const unchanged = await callTool(db, "edit_recipe", { recipeId, notes: "Keep the lines." });
    expect(recipeDetailsOutputSchema.parse(unchanged.structuredContent).ingredients).toEqual([dough, filling, unmapped]);

    const { ingredientId: _omittedLink, sectionName: _omittedSection, ...retained } = filling!;
    const ingredients = [
      { ...retained, quantity: 125, unit: "G", displayText: "sifted flour" },
      { ...unmapped, ingredientId: "global-flour" },
      { ...dough, ingredientId: null },
    ];
    const edited = await callTool(db, "edit_recipe", { recipeId, ingredients });
    expect(edited.isError).toBeUndefined();
    const expected = [{ ...ingredients[0], ingredientId: "cook-flour", sectionName: "Filling" }, ...ingredients.slice(1)];
    expect(recipeDetailsOutputSchema.parse(edited.structuredContent).ingredients).toEqual(expected);
    expect((await readRecipe(db, recipeId)).ingredients).toEqual(expected);

    const invalidUnit = await callTool(db, "edit_recipe", {
      recipeId,
      ingredients: [{ ...ingredients[0], unit: "INVALID" }, ...ingredients.slice(1)],
    });
    expect(invalidUnit.isError).toBe(true);
    expect((await readRecipe(db, recipeId)).ingredients).toEqual(expected);
  });

  it.each(["missing-flour", "foreign-flour"])("rejects %s on create and edit before writing", async (ingredientId) => {
    const { db } = await setupCatalog();
    const recipeId = await saveRecipe(db, [{ ...flour, ingredientId: "global-flour" }]);
    const before = await readRecipe(db, recipeId);
    const create = await callTool(db, "create_recipe", {
      ...baseRecipe, ingredients: [flour, { ...flour, ingredientId }],
    });
    const edit = await callTool(db, "edit_recipe", {
      recipeId, title: "Do not save", instructions: ["Do not save."],
      ingredients: [{ ...before.ingredients[0], ingredientId }],
    });
    for (const result of [create, edit]) {
      expect(result.isError).toBe(true);
      expect(result.content).toMatchObject([{ text: "An ingredient was not found or does not belong to you." }]);
    }
    expect(await db.select({ id: recipe.id }).from(recipe)).toEqual([{ id: recipeId }]);
    expect(await readRecipe(db, recipeId)).toEqual(before);
  });

  it("rejects ambiguous replacements and duplicate, stale, or unrelated line IDs", async () => {
    const { db } = await setupCatalog();
    const recipeId = await saveRecipe(db, [{ ...flour, ingredientId: "global-flour" }]);
    const otherRecipeId = await saveRecipe(db, [flour]);
    const before = await readRecipe(db, recipeId);
    const { ingredients: [unrelated] } = await readRecipe(db, otherRecipeId);
    const [linked] = before.ingredients;
    const rejected = [
      { ingredients: [flour], message: /remove a linked line/ },
      { ingredients: [linked, linked], message: /only once/ },
      { ingredients: [unrelated], message: /belong to this recipe/ },
      { ingredients: [{ ...flour, lineId: "stale" }], message: /current line IDs/ },
    ];
    for (const { ingredients, message } of rejected) {
      const result = await callTool(db, "edit_recipe", { recipeId, title: "Do not save", ingredients });
      expect(result.isError).toBe(true);
      expect(result.content).toMatchObject([{ text: expect.stringMatching(message) }]);
      expect(await readRecipe(db, recipeId)).toEqual(before);
    }

    const replaced = await callTool(db, "edit_recipe", { recipeId, ingredients: [{ ...flour, ingredientId: null }] });
    expect(replaced.isError).toBeUndefined();
    const after = await readRecipe(db, recipeId);
    expect(after.ingredients).toMatchObject([{ ...flour, ingredientId: null }]);
    expect(after.ingredients[0]?.lineId).not.toBe(linked?.lineId);
  });

  it("rejects invalid section order after filling in omitted sections", async () => {
    const { db } = await setupCatalog();
    const recipeId = await saveRecipe(db, [{ ...flour, sectionName: "Dough" }, { ...flour, sectionName: "Filling" }]);
    const before = await readRecipe(db, recipeId);
    const [dough, filling] = before.ingredients;
    const { sectionName: _omitted, ...retained } = dough!;
    const unsectioned = { ...filling, sectionName: null };
    const invalid = await callTool(db, "edit_recipe", { recipeId, ingredients: [retained, unsectioned] });
    expect(invalid.isError).toBe(true);
    expect(invalid.content).toMatchObject([{ text: expect.stringContaining("before the first section") }]);
    expect(await readRecipe(db, recipeId)).toEqual(before);

    const edited = await callTool(db, "edit_recipe", { recipeId, ingredients: [unsectioned, retained] });
    expect(edited.isError).toBeUndefined();
    const after = await readRecipe(db, recipeId);
    expect(after.ingredients.map(({ lineId, sectionName }) => [lineId, sectionName])).toEqual([
      [filling?.lineId, undefined],
      [dough?.lineId, "Dough"],
    ]);
  });

  it.each([
    { retain: true, concurrentChange: { ingredientId: "cook-flour" } },
    { retain: false, concurrentChange: { ingredientId: "cook-flour" } },
    { retain: true, concurrentChange: { quantity: 2 } },
  ])("rejects a stale edit after $concurrentChange (retain line: $retain)", async ({ retain, concurrentChange }) => {
    const { db, binding, sqlite } = await setupCatalog();
    const recipeId = await saveRecipe(db, [flour]);
    const before = await readRecipe(db, recipeId);
    const [line] = before.ingredients;
    const batch = binding.batch.bind(binding);
    vi.spyOn(binding, "batch").mockImplementationOnce(async (statements) => {
      sqlite.prepare("UPDATE RecipeIngredient SET ingredientId = ?, quantity = ? WHERE id = ?")
        .run(concurrentChange.ingredientId ?? null, concurrentChange.quantity ?? flour.quantity, line!.lineId);
      return batch(statements);
    });

    const ingredients = retain ? [{ ...flour, lineId: line?.lineId }] : [flour];
    const edited = await callTool(db, "edit_recipe", { recipeId, ingredients, title: "Do not save" });
    expect(edited.isError).toBe(true);
    expect(edited.content).toMatchObject([{ text: expect.stringContaining("changed during this edit") }]);
    expect(await readRecipe(db, recipeId)).toEqual({
      ...before, ingredients: [{ ...line, ...concurrentChange }],
    });
  });

  it("does not disclose private catalog IDs on legacy cross-account links", async () => {
    const { db } = await setupCatalog();
    const recipeId = await saveRecipe(db, [flour]);
    await db.update(recipeIngredient).set({ ingredientId: "foreign-flour" });
    expect((await readRecipe(db, recipeId)).ingredients).toMatchObject([{ ...flour, ingredientId: null }]);
  });
});

it("returns an app URL for managed photos and preserves the object when an edit echoes that URL", async () => {
  const { db, sqlite } = await setupDb();
  const imageStorageKey = "recipe-photos/managed-recipe";
  const imageUrl = "https://quickpantry.test/recipe-photos/managed-recipe?v=legacy";
  await db.insert(recipe).values({
    id: "managed-recipe", userId: "cook", title: "Photo soup", imageStorageKey,
    imageUrl: `https://old-bucket.example.com/${imageStorageKey}?v=legacy`,
  });
  await db.insert(recipeIngredient).values({
    recipeId: "managed-recipe", displayText: "broth", quantity: 1, unit: "CUP", sortOrder: 0,
  });

  const detail = await callTool(db, "get_recipe", { recipeId: "managed-recipe" });
  expect(detail.structuredContent).toMatchObject({ imageUrl });
  expect(detail.structuredContent).not.toHaveProperty("imageStorageKey");
  const search = await callTool(db, "search_recipes", { query: "Photo soup" });
  expect(search.structuredContent).toMatchObject({ recipes: [{ id: "managed-recipe", imageUrl }] });
  expect(JSON.stringify(search.structuredContent)).not.toContain("imageStorageKey");

  const newImageUrl = `https://quickpantry.test/${imageStorageKey}?v=new`;
  await db.update(recipe).set({ imageUrl: newImageUrl });
  const edited = await callTool(db, "edit_recipe", { recipeId: "managed-recipe", title: "New soup", imageUrl });
  expect(edited.structuredContent).toMatchObject({ title: "New soup", imageUrl: newImageUrl });
  expect(sqlite.prepare("SELECT imageStorageKey FROM Recipe WHERE id = 'managed-recipe'").get())
    .toEqual({ imageStorageKey });
});

describe("isRecipeAiSearchEnabled", () => {
  it("evaluates the flag with the key owner's email and user id", async () => {
    const { db, sqlite } = createTestDb();
    databases.push(sqlite);
    await db.insert(user).values({ id: "u1", name: "u1", email: "u1@example.com" });
    const calls: unknown[][] = [];
    const flags = {
      getBooleanValue: async (...args: unknown[]) => {
        calls.push(args);
        return true;
      },
    } as unknown as Flagship;

    await expect(isRecipeAiSearchEnabled(db, flags, "u1")).resolves.toBe(true);
    expect(calls).toEqual([
      [RECIPE_AI_SEARCH_FLAG, false, { email: "u1@example.com", userId: "u1" }],
    ]);
  });

  it("returns the default when no Flagship binding is configured", async () => {
    const { db, sqlite } = createTestDb();
    databases.push(sqlite);
    await expect(isRecipeAiSearchEnabled(db, undefined, "u1")).resolves.toBe(false);
  });
});

describe("MCP tool registration", () => {
  it("advertises optional tag names, edit semantics, and tag readback", async () => {
    const tools = await listTools();
    for (const name of ["create_recipe", "edit_recipe"]) {
      const tool = tools.find((listed) => listed.name === name);
      expect(tool?.description).toMatch(/tags as names/i);
      expect(tool?.inputSchema).toMatchObject({
        properties: {
          tags: {
            type: "array",
            maxItems: 100,
            items: { type: "string", minLength: 1, maxLength: 100 },
          },
        },
      });
      expect((tool?.inputSchema as { required: string[] }).required).not.toContain("tags");
    }
    expect(tools.find((tool) => tool.name === "edit_recipe")?.description).toMatch(/empty array to clear tags/i);
    for (const name of ["get_recipe", "edit_recipe"]) {
      const tool = tools.find((listed) => listed.name === name);
      expect(tool?.description).toMatch(/tag names/i);
      expect(tool?.outputSchema).toMatchObject({
        properties: { tags: { type: "array", items: { type: "string" } } },
        required: expect.arrayContaining(["tags"]),
      });
    }
  });

  it("registers complete Zod schemas so strict object rules reach MCP", async () => {
    const server = createServer(
      undefined as never,
      "user-1",
      "https://quickpantry.test",
      undefined,
    );
    const schema = server.toolInputSchemaJson("edit_recipe");

    expect(schema).toMatchObject({
      type: "object",
      additionalProperties: false,
    });
    expect(schema?.required).toContain("recipeId");
    for (const name of ["create_recipe", "edit_recipe"]) {
      expect(server.toolInputSchemaJson(name)).toMatchObject({
        properties: {
          ingredients: { items: { required: expect.arrayContaining(["quantity", "unit"]) } },
        },
      });
    }

    const tools = await listTools();
    for (const name of ["create_recipe", "edit_recipe"]) {
      const tool = tools.find((listedTool) => listedTool.name === name);
      expect(tool).toBeDefined();
      expect(tool?.inputSchema).toMatchObject({
        type: "object",
        additionalProperties: false,
        properties: {
          ingredients: {
            items: {
              additionalProperties: false,
              required: expect.arrayContaining(["quantity", "unit", "displayText"]),
              properties: {
                quantity: { description: expect.stringMatching(/separately from displayText/i) },
                unit: { description: expect.stringMatching(/separately from displayText/i) },
                displayText: { description: expect.stringMatching(/quantity and unit/i) },
              },
            },
          },
        },
      });
    }

    const createTool = tools.find((tool) => tool.name === "create_recipe");
    expect(createTool).toBeDefined();
    expect(createTool?.description).toMatch(/separate fields/i);
    expect(createTool?.description).toMatch(/does not parse/i);
  });
});

describe("MCP tag tools", () => {
  it.each([null, "Dinner", [42], [""], ["\t\n "], ["x".repeat(101)], Array(101).fill("Dinner")])("rejects malformed tag payloads without any recipe, tag, or index writes: %o", async (tags) => {
    const { db } = await setupDb();
    const saved = await createMcpRecipe(db, "cook", {
      title: "Original soup",
      ingredients: [{ quantity: 1, unit: "CUP", displayText: "stock" }],
      instructions: ["Simmer."],
      tags: ["Original"],
    });
    const before = {
      recipes: await db.select().from(recipe),
      tags: await db.select().from(tag),
      associations: await db.select().from(recipeTag),
    };
    const search = { env: {} as McpSearchContext["env"] };
    const created = await callTool(db, "create_recipe", {
      title: "Rejected soup",
      ingredients: [{ quantity: 1, unit: "CUP", displayText: "stock" }],
      instructions: ["Simmer."],
      tags,
    }, search);
    const edited = await callTool(db, "edit_recipe", { recipeId: saved.recipeId, title: "Rejected soup", tags }, search);

    expect(created.isError).toBe(true);
    expect(edited.isError).toBe(true);
    expect(await db.select().from(recipe)).toEqual(before.recipes);
    expect(await db.select().from(tag)).toEqual(before.tags);
    expect(await db.select().from(recipeTag)).toEqual(before.associations);
    expect(await db.select().from(recipeSearchIndex)).toEqual([]);
  });

  it("uploads changed tag names and removes cleared names from search documents", async () => {
    const { db } = await setupDb();
    const pending: Promise<unknown>[] = [];
    const upload = vi.fn(async (key: string, _content: unknown) => ({ id: "test-item", key, status: "queued" }) as AiSearchItemInfo);
    const search: McpSearchContext = {
      env: {
        AI_SEARCH: { get: () => ({ items: { upload } }) },
        AI_SEARCH_INSTANCE: "issue-102-test",
      } as unknown as McpSearchContext["env"],
      waitUntil: (promise) => { pending.push(promise); },
    };
    const created = await callTool(db, "create_recipe", {
      title: "Indexed soup",
      ingredients: [{ quantity: 1, unit: "CUP", displayText: "stock" }],
      instructions: ["Simmer."],
      tags: ["Dinner"],
    }, search);
    expect(created.isError).toBeUndefined();
    const { recipeId } = createdRecipeOutputSchema.parse(created.structuredContent);
    await Promise.all(pending.splice(0));
    expect(upload).toHaveBeenCalledOnce();
    expect(upload.mock.calls[0][1]).toContain("Tags: Dinner");

    expect((await callTool(db, "edit_recipe", { recipeId, tags: ["Quick"] }, search)).isError).toBeUndefined();
    await Promise.all(pending.splice(0));
    expect(upload).toHaveBeenCalledTimes(2);
    expect(upload.mock.calls[1][1]).toContain("Tags: Quick");
    expect(upload.mock.calls[1][1]).not.toContain("Dinner");

    expect((await callTool(db, "edit_recipe", { recipeId, tags: ["Quick", " Quick "] }, search)).isError).toBeUndefined();
    await Promise.all(pending.splice(0));
    expect(upload).toHaveBeenCalledTimes(2);

    expect((await callTool(db, "edit_recipe", { recipeId, tags: [] }, search)).isError).toBeUndefined();
    await Promise.all(pending.splice(0));
    expect(upload).toHaveBeenCalledTimes(3);
    expect(upload.mock.calls[2][1]).not.toContain("Tags:");
    expect(upload.mock.calls[2][1]).not.toContain("Quick");
    expect(await db.select().from(recipeSearchIndex)).toMatchObject([{ recipeId, status: "indexed" }]);
  });

  it("creates, reads, replaces, preserves, and clears tags while queuing search synchronization", async () => {
    const { db } = await setupDb();
    const search = { env: {} as McpSearchContext["env"] };
    const created = await callTool(db, "create_recipe", {
      title: "Soup",
      ingredients: [{ quantity: 1, unit: "CUP", displayText: "stock" }],
      instructions: ["Simmer."],
      tags: [" Soup ", "Dinner", "Soup"],
    }, search);
    expect(created.isError).toBeUndefined();
    const { recipeId } = createdRecipeOutputSchema.parse(created.structuredContent);
    const read = await callTool(db, "get_recipe", { recipeId }, search);
    expect(read.isError).toBeUndefined();
    expect(read.structuredContent).toMatchObject({ tags: ["Dinner", "Soup"] });
    expect(await db.select().from(recipeSearchIndex)).toMatchObject([{ recipeId, userId: "cook", status: "pending", version: 1 }]);

    const edited = await callTool(db, "edit_recipe", { recipeId, tags: ["Quick", " Quick "] }, search);
    expect(edited.isError).toBeUndefined();
    expect(edited.structuredContent).toMatchObject({ tags: ["Quick"] });
    expect(await db.select().from(recipeSearchIndex)).toMatchObject([{ recipeId, status: "pending", version: 2 }]);
    expect((await callTool(db, "get_recipe", { recipeId })).structuredContent).toMatchObject({ tags: ["Quick"] });

    const unchanged = await callTool(db, "edit_recipe", { recipeId, notes: "Keep tags." }, search);
    expect(unchanged.isError).toBeUndefined();
    expect(unchanged.structuredContent).toMatchObject({ tags: ["Quick"] });

    const cleared = await callTool(db, "edit_recipe", { recipeId, tags: [] }, search);
    expect(cleared.isError).toBeUndefined();
    expect(cleared.structuredContent).toMatchObject({ tags: [] });
    expect((await callTool(db, "get_recipe", { recipeId })).structuredContent).toMatchObject({ tags: [] });
    expect(await db.select().from(recipeSearchIndex)).toMatchObject([{ recipeId, status: "pending", version: 4 }]);
  });

  it.each([undefined, []])("keeps existing create/edit calls working without tags: %o", async (tags) => {
    const { db } = await setupDb();
    const created = await callTool(db, "create_recipe", {
      title: "Soup",
      ingredients: [{ quantity: 1, unit: "CUP", displayText: "stock" }],
      instructions: ["Simmer."],
      tags,
    });
    expect(created.isError).toBeUndefined();
    const { recipeId } = createdRecipeOutputSchema.parse(created.structuredContent);
    const edited = await callTool(db, "edit_recipe", { recipeId, title: "Updated soup", tags });
    expect(edited.isError).toBeUndefined();
    expect(edited.structuredContent).toMatchObject({ title: "Updated soup", tags: [] });
  });

  it("returns a tool error and does not queue search synchronization when a tag write fails", async () => {
    const { db, sqlite } = await setupDb();
    const saved = await createMcpRecipe(db, "cook", {
      title: "Soup",
      ingredients: [{ quantity: 1, unit: "CUP", displayText: "stock" }],
      instructions: ["Simmer."],
      tags: ["Dinner"],
    });
    const before = await db.select().from(recipeTag);
    sqlite.exec(`CREATE TRIGGER fail_tags BEFORE INSERT ON RecipeTag
      BEGIN SELECT RAISE(ABORT, 'injected tag failure'); END;`);
    vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await callTool(db, "edit_recipe", { recipeId: saved.recipeId, tags: ["New"] }, {
      env: {} as McpSearchContext["env"],
    });

    expect(result).toMatchObject({ isError: true, content: [{ type: "text", text: "Could not edit the recipe." }] });
    expect(await db.select().from(recipeTag)).toEqual(before);
    expect(await db.select({ name: tag.name }).from(tag)).toEqual([{ name: "Dinner" }]);
    expect(await db.select().from(recipeSearchIndex)).toEqual([]);
  });
});

describe("MCP measurement errors", () => {
  it("returns an actionable tool error for unresolved URL import ingredients", async () => {
    const { db } = await setupDb();
    vi.mocked(parseRecipeFromUrl).mockResolvedValue({
      ok: true,
      data: {
        title: "Soup",
        sourceUrl: "https://example.test/soup",
        ingredients: ["Salt to taste"],
        instructions: ["Season."],
      },
    });

    const result = await callTool(db, "import_recipe_from_url", { url: "https://example.test/soup" });

    expect(result).toMatchObject({
      isError: true,
      content: [{ type: "text", text: expect.stringMatching(/Ingredient 1 "Salt to taste".*Quantity.*Unit/) }],
    });
    expect(await db.select().from(recipe)).toEqual([]);
    expect(await db.select().from(recipeIngredient)).toEqual([]);
  });

  it.each([
    {},
    { quantity: 1 },
    { unit: "TSP" },
    { quantity: null, unit: "TSP" },
    { quantity: 1, unit: null },
    { quantity: null, unit: null },
    { quantity: "1", unit: "TSP" },
    { quantity: -1, unit: "TSP" },
    { quantity: 1, unit: "ML" },
  ])("returns normal create/edit tool errors for invalid measurements: %o", async (amount) => {
    const { db } = await setupDb();
    const saved = await createMcpRecipe(db, "cook", {
      title: "Keep this soup",
      ingredients: [{ quantity: 1, unit: "TSP", displayText: "salt to taste" }],
      instructions: ["Season."],
    });
    const before = {
      recipes: await db.select().from(recipe),
      ingredients: await db.select().from(recipeIngredient),
      instructions: await db.select().from(recipeInstruction),
    };
    const ingredients = [{ displayText: "salt to taste", ...amount }];
    const created = await callTool(db, "create_recipe", { title: "Rejected soup", ingredients, instructions: ["Changed instruction"] });
    const edited = await callTool(db, "edit_recipe", { recipeId: saved.recipeId, title: "Rejected soup", ingredients, instructions: ["Changed instruction"] });

    for (const result of [created, edited]) {
      expect(result.isError).toBe(true);
      expect(result.content).toMatchObject([{ type: "text", text: expect.stringMatching(/quantity|unit/i) }]);
      expect(JSON.stringify(result.content)).toContain("ingredients");
    }
    expect(await db.select().from(recipe)).toEqual(before.recipes);
    expect(await db.select().from(recipeIngredient)).toEqual(before.ingredients);
    expect(await db.select().from(recipeInstruction)).toEqual(before.instructions);
  });

  it("returns required measurements for saved recipes", async () => {
    const { db } = await setupDb();
    const saved = await createMcpRecipe(db, "cook", {
      title: "Measured soup",
      ingredients: [{ quantity: 1, unit: "TSP", displayText: "salt to taste" }],
      instructions: ["Season."],
    });

    const read = await callTool(db, "get_recipe", { recipeId: saved.recipeId });
    expect(read.isError).toBeUndefined();
    expect(read.structuredContent).toMatchObject({
      title: "Measured soup",
      ingredients: [{ quantity: 1, unit: "TSP", displayText: "salt to taste" }],
    });
  });

  it("imports safely parsed fractional and explicit COUNT measurements", async () => {
    const { db } = await setupDb();
    vi.mocked(parseRecipeFromUrl).mockResolvedValue({
      ok: true,
      data: {
        title: "Pancakes",
        sourceUrl: "https://example.test/pancakes",
        ingredients: ["1½ cups flour", "3 eggs"],
        instructions: ["Mix and cook."],
      },
    });

    const result = await callTool(db, "import_recipe_from_url", { url: "https://example.test/pancakes" });
    expect(result.isError).toBeUndefined();
    expect(await db.select({ isPublic: recipe.isPublic, publicSlug: recipe.publicSlug, publishedAt: recipe.publishedAt }).from(recipe))
      .toEqual([{ isPublic: false, publicSlug: null, publishedAt: null }]);
    expect(await db.select().from(recipeIngredient).orderBy(recipeIngredient.sortOrder)).toMatchObject([
      { quantity: 1.5, unit: "CUP", displayText: "flour", rawText: "1½ cups flour" },
      { quantity: 3, unit: "COUNT", displayText: "eggs", rawText: "3 eggs" },
    ]);
  });
});
