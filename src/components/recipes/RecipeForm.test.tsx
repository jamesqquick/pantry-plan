// @vitest-environment jsdom

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { asc } from "drizzle-orm";
import type { DatabaseSync } from "node:sqlite";

import { recipeIngredient } from "@/db";
import { createRecipeToolSchema } from "@/features/mcp/mcp.schemas";
import { createTestDb } from "@/test/d1";
import { createTextOnlyRecipe } from "@/features/recipes/create-text-recipe";
import { createMcpRecipe } from "@/lib/mcp/create-recipe";
import { formatQuantityForInput } from "@/lib/quantity/quantity";
import RecipeForm, { type RecipeFormInitial, type RecipeFormMode } from "./RecipeForm";

const { create, update, uploadPhoto, prepareSharingLink, publish, unpublish, searchForPicker } = vi.hoisted(() => ({
  create: vi.fn(), update: vi.fn(), uploadPhoto: vi.fn(), prepareSharingLink: vi.fn(), publish: vi.fn(), unpublish: vi.fn(), searchForPicker: vi.fn(),
}));
vi.mock("astro:actions", () => ({
  actions: {
    recipes: { create, update, uploadPhoto, prepareSharingLink, publish, unpublish }, ingredients: { searchForPicker },
  },
}));

const validInitial: RecipeFormInitial = {
  title: "Weeknight pasta",
  sourceUrl: "", imageUrl: "", servings: "", prepTimeMinutes: "",
  cookTimeMinutes: "", totalTimeMinutes: "", notes: "", tagIds: [],
  instructions: ["Mix and cook."],
  ingredients: [{
    displayText: "flour", quantityText: "2", unit: "CUP",
    rawText: " 2 cups flour ", ingredientId: null,
  }],
};

function renderForm(mode: RecipeFormMode = "create", initial: RecipeFormInitial = validInitial) {
  return render(<RecipeForm mode={mode} initial={{ id: "recipe-123", ...initial }} allTags={[]} />);
}

async function selectUnit(user: ReturnType<typeof userEvent.setup>, name: string, row = 0) {
  await user.click(screen.getAllByRole("combobox", { name: "Unit" })[row]);
  await user.click(await screen.findByRole("option", { name }));
}

const originalHasPointerCapture = HTMLElement.prototype.hasPointerCapture;
const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
beforeAll(() => {
  // Radix Select uses browser APIs that jsdom does not implement.
  HTMLElement.prototype.hasPointerCapture = () => false;
  HTMLElement.prototype.scrollIntoView = () => {};
});
afterAll(() => {
  HTMLElement.prototype.hasPointerCapture = originalHasPointerCapture;
  HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
});

const initial: RecipeFormInitial = {
  id: "recipe-123",
  title: "Pasta",
  sourceUrl: "https://example.com/pasta",
  imageUrl: "",
  servings: "4",
  prepTimeMinutes: "10",
  cookTimeMinutes: "20",
  totalTimeMinutes: "30",
  notes: "Serve warm.",
  tagIds: ["dinner"],
  instructions: [" Mix the dough. ", "", "Cook until tender."],
  ingredients: [
    {
      displayText: " Flour ",
      quantityText: "1 1/2",
      unit: "CUP",
      rawText: "1 1/2 cups flour, sifted",
      ingredientId: "flour-id",
      ingredientName: "Flour",
    },
    {
      displayText: "Eggs",
      quantityText: "3",
      unit: "COUNT",
      rawText: "3 large eggs",
      ingredientId: "eggs-id",
      ingredientName: "Eggs",
    },
  ],
};

let sqlite: DatabaseSync | undefined;

beforeEach(() => {
  sessionStorage.clear();
  create.mockResolvedValue({ data: undefined, error: { message: "Could not save recipe" } });
  update.mockResolvedValue({ data: undefined, error: { message: "Could not save recipe" } });
  uploadPhoto.mockResolvedValue({ data: { imageUrl: "https://photos.example.test/photo" }, error: undefined });
  searchForPicker.mockResolvedValue({
    data: [
      { id: "ingredient-flour", name: "Flour", source: "global" },
      { id: "duck-eggs-id", name: "Duck eggs", source: "global" },
    ],
    error: undefined,
  });
});

it("assigns ingredients by list position as headers move, are renamed, and are removed", async () => {
  const user = userEvent.setup();
  renderForm("create", initial);

  const addSection = screen.getByRole("button", { name: "Add section" });
  await user.hover(addSection);
  const tooltip = await screen.findByRole("tooltip", {}, { timeout: 2_000 });
  expect(tooltip.textContent).toBe("Sections group ingredients under headings like Dough or Filling.");
  await user.click(addSection);
  const dough = screen.getByRole("textbox", { name: "Section 1 name" });
  await waitFor(() => expect(document.activeElement).toBe(dough));
  await user.type(dough, "Cookie dough");
  await user.click(screen.getByRole("button", { name: "Move section 1 up" }));
  await user.click(screen.getByRole("button", { name: "Move section 1 up" }));

  await user.click(addSection);
  const filling = screen.getByRole("textbox", { name: "Section 2 name" });
  await user.click(screen.getByRole("button", { name: "Move ingredient 2 down" }));
  expect(screen.queryByRole("button", { name: /Options for ingredient/i })).toBeNull();
  const save = screen.getByRole("button", { name: "Create recipe" });
  await user.click(save);
  expect(screen.getByText("Name each section that has ingredients.")).toBeTruthy();
  await waitFor(() => expect(document.activeElement).toBe(filling));

  await user.type(filling, "Cookie dough");
  await user.click(save);
  expect(screen.getByText("Give adjacent sections different names.")).toBeTruthy();
  expect(create).not.toHaveBeenCalled();

  await user.clear(filling);
  await user.type(filling, " Ganache ");
  await user.click(save);
  expect(create.mock.calls[0]![0].ingredientsStructured).toMatchObject([
    { displayText: "Flour", sectionName: "Cookie dough", sortOrder: 0 },
    { displayText: "Eggs", sectionName: "Ganache", sortOrder: 1 },
  ]);

  await user.click(screen.getByRole("button", { name: "Remove section 2" }));
  await user.click(save);
  expect(create.mock.calls[1]![0].ingredientsStructured).toMatchObject([
    { displayText: "Flour", sectionName: "Cookie dough", sortOrder: 0 },
    { displayText: "Eggs", sectionName: "Cookie dough", sortOrder: 1 },
  ]);
});

it("inserts the first header before the blank ingredient in a new recipe", async () => {
  const user = userEvent.setup();
  renderForm("create", { ...validInitial, ingredients: [] });
  await user.click(screen.getByRole("button", { name: "Add section" }));
  const rows = within(screen.getByRole("list", { name: "Ingredients" })).getAllByRole("listitem");
  expect(within(rows[0]!).getByRole("textbox", { name: "Section 1 name" })).toBeTruthy();
  expect(within(rows[1]!).getByRole("textbox", { name: "Ingredient 1 name" })).toBeTruthy();
});

it("loads saved headers and keeps ingredients in place when deleting the first header", async () => {
  const user = userEvent.setup();
  renderForm("edit", {
    ...initial,
    ingredients: [
      { ...initial.ingredients[0]!, sectionName: "Dough" },
      { ...initial.ingredients[1]!, sectionName: "Filling" },
    ],
  });
  await user.click(screen.getByRole("button", { name: "Ingredients, 2 ingredients" }));
  expect(screen.getByRole("textbox", { name: "Section 1 name" })).toHaveProperty("value", "Dough");
  await user.click(screen.getByRole("button", { name: "Remove section 1" }));
  await user.click(screen.getByRole("button", { name: "Add section" }));
  await user.click(screen.getByRole("button", { name: "Save changes" }));

  const saved = update.mock.calls[0]![0].ingredientsStructured;
  expect(saved).toMatchObject([
    { displayText: "Flour", sortOrder: 0 },
    { displayText: "Eggs", sectionName: "Filling", sortOrder: 1 },
  ]);
  expect(saved[0]).not.toHaveProperty("sectionName");
});

it("preserves repeated and case-distinct MCP sections when saving a title edit", async () => {
  const test = createTestDb();
  sqlite = test.sqlite;
  sqlite.exec(`INSERT INTO user (id, name, email, createdAt, updatedAt)
    VALUES ('cook', 'Cook', 'cook@example.test', 1, 1)`);
  const input = createRecipeToolSchema.parse({
    title: "Layer cake",
    ingredients: [
      { displayText: "salt" },
      { displayText: "flour", sectionName: "Dough" },
      { displayText: "butter", sectionName: "dough" },
      { displayText: "eggs", sectionName: "Dough" },
    ].map((row) => ({ ...row, quantity: 1, unit: "COUNT" })),
    instructions: ["Mix."],
  });
  const { recipeId } = await createMcpRecipe(test.db, "cook", input);
  const rows = await test.db.select().from(recipeIngredient).orderBy(asc(recipeIngredient.sortOrder));
  renderForm("edit", {
    ...validInitial,
    id: recipeId,
    title: input.title,
    ingredients: rows.map((row) => ({ ...row, unit: row.unit ?? "", quantityText: formatQuantityForInput(row.quantity) })),
  });

  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Title"), " with butter");
  await user.click(screen.getByRole("button", { name: "Save changes" }));

  expect(update).toHaveBeenCalledOnce();
  expect(update.mock.calls[0]![0].ingredientsStructured.map(
    ({ displayText, sectionName }: { displayText: string; sectionName?: string }) => [displayText, sectionName],
  )).toEqual(input.ingredients.map(({ displayText, sectionName }) => [displayText, sectionName]));
});

it("publishes the draft only when Save changes succeeds", async () => {
  const user = userEvent.setup();
  const publicUrl = "https://quickpantry.app/r/server-link";
  prepareSharingLink.mockResolvedValue({ data: { publicUrl } });
  publish.mockResolvedValue({ data: { isPublic: true, publicUrl } });
  render(<RecipeForm mode="edit" initial={{ ...validInitial, id: "recipe-123" }} allTags={[]}
    sharing={{ canPublish: true, initialState: { isPublic: false, publicUrl: null } }} />);
  await user.click(screen.getByRole("switch", { name: "Public recipe" }));
  expect(publish).not.toHaveBeenCalled();
  expect((await screen.findByRole<HTMLInputElement>("textbox", { name: "Public link" })).value).toBe(publicUrl);
  const save = screen.getByRole("button", { name: "Save changes" });
  await user.click(save);
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(publish).not.toHaveBeenCalled();
  update.mockResolvedValueOnce({ data: { id: "recipe-123" } });
  await user.click(save);
  await waitFor(() => expect(publish).toHaveBeenCalledExactlyOnceWith({ id: "recipe-123" }));
  expect(sessionStorage.getItem("recipe-visibility-saved:recipe-123")).toBe("public");
});

it("revokes access on Save changes before writing private edits, even when rollout is paused", async () => {
  const user = userEvent.setup();
  update.mockResolvedValueOnce({ data: { id: "recipe-123" } });
  unpublish.mockResolvedValue({ data: { isPublic: false, publicUrl: null } });
  render(<RecipeForm mode="edit" initial={{ ...validInitial, id: "recipe-123" }} allTags={[]}
    sharing={{ canPublish: false, initialState: { isPublic: true, publicUrl: "https://quickpantry.app/r/server-link" } }} />);
  await user.click(screen.getByRole("switch", { name: "Public recipe" }));
  expect(unpublish).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(update).toHaveBeenCalledOnce());
  expect(unpublish).toHaveBeenCalledExactlyOnceWith({ id: "recipe-123" });
  expect(unpublish.mock.invocationCallOrder[0]).toBeLessThan(update.mock.invocationCallOrder[0]);
  expect(sessionStorage.getItem("recipe-visibility-saved:recipe-123")).toBe("private");
});

it("preserves a legacy image URL on edit without showing an image URL field", async () => {
  const user = userEvent.setup();
  const { container } = renderForm("edit", { ...initial, imageUrl: "https://legacy.example/photo.jpg" });
  expect(container.querySelector(".recipe-photo-tile img")?.getAttribute("src")).toBe("https://legacy.example/photo.jpg");
  expect(screen.getByRole("button", { name: "Update photo" })).toBeTruthy();
  expect(screen.queryByLabelText("Image URL")).toBeNull();
  expect(screen.getByLabelText(/Source URL/)).toHaveProperty("value", initial.sourceUrl);

  update.mockResolvedValue({ data: { id: "recipe-123" }, error: undefined });
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  expect(update).toHaveBeenCalledOnce();
  expect(update.mock.calls[0][0]).not.toHaveProperty("imageUrl");
});

it("clears an existing photo when saved after removing it", async () => {
  const user = userEvent.setup();
  const { container } = renderForm("edit", { ...initial, imageUrl: "https://legacy.example/photo.jpg" });

  await user.click(screen.getByRole("button", { name: "Remove photo" }));
  expect(container.querySelector(".recipe-photo-tile img")).toBeNull();
  expect(screen.getByRole("button", { name: "Add photo" })).toBeTruthy();

  update.mockResolvedValue({ data: { id: "recipe-123" }, error: undefined });
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  expect(update).toHaveBeenCalledWith(expect.objectContaining({ imageUrl: "" }));
  expect(uploadPhoto).not.toHaveBeenCalled();
});

it("stacks the photo above the details only below medium screens", () => {
  const { container } = renderForm("edit");
  const photoHero = container.querySelector(".recipe-photo-hero");
  const titleColumn = photoHero?.nextElementSibling;
  const titleInput = screen.getByLabelText("Title");

  expect(photoHero?.parentElement?.classList.contains("md:flex-row")).toBe(true);
  expect(photoHero?.classList.contains("md:w-48")).toBe(true);
  expect(photoHero?.classList.contains("max-w-xs")).toBe(false);
  expect(titleColumn?.children[0]?.contains(titleInput)).toBe(true);
  expect(titleInput.getAttribute("class")).not.toContain("font-editorial");
  expect(titleColumn?.children[1]?.contains(screen.getByLabelText("Servings"))).toBe(true);
  expect(titleColumn?.querySelector("#prepTime")).toBeTruthy();
  expect(titleColumn?.querySelector("#cookTime")).toBeTruthy();
  expect(titleColumn?.querySelector("#totalTime")).toBeTruthy();
  expect(titleColumn?.children[2]?.contains(screen.getByLabelText(/Source URL/))).toBe(true);
});

it("keeps source URL beside the photo on the manual create form", () => {
  const { container } = renderForm("create");
  const sourceUrl = screen.getByLabelText(/Source URL/);
  expect(sourceUrl).toHaveProperty("value", "");
  expect(sourceUrl.parentElement?.parentElement?.contains(screen.getByRole("button", { name: "Add photo" }))).toBe(true);
  expect(container.querySelector(".recipe-photo-hero")).toBeNull();
});

it("saves a recipe before uploading its photo and retries without creating a duplicate", async () => {
  const user = userEvent.setup();
  renderForm("create");
  create.mockResolvedValue({ data: { id: "saved-recipe" }, error: undefined });
  update.mockResolvedValue({ data: { id: "saved-recipe" }, error: undefined });
  uploadPhoto.mockResolvedValue({ data: undefined, error: { message: "Storage unavailable" } });
  const file = new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], "photo.png", { type: "image/png" });
  await user.upload(screen.getByLabelText("Photo file"), file);
  await user.click(screen.getByRole("button", { name: "Create recipe" }));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Recipe saved, but the photo upload failed"));
  expect(create).toHaveBeenCalledOnce();
  expect(uploadPhoto).toHaveBeenCalledOnce();
  expect(uploadPhoto.mock.calls[0][0].get("recipeId")).toBe("saved-recipe");
  await user.click(screen.getByRole("button", { name: "Create recipe" }));
  await waitFor(() => expect(uploadPhoto).toHaveBeenCalledTimes(2));
  expect(create).toHaveBeenCalledOnce();
  expect(update).toHaveBeenCalledWith(expect.objectContaining({ id: "saved-recipe" }));
});

it("reports a thrown photo upload failure as retryable after the recipe was saved", async () => {
  const user = userEvent.setup();
  renderForm("create");
  create.mockResolvedValue({ data: { id: "saved-recipe" }, error: undefined });
  uploadPhoto.mockRejectedValue(new Error("Network unavailable"));
  await user.upload(screen.getByLabelText("Photo file"), new File(["photo"], "photo.png", { type: "image/png" }));
  await user.click(screen.getByRole("button", { name: "Create recipe" }));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Recipe saved, but the photo upload failed"));
  expect(create).toHaveBeenCalledOnce();
  expect(uploadPhoto).toHaveBeenCalledOnce();
});

afterEach(() => {
  cleanup();
  sqlite?.close();
  sqlite = undefined;
  vi.resetAllMocks();
});

it("starts only Recipe Info expanded and puts add actions in the open edit section headers", async () => {
  const user = userEvent.setup();
  renderForm("edit", initial);

  const ingredients = screen.getByRole("button", { name: "Ingredients, 2 ingredients" });
  const instructions = screen.getByRole("button", { name: "Instructions, 3 steps" });
  const recipeInfo = screen.getByRole("button", { name: "Recipe Info" });
  const additionalInfo = screen.getByRole("button", { name: "Additional Info" });
  expect(recipeInfo.getAttribute("aria-expanded")).toBe("true");
  expect(additionalInfo.getAttribute("aria-expanded")).toBe("false");
  expect(ingredients.getAttribute("aria-expanded")).toBe("false");
  expect(instructions.getAttribute("aria-expanded")).toBe("false");
  expect(document.getElementById(ingredients.getAttribute("aria-controls")!)?.hidden).toBe(true);
  expect(document.getElementById(instructions.getAttribute("aria-controls")!)?.hidden).toBe(true);
  expect(screen.queryByRole("list", { name: "Ingredients" })).toBeNull();
  expect(screen.queryByRole("list", { name: "Instructions" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Add ingredient" })).toBeNull();
  expect(screen.queryByRole("combobox", { name: "Search tags" })).toBeNull();

  await user.click(ingredients);
  expect(ingredients.getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByRole("list", { name: "Ingredients" })).toBeTruthy();
  expect(ingredients.closest("header")?.contains(screen.getByRole("button", { name: "Add ingredient" }))).toBe(true);
  expect(ingredients.closest("header")?.contains(screen.getByRole("button", { name: "Add section" }))).toBe(true);
  expect(instructions.getAttribute("aria-expanded")).toBe("false");
  await user.click(instructions);
  expect(instructions.closest("header")?.contains(screen.getByRole("button", { name: "Add step" }))).toBe(true);
  await user.click(recipeInfo);
  await user.click(additionalInfo);
  expect(screen.queryByRole("textbox", { name: "Title" })).toBeNull();
  expect(screen.getByRole("combobox", { name: "Search tags" })).toBeTruthy();
  const save = screen.getByRole("button", { name: "Save changes" });
  const cancel = screen.getByRole("link", { name: "Cancel" });
  expect(save.textContent).toBe("Save");
  expect(cancel.getAttribute("href")).toBe("/recipes/recipe-123");
  expect(cancel.nextElementSibling).toBe(save);
  expect(screen.getByRole("group", { name: "Form actions" }).contains(cancel)).toBe(true);

  cleanup();
  renderForm("create", initial);
  expect(screen.getByRole("list", { name: "Ingredients" })).toBeTruthy();
  expect(screen.getByRole("list", { name: "Instructions" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Ingredients, 2 ingredients/ })).toBeNull();
  expect(screen.getByRole("combobox", { name: "Search tags" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Add ingredient" }).closest("header")).toBeNull();
});

it("keeps edits and row counts after collapsing, and saves closed sections", async () => {
  const user = userEvent.setup();
  renderForm("edit", validInitial);

  await user.click(screen.getByRole("button", { name: "Ingredients, 1 ingredient" }));
  await user.clear(screen.getByLabelText("Ingredient name"));
  await user.type(screen.getByLabelText("Ingredient name"), "bread flour");
  await user.click(screen.getByRole("button", { name: "Add ingredient" }));
  expect(screen.getByRole("button", { name: "Ingredients, 2 ingredients" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Ingredients, 2 ingredients" }));

  await user.click(screen.getByRole("button", { name: "Instructions, 1 step" }));
  await user.clear(screen.getByRole("textbox", { name: "Step 1" }));
  await user.type(screen.getByRole("textbox", { name: "Step 1" }), "Bake until golden.");
  await user.click(screen.getByRole("button", { name: "Instructions, 1 step" }));
  await user.click(screen.getByRole("button", { name: "Save changes" }));

  expect(update).toHaveBeenCalledOnce();
  expect(update.mock.calls[0][0]).toMatchObject({
    ingredientsStructured: [expect.objectContaining({ displayText: "bread flour" })],
    instructions: ["Bake until golden."],
  });
  await user.click(screen.getByRole("button", { name: "Ingredients, 2 ingredients" }));
  expect(screen.getByRole("textbox", { name: "Ingredient 1 name" })).toHaveProperty("value", "bread flour");
});

it("opens a closed ingredient section and focuses the invalid field on save", async () => {
  const user = userEvent.setup();
  renderForm("edit", {
    ...validInitial,
    ingredients: [{ ...validInitial.ingredients[0], quantityText: "" }],
  });

  await user.click(screen.getByRole("button", { name: "Save changes" }));
  expect(screen.getByRole("button", { name: "Ingredients, 1 ingredient" }).getAttribute("aria-expanded")).toBe("true");
  await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("Quantity")));
  expect(screen.getByRole("group", { name: "Form actions" }).contains(screen.getByRole("alert"))).toBe(true);
  expect(update).not.toHaveBeenCalled();
});

it("opens a closed instructions section and focuses the empty step on save", async () => {
  const user = userEvent.setup();
  renderForm("edit", { ...validInitial, instructions: [""] });

  await user.click(screen.getByRole("button", { name: "Save changes" }));
  expect(screen.getByRole("button", { name: "Instructions, 1 step" }).getAttribute("aria-expanded")).toBe("true");
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Step 1" })));
  expect(update).not.toHaveBeenCalled();
});

it("opens sections with server-side field errors", async () => {
  const user = userEvent.setup();
  update.mockResolvedValueOnce({
    data: undefined,
    error: { message: "Please review this recipe", fields: {
      title: ["Check title"],
      ingredientsStructured: ["Check ingredients"],
      instructions: ["Check instructions"],
      notes: ["Check notes"],
    } },
  });
  renderForm("edit");

  await user.click(screen.getByRole("button", { name: "Recipe Info" }));
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Ingredients, 1 ingredient" }).getAttribute("aria-expanded")).toBe("true"));
  expect(screen.getByRole("button", { name: "Instructions, 1 step" }).getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByRole("button", { name: "Recipe Info" }).getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByRole("button", { name: "Additional Info" }).getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByText("Check title")).toBeTruthy();
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Title" })));
  expect(screen.getByText("Check instructions")).toBeTruthy();
});

it.each<RecipeFormMode>(["create", "edit"])("stages a tag for %s without creating it before saving", async (mode) => {
  const user = userEvent.setup();
  renderForm(mode);

  if (mode === "edit") await user.click(screen.getByRole("button", { name: "Additional Info" }));
  await user.type(screen.getByRole("combobox", { name: "Search tags" }), "  Dinner  ");
  await user.click(screen.getByRole("option", { name: "Create “Dinner”" }));
  expect(screen.getByRole("button", { name: "Remove Dinner from recipe" }).getAttribute("aria-pressed")).toBe("true");
  await user.click(screen.getByRole("button", { name: mode === "edit" ? "Save changes" : "Create recipe" }));

  const save = mode === "create" ? create : update;
  await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ newTagNames: ["Dinner"] })));
});

it("selects an existing tag instead of staging another copy", async () => {
  const user = userEvent.setup();
  render(<RecipeForm mode="create" initial={validInitial} allTags={[{ id: "dinner", name: "Dinner" }]} />);

  await user.type(screen.getByRole("combobox", { name: "Search tags" }), "dinner");
  await user.click(screen.getByRole("option", { name: "Dinner" }));
  await user.click(screen.getByRole("button", { name: "Create recipe" }));

  await waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({
    tagIds: ["dinner"], newTagNames: [],
  })));
});

it("removes existing and staged tags from an edited recipe before saving", async () => {
  const user = userEvent.setup();
  render(<RecipeForm mode="edit" initial={{ ...validInitial, id: "recipe-123", tagIds: ["dinner"] }}
    allTags={[{ id: "dinner", name: "Dinner" }]} />);

  await user.click(screen.getByRole("button", { name: "Additional Info" }));
  await user.type(screen.getByRole("combobox", { name: "Search tags" }), "Lunch");
  await user.click(screen.getByRole("option", { name: "Create “Lunch”" }));
  await user.click(screen.getByRole("button", { name: "Remove Dinner from recipe" }));
  await user.click(screen.getByRole("button", { name: "Remove Lunch from recipe" }));
  await user.click(screen.getByRole("button", { name: "Save changes" }));

  await waitFor(() => expect(update).toHaveBeenCalledWith(expect.objectContaining({
    tagIds: [], newTagNames: [],
  })));
});

it("selects an exact tag name when another tag differs only in case", async () => {
  const user = userEvent.setup();
  render(<RecipeForm mode="create" initial={validInitial} allTags={[
    { id: "upper", name: "Dinner" }, { id: "lower", name: "dinner" },
  ]} />);

  await user.type(screen.getByRole("combobox", { name: "Search tags" }), "dinner");
  expect(screen.queryByRole("option", { name: /Create/ })).toBeNull();
  await user.click(screen.getByRole("option", { name: "dinner" }));
  await user.click(screen.getByRole("button", { name: "Create recipe" }));

  await waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({
    tagIds: ["lower"], newTagNames: [],
  })));
});

it("disables tag chips during a pending save", async () => {
  const user = userEvent.setup();
  create.mockReturnValueOnce(new Promise(() => {}));
  render(<RecipeForm mode="create" initial={validInitial} allTags={[{ id: "dinner", name: "Dinner" }]} />);

  await user.type(screen.getByRole("combobox", { name: "Search tags" }), "Dinner");
  await user.click(screen.getByRole("option", { name: "Dinner" }));
  await user.type(screen.getByRole("combobox", { name: "Search tags" }), "Lunch");
  await user.click(screen.getByRole("option", { name: "Create “Lunch”" }));
  await user.click(screen.getByRole("button", { name: "Create recipe" }));

  await waitFor(() => expect(create).toHaveBeenCalledOnce());
  expect(screen.getByRole("button", { name: "Remove Dinner from recipe" }).hasAttribute("disabled")).toBe(true);
  expect(screen.getByRole("button", { name: "Remove Lunch from recipe" }).hasAttribute("disabled")).toBe(true);
});

it.each<RecipeFormMode>(["create", "edit"])("requires quantity and unit in %s mode, then saves the reviewed strings", async (mode) => {
  const user = userEvent.setup();
  renderForm(mode, {
    ...validInitial,
    ingredients: [{
      displayText: "salt to taste", quantityText: "", unit: "",
      rawText: " Salt to taste ", ingredientId: null,
    }],
  });
  if (mode === "edit") await user.click(screen.getByRole("button", { name: /Ingredients, 1 ingredient/ }));
  const save = screen.getByRole("button", { name: mode === "create" ? "Create recipe" : "Save changes" });
  const quantity = screen.getByLabelText("Quantity");
  const unit = screen.getByRole("combobox", { name: "Unit" });
  expect(quantity).toHaveProperty("value", "");
  expect(quantity).toHaveProperty("required", true);
  expect(quantity.getAttribute("aria-required")).toBe("true");
  expect(unit.getAttribute("aria-required")).toBe("true");
  expect(screen.getByLabelText("Ingredient name")).toHaveProperty("value", "salt to taste");

  await user.click(save);
  expect(screen.getByRole("alert").textContent).toBe('Quantity is required for "salt to taste".');
  await waitFor(() => expect(document.activeElement).toBe(quantity));
  expect(quantity.getAttribute("aria-invalid")).toBe("true");
  expect(quantity.getAttribute("aria-describedby")).toBe(screen.getByRole("alert").id);
  expect(create).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();
  expect(save).toHaveProperty("disabled", false);

  await user.type(quantity, "1");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(quantity.getAttribute("aria-invalid")).toBe("false");
  await user.click(save);
  expect(screen.getByRole("alert").textContent).toBe('Choose a unit for "salt to taste".');
  await waitFor(() => expect(document.activeElement).toBe(unit));
  expect(unit.getAttribute("aria-invalid")).toBe("true");
  expect(unit.getAttribute("aria-describedby")).toBe(screen.getByRole("alert").id);
  expect(create).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();

  await selectUnit(user, "cup");
  expect(screen.queryByRole("alert")).toBeNull();
  await selectUnit(user, "Select unit");
  await user.click(save);
  expect(screen.getByRole("alert").textContent).toBe('Choose a unit for "salt to taste".');
  await selectUnit(user, "tsp");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(unit.getAttribute("aria-invalid")).toBe("false");
  await user.click(save);

  const action = mode === "create" ? create : update;
  expect(action).toHaveBeenCalledOnce();
  expect(action.mock.calls[0][0]).toMatchObject({
    ingredientsStructured: [{
      displayText: "salt to taste", rawText: " Salt to taste ",
      quantity: 1, unit: "TSP", ingredientId: "", sortOrder: 0,
    }],
  });
  if (mode === "edit") expect(action.mock.calls[0][0].id).toBe("recipe-123");
});

it.each(["1/0", "-1", "not a number", "NaN", "Infinity"])("rejects quantity %s instead of submitting null, then allows a fraction", async (invalidQuantity) => {
  const user = userEvent.setup();
  renderForm("edit");
  const quantity = screen.getByLabelText("Quantity");
  await user.clear(quantity);
  await user.type(quantity, invalidQuantity);
  await user.click(screen.getByRole("button", { name: "Save changes" }));

  expect(screen.getByRole("alert").textContent).toBe('Quantity for "flour" must be a valid number or fraction that is 0 or greater.');
  await waitFor(() => expect(document.activeElement).toBe(quantity));
  expect(quantity.getAttribute("aria-invalid")).toBe("true");
  expect(quantity.getAttribute("aria-describedby")).toBe(screen.getByRole("alert").id);
  expect(quantity).toHaveProperty("value", invalidQuantity);
  expect(update).not.toHaveBeenCalled();

  await user.clear(quantity);
  await user.type(quantity, "1/64");
  expect(screen.queryByRole("alert")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  expect(update.mock.calls[0][0].ingredientsStructured).toEqual([{
    displayText: "flour", rawText: " 2 cups flour ", quantity: 1 / 64,
    unit: "CUP", ingredientId: "", sortOrder: 0,
  }]);
  expect(quantity).toHaveProperty("value", "1/64");
});

it.each(["name", "quantity", "unit", "mapping"])("retains an added row containing only a %s for validation and clears its errors on removal", async (field) => {
  const user = userEvent.setup();
  renderForm();
  await user.click(screen.getByRole("button", { name: "Add ingredient" }));
  if (field === "name") {
    await user.type(screen.getAllByLabelText("Ingredient name")[1], "saffron");
  } else if (field === "quantity") {
    await user.type(screen.getAllByLabelText("Quantity")[1], "1/2");
  } else if (field === "unit") {
    await selectUnit(user, "tsp", 1);
  } else {
    await user.type(screen.getAllByRole("combobox", { name: "Catalog ingredient" })[1], "flour");
    await user.click(await screen.findByRole("option", { name: /Flour.*global/i }));
  }
  await user.click(screen.getByRole("button", { name: "Create recipe" }));

  expect(create).not.toHaveBeenCalled();
  const invalidField = field === "quantity"
    ? screen.getAllByRole("combobox", { name: "Unit" })[1]
    : screen.getAllByLabelText("Quantity")[1];
  await waitFor(() => expect(document.activeElement).toBe(invalidField));
  expect(invalidField.getAttribute("aria-invalid")).toBe("true");
  expect(invalidField.getAttribute("aria-describedby")).toBe(screen.getByRole("alert").id);

  await user.click(screen.getByRole("button", { name: "Remove ingredient 2" }));
  expect(screen.queryByRole("alert")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Create recipe" }));
  expect(create.mock.calls[0][0].ingredientsStructured).toHaveLength(1);
});

it("retains a raw-text-only row for validation", async () => {
  const user = userEvent.setup();
  renderForm("create", {
    ...validInitial,
    ingredients: [{ displayText: "", quantityText: "", unit: "", rawText: "salt to taste", ingredientId: null }],
  });
  await user.click(screen.getByRole("button", { name: "Create recipe" }));
  expect(screen.getByRole("alert").textContent).toBe('Quantity is required for "salt to taste".');
  expect(create).not.toHaveBeenCalled();
});

it("requires correction of an existing completely empty row instead of silently dropping it", async () => {
  const user = userEvent.setup();
  renderForm("edit", {
    ...validInitial,
    ingredients: [{ displayText: "", quantityText: "", unit: "", rawText: null, ingredientId: null }],
  });
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  expect(screen.getByRole("alert").textContent).toBe('Quantity is required for "ingredient 1".');
  expect(update).not.toHaveBeenCalled();
  await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("Quantity")));
});

it.each<RecipeFormMode>(["create", "edit"])("keeps recipe line text and measurement requirements when a catalog mapping is selected or cleared in %s mode", async (mode) => {
  const user = userEvent.setup();
  renderForm(mode, {
    ...validInitial,
    ingredients: [{ ...validInitial.ingredients[0], quantityText: "" }],
  });
  if (mode === "edit") await user.click(screen.getByRole("button", { name: /Ingredients, 1 ingredient/ }));
  const mapper = screen.getByRole("combobox", { name: "Catalog ingredient" });
  await user.type(mapper, "flour");
  await user.click(await screen.findByRole("option", { name: /Flour.*global/i }));
  expect(screen.getByLabelText("Ingredient name")).toHaveProperty("value", "flour");
  expect(screen.getByLabelText("Quantity")).toHaveProperty("value", "");
  expect(screen.getByRole("combobox", { name: "Unit" }).getAttribute("aria-required")).toBe("true");
  const save = screen.getByRole("button", { name: mode === "create" ? "Create recipe" : "Save changes" });
  await user.click(save);
  expect(screen.getByRole("alert").textContent).toBe('Quantity is required for "flour".');
  const action = mode === "create" ? create : update;
  expect(action).not.toHaveBeenCalled();

  expect(mapper).toHaveProperty("value", "Flour");
  await user.click(mapper);
  await user.click(screen.getByRole("button", { name: "Clear mapping" }));
  expect(screen.getByLabelText("Ingredient name")).toHaveProperty("value", "flour");
  expect(screen.queryByRole("alert")).toBeNull();
  await user.click(save);
  expect(screen.getByRole("alert").textContent).toBe('Quantity is required for "flour".');
  expect(action).not.toHaveBeenCalled();
  await user.type(screen.getByLabelText("Quantity"), "1/2");
  await user.click(save);
  expect(action.mock.calls[0][0].ingredientsStructured[0]).toMatchObject({
    ingredientId: "", quantity: 0.5, unit: "CUP", rawText: " 2 cups flour ", displayText: "flour",
  });
});

it("maps an existing recipe line inline without changing its text, quantity, or unit", async () => {
  const user = userEvent.setup();
  renderForm("edit", validInitial);

  await user.click(screen.getByRole("button", { name: /Ingredients, 1 ingredient/ }));
  const mapper = screen.getByRole("combobox", { name: "Catalog ingredient" });
  expect(mapper.getAttribute("placeholder")).toBe("Choose an ingredient");
  expect(mapper.getAttribute("aria-expanded")).toBe("false");
  await user.click(mapper);
  expect(document.activeElement).toBe(mapper);
  await user.click(screen.getByText("Search your catalog by ingredient name."));
  expect(document.activeElement).toBe(mapper);
  expect(screen.queryByPlaceholderText("Search catalog ingredients")).toBeNull();
  expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();

  await user.type(mapper, "flour");
  const option = await screen.findByRole("option", { name: /Flour.*global/i });
  expect(screen.queryByText("Search your catalog by ingredient name.")).toBeNull();
  await user.keyboard("{Escape}");
  expect(mapper.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(mapper);
  await user.keyboard("{ArrowDown}");
  await screen.findByRole("option", { name: /Flour.*global/i });
  expect(screen.getAllByRole("option")).toHaveLength(3);
  await user.keyboard("{Enter}");
  expect(mapper).toHaveProperty("value", "flour");
  expect(mapper.getAttribute("aria-expanded")).toBe("true");
  await user.keyboard("{ArrowDown}");
  expect(mapper.getAttribute("aria-activedescendant")).toBe(option.id);
  await user.keyboard("{Enter}");
  expect(mapper).toHaveProperty("value", "Flour");
  expect(mapper.getAttribute("aria-expanded")).toBe("false");
  expect(update).not.toHaveBeenCalled();

  await user.tab({ shift: true });
  await user.tab();
  expect(document.activeElement).toBe(mapper);
  expect(screen.getByText("Search your catalog by ingredient name.")).toBeTruthy();
  const currentMapping = screen.getByText("Current mapping: Flour");
  expect(document.getElementById(mapper.getAttribute("aria-describedby")!)?.contains(currentMapping)).toBe(true);
  await user.tab();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Clear mapping" }));
  await user.tab();
  expect(mapper.getAttribute("aria-expanded")).toBe("false");
  expect(mapper).toHaveProperty("value", "Flour");
  await user.click(screen.getByRole("button", { name: "Save changes" }));

  expect(update.mock.calls[0][0].ingredientsStructured[0]).toMatchObject({
    ingredientId: "ingredient-flour", quantity: 2, unit: "CUP", rawText: " 2 cups flour ", displayText: "flour",
  });
});

it("ignores a late catalog search response after the query changes", async () => {
  const user = userEvent.setup();
  const olderSearch = Promise.withResolvers<{ data: []; error: undefined }>();
  searchForPicker.mockReturnValueOnce(olderSearch.promise);
  renderForm();
  const mapper = screen.getByRole("combobox", { name: "Catalog ingredient" });

  await user.type(mapper, "salt");
  await waitFor(() => expect(searchForPicker).toHaveBeenCalledWith({ query: "salt" }));
  await user.clear(mapper);
  await user.type(mapper, "flour");
  await screen.findByRole("option", { name: /Flour.*global/i });

  await act(async () => olderSearch.resolve({ data: [], error: undefined }));
  expect(screen.getByRole("option", { name: /Flour.*global/i })).toBeTruthy();
  expect(screen.getByRole("option", { name: /Create my own "flour"/i })).toBeTruthy();
  expect(screen.queryByRole("option", { name: /Create my own "salt"/i })).toBeNull();
});

it("ignores only the blank added row and preserves explicit zero, count, and decimal measurements", async () => {
  const user = userEvent.setup();
  const ingredients: RecipeFormInitial["ingredients"] = [
    { ...validInitial.ingredients[0], quantityText: "1.2345", unit: "G" },
    { displayText: "eggs", quantityText: "3", unit: "COUNT", rawText: "3 eggs", ingredientId: null },
    { displayText: "salt to taste", quantityText: "0", unit: "TSP", rawText: "salt to taste", ingredientId: null },
  ];
  renderForm("create", { ...validInitial, ingredients });
  await user.click(screen.getByRole("button", { name: "Add ingredient" }));
  await user.click(screen.getByRole("button", { name: "Create recipe" }));

  expect(create.mock.calls[0][0].ingredientsStructured).toEqual(
    ingredients.map((row, sortOrder) => ({
      displayText: row.displayText, rawText: row.rawText, unit: row.unit,
      quantity: [1.2345, 3, 0][sortOrder], ingredientId: "", sortOrder,
    })),
  );
});

it.each<RecipeFormMode>(["create", "edit"])("guards duplicate %s submissions and allows retry after an action error", async (mode) => {
  const user = userEvent.setup();
  const action = mode === "create" ? create : update;
  let resolveSave: ((result: { error: { message: string } }) => void) | undefined;
  action.mockReturnValueOnce(new Promise((resolve) => { resolveSave = resolve; }));
  renderForm(mode);
  const save = screen.getByRole("button", { name: mode === "create" ? "Create recipe" : "Save changes" });
  await user.click(save);
  expect(action).toHaveBeenCalledOnce();
  expect(save).toHaveProperty("disabled", true);
  const form = save.closest("form");
  if (!form) throw new Error("Recipe form is missing");
  fireEvent.submit(form);
  expect(action).toHaveBeenCalledOnce();

  await act(async () => { resolveSave?.({ error: { message: "Please try again" } }); });
  expect(screen.getByRole("alert").textContent).toBe("Please try again");
  expect(save).toHaveProperty("disabled", false);
  await user.click(save);
  expect(action).toHaveBeenCalledTimes(2);
});

describe("RecipeForm ordering", () => {
  it.each(["create", "edit"] as const)("serializes the new order in %s mode without losing ingredient details", async (mode) => {
    const user = userEvent.setup();
    render(<RecipeForm mode={mode} initial={initial} allTags={[]} />);
    if (mode === "edit") {
      await user.click(screen.getByRole("button", { name: /Ingredients, 2 ingredients/ }));
      await user.click(screen.getByRole("button", { name: /Instructions, 3 steps/ }));
    }
    const eggs = screen.getByRole("textbox", { name: "Ingredient 2 name" });

    await user.click(screen.getByRole("button", { name: "Move ingredient 2 up" }));
    expect(screen.getByRole("textbox", { name: "Ingredient 1 name" })).toBe(eggs);
    expect(screen.getByRole("textbox", { name: "Step 1" })).toHaveProperty("value", " Mix the dough. ");

    await user.click(screen.getByRole("button", { name: "Move step 3 up" }));
    await user.click(screen.getByRole("button", { name: "Move step 2 up" }));
    await user.click(screen.getByRole("button", { name: mode === "create" ? "Create recipe" : "Save changes" }));

    const save = mode === "create" ? create : update;
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.calls[0][0]).toEqual(expect.objectContaining({
      ...(mode === "edit" ? { id: "recipe-123" } : {}),
      title: "Pasta",
      servings: 4,
      tagIds: ["dinner"],
      instructions: ["Cook until tender.", "Mix the dough."],
      ingredientsStructured: [
        { sortOrder: 0, displayText: "Eggs", rawText: "3 large eggs", quantity: 3, unit: "COUNT", ingredientId: "eggs-id" },
        { sortOrder: 1, displayText: "Flour", rawText: "1 1/2 cups flour, sifted", quantity: 1.5, unit: "CUP", ingredientId: "flour-id" },
      ],
    }));
    expect(screen.getByRole("textbox", { name: "Ingredient 1 name" })).toBe(eggs);
    expect(screen.getByRole("button", { name: "Move ingredient 1 down" })).toHaveProperty("disabled", false);
  });

  it("keeps mapper state and new mappings attached to the moved ingredient", async () => {
    const user = userEvent.setup();
    render(<RecipeForm mode="edit" initial={initial} allTags={[]} />);
    await user.click(screen.getByRole("button", { name: /Ingredients, 2 ingredients/ }));
    const eggsRow = screen.getByRole("textbox", { name: "Ingredient 2 name" }).closest("li")!;
    const mapper = within(eggsRow).getByRole("combobox", { name: "Catalog ingredient" });
    expect(mapper).toHaveProperty("value", "Eggs");
    await user.type(mapper, "duck");
    await waitFor(() => expect(searchForPicker).toHaveBeenCalledWith({ query: "duck" }));
    await within(eggsRow).findByRole("option", { name: /Duck eggs/ });

    await user.click(screen.getByRole("button", { name: "Move ingredient 2 up" }));
    const mapperAfterMove = within(eggsRow).getByRole("combobox", { name: "Catalog ingredient" });
    if (mapperAfterMove.getAttribute("aria-expanded") !== "true") {
      await user.click(mapperAfterMove);
    }

    expect(mapperAfterMove).toBe(mapper);
    expect(mapperAfterMove).toHaveProperty("value", "duck");
    await user.click(await within(eggsRow).findByRole("option", { name: /Duck eggs/ }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0][0].ingredientsStructured).toEqual([
      { sortOrder: 0, displayText: "Eggs", rawText: "3 large eggs", quantity: 3, unit: "COUNT", ingredientId: "duck-eggs-id" },
      { sortOrder: 1, displayText: "Flour", rawText: "1 1/2 cups flour, sifted", quantity: 1.5, unit: "CUP", ingredientId: "flour-id" },
    ]);
  });

  it("locks ordering during a save and retains it after a network failure", async () => {
    const user = userEvent.setup();
    let rejectSave: (reason: unknown) => void;
    update.mockReturnValueOnce(new Promise((_, reject) => { rejectSave = reject; }));
    render(<RecipeForm mode="edit" initial={initial} allTags={[]} />);
    await user.click(screen.getByRole("button", { name: /Ingredients, 2 ingredients/ }));
    await user.click(screen.getByRole("button", { name: /Instructions, 3 steps/ }));
    await user.click(screen.getByRole("button", { name: "Move step 3 up" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    for (const name of ["Ingredients", "Instructions"]) {
      const list = screen.getByRole("list", { name });
      for (const button of within(list).getAllByRole("button")) {
        expect(button.matches(":disabled")).toBe(true);
      }
    }
    expect(screen.getByRole("button", { name: "Add step" })).toHaveProperty("disabled", true);
    rejectSave!(new TypeError("Network unavailable"));

    expect((await screen.findByRole("alert")).textContent).toBe("Could not save recipe. Please try again.");
    expect(screen.getByRole("textbox", { name: "Step 2" })).toHaveProperty("value", "Cook until tender.");
    await user.click(screen.getByRole("button", { name: "Move step 2 up" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    expect(update.mock.calls[1][0].instructions).toEqual(["Cook until tender.", "Mix the dough."]);
  });
});

it("stages a new catalog ingredient while preserving the editable recipe line", async () => {
  const user = userEvent.setup();
  searchForPicker.mockResolvedValueOnce({ data: [], error: undefined });
  renderForm("create", {
    ...validInitial,
    ingredients: [{
      ...validInitial.ingredients[0],
      displayText: "wild fennel",
      rawText: "2 cups wild fennel",
    }],
  });
  const row = screen.getByRole("textbox", { name: "Ingredient 1 name" }).closest("li")!;

  const mapper = within(row).getByRole("combobox", { name: "Catalog ingredient" });
  await user.type(mapper, "Wild fennel");
  await user.click(await screen.findByRole("option", { name: /Create my own "Wild fennel"/i }));

  expect(within(row).getByRole("textbox", { name: "Ingredient 1 name" })).toHaveProperty("value", "wild fennel");
  expect(within(row).getByText("New")).toBeTruthy();
  expect(mapper).toHaveProperty("value", "Wild fennel");

  await user.click(screen.getByRole("button", { name: "Create recipe" }));

  expect(create.mock.calls[0][0].ingredientsStructured).toEqual([{
    displayText: "wild fennel",
    rawText: "2 cups wild fennel",
    quantity: 2,
    unit: "CUP",
    ingredientId: "",
    createIngredientName: "Wild fennel",
    createPersonalIngredient: true,
    sortOrder: 0,
  }]);
});

it("offers keyboard creation alongside global matches and reuses the choice when a personal match exists", async () => {
  const user = userEvent.setup();
  const globalMatches = [
    { id: "cocoa", name: "cocoa powder", normalizedName: "cocoa powder", source: "global" },
    { id: "dutch-cocoa", name: "dutch cocoa powder", normalizedName: "dutch cocoa powder", source: "global" },
  ];
  searchForPicker.mockResolvedValueOnce({ data: globalMatches, error: undefined });
  searchForPicker.mockResolvedValueOnce({
    data: [
      { id: "my-cocoa", name: "Cocoa Powder", normalizedName: "cocoa powder", source: "custom" },
      ...globalMatches,
    ],
    error: undefined,
  });
  renderForm();
  const mapper = screen.getByRole("combobox", { name: "Catalog ingredient" });

  await user.type(mapper, "Cocoa Powder");
  const createOption = await screen.findByRole("option", { name: /Create my own "Cocoa Powder"/ });
  expect(screen.getAllByText("Global")).toHaveLength(2);
  await user.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}");
  expect(mapper.getAttribute("aria-activedescendant")).toBe(createOption.id);
  await user.keyboard("{Enter}");
  expect(mapper).toHaveProperty("value", "Cocoa Powder");
  expect(screen.getByText("New")).toBeTruthy();

  await user.click(mapper);
  await user.type(mapper, "COCOA  POWDER");
  const personalMatch = await screen.findByRole("option", { name: /Cocoa Powder.*Yours/ });
  expect(screen.queryByRole("option", { name: /Create my own/ })).toBeNull();
  await user.click(personalMatch);
  expect(screen.queryByText("New")).toBeNull();
});

it("explains how catalog ingredient mapping works", async () => {
  const user = userEvent.setup();
  renderForm();

  expect(screen.getByText("Catalog ingredient")).toBeTruthy();
  await user.hover(screen.getByRole("button", { name: "About catalog ingredients" }));
  const tooltip = await screen.findByRole("tooltip", {}, { timeout: 2_000 });
  expect(tooltip.textContent).toBe(
    "Link this recipe line to a catalog item to combine matching shopping-list items, convert units, and estimate cost.",
  );
});

it.each(["click", "tap"] as const)("toggles catalog ingredient help on %s", async (interaction) => {
  const user = userEvent.setup({ skipHover: true });
  renderForm();
  const help = screen.getByRole("button", { name: "About catalog ingredients" });

  const activateHelp = () => interaction === "tap"
    ? user.pointer({ keys: "[TouchA]", target: help })
    : user.click(help);
  await activateHelp();
  expect(help.getAttribute("aria-describedby")).toBe((await screen.findByRole("tooltip")).id);

  await activateHelp();
  expect(screen.queryByRole("tooltip")).toBeNull();

  await activateHelp();
  expect(await screen.findByRole("tooltip")).toBeTruthy();
  if (interaction === "tap") {
    await user.pointer({ keys: "[TouchA]", target: screen.getByLabelText("Ingredient name") });
  } else {
    await user.keyboard("{Escape}");
  }
  expect(screen.queryByRole("tooltip")).toBeNull();
});

it("preserves imported small quantities when submitting an unrelated title edit", async () => {
  const test = createTestDb();
  sqlite = test.sqlite;
  sqlite.exec(`INSERT INTO user (id, name, email, createdAt, updatedAt)
    VALUES ('cook', 'Cook', 'cook@example.test', 1, 1)`);
  const { recipeId } = await createTextOnlyRecipe(test.db, "cook", {
    recipe: { title: "Small batch", instructions: ["Mix and cook."], tagIds: [] },
    ingredients: ["1/64 tsp salt", "1/32 tsp pepper", "0.01 g saffron", "1.2345 g flour"],
  });
  const rows = await test.db.select().from(recipeIngredient);
  update.mockResolvedValue({ data: undefined, error: undefined });
  const user = userEvent.setup();
  render(<RecipeForm mode="edit" allTags={[]} initial={{
    id: recipeId,
    title: "Small batch",
    sourceUrl: "", imageUrl: "", servings: "", prepTimeMinutes: "",
    cookTimeMinutes: "", totalTimeMinutes: "", notes: "", tagIds: [],
    instructions: ["Mix and cook."],
    ingredients: rows.map((row) => ({
      displayText: row.displayText,
      quantityText: formatQuantityForInput(row.quantity),
      unit: row.unit ?? "",
      rawText: row.rawText,
      ingredientId: row.ingredientId,
    })),
  }} />);
  await user.clear(screen.getByLabelText("Title"));
  await user.type(screen.getByLabelText("Title"), "Small batch, edited");
  await user.click(screen.getByRole("button", { name: "Save changes" }));

  expect(update).toHaveBeenCalledOnce();
  expect(update.mock.calls[0][0]).toMatchObject({
    title: "Small batch, edited",
    ingredientsStructured: rows.map((row, sortOrder) => ({
      quantity: row.quantity, unit: row.unit, displayText: row.displayText,
      rawText: row.rawText, ingredientId: "", sortOrder,
    })),
  });
  expect(rows.map((row) => row.quantity)).toEqual([1 / 64, 1 / 32, 0.01, 1.2345]);
});
