import { tags } from "./tags";
import { ingredients } from "./ingredients";
import { recipes } from "./recipes";
import { recipeIngredients } from "./recipe-ingredients";
import { orders } from "./orders";
import { expenses } from "./expenses";
import { materials } from "./materials";
import { customers } from "./customers";
import { mealPlan } from "./meal-plan";
import { parse } from "./parse";
import { recipeImport } from "./import";
import { profile } from "./profile";
import { mcpKeys } from "./mcp-keys";
import { searchIndex } from "./search-index";
import { chatgpt } from "./chatgpt";

/**
 * Every mutation / authenticated read is namespaced here. Callers import from
 * `astro:actions` and hit `actions.recipes.create(...)` etc.
 */
export const server = {
  tags,
  ingredients,
  recipes,
  recipeIngredients,
  orders,
  expenses,
  materials,
  customers,
  mealPlan,
  parse,
  recipeImport: {
    saveWithMappings: recipeImport.saveWithMappings,
    saveTextOnly: recipeImport.saveTextOnly,
  },
  profile,
  mcpKeys,
  searchIndex,
  chatgpt,
};
