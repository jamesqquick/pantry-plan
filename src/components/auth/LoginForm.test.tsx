// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { signIn } from "@/lib/auth-client";
import { LoginForm } from "./LoginForm";
import { RegisterForm } from "./RegisterForm";

vi.mock("@/lib/auth-client", () => ({ signIn: { email: vi.fn(), social: vi.fn() } }));
afterEach(cleanup);

describe("LoginForm dependency failures", () => {
  it("shows the server's availability message and settles the pending state", async () => {
    const message = "Quick Pantry is temporarily unavailable. Please try again shortly.";
    vi.mocked(signIn.email).mockResolvedValue({ data: null, error: { code: "SERVICE_UNAVAILABLE", message, status: 503, statusText: "Service Unavailable" } });
    const user = userEvent.setup();
    render(<LoginForm />);

    await user.type(screen.getByLabelText("Email"), "cook@example.test");
    await user.type(screen.getByLabelText("Password"), "test-password");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert")).toHaveProperty("textContent", message);
    expect(screen.getByRole("button", { name: "Sign in" })).toHaveProperty("disabled", false);
    expect(signIn.email).toHaveBeenCalledOnce();
  });
});

describe("public recipe return", () => {
  const next = `/r/${"a".repeat(24)}/save?saveIntent=12345678-1234-1234-1234-123456789abc`;
  const query = new URLSearchParams({ next });

  it.each([
    [LoginForm, "Create one", "/register", "Continue with Google"],
    [RegisterForm, "Sign in", "/login", "Sign up with Google"],
  ] as const)("carries the recipe through the auth cross-link and Google callbacks", async (Form, link, target, google) => {
    const user = userEvent.setup();
    render(<Form next={next} />);
    expect(screen.getByRole("link", { name: link }).getAttribute("href")).toBe(`${target}?${query}`);

    await user.click(screen.getByRole("button", { name: google }));
    expect(signIn.social).toHaveBeenLastCalledWith({
      provider: "google",
      callbackURL: `${window.location.origin}${next}`,
      errorCallbackURL: `${window.location.origin}/login?${query}`,
    });
  });
});
