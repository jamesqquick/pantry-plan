import { useCallback, useRef, useState, useEffect } from "react";
import { Input } from "@/components/ui/Input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";

export type IngredientListItem = {
  id: string;
  name: string;
  userId: string | null;
  category: string | null;
};

export interface IngredientListProps {
  ingredients: IngredientListItem[];
  search: string;
  category: string;
  source: string;
  categories: string[];
  totalCount: number;
  page: number;
  limit: number;
  totalPages: number;
}

function buildQueryString(
  params: Record<string, string | number>,
): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    const s = String(v);
    if (s && !(k === "source" && s === "all") && !(k === "page" && s === "1") && !(k === "limit" && s === "25")) {
      sp.set(k, s);
    }
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : "";
}

export default function IngredientList(initial: IngredientListProps) {
  const [results, setResults] = useState(initial);
  const [searchValue, setSearchValue] = useState(initial.search);
  const [searchError, setSearchError] = useState<"retry" | "sign-in" | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const submittingFilter = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const request = useRef<AbortController | undefined>(undefined);
  const { ingredients, search, category, source, categories, totalCount, page, limit, totalPages } = results;

  const cancelSearch = useCallback(() => {
    clearTimeout(timer.current);
    request.current?.abort();
  }, []);

  useEffect(() => {
    document.addEventListener("astro:before-preparation", cancelSearch);
    window.addEventListener("popstate", cancelSearch);
    return () => {
      document.removeEventListener("astro:before-preparation", cancelSearch);
      window.removeEventListener("popstate", cancelSearch);
      cancelSearch();
    };
  }, [cancelSearch]);

  async function refreshResults(value: string) {
    cancelSearch();
    setSearchError(null);
    const controller = new AbortController();
    request.current = controller;
    const startingUrl = window.location.href;
    const isCurrent = () => !controller.signal.aborted && window.location.href === startingUrl;
    const href = `/ingredients${buildQueryString({ search: value.trim(), category, source, limit })}`;
    try {
      const response = await fetch(href, {
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
      if (!isCurrent()) return;
      if (response.redirected && new URL(response.url).pathname === "/login") {
        setSearchError("sign-in");
        return;
      }
      if (!response.ok) {
        setSearchError("retry");
        return;
      }
      const next: IngredientListProps = await response.json();
      if (!isCurrent()) return;
      window.history.replaceState(window.history.state, "", href);
      setResults(next);
    } catch {
      if (isCurrent()) setSearchError("retry");
    }
  }

  function changeFilter(name: "category" | "source", value: string) {
    const form = formRef.current;
    const field = form?.elements.namedItem(name);
    if (!form || !(field instanceof HTMLInputElement)) return;
    cancelSearch();
    const previousValue = field.value;
    field.value = value;
    submittingFilter.current = true;
    try {
      form.requestSubmit();
    } finally {
      submittingFilter.current = false;
      field.value = previousValue;
    }
  }

  const baseParams = { search, category, source, limit };

  const prevHref =
    page > 1
      ? `/ingredients${buildQueryString({ ...baseParams, page: page - 1 })}`
      : null;
  const nextHref =
    page < totalPages
      ? `/ingredients${buildQueryString({ ...baseParams, page: page + 1 })}`
      : null;

  const emptyCatalog = ingredients.length === 0 && !search && !category && source === "all";
  const emptyCatalogMessage = emptyCatalog && (
      <div className="rounded-lg border border-dashed border-border bg-card/50 p-12 text-center">
        <div className="mx-auto mb-4 inline-flex h-14 w-14 items-center justify-center rounded-full bg-primary-icon-bg text-primary-icon-fg">
          {/* Lucide Carrot */}
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="h-7 w-7"
            aria-hidden="true"
          >
            <path d="M2.27 21.7s9.87-3.5 12.73-6.36a4.5 4.5 0 0 0-6.36-6.37C5.77 11.84 2.27 21.7 2.27 21.7" />
            <path d="M8.64 14l-2.05-2.04M15.34 15l-2.46-2.46" />
            <path d="M22 9s-1.33-2-3.5-2C16.86 7 15 9 15 9s1.33 2 3.5 2S22 9 22 9" />
            <path d="M15 2s-2 1.33-2 3.5S15 9 15 9s2-1.33 2-3.5S15 2 15 2" />
          </svg>
        </div>
        <h2 className="font-display text-xl text-card-foreground">
          No custom ingredients yet
        </h2>
        <p className="mt-1 text-body text-muted-foreground">
          Browse the global catalog or create your first custom ingredient.
        </p>
      </div>
  );

  return (
    <div className="space-y-6">
      {/* Filters */}
      <form
        ref={formRef}
        method="get"
        action="/ingredients"
        onSubmit={(event) => {
          if (submittingFilter.current) return;
          event.preventDefault();
          void refreshResults(searchValue);
        }}
        className="flex flex-col gap-3 sm:flex-row sm:items-end"
      >
        <div className="flex-1">
          <label className="relative block w-full">
            <span className="sr-only">Search ingredients</span>
            {/* Lucide Search */}
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="8" />
              <path d="m21 21-4.3-4.3" />
            </svg>
            <Input
              type="search"
              name="search"
              value={searchValue}
              onChange={(event) => {
                const value = event.target.value;
                setSearchValue(value);
                setSearchError(null);
                cancelSearch();
                if (value.trim() !== search) {
                  timer.current = setTimeout(() => void refreshResults(value), 300);
                }
              }}
              placeholder="Search by name…"
              className="pl-9"
            />
          </label>
        </div>

        <input type="hidden" name="category" value={category} />
        <input type="hidden" name="source" value={source} />
        <input type="hidden" name="limit" value={limit} />

        <div className="flex gap-2">
          <div className="w-full sm:w-44">
            <Select
              value={category || "all"}
              onValueChange={(val) => changeFilter("category", val === "all" ? "" : val)}
            >
              <SelectTrigger aria-label="Category">
                <SelectValue placeholder="All categories" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All categories</SelectItem>
                {categories.map((c) => (
                  <SelectItem key={c} value={c}>
                    {c}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="w-full sm:w-36">
            <Select
              value={source}
              onValueChange={(val) => changeFilter("source", val)}
            >
              <SelectTrigger aria-label="Source">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All sources</SelectItem>
                <SelectItem value="global">Global</SelectItem>
                <SelectItem value="mine">My ingredients</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </form>

      {/* Results info */}
      {searchError === "retry" && <p role="alert" className="text-meta text-muted-foreground">Couldn’t update results. Press Enter to try again.</p>}
      {searchError === "sign-in" && (
        <p role="alert" className="text-meta text-muted-foreground">
          Your session expired. <a className="underline" href={`/login?${new URLSearchParams({ next: `/ingredients${buildQueryString({ ...baseParams, search: searchValue.trim() })}` })}`}>Sign in again</a> to continue.
        </p>
      )}
      {emptyCatalogMessage || (
        <p role="status" className="text-meta text-muted-foreground">
          {totalCount === 0
            ? "No ingredients match your filters."
            : `${totalCount} ingredient${totalCount === 1 ? "" : "s"} found.`}
        </p>
      )}

      {/* List */}
      {ingredients.length > 0 && (
        <ul className="divide-y divide-border rounded-lg border border-border bg-card">
          {ingredients.map((ing) => (
            <li key={ing.id}>
              <a
                href={`/ingredients/${ing.id}`}
                className="flex items-center justify-between gap-4 px-4 py-3 transition-colors hover:bg-primary/5 cursor-pointer"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium text-card-foreground">
                    {ing.name}
                  </p>
                  {ing.category && (
                    <p className="mt-0.5 truncate text-meta text-muted-foreground">
                      {ing.category}
                    </p>
                  )}
                </div>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-meta font-semibold leading-tight sm:text-[10px] ${
                    ing.userId === null
                      ? "bg-blue-50 text-blue-700"
                      : "bg-purple-50 text-purple-700"
                  }`}
                >
                  {ing.userId === null ? "Global" : "Custom"}
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <nav className="flex items-center justify-between gap-4 text-sm">
          {prevHref ? (
            <a
              href={prevHref}
              className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground cursor-pointer"
            >
              {/* Lucide ChevronLeft */}
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-4 w-4"
                aria-hidden="true"
              >
                <path d="m15 18-6-6 6-6" />
              </svg>
              Previous
            </a>
          ) : (
            <span />
          )}

          <span className="text-muted-foreground tabular-nums">
            Page {page} of {totalPages}
          </span>

          {nextHref ? (
            <a
              href={nextHref}
              className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground cursor-pointer"
            >
              Next
              {/* Lucide ChevronRight */}
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-4 w-4"
                aria-hidden="true"
              >
                <path d="m9 18 6-6-6-6" />
              </svg>
            </a>
          ) : (
            <span />
          )}
        </nav>
      )}
    </div>
  );
}
