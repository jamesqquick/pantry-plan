// @vitest-environment jsdom

import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AppHeader } from "./AppHeader";

vi.mock("./UserMenu", () => ({ UserMenu: () => null }));

afterEach(cleanup);

it("omits the mobile bottom navigation while keeping the menu trigger", () => {
  render(<AppHeader userEmail="cook@example.test" pathname="/recipes" />);

  expect(screen.queryByRole("navigation", { name: "Primary" })).toBeNull();
  expect(screen.getByRole("button", { name: "Open menu" })).toBeTruthy();
});

it("preserves focus on an anchored page when the header mounts", () => {
  render(<>
    <h2 tabIndex={-1} ref={(heading) => { heading?.focus(); }}>Ingredients</h2>
    <AppHeader userEmail="cook@example.test" pathname="/recipes/recipe/edit" />
  </>);

  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Ingredients" }));
});

it("returns focus to the menu trigger after closing the mobile menu", async () => {
  const user = userEvent.setup();
  render(<AppHeader userEmail="cook@example.test" pathname="/recipes" />);
  const trigger = screen.getByRole("button", { name: "Open menu" });

  await user.click(trigger);
  const menu = screen.getByRole("dialog", { name: "Main menu" });
  await waitFor(() => expect(menu.getAttribute("data-state")).toBe("open"));
  await user.click(screen.getByRole("button", { name: "Close menu" }));
  // jsdom lacks AnimationEvent, so React uses the prefixed event.
  fireEvent(menu, new Event("webkitAnimationEnd", { bubbles: true }));

  expect(screen.queryByRole("dialog", { name: "Main menu" })).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it("marks Expenses active in desktop and mobile navigation on nested expense pages", async () => {
  const user = userEvent.setup();
  render(<AppHeader userEmail="cook@example.test" pathname="/expenses/new" />);
  const desktop = screen.getByRole("navigation", { name: "Main" });
  expect(within(desktop).getByRole("link", { name: "Expenses" })).toMatchObject({ pathname: "/expenses" });
  expect(within(desktop).getByRole("link", { name: "Expenses" }).getAttribute("aria-current")).toBe("page");
  await user.click(screen.getByRole("button", { name: "Open menu" }));
  const mobile = screen.getByRole("dialog", { name: "Main menu" });
  expect(within(mobile).getByRole("link", { name: "Expenses" }).getAttribute("aria-current")).toBe("page");
});

it("announces when the expense list is loading", async () => {
  render(<AppHeader userEmail="cook@example.test" pathname="/orders" />);
  let finish!: () => void;
  const result = new Promise<void>((resolve) => { finish = resolve; });
  const transition = Object.assign(new Event("astro:before-preparation"), {
    to: new URL("/expenses", window.location.href),
    loader: () => result,
  });
  document.dispatchEvent(transition);
  let load!: Promise<void>;
  act(() => { load = transition.loader(); });
  expect(screen.getByRole("status").textContent).toBe("Loading expenses…");
  await act(async () => {
    finish();
    await load;
  });
  expect(screen.getByRole("status").textContent).toBe("");
});
