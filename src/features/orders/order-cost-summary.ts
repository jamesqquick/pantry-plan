import type { GroceryListResult } from "@/lib/grocery/aggregate";
import { materialLineCost } from "@/features/materials/materials";

export function sumOrderMaterialCosts(materials: readonly { unitCostCents: number; quantity: number }[]) {
  return materials.reduce((total, item) => total + materialLineCost(item.unitCostCents, item.quantity), 0);
}

export function summarizeOrderCosts(
  grocery: GroceryListResult | null,
  materialsCostCents: number | null,
  hasMaterialLines: boolean,
  hasUnavailableRecipes: boolean,
) {
  const costOutOfRange: ("ingredients" | "packaging" | "total")[] = [];
  let ingredientsCost = grocery?.totalEstimatedCostCents ?? null;
  if (ingredientsCost !== null && !Number.isSafeInteger(ingredientsCost)) {
    ingredientsCost = null;
    costOutOfRange.push("ingredients");
  }
  if (materialsCostCents !== null && !Number.isSafeInteger(materialsCostCents)) {
    materialsCostCents = null;
    costOutOfRange.push("packaging");
  }

  let total = null;
  if (costOutOfRange.length === 0 && materialsCostCents !== null && (ingredientsCost !== null || hasMaterialLines)) {
    total = (ingredientsCost ?? 0) + materialsCostCents;
    if (!Number.isSafeInteger(total)) {
      total = null;
      costOutOfRange.push("total");
    }
  }
  const incomplete = costOutOfRange.length > 0 || hasUnavailableRecipes || ingredientsCost === null || !grocery
    || grocery.issues.unmapped.length > 0 || grocery.issues.missingQuantityOrUnit.length > 0
    || grocery.issues.missingCost.length > 0 || grocery.issues.cannotConvert.some((issue) => issue.kind !== "cannot-combine");
  return { ingredientsCost, materialsCost: materialsCostCents, incomplete, total, costOutOfRange };
}
