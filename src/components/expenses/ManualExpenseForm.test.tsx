// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { actions } from "astro:actions";
import { softNavigate } from "@/lib/navigate";
import { ManualExpenseForm } from "./ManualExpenseForm";
import { DeleteExpenseButton } from "./DeleteExpenseButton";

vi.mock("astro:actions", () => ({ actions: { expenses: { create: vi.fn(), edit: vi.fn(), delete: vi.fn() } } }));
vi.mock("@/lib/navigate", () => ({ softNavigate: vi.fn() }));
const save = vi.mocked(actions.expenses.create);
const categories = [{ id: "default-ingredients", name: "Ingredients", badge: "Default" as const }];
const saved = { data: { id: "expense-1" }, error: undefined };

beforeEach(() => vi.resetAllMocks());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function fillPurchase() {
  fireEvent.change(screen.getByLabelText("Merchant"), { target: { value: "Mill" } });
  fireEvent.change(screen.getByLabelText("Purchase date"), { target: { value: "2026-12-01" } });
  fireEvent.change(screen.getByLabelText("Purchase total ($)"), { target: { value: "2445" } });
}

it("finds existing categories and stages a new category until the expense is saved", async () => {
  const user = userEvent.setup();
  save.mockResolvedValue(saved);
  render(<ManualExpenseForm categories={categories} />);
  fillPurchase();
  const picker = screen.getByRole("combobox", { name: "Category" });
  await user.type(picker, "ingredients");
  const existing = await screen.findByRole("option", { name: /Ingredients.*Default/ });
  expect(screen.queryByRole("option", { name: /^Create/ })).toBeNull();
  await user.click(existing);
  expect(picker).toHaveProperty("value", "Ingredients");

  await user.type(picker, "Market fees");
  await screen.findByRole("option", { name: "Create “Market fees”" });
  await user.click(screen.getByRole("button", { name: "Save expense" }));
  expect(screen.getByRole("alert").textContent).toContain("Choose a category");
  expect(picker).toHaveProperty("value", "Market fees");
  expect(save).not.toHaveBeenCalled();
  await user.click(picker);
  await screen.findByRole("option", { name: "Create “Market fees”" });
  await user.keyboard("{ArrowDown}{Enter}");
  expect(picker).toHaveProperty("value", "Market fees");
  expect(screen.getByText("New")).toBeTruthy();
  expect(save).not.toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "Save expense" }));
  expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    newCategoryName: "Market fees",
    categoryId: null,
  }));
});

it("reserves archived names and only lets the expense keep its original archived category", async () => {
  const user = userEvent.setup();
  save.mockResolvedValue(saved);
  render(<ManualExpenseForm categories={[
    ...categories,
    { id: "old", name: "Old market fees", badge: "Archived" },
    { id: "other-old", name: "Old permits", badge: "Archived" },
  ]} initialExpense={{ categoryId: "old" }} />);
  fillPurchase();
  const picker = screen.getByRole("combobox", { name: "Category" });
  await user.type(picker, "Old permits");
  expect(await screen.findByText(/This category is archived/)).toBeTruthy();
  expect(screen.queryByRole("option")).toBeNull();

  await user.keyboard("{Escape}");
  expect(picker).toHaveProperty("value", "Old market fees");
  await user.click(picker);
  await user.type(picker, "Old market fees");
  await user.click(await screen.findByRole("option", { name: /Old market fees.*Archived/ }));
  await user.click(screen.getByRole("button", { name: "Save expense" }));
  expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    categoryId: "old",
  }));
});

it("submits one confirmed expense total without line-item details", async () => {
  save.mockResolvedValue(saved);
  render(<ManualExpenseForm categories={categories} />);
  fillPurchase();
  fireEvent.change(screen.getByLabelText(/^Notes/), { target: { value: "December flour" } });
  expect(screen.queryByLabelText(/item|tax|discount|fees/i)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Save expense" }));

  await waitFor(() => expect(softNavigate).toHaveBeenCalledWith("/expenses/expense-1"));
  expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    requestId: expect.any(String), merchant: "Mill", purchaseDate: "2026-12-01", currency: "USD",
    status: "confirmed", notes: "December flour", categoryId: null, totalMinor: 2445,
  }));
});

it("initializes existing purchase values and ignores repeat submissions", async () => {
  vi.setSystemTime(new Date(2026, 11, 3, 23, 30));
  let finish!: (value: typeof saved) => void;
  save.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  render(<ManualExpenseForm categories={categories} initialExpense={{
    merchant: "Mill", purchaseDate: "2026-12-01", categoryId: "default-ingredients",
    totalMinor: 1250,
  }} />);
  expect(screen.getByLabelText("Purchase total ($)")).toHaveProperty("value", "12.50");
  expect(screen.getByLabelText("Purchase date")).toHaveProperty("value", "2026-12-01");
  const button = screen.getByRole("button", { name: "Save expense" });
  const form = button.closest("form")!;
  fireEvent.click(button);
  fireEvent.submit(form);
  expect(screen.getByRole("button", { name: "Saving…" })).toHaveProperty("disabled", true);
  expect(save).toHaveBeenCalledOnce();
  expect(save.mock.calls[0]?.[0]).toMatchObject({ totalMinor: 1250, categoryId: "default-ingredients" });
  finish(saved);
  await waitFor(() => expect(softNavigate).toHaveBeenCalledOnce());
});

it("defaults the purchase date to today in local time", () => {
  vi.setSystemTime(new Date(2026, 11, 3, 23, 30));
  render(<ManualExpenseForm categories={categories} />);
  expect(screen.getByLabelText("Purchase date")).toHaveProperty("value", "2026-12-03");
});

it("requires merchant details and keeps the entered total", async () => {
  render(<ManualExpenseForm categories={categories} />);
  fillPurchase();
  const merchant = screen.getByLabelText("Merchant");
  fireEvent.change(merchant, { target: { value: "   " } });
  fireEvent.click(screen.getByRole("button", { name: "Save expense" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Enter the merchant name.");
  expect(screen.getByLabelText("Purchase total ($)")).toHaveProperty("value", "24.45");
  expect(save).not.toHaveBeenCalled();
});

it("fills cents first, rejects non-digit input and unsafe totals, and supports correction", async () => {
  const user = userEvent.setup();
  render(<ManualExpenseForm categories={categories} />);
  const amount = screen.getByLabelText("Purchase total ($)");
  expect(amount).toHaveProperty("value", "00.00");
  expect(amount).toHaveProperty("inputMode", "numeric");
  await user.click(amount);
  for (const [digit, display] of [["1", "00.01"], ["2", "00.12"], ["3", "01.23"], ["4", "12.34"]]) {
    await user.keyboard(digit);
    expect(amount).toHaveProperty("value", display);
  }
  await user.keyboard("a,-.");
  expect(amount).toHaveProperty("value", "12.34");
  await user.paste("98.76");
  expect(amount).toHaveProperty("value", "12.34");
  await user.keyboard("{Backspace}");
  expect(amount).toHaveProperty("value", "01.23");
  (amount as HTMLInputElement).select();
  await user.paste("9007199254740992");
  expect(amount).toHaveProperty("value", "01.23");
  (amount as HTMLInputElement).select();
  await user.paste("9876");
  expect(amount).toHaveProperty("value", "98.76");
});

it("keeps the caret on the edited digit when correcting dollars or cents", async () => {
  const user = userEvent.setup();
  render(<ManualExpenseForm categories={categories} />);
  const amount = screen.getByLabelText<HTMLInputElement>("Purchase total ($)");
  await user.type(amount, "1234");
  expect(amount.selectionStart).toBe(5);

  amount.setSelectionRange(2, 2);
  fireEvent.click(amount);
  await user.keyboard("{Backspace}");
  expect(amount.value).toBe("01.34");
  expect(amount.selectionStart).toBe(2);
  await user.keyboard("5");
  expect(amount.value).toBe("15.34");

  await user.keyboard("{ArrowRight}{ArrowRight}{Backspace}6");
  expect(amount.value).toBe("15.64");
  expect(amount.selectionStart).toBe(4);
});

it("requires an entered total and preserves it if the purchase date is invalid", async () => {
  render(<ManualExpenseForm categories={categories} />);
  fillPurchase();
  const amount = screen.getByLabelText("Purchase total ($)");
  const date = screen.getByLabelText("Purchase date");
  const form = screen.getByRole("button", { name: "Save expense" }).closest("form")!;
  fireEvent.change(amount, { target: { value: "" } });
  fireEvent.submit(form);
  expect((await screen.findByRole("alert")).textContent).toBe("Enter a total.");
  expect(amount).toHaveProperty("value", "00.00");
  fireEvent.change(amount, { target: { value: "2500" } });
  fireEvent.change(date, { target: { value: "2026-02-30" } });
  fireEvent.submit(form);
  expect(screen.getByRole("alert").textContent).toBe("Enter a valid purchase date.");
  expect(amount).toHaveProperty("value", "25.00");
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
  await waitFor(() => expect(softNavigate).toHaveBeenCalledOnce());
  expect(save).toHaveBeenCalledTimes(2);
  expect(save.mock.calls[0]?.[0]).toEqual(save.mock.calls[1]?.[0]);
});

it("preserves edited purchase values on failure and opens the same expense after saving changes", async () => {
  const edit = vi.mocked(actions.expenses.edit);
  edit.mockRejectedValueOnce(new TypeError("offline")).mockResolvedValueOnce({
    data: { id: "expense-1", revision: "new-revision" }, error: undefined,
  });
  render(<ManualExpenseForm categories={categories}
    initialExpense={{ merchant: "Mill", totalMinor: 1250, purchaseDate: "2026-12-01" }}
    editing={{ id: "expense-1", revision: "old-revision", status: "confirmed" }}
  />);
  fireEvent.click(screen.getByRole("button", { name: "Save expense" }));
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(softNavigate).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Save expense" }));
  await waitFor(() => expect(softNavigate).toHaveBeenCalledWith("/expenses/expense-1"));
  expect(edit).toHaveBeenLastCalledWith(expect.objectContaining({
    id: "expense-1", revision: "old-revision",
    totalMinor: 1250, merchant: "Mill",
  }));
  expect(save).not.toHaveBeenCalled();
});

it("saves incomplete draft edits without confirming the draft", async () => {
  const edit = vi.mocked(actions.expenses.edit);
  edit.mockResolvedValue({
    data: { id: "draft-1", revision: "new-revision" }, error: undefined,
  });
  render(<ManualExpenseForm categories={categories}
    initialExpense={{ merchant: null, purchaseDate: null, totalMinor: null, currency: "USD" }}
    editing={{ id: "draft-1", revision: "old-revision", status: "draft" }}
  />);

  const merchant = screen.getByLabelText("Merchant");
  const purchaseDate = screen.getByLabelText("Purchase date");
  const total = screen.getByLabelText("Purchase total ($)");
  expect(merchant).not.toHaveProperty("required", true);
  expect(purchaseDate).not.toHaveProperty("required", true);
  expect(total).not.toHaveProperty("required", true);
  expect(purchaseDate).toHaveProperty("value", "");

  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

  await waitFor(() => expect(softNavigate).toHaveBeenCalledWith("/expenses/draft-1"));
  expect(edit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    id: "draft-1",
    revision: "old-revision",
    merchant: null,
    purchaseDate: null,
    totalMinor: null,
  }));
  expect(save).not.toHaveBeenCalled();
});

it("cancels deletion by keyboard and returns to the list only after a successful retry", async () => {
  const user = userEvent.setup();
  const remove = vi.mocked(actions.expenses.delete);
  remove.mockRejectedValueOnce(new TypeError("offline")).mockResolvedValueOnce(saved);
  render(<DeleteExpenseButton id="expense-1" revision="revision-1" />);
  const trigger = screen.getByRole("button", { name: "Delete expense" });
  await user.click(trigger);
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(remove).not.toHaveBeenCalled();
  await user.click(trigger);
  const dialog = within(screen.getByRole("dialog"));
  dialog.getByRole("button", { name: "Delete expense" }).focus();
  await user.keyboard("{Enter}");
  expect(await dialog.findByRole("alert")).toBeTruthy();
  expect(softNavigate).not.toHaveBeenCalled();
  await user.click(dialog.getByRole("button", { name: "Delete expense" }));
  expect(remove).toHaveBeenLastCalledWith({ id: "expense-1", revision: "revision-1" });
  expect(softNavigate).toHaveBeenCalledWith("/expenses");
});
