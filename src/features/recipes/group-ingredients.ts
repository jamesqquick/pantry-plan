export function groupIngredients<T extends { sectionName?: string | null }>(ingredients: readonly T[]) {
  const groups = Map.groupBy(ingredients, (ingredient) => ingredient.sectionName ?? null);
  return Array.from(groups, ([name, rows]) => ({ name, rows }));
}
