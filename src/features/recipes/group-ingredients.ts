export function groupIngredients<T extends { sectionName?: string | null }>(ingredients: readonly T[]) {
  const groups: { name: string | null; rows: T[] }[] = [];
  for (const ingredient of ingredients) {
    const name = ingredient.sectionName || null;
    const previous = groups[groups.length - 1];
    if (previous?.name === name) previous.rows.push(ingredient);
    else groups.push({ name, rows: [ingredient] });
  }
  return groups;
}
