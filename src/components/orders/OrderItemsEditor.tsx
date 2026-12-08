import { useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { OrderItemPicker } from "./OrderItemPicker";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { ORDER_ITEM_BATCH_VALUES } from "@/features/orders/orders.schemas";
import type { RecipeAvailability } from "@/lib/grocery/recipes";

function batchLabel(v: number): string {
  return v === 0.5 ? "½" : String(v);
}

export type RecipeOption = { id: string; title: string; availability: RecipeAvailability };
export type OrderItemRow = { recipeId: string; batches: number };

interface OrderItemsEditorProps {
  recipeOptions: RecipeOption[];
  items: OrderItemRow[];
  onChange: (items: OrderItemRow[]) => void;
}

export function OrderItemsEditor({
  recipeOptions,
  items,
  onChange,
}: OrderItemsEditorProps) {
  const nextRowKey = useRef(items.length);
  const [rowKeys, setRowKeys] = useState(() => items.map((_, index) => index));

  function addRow() {
    setRowKeys((keys) => [...keys, nextRowKey.current++]);
    onChange([...items, { recipeId: "", batches: 1 }]);
  }

  function removeRow(index: number) {
    if (items.length <= 1) return;
    setRowKeys((keys) => keys.filter((_, i) => i !== index));
    onChange(items.filter((_, i) => i !== index));
  }

  function updateRow(index: number, patch: Partial<OrderItemRow>) {
    const next = [...items];
    next[index] = { ...next[index]!, ...patch };
    onChange(next);
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-medium text-foreground">
          Recipes & batches
        </h2>
        <Button type="button" variant="secondary" size="sm" onClick={addRow} className="min-h-11">
          {/* Lucide Plus */}
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="mr-1 h-3.5 w-3.5"
            aria-hidden="true"
          >
            <path d="M12 5v14" />
            <path d="M5 12h14" />
          </svg>
          Add recipe
        </Button>
      </div>

      {items.length === 0 ? (
        <p className="text-body text-muted-foreground">
          No items. Add at least one recipe.
        </p>
      ) : (
        <div className="space-y-2">
          {items.map((row, index) => {
            const selectedRecipe = recipeOptions.find((r) => r.id === row.recipeId);
            return (
              <div
                key={rowKeys[index]}
                className="flex flex-col gap-2 sm:flex-row sm:items-center"
              >
                {/* Recipe picker */}
                <div className="relative min-w-0 flex-1">
                  <RecipePickerInput
                    label={`Recipe ${index + 1}`}
                    value={row.recipeId}
                    displayName={selectedRecipe?.title ?? ""}
                    options={recipeOptions.filter(
                      (r) =>
                        r.id === row.recipeId ||
                        !items.some((item, i) => i !== index && item.recipeId === r.id),
                    )}
                    onSelect={(id) => updateRow(index, { recipeId: id })}
                  />
                </div>

                {/* Batches + remove */}
                <div className="flex items-center gap-2">
                  <Select
                    value={String(row.batches)}
                    onValueChange={(v) => updateRow(index, { batches: Number(v) })}
                  >
                    <SelectTrigger
                      aria-label={`Batches for ${selectedRecipe?.title ?? `recipe ${index + 1}`}`}
                      className="w-20 shrink-0"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {ORDER_ITEM_BATCH_VALUES.map((v) => (
                        <SelectItem key={v} value={String(v)}>
                          {batchLabel(v)}×
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  <Button
                    type="button"
                    variant="ghost-danger"
                    size="sm"
                    onClick={() => removeRow(index)}
                    disabled={items.length <= 1}
                    aria-label={`Remove recipe ${index + 1}`}
                    className="min-h-11 min-w-11 sm:min-h-0 sm:min-w-0"
                  >
                    {/* Lucide X */}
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
                      <path d="M18 6 6 18" />
                      <path d="m6 6 12 12" />
                    </svg>
                    <span className="sm:hidden ml-1">Remove</span>
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function RecipePickerInput({
  label,
  value,
  displayName,
  options,
  onSelect,
}: {
  label: string;
  value: string;
  displayName: string;
  options: RecipeOption[];
  onSelect: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  return <OrderItemPicker
    label={label}
    value={value}
    displayName={displayName}
    query={query}
    options={options.map((recipe) => ({ id: recipe.id, name: recipe.title }))}
    placeholder="Search recipes…"
    emptyMessage="No matching recipes"
    onSearchChange={(next) => { setQuery(next); if (value) onSelect(""); }}
    onSelect={(id) => { setQuery(""); onSelect(id); }}
  />;
}
