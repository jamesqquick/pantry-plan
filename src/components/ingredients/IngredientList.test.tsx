// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import IngredientList, { type IngredientListProps } from "./IngredientList";

const initial: IngredientListProps = {
  ingredients: [{ id: "salt", name: "Salt", userId: null, category: "Pantry" }],
  search: "",
  category: "Pantry",
  source: "global",
  categories: ["Pantry"],
  totalCount: 51,
  page: 2,
  limit: 50,
  totalPages: 2,
};

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  history.replaceState(null, "", "/");
});

it("updates results after the debounce without replacing or blurring the search input", async () => {
  vi.useFakeTimers();
  history.replaceState({ index: 2 }, "", "/ingredients?category=Pantry&source=global&limit=50&page=2");
  const results = {
    ...initial,
    search: "fl",
    page: 1,
    ingredients: [{ id: "flour", name: "Flour", userId: null, category: "Pantry" }],
  };
  const fetchResults = vi.fn().mockResolvedValue(Response.json(results));
  vi.stubGlobal("fetch", fetchResults);
  render(<IngredientList {...initial} />);
  const input = screen.getByRole<HTMLInputElement>("searchbox", { name: "Search ingredients" });
  input.focus();
  fireEvent.change(input, { target: { value: "fl" } });
  input.setSelectionRange(1, 1);
  await act(() => vi.advanceTimersByTimeAsync(299));
  expect(fetchResults).not.toHaveBeenCalled();
  await act(() => vi.advanceTimersByTimeAsync(1));

  const url = "/ingredients?search=fl&category=Pantry&source=global&limit=50";
  expect(fetchResults).toHaveBeenCalledWith(url, expect.anything());
  expect(screen.getByText("Flour")).toBeTruthy();
  expect(location.pathname + location.search).toBe(url);
  expect(history.state.index).toBe(2);
  expect(screen.getByRole("link", { name: "Next" }).getAttribute("href")).toBe(`${url}&page=2`);
  expect(screen.getByRole("searchbox")).toBe(input);
  expect(document.activeElement).toBe(input);
  expect(input.selectionStart).toBe(1);
  fireEvent.change(input, { target: { value: "flou" } });
  expect(input.value).toBe("flou");
});

it.each(["astro:before-preparation", "popstate"])("ignores an in-flight response on %s", async (eventName) => {
  vi.useFakeTimers();
  history.replaceState({ index: 2 }, "", "/ingredients");
  let resolveSearch!: (response: Response) => void;
  const fetchResults = vi.fn<typeof fetch>().mockReturnValue(new Promise<Response>((resolve) => {
    resolveSearch = resolve;
  }));
  vi.stubGlobal("fetch", fetchResults);
  render(<IngredientList {...initial} />);
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "fl" } });
  await act(() => vi.advanceTimersByTimeAsync(300));

  if (eventName === "popstate") {
    history.replaceState({ index: 1 }, "", "/recipes");
    window.dispatchEvent(new PopStateEvent("popstate"));
  } else {
    document.dispatchEvent(new Event(eventName));
  }
  expect(fetchResults.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  await act(async () => resolveSearch(Response.json({ ...initial, search: "fl", ingredients: [] })));

  expect(location.pathname + location.search).toBe(eventName === "popstate" ? "/recipes" : "/ingredients");
  expect(screen.getByText("Salt")).toBeTruthy();
});

it("ignores a stale response after the user clears the search", async () => {
  vi.useFakeTimers();
  history.replaceState(null, "", "/ingredients");
  let resolveSearch!: (response: Response) => void;
  vi.stubGlobal("fetch", vi.fn().mockReturnValue(new Promise<Response>((resolve) => {
    resolveSearch = resolve;
  })));
  render(<IngredientList {...initial} />);
  const input = screen.getByRole<HTMLInputElement>("searchbox");
  fireEvent.change(input, { target: { value: "fl" } });
  await act(() => vi.advanceTimersByTimeAsync(300));
  fireEvent.change(input, { target: { value: "" } });
  await act(async () => resolveSearch(Response.json({ ...initial, search: "fl", ingredients: [] })));

  expect(input.value).toBe("");
  expect(screen.getByText("Salt")).toBeTruthy();
  expect(location.search).toBe("");
});

it("does not steal focus when the user moves to a filter before results arrive", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
    ...initial,
    search: "no matches",
    ingredients: [],
    totalCount: 0,
    page: 1,
    totalPages: 1,
  })));
  render(<IngredientList {...initial} />);
  const input = screen.getByRole("searchbox");
  input.focus();
  fireEvent.change(input, { target: { value: "no matches" } });
  const category = screen.getByRole("combobox", { name: "Category" });
  category.focus();
  await act(() => vi.advanceTimersByTimeAsync(300));

  expect(screen.getByRole("status").textContent).toBe("No ingredients match your filters.");
  expect(document.activeElement).toBe(category);
});
