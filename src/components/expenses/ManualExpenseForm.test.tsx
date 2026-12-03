// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { actions } from "astro:actions";
import { ManualExpenseForm } from "./ManualExpenseForm";

vi.mock("astro:actions", () => ({ actions: { expenses: { create: vi.fn() } } }));
const save = vi.mocked(actions.expenses.create);
const categories = [{ id: "default-ingredients", name: "Ingredients" }];
const saved = { data: { id: "expense-1" }, error: undefined };

beforeEach(() => save.mockReset());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function fillPurchase() {
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Bread flour" } });
  fireEvent.change(screen.getByLabelText("Merchant"), { target: { value: "Mill" } });
  fireEvent.change(screen.getByLabelText("Purchase date"), { target: { value: "2026-12-01" } });
  fireEvent.change(screen.getByLabelText("Total ($)"), { target: { value: "24.45" } });
}

it("submits the entered total as one confirmed business line via the keyboard", async () => {
  const user = userEvent.setup();
  save.mockResolvedValue(saved);
  render(<ManualExpenseForm categories={categories} />);
  fillPurchase();
  fireEvent.change(screen.getByLabelText(/^Notes/), { target: { value: "December flour" } });
  expect(screen.queryByLabelText(/tax|discount|fees/i)).toBeNull();
  await user.tab();
  expect(document.activeElement).toBe(screen.getByLabelText("Name"));
  await user.keyboard("{Enter}");

  expect(await screen.findByText("Expense saved")).toBeTruthy();
  expect(screen.getByText("$24.45 recorded for Mill.")).toBeTruthy();
  expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    requestId: expect.any(String), merchant: "Mill", purchaseDate: "2026-12-01", currency: "USD",
    source: "manual", status: "confirmed", notes: "December flour",
    sharedAdjustments: { taxMinor: 0, discountMinor: 0, feesMinor: 0 },
    lines: [{ name: "Bread flour", categoryId: null, lineTotalMinor: 2445, isBusiness: true }],
  }));
});

it("initializes from existing values, lets the user override the item name, and ignores repeat taps", async () => {
  vi.setSystemTime(new Date(2026, 11, 3, 23, 30));
  let finish!: (value: typeof saved) => void;
  save.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  render(<ManualExpenseForm categories={categories} initialExpense={{
    itemName: "Flour", merchant: "Mill", purchaseDate: "2026-12-01", categoryId: "default-ingredients",
    totalMinor: 1250,
  }} />);
  expect(screen.getByLabelText("Total ($)")).toHaveProperty("value", "12.5");
  expect(screen.getByLabelText("Purchase date")).toHaveProperty("value", "2026-12-01");
  expect(screen.getByLabelText("Name")).toHaveProperty("value", "Flour");
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Bread flour" } });
  const button = screen.getByRole("button", { name: "Save expense" });
  const form = button.closest("form")!;
  fireEvent.click(button);
  fireEvent.submit(form);
  expect(screen.getByRole("button", { name: "Saving…" })).toHaveProperty("disabled", true);
  expect(save).toHaveBeenCalledOnce();
  expect(save.mock.calls[0]?.[0].lines[0]).toMatchObject({ name: "Bread flour", categoryId: "default-ingredients" });
  finish(saved);
  expect(await screen.findByText("Expense saved")).toBeTruthy();
  vi.setSystemTime(new Date(2026, 11, 4, 0, 30));
  fireEvent.click(screen.getByRole("button", { name: "Add another expense" }));
  expect(screen.getByLabelText("Purchase date")).toHaveProperty("value", "2026-12-04");
  const itemName = screen.getByLabelText("Name");
  expect(itemName).toHaveProperty("value", "");
  await waitFor(() => expect(document.activeElement).toBe(itemName));
});

it("defaults the purchase date to today in local time", () => {
  vi.setSystemTime(new Date(2026, 11, 3, 23, 30));
  render(<ManualExpenseForm categories={categories} />);
  expect(screen.getByLabelText("Purchase date")).toHaveProperty("value", "2026-12-03");
});

it("rejects a blank item name and keeps the purchase details", async () => {
  render(<ManualExpenseForm categories={categories} />);
  fillPurchase();
  const itemName = screen.getByLabelText("Name");
  expect(itemName).toHaveProperty("required", true);
  fireEvent.change(itemName, { target: { value: "   " } });
  fireEvent.click(screen.getByRole("button", { name: "Save expense" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Enter a name.");
  expect(screen.getByLabelText("Total ($)")).toHaveProperty("value", "24.45");
  expect(save).not.toHaveBeenCalled();
});

it("keeps invalid amount and date inputs available for correction", async () => {
  render(<ManualExpenseForm categories={categories} />);
  fillPurchase();
  const amount = screen.getByLabelText("Total ($)");
  const date = screen.getByLabelText("Purchase date");
  const form = screen.getByRole("button", { name: "Save expense" }).closest("form")!;
  fireEvent.change(amount, { target: { value: "25.001" } });
  fireEvent.submit(form);
  expect((await screen.findByRole("alert")).textContent).toMatch(/up to two decimal places/);
  expect(amount).toHaveProperty("value", "25.001");
  fireEvent.change(date, { target: { value: "2026-02-30" } });
  fireEvent.submit(form);
  expect(screen.getByRole("alert").textContent).toBe("Enter a valid purchase date.");
  expect(amount).toHaveProperty("value", "25.001");
  expect(save).not.toHaveBeenCalled();
});

it("retains input and the same create request ID after a failed save", async () => {
  save.mockRejectedValueOnce(new TypeError("offline")).mockResolvedValueOnce(saved);
  render(<ManualExpenseForm categories={categories} />);
  fillPurchase();
  fireEvent.click(screen.getByRole("button", { name: "Save expense" }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/Check your connection/);
  const merchant = screen.getByLabelText("Merchant");
  expect(merchant).toHaveProperty("value", "Mill");
  expect(merchant.matches(":disabled")).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Retry save" }));
  await waitFor(() => expect(screen.getByText("Expense saved")).toBeTruthy());
  expect(save).toHaveBeenCalledTimes(2);
  expect(save.mock.calls[0]?.[0]).toEqual(save.mock.calls[1]?.[0]);
});
