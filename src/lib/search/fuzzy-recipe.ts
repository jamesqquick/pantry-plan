/**
 * Client-side fuzzy filter for recipe options.
 * - Empty query returns all options.
 * - Otherwise returns options whose title matches the query: either contains the
 *   query as a substring (case-insensitive) or contains the query characters in order.
 * Results are ordered: exact substring matches first, then fuzzy order matches.
 */

export type RecipeOption = { id: string; title: string };

/** True if every character of q appears in t in order (with possible gaps). */
function fuzzyOrderMatch(t: string, q: string): boolean {
  let j = 0;
  for (let i = 0; i < t.length && j < q.length; i++) {
    if (t[i] === q[j]) j++;
  }
  return j === q.length;
}

// The query is trimmed and lowercased once by the caller.
export function fuzzyTextRank(value: string | null, query: string): 0 | 1 | 2 {
  if (!value) return 0;
  const text = value.toLowerCase();
  if (text.includes(query)) return 2;
  return fuzzyOrderMatch(text, query) ? 1 : 0;
}

export function fuzzyFilterRecipes(
  options: RecipeOption[],
  query: string
): RecipeOption[] {
  const trimmed = query.trim().toLowerCase();
  if (trimmed === "") return options;

  const exact: RecipeOption[] = [];
  const fuzzy: RecipeOption[] = [];
  for (const opt of options) {
    const rank = fuzzyTextRank(opt.title, trimmed);
    if (rank === 2) {
      exact.push(opt);
    } else if (rank === 1) {
      fuzzy.push(opt);
    }
  }
  return [...exact, ...fuzzy];
}
