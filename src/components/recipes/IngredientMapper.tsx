import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { actions } from "astro:actions";
import { ChevronDown, Info, Plus } from "lucide-react";
import type { PickerIngredient } from "@/actions/ingredients";
import { normalizeIngredientName } from "@/lib/ingredients/normalize";
import { Input } from "@/components/ui/Input";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/Tooltip";

type PickerResult = PickerIngredient & { normalizedName: string };

interface Props {
  ingredientId: string | null;
  ingredientName: string | null | undefined;
  createIngredientName: string | null | undefined;
  disabled?: boolean;
  onMap: (ingredientId: string, ingredientName: string) => void;
  onCreate: (ingredientName: string) => void;
  onClear: () => void;
}

const CATALOG_INGREDIENT_HELP =
  "Link this recipe line to a catalog item to combine matching shopping-list items, convert units, and estimate cost.";

export function IngredientMapper({
  ingredientId,
  ingredientName,
  createIngredientName,
  disabled = false,
  onMap,
  onCreate,
  onClear,
}: Props) {
  const listboxId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const helpWasOpenOnPointerDown = useRef(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PickerResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [completedQuery, setCompletedQuery] = useState<string | null>(null);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);

  const trimmedQuery = query.trim();
  const selectedName =
    ingredientName || createIngredientName || ingredientId || "";
  const isMapped = Boolean(ingredientId || createIngredientName);
  const showNewBadge = !open && Boolean(createIngredientName);
  const showSearchHint = open && trimmedQuery.length === 0;
  const searchComplete = completedQuery === trimmedQuery;
  const visibleResults = searchComplete ? results : [];
  const normalizedQuery = normalizeIngredientName(trimmedQuery);
  const canCreate =
    searchComplete && !searchError && normalizedQuery !== "" &&
    !visibleResults.some((item) => item.source === "custom" && item.normalizedName === normalizedQuery);
  const createIndex = visibleResults.length;
  const optionCount = visibleResults.length + (canCreate ? 1 : 0);
  const activeOption =
    highlightedIndex >= 0 && highlightedIndex < optionCount
      ? `${listboxId}-option-${highlightedIndex === createIndex ? "create" : visibleResults[highlightedIndex]?.id}`
      : undefined;

  useEffect(() => {
    if (!open) return;

    function handleOutsidePointer(event: PointerEvent) {
      if (containerRef.current?.contains(event.target as Node)) return;
      setOpen(false);
    }

    document.addEventListener("pointerdown", handleOutsidePointer);
    return () => document.removeEventListener("pointerdown", handleOutsidePointer);
  }, [open]);

  useEffect(() => {
    const input = inputRef.current;
    if (!open && input && document.activeElement === input) input.select();
  }, [open, selectedName]);

  useEffect(() => {
    if (open && activeOption) {
      document.getElementById(activeOption)?.scrollIntoView?.({ block: "nearest" });
    }
  }, [open, activeOption]);

  useEffect(() => {
    if (disabled) setOpen(false);
    if (!open || disabled || trimmedQuery.length === 0) {
      setResults([]);
      setSearching(false);
      setSearchError(null);
      setCompletedQuery(null);
      setHighlightedIndex(-1);
      return;
    }

    let cancelled = false;
    setResults([]);
    setSearching(true);
    setSearchError(null);
    setCompletedQuery(null);
    setHighlightedIndex(-1);

    const timer = window.setTimeout(async () => {
      try {
        const { data, error } = await actions.ingredients.searchForPicker({
          query: trimmedQuery,
        });
        if (cancelled) return;
        if (error || !data) {
          setSearchError(error?.message || "Ingredient search failed.");
          return;
        }
        setResults(data);
        setCompletedQuery(trimmedQuery);
      } catch (cause) {
        if (cancelled) return;
        setSearchError(
          cause instanceof Error && cause.message
            ? `Ingredient search failed: ${cause.message}`
            : "Ingredient search failed.",
        );
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [disabled, open, trimmedQuery]);

  function closePicker(clearSearch = false) {
    setOpen(false);
    if (clearSearch) setQuery("");
  }

  function selectResult(item: PickerResult) {
    onMap(item.id, item.name);
    closePicker(true);
  }

  function selectCreate() {
    onCreate(trimmedQuery);
    closePicker(true);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      if (optionCount > 0) {
        setHighlightedIndex((current) =>
          event.key === "ArrowDown"
            ? Math.min(current + 1, optionCount - 1)
            : Math.max(current - 1, 0),
        );
      }
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      if (canCreate && highlightedIndex === createIndex) {
        selectCreate();
        return;
      }
      const result = visibleResults[highlightedIndex];
      if (result) selectResult(result);
    }
  }

  return (
    <div
      ref={containerRef}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) closePicker();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open || event.nativeEvent.isComposing) return;
        event.preventDefault();
        inputRef.current?.focus();
        closePicker();
      }}
      className="relative w-full min-w-0 space-y-1.5"
    >
      <div className="flex min-h-5 items-center gap-1.5">
        <label
          htmlFor={`${listboxId}-input`}
          className="text-meta font-medium text-muted-foreground"
        >
          Catalog ingredient
        </label>
        <TooltipProvider>
          <Tooltip open={helpOpen && !disabled} onOpenChange={setHelpOpen}>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label="About catalog ingredients"
                disabled={disabled}
                onPointerDownCapture={() => {
                  // Radix dismisses an open tooltip on pointer down, before click runs.
                  helpWasOpenOnPointerDown.current = helpOpen;
                }}
                onClick={(event) => {
                  event.preventDefault();
                  setHelpOpen(event.detail === 0 ? !helpOpen : !helpWasOpenOnPointerDown.current);
                }}
                className="inline-flex h-6 w-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Info size={15} aria-hidden="true" />
              </button>
            </TooltipTrigger>
            <TooltipContent>{CATALOG_INGREDIENT_HELP}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </div>

      <div className="relative">
        <Input
          ref={inputRef}
          id={`${listboxId}-input`}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open && !disabled}
          aria-controls={open && !disabled ? listboxId : undefined}
          aria-activedescendant={open ? activeOption : undefined}
          aria-describedby={
            showSearchHint ? `${listboxId}-hint` : showNewBadge ? `${listboxId}-new` : undefined
          }
          autoComplete="off"
          disabled={disabled}
          maxLength={500}
          placeholder="Choose an ingredient"
          value={open ? query : selectedName}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
          }}
          onKeyDown={handleKeyDown}
          className={`h-11 min-w-0 hover:border-foreground/40 ${showNewBadge ? "pr-24" : "pr-10"}`}
        />
        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center gap-2">
          {showNewBadge && (
            <span
              id={`${listboxId}-new`}
              className="inline-flex shrink-0 items-center rounded-full border border-success/30 bg-success/10 px-2 py-0.5 text-xs font-medium text-success"
            >
              New
            </span>
          )}
          <ChevronDown
            size={16}
            aria-hidden="true"
            className={`shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`}
          />
        </span>
      </div>

      {open && !disabled && (
        <div className="absolute left-0 right-0 top-full z-50 mt-1 w-full max-w-full overflow-hidden rounded-input border border-border bg-card shadow-lg">
          <div className="p-1">
            {searching && (
              <p role="status" onMouseDown={(event) => event.preventDefault()} className="px-3 py-2 text-meta text-muted-foreground">
                Searching catalog…
              </p>
            )}
            {searchError && (
              <p role="alert" onMouseDown={(event) => event.preventDefault()} className="px-3 py-2 text-meta text-destructive">
                {searchError}
              </p>
            )}
            {showSearchHint && (
              <div
                id={`${listboxId}-hint`}
                onMouseDown={(event) => event.preventDefault()}
                className="px-3 py-2 text-meta text-muted-foreground"
              >
                <p>Search your catalog by ingredient name.</p>
                {isMapped && (
                  <p className="mt-1 break-words">
                    {createIngredientName ? "New catalog ingredient: " : "Current mapping: "}
                    {selectedName}
                  </p>
                )}
              </div>
            )}
            <div
              id={listboxId}
              role="listbox"
              aria-label="Catalog ingredient results"
            >
              <div role="presentation" className="max-h-60 overflow-y-auto">
                {visibleResults.map((item, index) => (
                  <button
                    id={`${listboxId}-option-${item.id}`}
                    key={item.id}
                    type="button"
                    role="option"
                    tabIndex={-1}
                    aria-selected={item.id === ingredientId}
                    className={`flex min-h-11 w-full min-w-0 items-center justify-between gap-3 rounded-input px-3 py-2 text-left text-sm ${
                      index === highlightedIndex
                        ? "bg-primary/10 text-foreground"
                        : "text-foreground hover:bg-accent"
                    }`}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => selectResult(item)}
                  >
                    <span className="min-w-0 flex-1 break-words">{item.name}</span>
                    <span className="shrink-0 text-meta text-muted-foreground">
                      {item.source === "custom" ? "Yours" : "Global"}
                    </span>
                  </button>
                ))}
              </div>
              {canCreate && (
                <div role="presentation" className={createIndex > 0 ? "mt-1 border-t border-border pt-1" : undefined}>
                  <button
                    id={`${listboxId}-option-create`}
                    type="button"
                    role="option"
                    tabIndex={-1}
                    aria-selected={false}
                    className={`flex min-h-11 w-full min-w-0 items-center gap-2 rounded-input px-3 py-2 text-left text-sm font-medium text-primary-on-card ${
                      highlightedIndex === createIndex
                        ? "bg-primary/10"
                        : "hover:bg-accent"
                    }`}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={selectCreate}
                  >
                    <Plus size={16} aria-hidden="true" className="shrink-0" />
                    <span className="min-w-0 flex-1 break-words">Create my own &quot;{trimmedQuery}&quot;</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {isMapped && (
            <div className="border-t border-border px-2 py-2">
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  onClear();
                  inputRef.current?.focus();
                  closePicker(true);
                }}
                className="min-h-11 rounded-input px-3 py-2 text-meta font-medium text-primary-on-card hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Clear mapping
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
