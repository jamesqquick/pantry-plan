import type { GroceryListResult } from "./aggregate";

export function summarizeGroceryCost(grocery: GroceryListResult | null) {
  const cents = grocery?.totalEstimatedCostCents;
  if (cents == null || !Number.isSafeInteger(cents) || !grocery?.totals.some((row) => row.estimatedCostCents != null)) {
    return { label: "Cost estimate unavailable", cents: null };
  }

  const { totals, issues } = grocery;
  const incomplete = totals.some((row) => row.estimatedCostCents == null) ||
    issues.unmapped.length > 0 ||
    issues.missingQuantityOrUnit.length > 0 ||
    issues.missingCost.length > 0 ||
    issues.cannotConvert.some((issue) => issue.kind !== "cannot-combine");

  return { label: incomplete ? "Known-cost subtotal" : "Estimated total", cents };
}
