// @vitest-environment jsdom

import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import IngredientList from "./IngredientList.astro";

const results = {
  ingredients: [{ id: "salt", name: "Salt", userId: null, category: "Pantry" }],
  search: "salt",
  category: "Pantry",
  source: "global",
  categories: ["Pantry"],
  totalCount: 120,
  page: 2,
  limit: 50,
  totalPages: 3,
};

async function renderList(props: Partial<typeof results> = {}) {
  const astro = await AstroContainer.create();
  astro.addServerRenderer({
    name: "@astrojs/react",
    renderer: {
      check: async () => true,
      renderToStaticMarkup: async (component, props) => ({
        html: renderToStaticMarkup(createElement(component as ComponentType, props)),
      }),
    },
  });
  const html = await astro.renderToString(IngredientList, { props: { ...results, ...props } });
  return new DOMParser().parseFromString(html, "text/html");
}

it("renders the results, filter controls, reset, and paging without hydration", async () => {
  const rendered = await renderList();
  expect(rendered.querySelector("astro-island")).toBeNull();
  expect(rendered.querySelector('ul[aria-label="Ingredients"] a[href="/ingredients/salt"]')?.textContent).toContain("Salt");
  expect(rendered.querySelector('[role="status"]')?.textContent?.trim()).toBe("120 ingredients found");
  expect(rendered.querySelector('a[href="/ingredients?limit=50"]')?.textContent?.trim()).toBe("Clear search and filters");

  const form = rendered.querySelector("form")!;
  expect(form.getAttribute("action")).toBe("/ingredients");
  expect(form.method).toBe("get");
  expect(Array.from(form.querySelectorAll('button[type="submit"]'), (button) => button.textContent?.trim())).toEqual(["Apply filters"]);
  expect(Object.fromEntries(new FormData(form))).toEqual({
    search: "salt", category: "Pantry", source: "global", limit: "50",
  });

  expect(rendered.querySelector('a[rel="prev"]')?.getAttribute("href")).toBe("/ingredients?search=salt&category=Pantry&source=global&limit=50");
  expect(rendered.querySelector('a[rel="next"]')?.getAttribute("href")).toBe("/ingredients?search=salt&category=Pantry&source=global&limit=50&page=3");
});

it("reports zero matches and offers a link back from an out-of-range page", async () => {
  const rendered = await renderList({ ingredients: [], totalCount: 0, totalPages: 1 });
  expect(rendered.querySelector('[role="status"]')?.textContent?.trim()).toBe("0 ingredients found");
  const firstPage = Array.from(rendered.querySelectorAll("a")).find((link) => link.textContent?.trim() === "Go to the first page");
  expect(firstPage?.getAttribute("href")).toBe("/ingredients?search=salt&category=Pantry&source=global&limit=50");
});
