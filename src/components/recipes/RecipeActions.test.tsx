// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import RecipeActions from "./RecipeActions";

const { duplicate, deleteRecipe } = vi.hoisted(() => ({
  duplicate: vi.fn(),
  deleteRecipe: vi.fn(),
}));

vi.mock("astro:actions", () => ({
  actions: {
    recipes: {
      delete: deleteRecipe,
      duplicate,
    },
  },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("RecipeActions", () => {
  it("links to the editor from both layouts and keeps unrelated actions out of the menu", async () => {
    const user = userEvent.setup();
    render(<RecipeActions recipeId="recipe-123" />);

    expect(screen.getByRole("link", { name: "Edit" }).getAttribute("href"))
      .toBe("/recipes/recipe-123/edit");

    await user.click(screen.getByRole("button", { name: "More recipe actions" }));
    expect(screen.getByRole("menuitem", { name: "Edit" }).getAttribute("href"))
      .toBe("/recipes/recipe-123/edit");
    expect(screen.queryByRole("menuitem", { name: /add to meal plan|map ingredients|edit mappings/i })).toBeNull();
  });

  it("duplicates the selected recipe and displays an action error", async () => {
    duplicate.mockResolvedValue({ data: undefined, error: { message: "Could not duplicate recipe" } });
    const user = userEvent.setup();
    render(<RecipeActions recipeId="recipe-123" />);

    await user.click(screen.getByRole("button", { name: "More recipe actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Duplicate" }));

    expect(duplicate).toHaveBeenCalledOnce();
    expect(duplicate.mock.calls[0][0].get("recipeId")).toBe("recipe-123");
    expect((await screen.findByRole("alert")).textContent).toBe("Could not duplicate recipe");
  });

  it("requires confirmation before deleting from the desktop action", async () => {
    deleteRecipe.mockResolvedValue({ error: { message: "Could not delete recipe" } });
    const user = userEvent.setup();
    render(<RecipeActions recipeId="recipe-123" />);

    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.getByRole("dialog", { name: "Delete recipe?" })).toBeTruthy();
    expect(deleteRecipe).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Yes, delete" }));
    expect(deleteRecipe).toHaveBeenCalledOnce();
    expect(deleteRecipe.mock.calls[0][0].get("id")).toBe("recipe-123");
  });
});
