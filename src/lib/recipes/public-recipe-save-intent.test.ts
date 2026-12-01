// @vitest-environment jsdom

import { afterEach, expect, it, vi } from "vitest";
import { consumePublicRecipeSaveIntent, createPublicRecipeSaveReturnPath, publicRecipeSaveReturnPath } from "./public-recipe-save-intent";

const slug = "a".repeat(24);

afterEach(() => {
  sessionStorage.clear();
  vi.restoreAllMocks();
});

it("only accepts a matching handoff and consumes it once", () => {
  const path = createPublicRecipeSaveReturnPath(slug);
  expect(publicRecipeSaveReturnPath(path)).toBe(path);
  expect(publicRecipeSaveReturnPath(`//example.test${path}`)).toBeUndefined();
  expect(consumePublicRecipeSaveIntent(path.replace(slug, "b".repeat(24)))).toBe(false);
  expect(consumePublicRecipeSaveIntent(path.replace("/save?", "?"))).toBe(false);
  expect(consumePublicRecipeSaveIntent(path)).toBe(true);
  expect(consumePublicRecipeSaveIntent(path)).toBe(false);
});

it("rejects an expired intent", () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(1);
  const path = createPublicRecipeSaveReturnPath(slug);
  clock.mockReturnValue(31 * 60 * 1000);
  expect(consumePublicRecipeSaveIntent(path)).toBe(false);
});
