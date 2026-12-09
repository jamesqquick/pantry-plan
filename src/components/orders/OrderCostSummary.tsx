import type { GroceryListResult } from "@/lib/grocery/aggregate";
import { summarizeOrderCosts } from "@/features/orders/order-cost-summary";
import { formatDollars } from "@/lib/money";
import { OrderSummaryCard, OrderSummaryRow, OrderSummaryRows } from "./OrderSummaryCard";

interface OrderCostSummaryProps {
  grocery: GroceryListResult | null;
  materialsCostCents: number | null;
  hasMaterialLines: boolean;
  hasUnavailableRecipes?: boolean;
}

export function OrderCostSummary({ grocery, materialsCostCents, hasMaterialLines, hasUnavailableRecipes = false }: OrderCostSummaryProps) {
  const { ingredientsCost, materialsCost, incomplete, total, costOutOfRange } =
    summarizeOrderCosts(grocery, materialsCostCents, hasMaterialLines, hasUnavailableRecipes);

  return <OrderSummaryCard title="Cost summary" accessibleLabel="Order cost summary">
    <OrderSummaryRows>
      <OrderSummaryRow label={ingredientsCost !== null && incomplete ? "Ingredients (known costs)" : "Ingredients"}>
        {ingredientsCost === null ? "Estimate unavailable" : formatDollars(ingredientsCost)}
      </OrderSummaryRow>
      <OrderSummaryRow label="Materials subtotal">
        {materialsCost === null ? "Check amounts" : formatDollars(materialsCost)}
      </OrderSummaryRow>
      <OrderSummaryRow variant="total" label={incomplete ? "Known tracked cost" : "Tracked order cost"}>
        {total === null ? "–" : formatDollars(total)}
      </OrderSummaryRow>
    </OrderSummaryRows>
    {costOutOfRange.length > 0
      ? <p className="text-sm text-muted-foreground">Some estimates exceed the supported range for costs in cents.</p>
      : incomplete && <p className="text-sm text-muted-foreground">Some ingredient costs are unavailable. {total === null ? "A total is unavailable." : "The total includes only known costs."}</p>}
  </OrderSummaryCard>;
}
