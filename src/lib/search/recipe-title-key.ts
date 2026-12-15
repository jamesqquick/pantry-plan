export const recipeTitleUnitWidth = 5;

// Prefix each UTF-16 code unit so SQLite can match at the same boundaries as JavaScript.
export function recipeTitleNeedle(title: string): string {
  return title.toLowerCase().split("").map((unit) =>
    `:${unit.charCodeAt(0).toString(16).padStart(4, "0")}`,
  ).join("");
}

export function recipeTitleKey(title: string): string {
  // The suffix has no unit markers, so it cannot match a search. It lets the
  // rollback trigger distinguish a fresh key even when only title case changed.
  const original = title.split("").map((unit) => unit.charCodeAt(0).toString(16).padStart(4, "0")).join("");
  return `${recipeTitleNeedle(title)}|${original}`;
}
