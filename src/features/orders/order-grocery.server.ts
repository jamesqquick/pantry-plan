import { and, asc, eq } from "drizzle-orm";
import { order, orderItem, recipe, type Db } from "@/db";
import { buildGroceryList } from "@/lib/grocery/aggregate";
import { loadOwnedOrderRecipeData } from "@/lib/grocery/recipes";

export function orderGroceryItems(db: Db, userId: string, orderId: string) {
  return db.select({ recipeId: orderItem.recipeId, recipeTitle: recipe.title, batches: orderItem.batches })
    .from(orderItem)
    .innerJoin(order, eq(orderItem.orderId, order.id))
    .leftJoin(recipe, and(eq(orderItem.recipeId, recipe.id), eq(recipe.userId, userId)))
    .where(and(eq(order.id, orderId), eq(order.userId, userId)))
    .orderBy(asc(recipe.title), asc(orderItem.recipeId));
}

export async function loadOrderGrocery(
  db: Db,
  userId: string,
  items: readonly { recipeId: string; batches: number }[],
) {
  const recipeIds = [...new Set(items.map(({ recipeId }) => recipeId))];
  const { recipes, availability } = await loadOwnedOrderRecipeData(db, userId, recipeIds);
  return {
    grocery: buildGroceryList({ orderItems: items, recipes }),
    unavailableRecipeCount: recipeIds.filter((id) => availability[id]?.status !== "checked").length,
  };
}
