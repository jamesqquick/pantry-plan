import { useRef, useState } from "react";
import { actions } from "astro:actions";
import { Info } from "lucide-react";
import { SearchPicker } from "@/components/ui/SearchPicker";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/Tooltip";
import { normalizeIngredientName } from "@/lib/ingredients/normalize";

interface Props {
  ingredientId: string | null;
  ingredientName: string | null | undefined;
  createIngredientName: string | null | undefined;
  disabled?: boolean;
  onMap: (ingredientId: string, ingredientName: string) => void;
  onCreate: (ingredientName: string) => void;
  onClear: () => void;
}

class IngredientSearchError extends Error {}

async function searchIngredients(query: string) {
  const { data, error } = await actions.ingredients.searchForPicker({ query });
  if (error || !data) throw new IngredientSearchError(error?.message || "Ingredient search failed.");
  return data.map((ingredient) => ({
    ...ingredient,
    badge: ingredient.source === "custom" ? "Yours" : "Global",
  }));
}

export function IngredientMapper({
  ingredientId, ingredientName, createIngredientName, disabled = false, onMap, onCreate, onClear,
}: Props) {
  const [helpOpen, setHelpOpen] = useState(false);
  const helpWasOpenOnPointerDown = useRef(false);
  const selectedName = ingredientName || createIngredientName || ingredientId || "";

  return (
    <SearchPicker
      label="Catalog ingredient"
      labelHelp={
        <TooltipProvider>
          <Tooltip open={helpOpen && !disabled} onOpenChange={setHelpOpen}>
            <TooltipTrigger asChild>
              <button type="button" aria-label="About catalog ingredients" disabled={disabled}
                onPointerDownCapture={() => { helpWasOpenOnPointerDown.current = helpOpen; }}
                onClick={(event) => {
                  event.preventDefault();
                  setHelpOpen(event.detail === 0 ? !helpOpen : !helpWasOpenOnPointerDown.current);
                }}
                className="inline-flex h-6 w-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <Info size={15} aria-hidden="true" />
              </button>
            </TooltipTrigger>
            <TooltipContent>Link this recipe line to a catalog item to combine matching shopping-list items, convert units, and estimate cost.</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      }
      placeholder="Choose an ingredient"
      maxLength={500}
      disabled={disabled}
      selectedId={ingredientId}
      selectedName={selectedName}
      newSelection={Boolean(createIngredientName)}
      search={searchIngredients}
      debounceMs={250}
      searchingMessage="Searching catalog…"
      hint={
        <>
          <p>Search your catalog by ingredient name.</p>
          {(ingredientId || createIngredientName) && (
            <p className="mt-1 break-words">
              {createIngredientName ? "New catalog ingredient: " : "Current mapping: "}{selectedName}
            </p>
          )}
        </>
      }
      canCreate={(query, options) => {
        const name = normalizeIngredientName(query);
        return name !== "" && !options.some((option) => option.source === "custom" && option.normalizedName === name);
      }}
      createLabel={(query) => `Create my own "${query}"`}
      onSelect={(option) => onMap(option.id, option.name)}
      onCreate={onCreate}
      clearLabel="Clear mapping"
      onClear={ingredientId || createIngredientName ? onClear : undefined}
    />
  );
}
