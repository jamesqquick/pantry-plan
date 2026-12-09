// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { actions } from "astro:actions";
import OrderForm from "./OrderForm";
import type { RecipeOption } from "./OrderItemsEditor";
import { materialToUsage, type MaterialOption } from "@/features/materials/materials";

vi.mock("astro:actions", () => ({
  actions: {
    orders: {
      create: vi.fn(),
      update: vi.fn(),
    },
    materials: { create: vi.fn(), update: vi.fn() },
    customers: { search: vi.fn(), create: vi.fn(), get: vi.fn(), update: vi.fn() },
  },
}));

const onionRecipeOptions: RecipeOption[] = ([
  { id: "counted", title: "Counted onions", basisUnit: "COUNT" },
  { id: "weighed", title: "Weighed onions", basisUnit: "G" },
  { id: "volume", title: "Volume onions", basisUnit: "CUP" },
] as const).map(({ basisUnit, ...recipe }) => ({
  ...recipe,
  availability: {
    status: "checked", notices: [],
    quantityGroups: [{ ingredientId: "onion", basisUnit, gramsPerCup: null, gramsPerEach: null, cupsPerEach: null }],
  },
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
});

const editProps = {
  mode: "edit" as const,
  orderId: "order-123",
  recipeOptions: [{
    id: "recipe-123", title: "Chocolate chip cookies", availability: { status: "checked", notices: [] },
  }] satisfies RecipeOption[],
  initialName: "Order",
  initialNotes: "",
  initialTotalCostCents: 2000,
  initialDueDate: "2026-11-04",
  initialDueTime: "09:00",
  initialFulfillmentMethod: "PICKUP" as const,
  initialDeliveryAddress: "",
  initialStatus: "DRAFT" as const,
  initialItems: [{ recipeId: "recipe-123", batches: 1 }],
};

const labels: MaterialOption = {
  id: "labels", name: "Logo labels", category: "Labels & print", usageUnit: "each",
  packagePriceCents: 625, packageQuantity: 500, supplier: "Shop", productUrl: "https://shop.example.com/labels",
};

const sarah = { id: "sarah-id", name: "Sarah Morgan", email: "sarah@example.com", phone: "(555) 555-0100", deliveryAddress: null };
const sarahWithAddress = { ...sarah, deliveryAddress: "10 Sample St\nApt 2" };
const linkedProps = {
  ...editProps,
  initialCustomer: sarah,
};
const orderPreviewResponse = {
  data: undefined,
  error: { code: "BAD_REQUEST", message: "Preview test stopped before navigation." },
} as never;

describe("OrderForm customer profiles", () => {
  it("marks required field labels and leaves optional fields unmarked", async () => {
    const user = userEvent.setup();
    render(<OrderForm mode="create" recipeOptions={editProps.recipeOptions} />);

    const expectRequired = (field: HTMLElement) => {
      expect(field).toHaveProperty("required", true);
      const label = [...document.querySelectorAll("label")].find((label) => label.htmlFor === field.id);
      const marker = label?.querySelector('[aria-hidden="true"]');
      expect(marker?.textContent?.trim()).toBe("*");
    };

    expectRequired(screen.getByRole<HTMLInputElement>("textbox", { name: "Name" }));
    expectRequired(screen.getByRole<HTMLInputElement>("spinbutton", { name: "Order total ($)" }));
    const status = screen.getByRole("combobox", { name: "Order status" });
    expectRequired(status);
    expect(status).toHaveProperty("value", "DRAFT");
    expect(screen.getByRole("combobox", { name: "Customer" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Notes" })).toBeTruthy();
    expect(screen.queryByText(/^(?:optional|\(optional\))$/i)).toBeNull();

    await user.click(screen.getByRole("button", { name: "Add Customer" }));
    const dialog = within(screen.getByRole("dialog", { name: "New customer" }));
    expect(dialog.getByRole("button", { name: "Save customer" })).toBeTruthy();
    expectRequired(dialog.getByRole<HTMLInputElement>("textbox", { name: "Customer name" }));
    for (const name of ["Phone", "Email", "Default delivery address"]) {
      const field = dialog.getByRole<HTMLInputElement>("textbox", { name });
      expect(field.required).toBe(false);
      expect(field.labels?.[0]?.textContent).toBe(name);
    }
  });

  it.each(["Sarah", "sarah@example.com", "(555) 555-0100"])("searches and selects by %s without submitting on Enter", async (query) => {
    vi.mocked(actions.orders.update).mockResolvedValue(orderPreviewResponse);
    vi.mocked(actions.customers.search).mockResolvedValueOnce({ data: { customers: [sarah], hasMore: true }, error: undefined });
    const user = userEvent.setup();
    render(<OrderForm {...editProps} />);

    const search = screen.getByRole("combobox", { name: "Customer" });
    await user.type(search, query);
    await user.keyboard("{Enter}");
    expect(actions.orders.update).not.toHaveBeenCalled();

    const match = await screen.findByRole("option", { name: /Sarah Morgan.*sarah@example.com.*555-0100/ });
    expect(actions.customers.search).toHaveBeenCalledWith({ query });
    expect(screen.getByText(/Narrow your search/)).toBeTruthy();
    await user.keyboard("{ArrowDown}");
    expect(search.getAttribute("aria-activedescendant")).toBe(match.id);
    await user.keyboard("{Enter}");
    const customerHeading = screen.getByRole("heading", { name: sarah.name });
    expect(screen.queryByText("Selected customer")).toBeNull();
    expect(search.getAttribute("aria-expanded")).toBe("false");
    expect(search.compareDocumentPosition(customerHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(actions.orders.update).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Save order" }));
    expect(actions.orders.update).toHaveBeenCalledWith(expect.objectContaining({ customerId: sarah.id }));
    expect(vi.mocked(actions.orders.update).mock.calls[0]?.[0]).not.toHaveProperty("customerName");
    expect(vi.mocked(actions.orders.update).mock.calls[0]?.[0]).not.toHaveProperty("customerContact");
  });

  it("ignores a late response to an older search", async () => {
    let resolveOlder!: (result: Awaited<ReturnType<typeof actions.customers.search>>) => void;
    vi.mocked(actions.customers.search)
      .mockImplementationOnce(() => new Promise((resolve) => { resolveOlder = resolve; }))
      .mockResolvedValueOnce({ data: { customers: [], hasMore: false }, error: undefined });
    render(<OrderForm {...editProps} />);
    const search = screen.getByRole("combobox", { name: "Customer" });
    fireEvent.change(search, { target: { value: "Sarah" } });
    await waitFor(() => expect(actions.customers.search).toHaveBeenCalledWith({ query: "Sarah" }));
    fireEvent.change(search, { target: { value: "Jamie" } });
    expect(await screen.findByText("No matching customers.")).toBeTruthy();
    await act(async () => resolveOlder({ data: { customers: [sarah], hasMore: false }, error: undefined }));
    expect(screen.queryByRole("option", { name: /Sarah Morgan/ })).toBeNull();
  });

  it("dismisses the dropdown with Escape or Tab and can reopen it without losing the query", async () => {
    vi.mocked(actions.customers.search).mockResolvedValueOnce({ data: { customers: [sarah], hasMore: false }, error: undefined });
    const user = userEvent.setup();
    render(<OrderForm {...linkedProps} />);
    const search = screen.getByRole("combobox", { name: "Customer" });
    await user.type(search, "Sarah");
    await screen.findByRole("option", { name: /Sarah Morgan/ });
    const status = screen.getByText("1 customer found.");
    expect(status.getAttribute("role")).toBe("status");
    expect(status.classList.contains("sr-only")).toBe(true);
    await user.keyboard("{ArrowDown}{Escape}");
    expect(search.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(search);
    expect(search).toHaveProperty("value", "Sarah");
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("option", { name: /Sarah Morgan/ })).toBeTruthy();
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add Customer" }));
    expect(screen.queryByRole("listbox", { name: "Matching customers" })).toBeNull();
  });

  it("creates a customer with Enter, preserves the order draft, and only sends the profile ID", async () => {
    vi.mocked(actions.customers.create).mockResolvedValueOnce({ data: sarah, error: undefined });
    vi.mocked(actions.orders.create).mockResolvedValue(orderPreviewResponse);
    const user = userEvent.setup();
    render(<OrderForm mode="create" recipeOptions={editProps.recipeOptions} />);

    fireEvent.change(screen.getByRole("textbox", { name: /^Name/ }), { target: { value: "Birthday cookies" } });
    fireEvent.change(screen.getByLabelText(/Notes/), { target: { value: "Gift box" } });
    await user.click(screen.getByRole("combobox", { name: "Recipe 1" }));
    await user.keyboard("{Enter}");
    await user.click(screen.getByRole("button", { name: "Add Customer" }));
    const dialog = within(screen.getByRole("dialog", { name: "New customer" }));
    await user.type(dialog.getByRole("textbox", { name: "Customer name" }), "Sarah Morgan");
    await user.type(dialog.getByLabelText(/Phone/), sarah.phone);
    await user.type(dialog.getByLabelText(/Email/), `${sarah.email}{Enter}`);

    expect(actions.customers.create).toHaveBeenCalledWith({ name: sarah.name, email: sarah.email, phone: sarah.phone });
    expect(actions.orders.create).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: sarah.name })).toBeTruthy();
    expect(screen.getByLabelText(/Notes/)).toHaveProperty("value", "Gift box");
    expect(screen.getByRole("combobox", { name: "Recipe 1" })).toHaveProperty("value", "Chocolate chip cookies");
    await user.click(screen.getByRole("button", { name: "Create order" }));

    expect(actions.orders.create).toHaveBeenCalledWith(expect.objectContaining({ name: "Birthday cookies", customerId: sarah.id, notes: "Gift box" }));
    expect(vi.mocked(actions.orders.create).mock.calls[0]?.[0]).not.toHaveProperty("customerName");
    expect(vi.mocked(actions.orders.create).mock.calls[0]?.[0]).not.toHaveProperty("customerContact");
  });

  it("shows the saved last name and phone immediately without saving the order", async () => {
    const firstNameOnly = { ...sarah, name: "Sarah", phone: null };
    vi.mocked(actions.customers.get).mockResolvedValueOnce({ data: firstNameOnly, error: undefined });
    vi.mocked(actions.customers.update).mockResolvedValueOnce({ data: sarah, error: undefined });
    vi.mocked(actions.orders.update).mockResolvedValue(orderPreviewResponse);
    const user = userEvent.setup();
    render(<OrderForm {...linkedProps} initialCustomer={firstNameOnly} />);

    expect(screen.getByRole("heading", { name: "Sarah" })).toBeTruthy();
    expect(screen.queryByText(sarah.phone)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Edit customer" }));
    const dialog = within(screen.getByRole("dialog", { name: "Edit customer" }));
    const name = await dialog.findByRole("textbox", { name: "Customer name" });
    expect(name).toHaveProperty("value", firstNameOnly.name);
    expect(actions.customers.get).toHaveBeenCalledWith({ id: sarah.id });
    await user.type(name, " Morgan");
    await user.type(dialog.getByLabelText(/Phone/), sarah.phone);
    await user.click(dialog.getByRole("button", { name: "Save customer" }));

    expect(actions.customers.update).toHaveBeenCalledWith({ id: sarah.id, name: sarah.name, phone: sarah.phone });
    expect(actions.orders.update).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: sarah.name })).toBeTruthy();
    expect(screen.getByText(sarah.phone)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Save order" }));
    const payload = vi.mocked(actions.orders.update).mock.calls[0]?.[0];
    expect(payload).toBeDefined();
    expect(payload).not.toHaveProperty("customerId");
    expect(payload).not.toHaveProperty("customerName");
    expect(payload).not.toHaveProperty("customerContact");
  });

  it.each([false, true])("uses the customer default until an order address is edited (override: %s)", async (override) => {
    vi.mocked(actions.customers.search).mockResolvedValueOnce({ data: { customers: [sarahWithAddress], hasMore: false }, error: undefined });
    vi.mocked(actions.orders.create).mockResolvedValue(orderPreviewResponse);
    const user = userEvent.setup();
    render(<OrderForm mode="create" recipeOptions={editProps.recipeOptions} />);
    await user.click(screen.getByRole("radio", { name: /Delivery/ }));
    const address = screen.getByRole("textbox", { name: "Delivery address" });
    await user.type(screen.getByRole("combobox", { name: "Customer" }), "Sarah");
    await user.click(await screen.findByRole("option", { name: /Sarah Morgan/ }));
    expect(address).toHaveProperty("value", sarahWithAddress.deliveryAddress);
    if (override) await user.clear(address);
    await user.click(screen.getByRole("radio", { name: /Pickup/ }));
    expect(screen.queryByRole("textbox", { name: "Delivery address" })).toBeNull();
    await user.click(screen.getByRole("radio", { name: /Delivery/ }));
    await user.click(screen.getByRole("combobox", { name: "Recipe 1" }));
    await user.keyboard("{Enter}");
    await user.click(screen.getByRole("button", { name: "Create order" }));
    expect(actions.orders.create).toHaveBeenCalledWith(expect.objectContaining({
      customerId: sarah.id, fulfillmentMethod: "DELIVERY", deliveryAddress: override ? "" : sarahWithAddress.deliveryAddress,
    }));
  });

  it("saves a customer address edit without replacing an existing order address", async () => {
    vi.mocked(actions.customers.get).mockResolvedValueOnce({ data: sarahWithAddress, error: undefined });
    vi.mocked(actions.customers.update).mockResolvedValueOnce({ data: sarah, error: undefined });
    vi.mocked(actions.orders.update).mockResolvedValue(orderPreviewResponse);
    const user = userEvent.setup();
    render(<OrderForm {...linkedProps} initialCustomer={sarahWithAddress} initialFulfillmentMethod="DELIVERY" initialDeliveryAddress="99 Order St" />);
    await user.click(screen.getByRole("button", { name: "Edit customer" }));
    const dialog = within(screen.getByRole("dialog", { name: "Edit customer" }));
    const address = await dialog.findByRole("textbox", { name: "Default delivery address" });
    expect(address).toHaveProperty("value", sarahWithAddress.deliveryAddress);
    await user.clear(address);
    await user.click(dialog.getByRole("button", { name: "Save customer" }));
    expect(actions.customers.update).toHaveBeenCalledWith({ id: sarah.id, deliveryAddress: "" });
    expect(actions.orders.update).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: "Delivery address" })).toHaveProperty("value", "99 Order St");
    await user.click(screen.getByRole("button", { name: "Save order" }));
    expect(actions.orders.update).toHaveBeenCalledWith(expect.objectContaining({ deliveryAddress: "99 Order St" }));
  });

  it("clears a linked customer explicitly", async () => {
    vi.mocked(actions.orders.update).mockResolvedValue(orderPreviewResponse);
    const user = userEvent.setup();
    render(<OrderForm {...linkedProps} />);

    await user.click(screen.getByRole("button", { name: "Remove" }));
    expect(screen.queryByText(sarah.name)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save order" }));
    expect(actions.orders.update).toHaveBeenCalledWith(expect.objectContaining({ customerId: null }));
    expect(vi.mocked(actions.orders.update).mock.calls[0]?.[0]).not.toHaveProperty("customerContact");
  });

  it("shows both contact labels even when their values are missing", () => {
    render(<OrderForm {...linkedProps} initialCustomer={{ ...sarah, phone: null, email: null }} />);
    const contact = screen.getByText("Phone", { selector: "dt" }).closest("dl")!;
    expect(within(contact).getAllByRole("term").map((term) => term.textContent)).toEqual(["Phone", "Email"]);
    expect(within(contact).getAllByRole("definition").map((value) => value.textContent)).toEqual(["", ""]);
  });

  it("does not create or link a customer when the new profile dialog is cancelled", async () => {
    vi.mocked(actions.orders.update).mockResolvedValue(orderPreviewResponse);
    const user = userEvent.setup();
    render(<OrderForm {...editProps} />);

    await user.click(screen.getByRole("button", { name: "Add Customer" }));
    const dialog = within(screen.getByRole("dialog"));
    await user.type(dialog.getByRole("textbox", { name: "Customer name" }), "Unfinished profile");
    await user.click(dialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add Customer" })));
    await user.click(screen.getByRole("button", { name: "Save order" }));

    expect(actions.customers.create).not.toHaveBeenCalled();
    const payload = vi.mocked(actions.orders.update).mock.calls[0]?.[0];
    expect(payload).toBeDefined();
    for (const field of ["customerId", "customerName", "customerContact"]) expect(payload).not.toHaveProperty(field);
  });

  it("returns focus to Edit customer when Escape dismisses the dialog", async () => {
    vi.mocked(actions.customers.get).mockResolvedValueOnce({ data: sarah, error: undefined });
    const user = userEvent.setup();
    render(<OrderForm {...linkedProps} />);
    const trigger = screen.getByRole("button", { name: "Edit customer" });
    await user.click(trigger);
    await screen.findByRole("dialog");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("OrderForm", () => {
  it("adds measured materials, updates live costs, and submits only IDs and usage", async () => {
    vi.mocked(actions.orders.update).mockResolvedValue({ data: undefined, error: { code: "BAD_REQUEST", message: "Stopped before navigation." } } as never);
    const user = userEvent.setup();
    render(<OrderForm {...editProps} materialOptions={[labels]} />);
    await user.click(screen.getByRole("combobox", { name: "Material 1" }));
    await user.click(screen.getByRole("option", { name: "Logo labels" }));
    fireEvent.change(screen.getByLabelText(/Amount used.*Logo labels/), { target: { value: "24" } });
    expect(screen.getByLabelText("Cost for Logo labels").textContent).toBe("$0.30");
    const productLink = screen.getByRole("link", { name: /View product for Logo labels/ });
    expect(productLink.getAttribute("rel")).toBe("noopener noreferrer");
    await user.click(screen.getByRole("button", { name: "Add material" }));
    await user.click(screen.getByRole("button", { name: "Save order" }));
    await waitFor(() => expect(actions.orders.update).toHaveBeenCalledWith(expect.objectContaining({
      materials: [{ materialId: "labels", quantity: 24 }], totalCostCents: 2000,
    })));
  });

  it("keeps historical prices and units when a saved material is removed and re-added before saving", async () => {
    const user = userEvent.setup();
    render(<OrderForm {...editProps} initialMaterials={[materialToUsage(labels)]} materialOptions={[{
      ...labels, name: "New catalog label", packagePriceCents: 5000, usageUnit: "ft",
    }]} />);
    await user.click(screen.getByRole("button", { name: "Remove material 1" }));
    await user.click(screen.getByRole("combobox", { name: "Material 1" }));
    await user.click(screen.getByRole("option", { name: "Logo labels" }));
    expect(screen.queryByLabelText(/Amount used.*New catalog label/)).toBeNull();
    expect(screen.getByText("$0.0125 / item")).toBeTruthy();
    expect(screen.getByLabelText("Cost for Logo labels").textContent).toBe("$0.01");
  });

  it("creates and attaches a catalog material without losing unsaved order details", async () => {
    vi.mocked(actions.materials.create).mockResolvedValue({ data: {
      ...labels, userId: "cook", notes: null, createdAt: new Date(), updatedAt: new Date(),
    }, error: undefined });
    const user = userEvent.setup();
    render(<OrderForm {...editProps} />);
    fireEvent.change(screen.getByRole("textbox", { name: /^Name/ }), { target: { value: "Unsaved birthday" } });
    fireEvent.change(screen.getByLabelText("Amount used for material 1"), { target: { value: "2.5" } });
    await user.click(screen.getByRole("button", { name: "Add material" }));
    await user.click(screen.getByRole("combobox", { name: "Material 1" }));
    await user.click(screen.getByRole("button", { name: "New material" }));
    fireEvent.change(screen.getByLabelText(/^Material name/), { target: { value: "Logo labels" } });
    fireEvent.change(screen.getByLabelText(/^Total amount in package/), { target: { value: "500" } });
    fireEvent.change(screen.getByLabelText(/^Package price/), { target: { value: "6.25" } });
    await user.click(screen.getByRole("button", { name: "Save and add to order" }));
    await waitFor(() => expect(screen.getByRole("textbox", { name: /^Name/ })).toHaveProperty("value", "Unsaved birthday"));
    expect(screen.getByLabelText(/Amount used.*Logo labels/)).toHaveProperty("value", "2.5");
    expect(screen.getByRole("combobox", { name: "Material 1" })).toHaveProperty("value", "Logo labels");
    expect(screen.getByRole("combobox", { name: "Material 2" })).toHaveProperty("value", "");
    expect(actions.orders.update).not.toHaveBeenCalled();
  });

  it("calculates ingredient and material totals together without scaling material usage by batches", () => {
    render(<OrderForm {...editProps} initialItems={[{ recipeId: "recipe-123", batches: 2 }]}
      initialMaterials={[{ ...materialToUsage(labels), quantity: "24" }]}
      groceryRecipes={[{
        id: "recipe-123", title: "Cookies", ingredients: [{
          id: "flour-line", ingredientId: "flour", quantity: 100, unit: "G", displayText: "Flour",
          ingredient: { id: "flour", name: "Flour", costBasisUnit: "G", estimatedCentsPerBasisUnit: 1 },
        }],
      }]} />);
    const summary = screen.getByRole("region", { name: "Order cost summary" });
    expect(summary.textContent).toContain("$2.00");
    expect(summary.textContent).toContain("$0.30");
    expect(summary.textContent).toContain("$2.30");
    fireEvent.change(screen.getByLabelText(/Amount used.*Logo labels/), { target: { value: "0.5" } });
    expect(summary.textContent).toContain("$2.01");
    fireEvent.change(screen.getByLabelText(/Amount used.*Logo labels/), { target: { value: "0" } });
    expect(summary.textContent).toContain("Check amounts");
  });

  it("starts with one optional blank material row and saves an order without materials", async () => {
    vi.mocked(actions.orders.update).mockResolvedValue({ data: undefined, error: { code: "BAD_REQUEST", message: "Stopped before navigation." } } as never);
    const user = userEvent.setup();
    render(<OrderForm {...editProps} initialMaterials={[]} />);
    expect(screen.getByRole("combobox", { name: "Material 1" })).toHaveProperty("value", "");
    expect(screen.queryByRole("combobox", { name: "Material 2" })).toBeNull();
    expect(screen.getByRole("button", { name: "Remove material 1" })).toHaveProperty("disabled", true);
    await user.click(screen.getByRole("button", { name: "Save order" }));
    await waitFor(() => expect(actions.orders.update).toHaveBeenCalledWith(expect.objectContaining({ materials: [] })));
  });

  it.each(["query", "quantity"])("requires selection for a material row started with a %s", async (field) => {
    const user = userEvent.setup();
    render(<OrderForm {...editProps} materialOptions={[labels]} />);
    if (field === "query") {
      await user.type(screen.getByRole("combobox", { name: "Material 1" }), "Unknown supply");
      expect(screen.getByText("No matching materials")).toBeTruthy();
      await user.keyboard("{Enter}{Escape}");
      expect(actions.orders.update).not.toHaveBeenCalled();
    } else {
      fireEvent.change(screen.getByLabelText("Amount used for material 1"), { target: { value: "4.5" } });
    }
    await user.click(screen.getByRole("button", { name: "Save order" }));
    expect(screen.getByRole("alert").textContent).toBe("Select a material in each started row, or remove the row.");
    expect(actions.orders.update).not.toHaveBeenCalled();
  });

  it("searches materials by supplier with keyboard selection and excludes duplicates", async () => {
    vi.mocked(actions.orders.update).mockResolvedValue({ data: undefined, error: { code: "BAD_REQUEST", message: "Stopped before navigation." } } as never);
    const user = userEvent.setup();
    const ribbon: MaterialOption = { ...labels, id: "ribbon", name: "Ribbon", supplier: "Ribbon shop", usageUnit: "ft", packagePriceCents: 1200, packageQuantity: 30 };
    render(<OrderForm {...editProps} materialOptions={[labels, ribbon]} />);
    await user.type(screen.getByRole("combobox", { name: "Material 1" }), "ribbon shop");
    expect(screen.queryByRole("option", { name: "Logo labels" })).toBeNull();
    await user.keyboard("{ArrowDown}{Enter}");
    fireEvent.change(screen.getByLabelText(/Amount used.*Ribbon/), { target: { value: "4.5" } });
    expect(screen.getByLabelText("Cost for Ribbon").textContent).toBe("$1.80");
    await user.click(screen.getByRole("button", { name: "Add material" }));
    await user.click(screen.getByRole("combobox", { name: "Material 2" }));
    expect(screen.queryByRole("option", { name: "Ribbon" })).toBeNull();
    await user.keyboard("{ArrowUp}{Enter}");
    await user.click(screen.getByRole("button", { name: "Remove material 1" }));
    expect(screen.getByRole("combobox", { name: "Material 1" })).toHaveProperty("value", "Logo labels");
    expect(screen.getByLabelText(/Amount used.*Logo labels/)).toHaveProperty("value", "1");
    await user.click(screen.getByRole("button", { name: "Save order" }));
    await waitFor(() => expect(actions.orders.update).toHaveBeenCalledWith(expect.objectContaining({ materials: [{ materialId: "labels", quantity: 1 }] })));
  });

  it("preserves another row's search and amount when an earlier row is removed", async () => {
    const user = userEvent.setup();
    render(<OrderForm {...editProps} initialMaterials={[materialToUsage(labels)]} materialOptions={[labels]} />);
    await user.click(screen.getByRole("button", { name: "Add material" }));
    fireEvent.change(screen.getByLabelText("Amount used for material 2"), { target: { value: "0.5" } });
    await user.type(screen.getByRole("combobox", { name: "Material 2" }), "Unlisted ribbon");
    await user.click(screen.getByRole("button", { name: "Remove material 1" }));
    expect(screen.getByRole("combobox", { name: "Material 1" })).toHaveProperty("value", "Unlisted ribbon");
    expect(screen.getByLabelText("Amount used for material 1")).toHaveProperty("value", "0.5");
  });

  it("clears saved materials when the last selected row is removed", async () => {
    vi.mocked(actions.orders.update).mockResolvedValue({ data: undefined, error: { code: "BAD_REQUEST", message: "Stopped before navigation." } } as never);
    const user = userEvent.setup();
    render(<OrderForm {...editProps} initialMaterials={[materialToUsage(labels)]} materialOptions={[labels]} />);
    await user.click(screen.getByRole("button", { name: "Remove material 1" }));
    expect(screen.getByRole("combobox", { name: "Material 1" })).toHaveProperty("value", "");
    expect(screen.queryByLabelText("Cost for Logo labels")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save order" }));
    await waitFor(() => expect(actions.orders.update).toHaveBeenCalledWith(expect.objectContaining({ materials: [] })));
  });

  it("keeps selected rows, draft searches, and quantities after canceling inline creation", async () => {
    const user = userEvent.setup();
    render(<OrderForm {...editProps} initialMaterials={[{ ...materialToUsage(labels), quantity: "24" }]} materialOptions={[labels]} />);
    await user.click(screen.getByRole("button", { name: "Add material" }));
    fireEvent.change(screen.getByLabelText("Amount used for material 2"), { target: { value: "0.5" } });
    await user.type(screen.getByRole("combobox", { name: "Material 2" }), "New board");
    await user.click(screen.getByRole("button", { name: "New material" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("combobox", { name: "Material 2" })).toHaveProperty("value", "New board");
    expect(screen.getByLabelText("Amount used for material 2")).toHaveProperty("value", "0.5");
    expect(screen.getByLabelText(/Amount used.*Logo labels/)).toHaveProperty("value", "24");
    expect(screen.getByLabelText("Cost for Logo labels").textContent).toBe("$0.30");
  });

  it("defaults new orders to seven days from today at 9:00 AM", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 9, 28, 12, 0));

    render(<OrderForm mode="create" recipeOptions={[]} />);

    expect(screen.getByLabelText<HTMLInputElement>(/Order total/).value).toBe("0");
    expect(screen.getByLabelText("Due date")).toHaveProperty("value", "2026-11-04");
    expect(screen.getByLabelText(/Time/)).toHaveProperty("value", "09:00");
  });

  it("submits the default zero total for a new order", async () => {
    vi.mocked(actions.orders.create).mockResolvedValue({
      data: undefined,
      error: { message: "Preview test stopped before navigation." },
    } as never);
    const user = userEvent.setup();
    render(<OrderForm mode="create" recipeOptions={editProps.recipeOptions} />);

    await user.click(screen.getByRole("combobox", { name: "Recipe 1" }));
    await user.keyboard("{Enter}");
    await user.click(screen.getByRole("button", { name: "Create order" }));

    await waitFor(() => expect(actions.orders.create).toHaveBeenCalledWith(
      expect.objectContaining({ totalCostCents: 0, materials: [] }),
    ));
    expect(vi.mocked(actions.orders.create).mock.calls[0]?.[0]).not.toHaveProperty("customerId");
  });

  it("submits fulfillment details with the existing recipe batches", async () => {
    vi.mocked(actions.orders.create).mockResolvedValue({
      data: undefined,
      error: { code: "BAD_REQUEST", message: "Preview test stopped before navigation." },
    } as never);
    const user = userEvent.setup();
    render(<OrderForm mode="create" recipeOptions={[{ id: "recipe-123", title: "Chocolate chip cookies", availability: { status: "checked", notices: [] } }]} />);

    await user.clear(screen.getByRole("textbox", { name: /^Name/ }));
    await user.type(screen.getByRole("textbox", { name: /^Name/ }), "Sarah's birthday cookies");
    const total = screen.getByLabelText(/Order total/);
    await user.clear(total);
    await user.type(total, "20.50");
    await user.clear(screen.getByLabelText("Due date"));
    await user.type(screen.getByLabelText("Due date"), "2026-10-24");
    await user.clear(screen.getByLabelText(/Time/));
    await user.type(screen.getByLabelText(/Time/), "14:00");
    await user.click(screen.getByRole("radio", { name: /Delivery/ }));
    await user.type(screen.getByLabelText(/Delivery address/), "123 Sample Street");
    await user.type(screen.getByLabelText(/Notes/), "Two gift boxes");

    await user.selectOptions(screen.getByRole("combobox", { name: "Order status" }), "CONFIRMED");
    await user.type(screen.getByPlaceholderText("Search recipes…"), "Chocolate");
    await user.click(screen.getByRole("option", { name: "Chocolate chip cookies" }));
    await user.click(screen.getByRole("button", { name: "Create order" }));

    await waitFor(() => expect(actions.orders.create).toHaveBeenCalledWith(expect.objectContaining({
      name: "Sarah's birthday cookies",
      totalCostCents: 2050,
      dueDate: "2026-10-24",
      dueTime: "14:00",
      fulfillmentMethod: "DELIVERY",
      deliveryAddress: "123 Sample Street",
      status: "CONFIRMED",
      notes: "Two gift boxes",
      items: [{ recipeId: "recipe-123", batches: 1 }],
    })));
    expect(await screen.findByText("Preview test stopped before navigation.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Dismiss error message" })).toBeNull();
  });

  it("disables the submit button until the create action responds", async () => {
    let finish!: (result: unknown) => void;
    vi.mocked(actions.orders.create).mockImplementationOnce(
      () => new Promise((resolve) => { finish = resolve; }) as never,
    );
    const user = userEvent.setup();
    render(<OrderForm mode="create" recipeOptions={[{ id: "recipe-123", title: "Chocolate chip cookies", availability: { status: "checked", notices: [] } }]} />);

    await user.click(screen.getByRole("combobox", { name: "Recipe 1" }));
    await user.keyboard("{Enter}");
    await user.click(screen.getByRole("button", { name: "Create order" }));

    await waitFor(() => expect(actions.orders.create).toHaveBeenCalledOnce());
    expect(screen.getByRole("button", { name: "Creating…" })).toHaveProperty("disabled", true);

    await act(async () => finish({
      data: undefined,
      error: { code: "BAD_REQUEST", message: "Preview response." },
    }));

    expect(await screen.findByText("Preview response.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Create order" })).toHaveProperty("disabled", false);
  });

  it("explains why an order cannot be submitted without a recipe", async () => {
    const user = userEvent.setup();
    render(<OrderForm mode="create" recipeOptions={[]} />);

    await user.click(screen.getByRole("button", { name: "Create order" }));

    expect(screen.getByRole("alert").textContent).toContain("Add at least one recipe.");
    expect(actions.orders.create).not.toHaveBeenCalled();
  });

  it("requires a recipe in each added row instead of silently discarding the row", async () => {
    const user = userEvent.setup();
    render(<OrderForm mode="create" recipeOptions={[{ id: "recipe-123", title: "Chocolate chip cookies", availability: { status: "checked", notices: [] } }]} />);

    await user.click(screen.getByRole("combobox", { name: "Recipe 1" }));
    await user.keyboard("{Enter}");
    await user.click(screen.getByRole("button", { name: "Add recipe" }));
    await user.click(screen.getByRole("button", { name: "Create order" }));

    const alert = screen.getByRole("alert");
    expect(alert.textContent).toBe("Select a recipe in each row, or remove the empty row.");
    expect(document.activeElement).toBe(alert);
    expect(actions.orders.create).not.toHaveBeenCalled();
  });

  it("allows another attempt after the save request throws", async () => {
    vi.mocked(actions.orders.create).mockRejectedValueOnce(new TypeError("Network offline"))
      .mockResolvedValueOnce({ data: undefined, error: { code: "BAD_REQUEST", message: "Preview test stopped before navigation." } } as never);
    const user = userEvent.setup();
    render(<OrderForm mode="create" recipeOptions={[{ id: "recipe-123", title: "Chocolate chip cookies", availability: { status: "checked", notices: [] } }]} />);

    await user.click(screen.getByRole("combobox", { name: "Recipe 1" }));
    await user.keyboard("{Enter}");
    await user.click(screen.getByRole("button", { name: "Create order" }));

    expect((await screen.findByRole("alert")).textContent).toContain("Couldn't save the order. Check your connection and try again.");
    await user.click(screen.getByRole("button", { name: "Create order" }));
    expect(await screen.findByText("Preview test stopped before navigation.")).toBeTruthy();
    expect(actions.orders.create).toHaveBeenCalledTimes(2);
  });

  it("shows a safe error toast instead of a raw database error", async () => {
    vi.mocked(actions.orders.create).mockResolvedValue({
      data: undefined,
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "D1_ERROR: failed query",
      },
    } as never);
    const user = userEvent.setup();
    render(<OrderForm mode="create" recipeOptions={[{ id: "recipe-123", title: "Chocolate chip cookies", availability: { status: "checked", notices: [] } }]} />);

    await user.click(screen.getByRole("combobox", { name: "Recipe 1" }));
    await user.keyboard("{Enter}");
    await user.click(screen.getByRole("button", { name: "Create order" }));

    await waitFor(() => expect(actions.orders.create).toHaveBeenCalledOnce());
    expect((await screen.findByRole("alert")).textContent).toContain("Couldn't save the order. Check your connection and try again.");
    expect(screen.queryByText(/D1_ERROR/)).toBeNull();
  });

  it("selects recipes by keyboard and keeps the remaining recipe when a row is removed", async () => {
    vi.mocked(actions.orders.create).mockResolvedValue({
      data: undefined,
      error: { code: "BAD_REQUEST", message: "Preview test stopped before navigation." },
    } as never);
    const user = userEvent.setup();
    render(<OrderForm mode="create" recipeOptions={[
      { id: "chocolate", title: "Chocolate chip cookies", availability: { status: "checked", notices: [] } },
      { id: "oatmeal", title: "Oatmeal cookies", availability: { status: "checked", notices: [] } },
    ]} />);

    const firstRecipe = screen.getByRole<HTMLInputElement>("combobox", { name: "Recipe 1" });
    await user.click(firstRecipe);
    await user.keyboard("{ArrowDown}{Enter}");
    expect(firstRecipe.value).toBe("Chocolate chip cookies");

    await user.click(screen.getByRole("button", { name: "Add recipe" }));
    const secondRecipe = screen.getByRole<HTMLInputElement>("combobox", { name: "Recipe 2" });
    await user.click(secondRecipe);
    expect(screen.queryByRole("option", { name: "Chocolate chip cookies" })).toBeNull();
    await user.keyboard("{ArrowDown}{Enter}");
    expect(secondRecipe.value).toBe("Oatmeal cookies");

    await user.click(screen.getByRole("button", { name: "Remove recipe 1" }));
    expect(screen.getByRole<HTMLInputElement>("combobox", { name: "Recipe 1" }).value).toBe("Oatmeal cookies");
    await user.click(screen.getByRole("button", { name: "Create order" }));
    await waitFor(() => expect(actions.orders.create).toHaveBeenCalledWith(expect.objectContaining({
      items: [{ recipeId: "oatmeal", batches: 1 }],
    })));
  });

  it("shows selected-recipe notices without adding availability data to the order payload", async () => {
    vi.mocked(actions.orders.create).mockResolvedValue({
      data: undefined,
      error: { message: "Preview test stopped before navigation." },
    } as never);
    const user = userEvent.setup();
    render(<OrderForm mode="create" recipeOptions={[{
      id: "bread",
      title: "Bread",
      availability: {
        status: "checked",
        notices: [{ code: "missing-price", message: "Flour has no saved price.", href: "/ingredients/flour" }],
      },
    }]} />);

    await user.click(screen.getByRole("combobox", { name: "Recipe 1" }));
    await user.click(screen.getByRole("option", { name: "Bread" }));

    expect(screen.getByRole("link", { name: /Flour has no saved price/ }).getAttribute("href")).toBe("/ingredients/flour");
    await user.click(screen.getByRole("button", { name: "Create order" }));
    await waitFor(() => expect(actions.orders.create).toHaveBeenCalledWith(expect.objectContaining({
      totalCostCents: 0,
      items: [{ recipeId: "bread", batches: 1 }],
    })));
    const payload = vi.mocked(actions.orders.create).mock.calls[0]?.[0] as Record<string, unknown>;
    expect(payload).not.toHaveProperty("availability");
  });

  it("shows edit notices between Notes and Save order, and removes them when no longer applicable", async () => {
    const user = userEvent.setup();
    render(<OrderForm
      mode="edit"
      orderId="order-1"
      initialName="Friday"
      initialNotes=""
      initialTotalCostCents={0}
      initialDueDate=""
      initialDueTime=""
      initialFulfillmentMethod="PICKUP"
      initialDeliveryAddress=""
      initialStatus="DRAFT"
      initialItems={[{ recipeId: "bread", batches: 1 }]}
      recipeOptions={[
        {
          id: "bread",
          title: "Bread",
          availability: {
            status: "checked",
            notices: [{ code: "missing-conversion", message: "Bread needs a volume conversion.", href: "/ingredients/flour" }],
          },
        },
        { id: "soup", title: "Soup", availability: { status: "checked", notices: [] } },
      ]}
    />);

    const notes = screen.getByRole("textbox", { name: /Notes/ });
    const heading = screen.getByRole("heading", { name: "Ingredient availability" });
    const save = screen.getByRole("button", { name: "Save order" });
    expect(notes.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(heading.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("link", { name: /Bread needs a volume conversion/ })).toBeTruthy();
    await user.click(screen.getByRole("combobox", { name: "Recipe 1" }));
    await user.click(screen.getByRole("option", { name: "Soup" }));
    expect(screen.queryByRole("link", { name: /Bread needs a volume conversion/ })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Ingredient availability" })).toBeNull();
  });

  it("updates combination warnings using only the selected recipes", async () => {
    const user = userEvent.setup();
    render(<OrderForm mode="create" recipeOptions={onionRecipeOptions} />);

    await user.click(screen.getByRole("combobox", { name: "Recipe 1" }));
    await user.click(screen.getByRole("option", { name: "Weighed onions" }));
    expect(screen.queryByRole("heading", { name: "Ingredient availability" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Add recipe" }));
    await user.click(screen.getByRole("combobox", { name: "Recipe 2" }));
    await user.click(screen.getByRole("option", { name: "Counted onions" }));

    const countWarning = screen.getByRole("link", { name: /weight per item to combine count and mass/ });
    expect(countWarning.getAttribute("href")).toBe("/ingredients/onion");
    expect(countWarning.closest("li")?.textContent).toContain("Weighed onions, Counted onions");
    expect(screen.queryByRole("link", { name: /combine mass and volume/ })).toBeNull();

    await user.click(screen.getByRole("combobox", { name: "Recipe 2" }));
    await user.keyboard("{ArrowDown}");
    await user.click(screen.getByRole("option", { name: "Volume onions" }));

    expect(screen.queryByRole("link", { name: /combine count and mass/ })).toBeNull();
    const volumeWarning = screen.getByRole("link", { name: /volume-to-weight reference to combine mass and volume/ });
    expect(volumeWarning.closest("li")?.textContent).toContain("Weighed onions, Volume onions");
    expect(volumeWarning.closest("li")?.textContent).not.toContain("Counted onions");

    await user.click(screen.getByRole("button", { name: "Remove recipe 2" }));
    expect(screen.queryByRole("heading", { name: "Ingredient availability" })).toBeNull();
  });

  it("deduplicates initial edit combination warnings and keeps intrinsic warnings after removing a recipe", async () => {
    const user = userEvent.setup();
    render(<OrderForm
      mode="edit"
      orderId="order-1"
      initialName="Friday"
      initialNotes=""
      initialTotalCostCents={0}
      initialDueDate=""
      initialDueTime=""
      initialFulfillmentMethod="PICKUP"
      initialDeliveryAddress=""
      initialStatus="DRAFT"
      initialItems={[{ recipeId: "mixed", batches: 1 }, { recipeId: "weighed", batches: 1 }]}
      recipeOptions={[
        {
          id: "mixed", title: "Mixed onions",
          availability: {
            status: "checked",
            notices: [{ code: "cannot-combine", message: "Add weight per item to combine count and mass quantities; kept separate.", href: "/ingredients/onion" }],
            quantityGroups: [...onionRecipeOptions[0]!.availability.quantityGroups!, ...onionRecipeOptions[1]!.availability.quantityGroups!],
          },
        },
        ...onionRecipeOptions,
      ]}
    />);

    const warning = screen.getByRole("link", { name: /weight per item to combine count and mass/ });
    expect(warning.closest("li")?.textContent).toContain("Mixed onions, Weighed onions");

    await user.click(screen.getByRole("button", { name: "Remove recipe 2" }));

    const remainingWarning = screen.getByRole("link", { name: /weight per item to combine count and mass/ });
    expect(remainingWarning.closest("li")?.textContent).toContain("Mixed onions");
    expect(remainingWarning.closest("li")?.textContent).not.toContain("Weighed onions");
  });

  it("reports an unavailable recipe check without claiming the data is complete", async () => {
    const user = userEvent.setup();
    render(<OrderForm mode="create" recipeOptions={[{
      id: "recipe-123",
      title: "Soup",
      availability: { status: "unavailable", notices: [] },
    }]} />);

    await user.click(screen.getByRole("combobox", { name: "Recipe 1" }));
    await user.click(screen.getByRole("option", { name: "Soup" }));

    const status = screen.getByRole("status");
    expect(status.textContent).toMatch(/could not be checked/i);
    expect(status.textContent).toMatch(/may be incomplete/i);
    expect(status.textContent).not.toMatch(/\bis complete\b/i);
  });

  it.each([
    ["20", 2000],
    ["0", 0],
    ["0.29", 29],
    ["70368744177664.01", 7036874417766401],
  ])("submits a dollar total of %s as integer cents", async (dollars, totalCostCents) => {
    vi.mocked(actions.orders.create).mockResolvedValue({
      data: undefined,
      error: { message: "Preview test stopped before navigation." },
    } as never);
    const user = userEvent.setup();
    render(<OrderForm mode="create" recipeOptions={editProps.recipeOptions} />);

    fireEvent.change(screen.getByLabelText(/Order total/), { target: { value: dollars } });
    await user.click(screen.getByRole("combobox", { name: "Recipe 1" }));
    await user.keyboard("{Enter}");
    await user.click(screen.getByRole("button", { name: "Create order" }));

    await waitFor(() => expect(actions.orders.create).toHaveBeenCalledWith(expect.objectContaining({ totalCostCents })));
  });

  it.each(["", "-1", "20.001"])("blocks a blank or invalid dollar total of '%s'", async (dollars) => {
    const user = userEvent.setup();
    render(<OrderForm mode="create" recipeOptions={editProps.recipeOptions} />);
    const total = screen.getByLabelText<HTMLInputElement>(/Order total/);

    await user.clear(total);
    if (dollars) await user.type(total, dollars);
    await user.click(screen.getByRole("combobox", { name: "Recipe 1" }));
    await user.keyboard("{Enter}");
    await user.click(screen.getByRole("button", { name: "Create order" }));

    expect(total.checkValidity()).toBe(false);
    expect(actions.orders.create).not.toHaveBeenCalled();
  });

  it.each([
    ["25.50", 2550],
    ["0", 0],
  ])("prefills the saved total and updates it to $%s", async (dollars, totalCostCents) => {
    vi.mocked(actions.orders.update).mockResolvedValue({
      data: undefined,
      error: { message: "Preview test stopped before navigation." },
    } as never);
    const user = userEvent.setup();
    render(<OrderForm {...editProps} />);
    const total = screen.getByLabelText<HTMLInputElement>(/Order total/);
    expect(total.value).toBe("20");

    await user.clear(total);
    await user.type(total, String(dollars));
    await user.click(screen.getByRole("button", { name: "Save order" }));

    await waitFor(() => expect(actions.orders.update).toHaveBeenCalledWith(expect.objectContaining({
      id: "order-123", totalCostCents,
    })));
  });

  it("defaults a legacy order with no total to zero when editing", async () => {
    vi.mocked(actions.orders.update).mockResolvedValue({
      data: undefined,
      error: { message: "Preview test stopped before navigation." },
    } as never);
    const user = userEvent.setup();
    render(<OrderForm {...editProps} initialTotalCostCents={null} />);
    const total = screen.getByLabelText<HTMLInputElement>(/Order total/);
    expect(total.value).toBe("0");

    await user.click(screen.getByRole("button", { name: "Save order" }));

    await waitFor(() => expect(actions.orders.update).toHaveBeenCalledWith(expect.objectContaining({ totalCostCents: 0 })));
  });

  it("only submits status when it was changed in the edit form", async () => {
    vi.mocked(actions.orders.update).mockResolvedValue({
      data: undefined,
      error: { message: "Preview test stopped before navigation." },
    } as never);
    const user = userEvent.setup();
    render(<OrderForm {...editProps} />);
    const save = screen.getByRole("button", { name: "Save order" });

    await user.click(save);
    await waitFor(() => expect(actions.orders.update).toHaveBeenCalledTimes(1));
    expect(vi.mocked(actions.orders.update).mock.calls[0][0]).not.toHaveProperty("status");

    await user.selectOptions(screen.getByRole("combobox", { name: "Order status" }), "READY");
    await user.click(save);
    await waitFor(() => expect(actions.orders.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: "READY" }),
    ));
  });

  it("preserves a large saved total when editing without changing it", async () => {
    vi.mocked(actions.orders.update).mockResolvedValue({
      data: undefined,
      error: { message: "Preview test stopped before navigation." },
    } as never);
    const user = userEvent.setup();
    render(<OrderForm {...editProps} initialTotalCostCents={9007199254740990} />);

    expect(screen.getByLabelText<HTMLInputElement>(/Order total/).value).toBe("90071992547409.9");
    await user.click(screen.getByRole("button", { name: "Save order" }));

    await waitFor(() => expect(actions.orders.update).toHaveBeenCalledWith(expect.objectContaining({
      totalCostCents: 9007199254740990,
    })));
  });
});
