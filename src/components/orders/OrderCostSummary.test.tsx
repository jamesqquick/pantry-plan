// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { summarizeOrderCosts } from "@/features/orders/order-cost-summary";
import type { GroceryListResult } from "@/lib/grocery/aggregate";
import { OrderCostSummary } from "./OrderCostSummary";

afterEach(cleanup);

function groceryWithCost(totalEstimatedCostCents: number | null): GroceryListResult {
  return {
    totals: [],
    issues: { unmapped: [], missingQuantityOrUnit: [], cannotConvert: [], missingCost: [] },
    totalEstimatedCostCents,
  };
}

describe("OrderCostSummary", () => {
  it.each([
    { ingredients: null, materials: 0, hasMaterialLines: false, label: "Known tracked cost", amount: "–" },
    { ingredients: 0, materials: 0, hasMaterialLines: false, label: "Tracked order cost", amount: "$0.00" },
    { ingredients: null, materials: 125, hasMaterialLines: true, label: "Known tracked cost", amount: "$1.25" },
  ])("shows $amount for $label", ({ ingredients, materials, hasMaterialLines, label, amount }) => {
    render(<OrderCostSummary grocery={groceryWithCost(ingredients)} materialsCostCents={materials} hasMaterialLines={hasMaterialLines} />);
    const totalRow = screen.getByText(label).parentElement!;
    expect(within(totalRow).getByText(amount)).toBeTruthy();
  });

  it("omits a combined estimate outside the safe cent range even when both subtotals are safe", () => {
    expect(summarizeOrderCosts(groceryWithCost(1), Number.MAX_SAFE_INTEGER, true, false)).toEqual({
      ingredientsCost: 1,
      materialsCost: Number.MAX_SAFE_INTEGER,
      incomplete: true,
      total: null,
      costOutOfRange: ["total"],
    });
  });
});
