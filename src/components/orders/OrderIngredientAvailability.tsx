import { useId } from "react";
import { incompatibleGroupReason } from "@/lib/grocery/aggregate";
import type { RecipeAvailability, RecipeAvailabilityNotice } from "@/lib/grocery/recipes";
import type { OrderItemRow, RecipeOption } from "./OrderItemsEditor";

interface OrderIngredientAvailabilityProps {
  items: OrderItemRow[];
  recipeOptions: RecipeOption[];
}

export function OrderIngredientAvailability({ items, recipeOptions }: OrderIngredientAvailabilityProps) {
  const headingId = useId();
  const selectedRecipes = items.flatMap((row) => {
    const selected = recipeOptions.find((recipe) => recipe.id === row.recipeId);
    return selected ? [selected] : [];
  });
  const unavailableRecipes = [...new Set(
    selectedRecipes.filter((recipe) => recipe.availability.status === "unavailable").map((recipe) => recipe.title),
  )];
  const noticesByKey = new Map<string, RecipeAvailabilityNotice & { recipeTitles: string[] }>();
  const groupsByIngredient = new Map<string, Array<{
    group: NonNullable<RecipeAvailability["quantityGroups"]>[number];
    recipeTitle: string;
  }>>();

  function addNotice(recipeTitle: string, notice: RecipeAvailabilityNotice) {
    const key = `${notice.code}\u0000${notice.href ?? ""}\u0000${notice.message}`;
    const existing = noticesByKey.get(key);
    if (existing) {
      if (!existing.recipeTitles.includes(recipeTitle)) existing.recipeTitles.push(recipeTitle);
    } else {
      noticesByKey.set(key, { ...notice, recipeTitles: [recipeTitle] });
    }
  }

  for (const recipe of selectedRecipes) {
    for (const notice of recipe.availability.notices) addNotice(recipe.title, notice);
    if (recipe.availability.status !== "checked") continue;
    for (const group of recipe.availability.quantityGroups ?? []) {
      const previousGroups = groupsByIngredient.get(group.ingredientId) ?? [];
      for (const previous of previousGroups) {
        if (previous.group.basisUnit === group.basisUnit) continue;
        const notice: RecipeAvailabilityNotice = {
          code: "cannot-combine",
          message: incompatibleGroupReason(previous.group.basisUnit, group.basisUnit, group),
          href: `/ingredients/${group.ingredientId}`,
        };
        addNotice(previous.recipeTitle, notice);
        addNotice(recipe.title, notice);
      }
      previousGroups.push({ group, recipeTitle: recipe.title });
      groupsByIngredient.set(group.ingredientId, previousGroups);
    }
  }

  if (unavailableRecipes.length === 0 && noticesByKey.size === 0) return null;

  return (
    <section aria-labelledby={headingId} className="space-y-3 rounded-lg border border-warning/30 bg-warning/10 p-4 text-body wrap-anywhere text-foreground">
      <h2 id={headingId} className="font-medium">Ingredient availability</h2>
      {unavailableRecipes.length > 0 && (
        <p role="status">
          Availability for {unavailableRecipes.join(", ")} could not be checked. Cost and conversion details may be incomplete.
        </p>
      )}
      {noticesByKey.size > 0 && (
        <ul className="list-disc space-y-1 pl-5">
          {[...noticesByKey.entries()].map(([key, notice]) => (
            <li key={key}>
              {notice.recipeTitles.join(", ")}: {notice.href ? (
                <a href={notice.href} className="underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground">{notice.message}</a>
              ) : notice.message}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
