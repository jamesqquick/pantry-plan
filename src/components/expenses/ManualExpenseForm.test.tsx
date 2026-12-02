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
afterEach(cleanup);

function fillPurchase() {
  fireEvent.change(screen.getByLabelText("Merchant"), { target: { value: "Mill" } });
  fireEvent.change(screen.getByLabelText("Purchase date"), { target: { value: "2026-12-01" } });
  fireEvent.change(screen.getByLabelText("Amount before adjustments ($)"), { target: { value: "25" } });
}

it("previews the full total and submits one confirmed business line via the keyboard", async () => {
  const user = userEvent.setup();
  save.mockResolvedValue(saved);
  render(<ManualExpenseForm categories={categories} />);
  fillPurchase();
  fireEvent.change(screen.getByLabelText("Tax ($)"), { target: { value: "1.50" } });
  fireEvent.change(screen.getByLabelText("Discount ($)"), { target: { value: "2.25" } });
  fireEvent.change(screen.getByLabelText("Fees ($)"), { target: { value: ".20" } });
  fireEvent.change(screen.getByLabelText(/^Notes/), { target: { value: "December flour" } });
  expect(screen.getByText("$24.45")).toBeTruthy();
  screen.getByLabelText("Merchant").focus();
  await user.keyboard("{Enter}");

  expect(await screen.findByText("Expense saved")).toBeTruthy();
  expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    requestId: expect.any(String), merchant: "Mill", purchaseDate: "2026-12-01", currency: "USD",
    source: "manual", status: "confirmed", notes: "December flour",
    lines: [{
      name: "Purchase from Mill", categoryId: null, lineTotalMinor: 2500, isBusiness: true,
      adjustments: { taxMinor: 150, discountMinor: 225, feesMinor: 20 },
    }],
  }));
});

it("initializes from existing values, lets the user override the item name, and ignores repeat taps", async () => {
  let finish!: (value: typeof saved) => void;
  save.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  render(<ManualExpenseForm categories={categories} initialExpense={{
    merchant: "Mill", purchaseDate: "2026-12-01", categoryId: "default-ingredients",
    lineTotalMinor: 1250, taxMinor: 100,
  }} />);
  expect(screen.getByText("$13.50")).toBeTruthy();
  expect(screen.getByText("If left blank, the item will be named “Ingredients”.")).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/^Item name/), { target: { value: "Bread flour" } });
  const button = screen.getByRole("button", { name: "Save expense" });
  const form = button.closest("form")!;
  fireEvent.click(button);
  fireEvent.submit(form);
  expect(screen.getByRole("button", { name: "Saving…" })).toHaveProperty("disabled", true);
  expect(save).toHaveBeenCalledOnce();
  expect(save.mock.calls[0]?.[0].lines[0]).toMatchObject({ name: "Bread flour", categoryId: "default-ingredients" });
  finish(saved);
  expect(await screen.findByText("Expense saved")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Add another expense" }));
  expect(screen.getByLabelText("Merchant")).toHaveProperty("value", "");
});

it("keeps invalid amount and date inputs available for correction", async () => {
  render(<ManualExpenseForm categories={categories} />);
  fillPurchase();
  const amount = screen.getByLabelText("Amount before adjustments ($)");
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
