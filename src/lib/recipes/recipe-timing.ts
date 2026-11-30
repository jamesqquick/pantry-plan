interface RecipeTimes {
  prepTimeMinutes: number | null;
  cookTimeMinutes: number | null;
  totalTimeMinutes: number | null;
}

export function getRecipeTiming(recipe: RecipeTimes) {
  return [
    { label: "Prep", minutes: recipe.prepTimeMinutes },
    { label: "Cook", minutes: recipe.cookTimeMinutes },
    { label: "Total", minutes: recipe.totalTimeMinutes },
  ].flatMap(({ label, minutes }) => minutes == null ? [] : [{ label, value: `${minutes} min` }]);
}
