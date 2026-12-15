// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import RecipeList, { type RecipeCardData } from "./RecipeList";

afterEach(cleanup);

const allTags = Array.from({ length: 8 }, (_, i) => ({ id: `tag-${i}`, name: `tag ${i}`, n: 8 - i }));
const recipes: RecipeCardData[] = [
  {
    id: "cake", title: "Chocolate Cake", imageUrl: null,
    sourceUrl: "https://www.example.com/cake", servings: 8,
    prepTimeMinutes: 20, cookTimeMinutes: 40, totalTimeMinutes: 75,
    tags: allTags,
  },
  {
    id: "pasta", title: "Tomato Pasta", imageUrl: "/pasta.jpg",
    sourceUrl: null, servings: null,
    prepTimeMinutes: null, cookTimeMinutes: null, totalTimeMinutes: null,
    tags: [allTags[0]],
  },
];
const initial = { page: 1, search: "", tagId: "", total: 2, firstPageHref: "/recipes" };

describe("RecipeList", () => {
  it("renders GET search and tag controls that reset pagination and can clear both criteria", () => {
    render(<RecipeList {...initial} recipes={[]} allTags={allTags} search="pasta" tagId="tag-1" />);
    const form = screen.getByRole<HTMLFormElement>("search");
    const data = new FormData(form, screen.getByRole("button", { name: "Search" }));
    expect(form.getAttribute("method")).toBe("get");
    expect(form.getAttribute("action")).toBe("/recipes");
    expect(Object.fromEntries(data)).toEqual({ search: "pasta", tag: "tag-1" });
    expect(screen.getByRole("heading", { name: "Nothing here yet." })).toBeDefined();
    expect(screen.getByRole("link", { name: "Clear search and filters" }).getAttribute("href")).toBe("/recipes");
  });

  it("keeps a selected overflow tag visible and renders the other tags in native details", () => {
    render(<RecipeList {...initial} recipes={[recipes[0]]} tagId="tag-7"
      allTags={[...allTags, { id: "unused", name: "unused", n: 0 }]} />);
    expect(screen.queryByRole("button", { name: /Unused/ })).toBeNull();
    const selected = screen.getByRole("button", { name: "Tag 7 1" });
    expect(selected.getAttribute("aria-pressed")).toBe("true");
    expect(selected.closest("details")).toBeNull();
    expect(screen.getByText("+1 more tag").closest("details")).not.toBeNull();
    expect(screen.getByRole("status").textContent).toBe("Showing 1 of 2");
  });

  it("offers a first page link that preserves filters for an out-of-range page", () => {
    render(<RecipeList {...initial} recipes={[]} page={3} search="cake" allTags={[]}
      firstPageHref="/recipes?search=cake" />);
    expect(screen.getByRole("heading", { name: "No recipes on this page" })).toBeDefined();
    expect(screen.getByRole("link", { name: "Back to first page" }).getAttribute("href"))
      .toBe("/recipes?search=cake");
  });

  it("shows source, total time and bounded tags with a separate edit-photo link", () => {
    render(<RecipeList {...initial} recipes={recipes} allTags={[]} />);
    const cake = screen.getByRole("heading", { name: "Chocolate Cake" }).closest("article")!;
    expect(within(cake).getByText("example.com")).toBeDefined();
    expect(within(cake).getByText("1 hr 15 min")).toBeDefined();
    expect(within(cake).getByText("8 servings")).toBeDefined();
    expect(within(cake).getByText("+6")).toBeDefined();
    expect(within(cake).queryByText("Tag 2")).toBeNull();
    const photo = within(cake).getByRole("link", { name: "Add photo to Chocolate Cake" });
    expect(photo.getAttribute("href")).toBe("/recipes/cake/edit");
    expect(photo.parentElement?.closest("a")).toBeNull();
    const pasta = screen.getByRole("heading", { name: "Tomato Pasta" }).closest("article")!;
    expect(within(pasta).getByText("Your recipe")).toBeDefined();
    expect(within(pasta).getByRole("link", { name: "Update photo for Tomato Pasta" }).getAttribute("href"))
      .toBe("/recipes/pasta/edit");
    expect(within(pasta).queryByText(/No timing|servings/)).toBeNull();
  });

  it("offers recipe creation when the collection is empty", () => {
    render(<RecipeList {...initial} recipes={[]} allTags={[]} total={0} />);
    expect(screen.getByRole("heading", { name: "Your recipe box is empty" })).toBeDefined();
    expect(screen.getByRole("link", { name: "New recipe" }).getAttribute("href")).toBe("/recipes/new");
  });
});
