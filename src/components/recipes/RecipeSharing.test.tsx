// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useState } from "react";
import { RecipeSharing } from "./RecipeSharing";

const publicUrl = "https://share.example.test/r/server-link";
const privateState = { isPublic: false, publicUrl: null };
const publicState = { isPublic: true, publicUrl };
const prepareSharingLink = vi.hoisted(() => vi.fn());
vi.mock("astro:actions", () => ({ actions: { recipes: { prepareSharingLink } } }));

beforeEach(() => {
  prepareSharingLink.mockReset().mockResolvedValue({ data: { publicUrl } });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function renderSharing(initialState: { isPublic: boolean; publicUrl: string | null } = privateState, canPublish = true) {
  const user = userEvent.setup();
  function SharingField() {
    const [isPublic, setIsPublic] = useState(initialState.isPublic);
    return <RecipeSharing recipeId="soup" isPublic={isPublic} savedIsPublic={initialState.isPublic} publicUrl={initialState.publicUrl} canPublish={canPublish} pending={false} onToggle={() => setIsPublic(!isPublic)} />;
  }
  render(<SharingField />);
  const toggle = screen.getByRole("switch", { name: "Public recipe" });
  return { toggle, user };
}

it("shows a copyable reserved link when the draft is switched to public", async () => {
  const { toggle, user } = renderSharing();
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  expect(screen.queryByText(/only you can view|notes, tags, and costs stay private/i)).toBeNull();
  await user.tab();
  expect((await screen.findByRole("tooltip")).textContent).toBe("This recipe is only visible to you");
  await user.tab();
  expect(document.activeElement).toBe(toggle);
  await user.keyboard(" ");
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  expect(document.activeElement).toBe(toggle);
  expect((await screen.findByRole<HTMLInputElement>("textbox", { name: "Public link" })).value).toBe(publicUrl);
  expect(prepareSharingLink).toHaveBeenCalledExactlyOnceWith({ id: "soup" });
  expect(screen.queryByText(/anyone with the link/i)).toBeNull();
  expect(screen.queryByText(/future saved edits|cached previews/i)).toBeNull();
  expect(screen.queryByRole("link", { name: /preview/i })).toBeNull();
  await user.tab();
  expect((await screen.findByRole("tooltip")).textContent).toBe("This recipe is public for anyone to see");
});

it("allows drafting and undoing revocation while rollout is paused", async () => {
  const { toggle, user } = renderSharing(publicState, false);
  expect(screen.getByText(/public sharing is paused/i)).toBeTruthy();
  await user.click(toggle);
  expect(screen.getByText("Save changes to make this recipe private.")).toBeTruthy();
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  await user.click(toggle);
  expect(toggle.getAttribute("aria-checked")).toBe("true");
});

it("reports copy only on success and selects the link on clipboard failure", async () => {
  const { user } = renderSharing(publicState);
  const writeText = vi.spyOn(navigator.clipboard, "writeText")
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new DOMException("Denied", "NotAllowedError"));
  const copy = screen.getByRole("button", { name: "Copy link" });
  await user.click(copy);
  expect((await screen.findByRole("tooltip")).textContent).toBe("Link copied");
  expect(writeText).toHaveBeenCalledWith(publicUrl);
  await user.click(copy);
  expect(await screen.findByText(/copy the selected link manually/i)).toBeTruthy();
  expect(screen.queryByRole("tooltip")).toBeNull();
  const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Public link" });
  expect(document.activeElement).toBe(input);
  expect([input.selectionStart, input.selectionEnd]).toEqual([0, publicUrl.length]);
});

it("shares the exact URL, handles cancellation silently, and falls back to copy", async () => {
  const share = vi.fn().mockRejectedValueOnce(new DOMException("Canceled", "AbortError"));
  const canShare = vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(false);
  vi.stubGlobal("navigator", Object.create(navigator, { share: { value: share }, canShare: { value: canShare } }));
  const { user } = renderSharing(publicState);
  const shareButton = screen.getByRole("button", { name: "Share" });
  await user.click(shareButton);
  expect(share).toHaveBeenCalledExactlyOnceWith({ url: publicUrl });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByRole("tooltip")).toBeNull();
  await user.click(shareButton);
  expect((await screen.findByRole("tooltip")).textContent).toBe("Link copied");
  expect(share).toHaveBeenCalledOnce();
});
