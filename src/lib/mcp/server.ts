import { createMcpHandler } from "agents/mcp/server";
import { McpServer, type Tool, type ToolAnnotations } from "@modelcontextprotocol/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { user, type Db } from "@/db";
import { customerContactCreateSchema, customerContactSchema, customerContactUpdateSchema, customerSearchSchema } from "@/features/customers/customers.schemas";
import { createCustomer, CustomerNotFoundError, searchCustomers, updateCustomer } from "@/features/customers/customers.server";
import { saveImportedRecipeTextOnlySchema } from "@/features/import/import.schemas";
import {
  createRecipeToolSchema,
  createdRecipeOutputSchema,
  editRecipeToolSchema,
  getRecipeToolSchema,
  importRecipeFromUrlToolSchema,
  recipeDetailsOutputSchema,
  searchIngredientsOutputSchema,
  searchIngredientsToolSchema,
  searchRecipesOutputSchema,
  searchRecipesToolSchema,
} from "@/features/mcp/mcp.schemas";
import { createTextOnlyRecipe } from "@/features/recipes/create-text-recipe";
import { IngredientMeasurementValidationError } from "@/features/recipes/ingredient-measurements";
import { IngredientReferenceError, searchIngredientCatalog } from "@/lib/ingredients/catalog";
import {
  createCatalogIngredient,
  deleteCatalogIngredient,
  getCatalogIngredient,
  IngredientCatalogError,
  updateCatalogIngredient,
} from "@/lib/ingredients/manage-catalog";
import {
  createIngredientToolSchema,
  editIngredientToolSchema,
  ingredientDetailsOutputSchema,
  ingredientIdOutputSchema,
  ingredientIdToolSchema,
} from "@/features/mcp/ingredient-tools.schemas";
import { parseRecipeFromUrl } from "@/lib/parse/parse-recipe";
import { isSafeHttpUrl } from "@/lib/url";
import { authenticateMcpRequest, mcpAuthChallenge } from "./auth";
import { MCP_BASE_SCOPES, type MCP_SCOPES, OAUTH_SCOPES } from "@/lib/oauth-config";
import { searchRecipes } from "./search-recipes";
import { createMcpRecipe } from "./create-recipe";
import { RecipePhotoStorageUnavailableError } from "./create-recipe";
import { editMcpRecipe } from "./edit-recipe";
import { RecipePhotoValidationError, type RecipePhotoStorage } from "@/lib/recipes/recipe-photos";
import { getMcpRecipe } from "./get-recipe";
import { RecipeNotFoundError, TagNotFoundError } from "./recipe-errors";
import { RecipeIngredientLineError } from "./recipe-ingredients";
import { getBooleanFlag } from "@/lib/feature-flags";
import {
  getRecipeSearchInstance,
  queueRecipeIndexSync,
  recipeIdsUsingIngredient,
  type WaitUntil,
} from "@/lib/search/recipe-index";
import {
  createOrderToolSchema,
  deleteOrderToolSchema,
  editOrderToolSchema,
  getOrderToolSchema,
  listOrdersToolSchema,
  orderDetailsOutputSchema,
  orderGroceryOutputSchema,
  orderLinkOutputSchema,
  orderListOutputSchema,
  orderStatusOutputSchema,
  updateOrderStatusToolSchema,
} from "@/features/mcp/order-tools.schemas";
import { OrderError } from "@/features/orders/orders.errors";
import { createOrder, deleteOrder, updateOrder, updateOrderStatus } from "@/features/orders/orders.server";
import { getOrder, getOrderGroceryList, listOrders, orderLink } from "./read-orders";
import {
  createMaterialToolSchema,
  editMaterialToolSchema,
  listMaterialsToolSchema,
  materialIdToolSchema,
  materialListOutputSchema,
  materialOutputSchema,
} from "@/features/mcp/material-tools.schemas";
import { createMaterial, getMaterial, listMaterials, MaterialNotFoundError, updateMaterial } from "@/features/materials/materials.server";

type McpScope = (typeof MCP_SCOPES)[number];

function toolError(message: string) {
  return {
    content: [{ type: "text" as const, text: message }],
    isError: true,
  };
}

function objectJsonSchema(schema: z.ZodObject, io: "input" | "output"): { type: "object"; [key: string]: unknown } {
  return { ...z.toJSONSchema(schema, { io }), type: "object" };
}

function createRecipeResult(origin: string, recipeId: string, title: string) {
  const recipeUrl = new URL(`/recipes/${recipeId}`, origin).toString();
  return {
    content: [
      {
        type: "text" as const,
        text: `Created recipe "${title}" in Quick Pantry: ${recipeUrl}`,
      },
    ],
    structuredContent: { recipeId, title, recipeUrl },
  };
}

function recipeDetailsResult(
  origin: string,
  recipe: Awaited<ReturnType<typeof getMcpRecipe>>,
  message: string,
) {
  const recipeUrl = new URL(`/recipes/${recipe.id}`, origin).toString();
  return {
    content: [
      {
        type: "text" as const,
        text: `${message} "${recipe.title}": ${recipeUrl}`,
      },
    ],
    structuredContent: { ...recipe, recipeUrl },
  };
}

export const RECIPE_AI_SEARCH_FLAG = "recipe-ai-search";

/** MCP keys only carry a user id, so load the email for email-targeted flag rules. */
export async function isRecipeAiSearchEnabled(
  db: Db,
  flags: Flagship | undefined,
  userId: string,
): Promise<boolean> {
  const [account] = await db
    .select({ email: user.email })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);
  return getBooleanFlag(flags, RECIPE_AI_SEARCH_FLAG, false, {
    userId,
    email: account?.email,
  });
}

/** Bindings for search indexing; absent in tests that only inspect schemas. */
export type McpSearchContext = {
  env: Pick<Cloudflare.Env, "AI_SEARCH" | "AI_SEARCH_INSTANCE" | "FLAGS">;
  waitUntil?: WaitUntil;
};

async function isRateLimited(
  binding: RateLimit | undefined,
  key: string,
): Promise<boolean> {
  if (!binding) return false;
  const { success } = await binding.limit({ key: `mcp:${key}` });
  return !success;
}

export function createServer(
  db: Db,
  userId: string,
  origin: string,
  rateLimit: RateLimit | undefined,
  search?: McpSearchContext,
  permissions: { scopes: readonly string[]; grantedScopes: readonly string[] } = {
    scopes: MCP_BASE_SCOPES,
    grantedScopes: [],
  },
  photos?: RecipePhotoStorage,
) {
  const server = new McpServer({ name: "quick-pantry", version: "1.0.0" });
  const advertisedTools: Array<Tool & { securitySchemes: { type: string; scopes: string[] }[] }> = [];
  function toolConfig<Input extends z.ZodObject, Output extends z.ZodObject>(
    name: string,
    scope: McpScope,
    config: { title: string; description: string; inputSchema: Input; outputSchema: Output; annotations: ToolAnnotations },
  ) {
    const securitySchemes = [{ type: "oauth2", scopes: [scope] }];
    const _meta = { securitySchemes };
    advertisedTools.push({
      ...config,
      name,
      inputSchema: objectJsonSchema(config.inputSchema, "input"),
      outputSchema: objectJsonSchema(config.outputSchema, "output"),
      securitySchemes,
      _meta,
    });
    return { ...config, _meta };
  }
  const permissionError = (...scopes: McpScope[]) => {
    const missing = scopes.filter((scope) => !permissions.scopes.includes(scope));
    if (!missing.length) return null;
    // Better Auth replaces the consent scope list on approval. Keep existing grants in the request.
    const requested = OAUTH_SCOPES
      .filter((candidate) => scopes.some((scope) => scope === candidate) || permissions.grantedScopes.includes(candidate))
      .join(" ");
    return {
      ...toolError(`Quick Pantry requires the ${missing.join(" and ")} permission${missing.length === 1 ? "" : "s"} for this tool.`),
      _meta: { "mcp/www_authenticate": [mcpAuthChallenge(origin, requested)] },
    };
  };

  const queueIndexSync = (recipeIds: string[]) =>
    search
      ? queueRecipeIndexSync(db, search.env, search.waitUntil, recipeIds)
      : Promise.resolve(true);

  async function ingredientResult(
    scope: "recipes:read" | "recipes:write",
    failureMessage: string,
    operation: () => Promise<{ data: { id: string }; message: string }>,
  ) {
    const denied = permissionError(scope);
    if (denied) return denied;
    if (await isRateLimited(rateLimit, userId)) return toolError("Too many requests. Please try again later.");
    try {
      const { data, message } = await operation();
      return { content: [{ type: "text" as const, text: message }], structuredContent: data };
    } catch (error) {
      if (error instanceof IngredientCatalogError) {
        return toolError(error.message);
      }
      console.error(JSON.stringify({ message: failureMessage }));
      return toolError(failureMessage);
    }
  }

  server.registerTool(
    "create_recipe",
    toolConfig("create_recipe", "recipes:write", {
      title: "Create recipe",
      description:
        "Create a recipe in the authenticated user's Quick Pantry account. Optionally supply tags as names; existing account tags are reused and missing tags are created. Provide each ingredient's quantity, unit, and displayText as separate fields, for example { quantity: 2, unit: \"CUP\", displayText: \"flour\" }. Do not include measurements only in ingredient text; this tool does not parse them. Set ingredientId using search_ingredients to link a line, or leave it unmapped with null or omission.",
      inputSchema: createRecipeToolSchema,
      outputSchema: createdRecipeOutputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    }),
    async (input) => {
      const denied = permissionError("recipes:write");
      if (denied) return denied;
      if (await isRateLimited(rateLimit, userId)) {
        return toolError("Too many requests. Please try again later.");
      }
      try {
        const result = await createMcpRecipe(db, userId, input, photos);
        await queueIndexSync([result.recipeId]);
        return createRecipeResult(origin, result.recipeId, input.title);
      } catch (error) {
        if (error instanceof IngredientMeasurementValidationError || error instanceof IngredientReferenceError) {
          return toolError(error.message);
        }
        if (error instanceof RecipePhotoValidationError || error instanceof RecipePhotoStorageUnavailableError) return toolError(error.message);
        console.error(
          JSON.stringify({
            message: "MCP recipe creation failed",
            error: error instanceof Error ? error.message : String(error),
          }),
        );
        return toolError("Could not create the recipe.");
      }
    },
  );

  server.registerTool(
    "get_recipe",
    toolConfig("get_recipe", "recipes:read", {
      title: "Get recipe",
      description:
        "Get the complete editable recipe, including structured ingredients, ordered instructions, and tag names, from the authenticated user's Quick Pantry account. Each ingredient has a lineId for edit_recipe and an ingredientId for its catalog link, or null if unmapped. Quick Pantry-hosted photo URLs require the owner's browser session.",
      inputSchema: getRecipeToolSchema,
      outputSchema: recipeDetailsOutputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    }),
    async ({ recipeId }) => {
      const denied = permissionError("recipes:read");
      if (denied) return denied;
      if (await isRateLimited(rateLimit, userId)) {
        return toolError("Too many requests. Please try again later.");
      }
      try {
        const result = await getMcpRecipe(db, userId, recipeId, origin);
        return recipeDetailsResult(origin, result, "Recipe");
      } catch (error) {
        console.error(
          JSON.stringify({
            message: "MCP recipe lookup failed",
            error: error instanceof Error ? error.message : String(error),
          }),
        );
        return toolError(
          error instanceof RecipeNotFoundError
            ? error.message
            : "Could not get the recipe.",
        );
      }
    },
  );

  server.registerTool(
    "edit_recipe",
    toolConfig("edit_recipe", "recipes:write", {
      title: "Edit recipe",
      description:
        "Partially edit a recipe in the authenticated user's Quick Pantry account. Omitted fields remain unchanged, null clears optional metadata, and supplied ingredients or instructions replace the complete ordered list. Reuse lineId from get_recipe to update a line. Omit ingredientId to keep its link, pass null to clear it, or pass a catalog ID to set it. Lines without lineId are new. If removing a linked line, explicitly set ingredientId (a catalog ID or null) on each new line. Supply tags as names to replace all tags, or an empty array to clear tags; existing account tags are reused and missing tags are created. The result includes saved tag names. Every ingredient requires an explicit quantity and supported unit, including stored ingredients when the list is omitted.",
      inputSchema: editRecipeToolSchema,
      outputSchema: recipeDetailsOutputSchema,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    }),
    async (input) => {
      const denied = permissionError("recipes:write");
      if (denied) return denied;
      if (await isRateLimited(rateLimit, userId)) {
        return toolError("Too many requests. Please try again later.");
      }
      try {
        await editMcpRecipe(db, userId, input, photos, origin);
        await queueIndexSync([input.recipeId]);
        const result = await getMcpRecipe(db, userId, input.recipeId, origin);
        return recipeDetailsResult(origin, result, "Updated recipe");
      } catch (error) {
        if (error instanceof IngredientMeasurementValidationError
          || error instanceof IngredientReferenceError
          || error instanceof RecipeIngredientLineError) {
          return toolError(error.message);
        }
        if (error instanceof RecipePhotoValidationError || error instanceof RecipePhotoStorageUnavailableError) return toolError(error.message);
        console.error(
          JSON.stringify({
            message: "MCP recipe edit failed",
            error: error instanceof Error ? error.message : String(error),
          }),
        );
        return toolError(
          error instanceof RecipeNotFoundError
            ? error.message
            : "Could not edit the recipe.",
        );
      }
    },
  );

  server.registerTool(
    "import_recipe_from_url",
    toolConfig("import_recipe_from_url", "recipes:write", {
      title: "Import recipe from URL",
      description:
        "Fetch a recipe URL, extract its structured recipe data, and save it in the authenticated user's Quick Pantry account.",
      inputSchema: importRecipeFromUrlToolSchema,
      outputSchema: createdRecipeOutputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    }),
    async ({ url }) => {
      const denied = permissionError("recipes:write");
      if (denied) return denied;
      if (await isRateLimited(rateLimit, userId)) {
        return toolError("Too many requests. Please try again later.");
      }
      try {
        if (!isSafeHttpUrl(url)) {
          return toolError("Only http and https recipe URLs are allowed.");
        }
        const parsed = await parseRecipeFromUrl(url);
        if (!parsed.ok) return toolError(parsed.error);

        const input = saveImportedRecipeTextOnlySchema.safeParse({
          recipe: {
            title: parsed.data.title,
            sourceUrl: parsed.data.sourceUrl,
            imageUrl: parsed.data.imageUrl,
            servings: parsed.data.servings,
            prepTimeMinutes: parsed.data.prepTimeMinutes,
            cookTimeMinutes: parsed.data.cookTimeMinutes,
            totalTimeMinutes: parsed.data.totalTimeMinutes,
            instructions: parsed.data.instructions,
            notes: parsed.data.notes,
            tagIds: [],
          },
          ingredients: parsed.data.ingredients,
        });
        if (!input.success) {
          return toolError(
            "The URL did not contain a complete recipe with ingredients and instructions.",
          );
        }

        const result = await createTextOnlyRecipe(db, userId, input.data);
        await queueIndexSync([result.recipeId]);
        return createRecipeResult(
          origin,
          result.recipeId,
          input.data.recipe.title,
        );
      } catch (error) {
        if (error instanceof IngredientMeasurementValidationError) {
          return toolError(error.message);
        }
        console.error(
          JSON.stringify({
            message: "MCP recipe URL import failed",
            error: error instanceof Error ? error.message : String(error),
          }),
        );
        return toolError("Could not import a recipe from that URL.");
      }
    },
  );

  server.registerTool(
    "search_recipes",
    toolConfig("search_recipes", "recipes:read", {
      title: "Search recipes",
      description:
        "Search the authenticated user's saved Quick Pantry recipes. Natural-language search includes ingredients, instructions, and notes when semantic search is available; otherwise results use title matching. Optionally filter by tag name. Search may update the account's background search index without changing saved recipes.",
      inputSchema: searchRecipesToolSchema,
      outputSchema: searchRecipesOutputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    }),
    async ({ query, limit, tag }) => {
      const denied = permissionError("recipes:read");
      if (denied) return denied;
      if (await isRateLimited(rateLimit, userId)) {
        return toolError("Too many requests. Please try again later.");
      }
      try {
        const semanticEnabled = search
          ? await isRecipeAiSearchEnabled(db, search.env.FLAGS, userId).catch(() => false)
          : false;
        const { recipes: results, mode } = await searchRecipes(
          {
            db,
            instance: search ? getRecipeSearchInstance(search.env) : null,
            semanticEnabled,
            waitUntil: search?.waitUntil,
          },
          userId,
          { query, limit, tag },
          origin,
        );
        const recipes = results.map((result) => ({
          ...result,
          recipeUrl: new URL(`/recipes/${result.id}`, origin).toString(),
        }));
        return {
          content: [
            {
              type: "text" as const,
              text:
                recipes.length === 0
                  ? `No recipes found for "${query}".`
                  : `Found ${recipes.length} recipe${recipes.length === 1 ? "" : "s"} matching "${query}".\n${recipes.map((recipe) => `- ${recipe.title}: ${recipe.recipeUrl}`).join("\n")}`,
            },
          ],
          structuredContent: { query, tag: tag ?? null, mode, count: recipes.length, recipes },
        };
      } catch (error) {
        console.error(
          JSON.stringify({
            message: "MCP recipe search failed",
            error: error instanceof Error ? error.message : String(error),
          }),
        );
        return toolError(
          error instanceof TagNotFoundError
            ? error.message
            : "Could not search recipes.",
        );
      }
    },
  );

  server.registerTool(
    "search_ingredients",
    toolConfig("search_ingredients", "recipes:read", {
      title: "Search ingredient catalog",
      description: "Search up to 25 shared and custom Quick Pantry catalog ingredients by name. Use the returned IDs to link recipe lines with create_recipe or edit_recipe.",
      inputSchema: searchIngredientsToolSchema,
      outputSchema: searchIngredientsOutputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    }),
    async ({ query }) => {
      const denied = permissionError("recipes:read");
      if (denied) return denied;
      if (await isRateLimited(rateLimit, userId)) {
        return toolError("Too many requests. Please try again later.");
      }
      try {
        const ingredients = await searchIngredientCatalog(db, userId, query);
        return {
          content: [{ type: "text" as const, text: ingredients.length
            ? ingredients.map(({ name, id, source }) => `- ${name} (${source}): ${id}`).join("\n")
            : "No catalog ingredients found." }],
          structuredContent: { ingredients },
        };
      } catch (error) {
        console.error(JSON.stringify({
          message: "MCP ingredient catalog search failed",
          error: error instanceof Error ? error.message : String(error),
        }));
        return toolError("Could not search the ingredient catalog.");
      }
    },
  );

  server.registerTool(
    "get_ingredient",
    toolConfig("get_ingredient", "recipes:read", {
      title: "Get catalog ingredient",
      description: "Read an ingredient's catalog details, purchase price and units, and conversions. Shared ingredients are read-only.",
      inputSchema: ingredientIdToolSchema,
      outputSchema: ingredientDetailsOutputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    }),
    ({ id }) => ingredientResult("recipes:read", "Could not get the ingredient.", async () => {
      const data = await getCatalogIngredient(db, userId, id);
      return { data, message: JSON.stringify(data) };
    }),
  );

  server.registerTool(
    "create_ingredient",
    toolConfig("create_ingredient", "recipes:write", {
      title: "Create custom ingredient",
      description: "Create an ingredient in your own catalog. Search first to avoid duplicates. Name is required; purchase and conversion details are optional. Use the returned ID to link recipe lines.",
      inputSchema: createIngredientToolSchema,
      outputSchema: ingredientIdOutputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    }),
    (input) => ingredientResult("recipes:write", "Could not create the ingredient.", async () => {
      const data = await createCatalogIngredient(db, userId, input);
      return { data, message: `Created "${input.name}" (${data.id}).` };
    }),
  );

  server.registerTool(
    "edit_ingredient",
    toolConfig("edit_ingredient", "recipes:write", {
      title: "Edit custom ingredient",
      description: "Edit a custom ingredient by ID. Supply only the fields you want to change. To clear purchase or volume conversion details, pass null for all three related fields.",
      inputSchema: editIngredientToolSchema,
      outputSchema: ingredientIdOutputSchema,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    }),
    (input) => ingredientResult("recipes:write", "Could not edit the ingredient.", async () => {
      const { id } = await updateCatalogIngredient(db, { userId, hideForeign: true }, input);
      const message = `Updated ingredient ${id}.`;
      if (input.name !== undefined && search) {
        // A repeated rename can retry indexing even when the name already matches.
        let queued = false;
        try {
          queued = await queueIndexSync(await recipeIdsUsingIngredient(db, id));
        } catch {
          console.error(JSON.stringify({ message: "Could not queue recipe search refresh after ingredient rename." }));
        }
        if (!queued) {
          return { data: { id }, message: `${message} Recipe search refresh failed. Repeat the rename to retry if the current name still matches.` };
        }
      }
      return { data: { id }, message };
    }),
  );

  server.registerTool(
    "delete_ingredient",
    toolConfig("delete_ingredient", "recipes:write", {
      title: "Delete custom ingredient",
      description: "Permanently delete a custom ingredient by ID. Ask the user to confirm the specific ingredient before calling. Shared ingredients and ingredients still linked to a recipe cannot be deleted.",
      inputSchema: ingredientIdToolSchema,
      outputSchema: ingredientIdOutputSchema,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    }),
    ({ id }) => ingredientResult("recipes:write", "Could not delete the ingredient.", async () => {
      const data = await deleteCatalogIngredient(db, { userId, hideForeign: true }, id);
      return { data, message: `Deleted ingredient ${id}.` };
    }),
  );

  async function runDataTool(
    scope: McpScope | McpScope[],
    errorMessage: string,
    run: () => Promise<Record<string, unknown>>,
  ) {
    const denied = permissionError(...(Array.isArray(scope) ? scope : [scope]));
    if (denied) return denied;
    if (await isRateLimited(rateLimit, userId)) {
      return toolError("Too many requests. Please try again later.");
    }
    try {
      const result = await run();
      return {
        content: [{ type: "text" as const, text: JSON.stringify(result) }],
        structuredContent: result,
      };
    } catch (error) {
      if (error instanceof OrderError || error instanceof MaterialNotFoundError || error instanceof CustomerNotFoundError) return toolError(error.message);
      // Database errors can include customer contact information in SQL parameters.
      console.error("Unexpected MCP order, material, or customer error:", errorMessage);
      return toolError(errorMessage);
    }
  }

  const dataReadAnnotations = {
    readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false,
  };

  const orderWriteScopes = (customerId: string | null | undefined): McpScope[] =>
    customerId == null ? ["orders:write"] : ["orders:write", "customers:read"];

  server.registerTool(
    "list_orders",
    toolConfig("list_orders", "orders:read", {
      title: "List customer orders",
      description: "List the authenticated user's customer orders, newest first. Optionally filter by status. Pass nextCursor as cursor with the same filter to fetch the next page. Use get_order for customer contact, delivery details, and recipe batches.",
      inputSchema: listOrdersToolSchema,
      outputSchema: orderListOutputSchema,
      annotations: dataReadAnnotations,
    }),
    (input) => runDataTool("orders:read", "Could not list orders.",
      () => listOrders(db, userId, origin, input)),
  );

  server.registerTool(
    "get_order",
    toolConfig("get_order", "orders:read", {
      title: "Get customer order",
      description: "Get one of your orders by ID, including its status, recipe batches, packaging materials, and notes. Live customer details are included if you have customers:read and the order is linked to a customer.",
      inputSchema: getOrderToolSchema,
      outputSchema: orderDetailsOutputSchema,
      annotations: dataReadAnnotations,
    }),
    ({ orderId }) => runDataTool("orders:read", "Could not get the order.",
      () => getOrder(db, userId, origin, orderId, permissions.scopes.includes("customers:read"))),
  );

  server.registerTool(
    "get_order_grocery_list",
    toolConfig("get_order_grocery_list", "orders:read", {
      title: "Get order grocery list and costs",
      description: "Get consolidated ingredient quantities, conversion warnings, and estimated ingredient and packaging costs for one saved order. Customer charges are separate. Report partial subtotals and explain missing data or estimates outside the supported range.",
      inputSchema: getOrderToolSchema,
      outputSchema: orderGroceryOutputSchema,
      annotations: dataReadAnnotations,
    }),
    ({ orderId }) => runDataTool("orders:read", "Could not get the order grocery list.",
      () => getOrderGroceryList(db, userId, origin, orderId)),
  );

  server.registerTool(
    "create_order",
    toolConfig("create_order", "orders:write", {
      title: "Create draft customer order",
      description: "Save a draft customer order in Quick Pantry. Use search_recipes to resolve saved recipe IDs and supply batches (0.5 or a whole number from 1 to 10) for each. Use list_materials to find material IDs for packaging and supplies. Enter the customer total in cents. Reuse the same requestId and inputs when retrying.",
      inputSchema: createOrderToolSchema,
      outputSchema: orderLinkOutputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    }),
    ({ requestId, ...input }) => runDataTool(orderWriteScopes(input.customerId), "Could not create the order.", async () => {
      const { id } = await createOrder(db, userId, {
        ...input,
        status: "DRAFT",
        deliveryAddress: input.fulfillmentMethod === "DELIVERY" ? input.deliveryAddress : null,
      }, requestId.toLowerCase());
      return orderLink(id, origin);
    }),
  );

  server.registerTool(
    "update_order_status",
    toolConfig("update_order_status", "orders:write", {
      title: "Update customer order status",
      description: "Set the status of one of the authenticated user's saved customer orders. Confirm which order and status the user wants to set before calling. This updates the record in Quick Pantry.",
      inputSchema: updateOrderStatusToolSchema,
      outputSchema: orderStatusOutputSchema,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    }),
    ({ orderId, status }) => runDataTool("orders:write", "Could not update the order status.", async () => {
      const saved = await updateOrderStatus(db, userId, { id: orderId, status });
      return { ...orderLink(saved.id, origin), status: saved.status };
    }),
  );

  server.registerTool(
    "edit_order",
    toolConfig("edit_order", "orders:write", {
      title: "Edit customer order",
      description: "Edit one saved order by ID. Omit fields to keep them; pass null to clear optional text, dates or times. A supplied recipe or material list replaces that list. Delivery addresses are only saved for delivery orders and are cleared when switching to pickup. Use update_order_status for status changes.",
      inputSchema: editOrderToolSchema,
      outputSchema: orderLinkOutputSchema,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    }),
    ({ orderId, ...patch }) => runDataTool(orderWriteScopes(patch.customerId), "Could not edit the order.", async () => {
      const { id } = await updateOrder(db, userId, { ...patch, id: orderId });
      return orderLink(id, origin);
    }),
  );

  server.registerTool(
    "delete_order",
    toolConfig("delete_order", "orders:write", {
      title: "Delete customer order",
      description: "Permanently delete one saved order by ID and remove its recipe and material lines. Ask the user to explicitly confirm the specific order before calling. To cancel an order and keep it in the account, use update_order_status.",
      inputSchema: deleteOrderToolSchema,
      outputSchema: getOrderToolSchema,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    }),
    ({ orderId }) => runDataTool("orders:write", "Could not delete the order.", async () => {
      const { id } = await deleteOrder(db, userId, orderId);
      return { orderId: id };
    }),
  );

  server.registerTool(
    "list_materials",
    toolConfig("list_materials", "orders:read", {
      title: "List catalog materials",
      description: "List your packaging and supply materials, optionally filtering by a literal name substring (case-insensitive for ASCII). Use the returned id as materialId in create_order. Pass nextOffset as offset with the same query and limit to get the next page.",
      inputSchema: listMaterialsToolSchema,
      outputSchema: materialListOutputSchema,
      annotations: dataReadAnnotations,
    }),
    (input) => runDataTool("orders:read", "Could not list materials.",
      () => listMaterials(db, userId, input)),
  );

  server.registerTool(
    "get_material",
    toolConfig("get_material", "orders:read", {
      title: "Get catalog material",
      description: "Get one of your packaging or supply materials by ID, with purchase price, amount, and usage unit.",
      inputSchema: materialIdToolSchema,
      outputSchema: materialOutputSchema,
      annotations: dataReadAnnotations,
    }),
    ({ id }) => runDataTool("orders:read", "Could not get the material.",
      () => getMaterial(db, userId, id)),
  );

  server.registerTool(
    "create_material",
    toolConfig("create_material", "orders:write", {
      title: "Create catalog material",
      description: "Create packaging or supplies in your catalog. Enter packagePriceCents as integer cents and packageQuantity in the given usageUnit. Search the catalog first to avoid duplicates.",
      inputSchema: createMaterialToolSchema,
      outputSchema: materialIdToolSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    }),
    (input) => runDataTool("orders:write", "Could not create the material.", async () => {
      const { id } = await createMaterial(db, userId, input);
      return { id };
    }),
  );

  server.registerTool(
    "edit_material",
    toolConfig("edit_material", "orders:write", {
      title: "Edit catalog material",
      description: "Replace the editable details of one of your materials. Read it first and carry forward fields you want to keep. Omitted supplier, productUrl, and notes are cleared. Saved order snapshots are unaffected.",
      inputSchema: editMaterialToolSchema,
      outputSchema: materialIdToolSchema,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    }),
    (input) => runDataTool("orders:write", "Could not edit the material.", async () => {
      const { id } = await updateMaterial(db, userId, input);
      return { id };
    }),
  );

  server.registerTool(
    "search_customers",
    toolConfig("search_customers", "customers:read", {
      title: "Search customer profiles",
      description: "Search your saved customer profiles by name, phone, or email. If hasMore is true, narrow the query. If multiple profiles could match, never guess. Ask the user to confirm the right profile before editing it or attaching it to an order.",
      inputSchema: customerSearchSchema,
      outputSchema: z.strictObject({ customers: z.array(customerContactSchema), hasMore: z.boolean() }),
      annotations: dataReadAnnotations,
    }),
    (input) => runDataTool("customers:read", "Could not search for customers.", async () => {
      const { customers, hasMore } = await searchCustomers(db, userId, input);
      return { customers: customers.map(({ id, name, phone, email }) => ({ id, name, phone, email })), hasMore };
    }),
  );

  server.registerTool(
    "create_customer",
    toolConfig("create_customer", "customers:write", {
      title: "Create customer profile",
      description: "Save a customer profile with a name and optional phone and email. Search first if you have customers:read to avoid duplicates. This does not attach the profile to an order.",
      inputSchema: customerContactCreateSchema,
      outputSchema: customerContactSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    }),
    (input) => runDataTool("customers:write", "Could not create the customer.", async () => {
      const { id, name, phone, email } = await createCustomer(db, userId, input);
      return { id, name, phone, email };
    }),
  );

  server.registerTool(
    "edit_customer",
    toolConfig("edit_customer", "customers:write", {
      title: "Edit customer profile",
      description: "Edit one of your customer profiles by ID. Omit fields to keep them. Pass null or a blank string to clear a phone number or email address. This does not change contact details saved on existing orders.",
      inputSchema: customerContactUpdateSchema,
      outputSchema: customerContactSchema.pick({ id: true }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    }),
    (input) => runDataTool("customers:write", "Could not edit the customer.", async () => {
      const { id } = await updateCustomer(db, userId, input);
      return { id };
    }),
  );

  // MCP SDK v2's registration config does not retain OpenAI's root securitySchemes extension.
  server.server.setRequestHandler("tools/list", async () => ({ tools: advertisedTools }));
  return server;
}

export async function handleMcpRequest(
  request: Request,
  db: Db,
  env: Cloudflare.Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const auth = await authenticateMcpRequest(db, env, request);
  if (!auth) {
    return new Response("Unauthorized", {
      status: 401,
      headers: { "WWW-Authenticate": mcpAuthChallenge(env.AUTH_URL), "Cache-Control": "no-store" },
    });
  }

  const origin = new URL(env.AUTH_URL).origin;
  const handler = createMcpHandler(
    () =>
      createServer(db, auth.userId, origin, env.AI_RATE_LIMIT, {
        env,
        waitUntil: ctx.waitUntil.bind(ctx),
      }, auth, { bucket: env.RECIPE_PHOTOS }),
    {
      route: "/mcp",
      authContext: { props: { userId: auth.userId, scopes: auth.scopes } },
    },
  );
  return handler(request, env, ctx);
}
