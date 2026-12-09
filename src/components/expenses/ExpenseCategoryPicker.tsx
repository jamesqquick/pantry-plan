import { useCallback } from "react";
import { SearchPicker } from "@/components/ui/SearchPicker";
import { expenseCategoryNameSchema, normalizeExpenseCategoryName } from "@/features/expenses/expense-category-name";

export type ExpenseCategoryOption = {
  id: string;
  name: string;
  badge: "Default" | "Yours" | "Archived";
};

export type ExpenseCategorySelection = { id: string } | { newName: string } | null;

type Props = {
  categories: ExpenseCategoryOption[];
  selection: ExpenseCategorySelection;
  originalId?: string | null;
  disabled: boolean;
  onChange: (selection: ExpenseCategorySelection) => void;
  onQueryChange: (query: string) => void;
};

export function ExpenseCategoryPicker({ categories, selection, originalId, disabled, onChange, onQueryChange }: Props) {
  const selectedId = selection && "id" in selection ? selection.id : null;
  const newName = selection && "newName" in selection ? selection.newName : undefined;
  const selectedName = newName ?? categories.find(({ id }) => id === selectedId)?.name ?? "";
  const search = useCallback((query: string) => {
    const normalized = normalizeExpenseCategoryName(query);
    return categories.filter(({ id, name, badge }) =>
      (badge !== "Archived" || id === originalId) && normalizeExpenseCategoryName(name).includes(normalized));
  }, [categories, originalId]);

  return (
    <div className="min-w-0">
      <SearchPicker label="Category" placeholder="Search categories" maxLength={80}
        selectedName={selectedName} selectedId={selectedId} newSelection={newName !== undefined}
        search={search} browseOnOpen disabled={disabled} emptyMessage="No matching categories."
        onQueryChange={onQueryChange}
        queryMessage={(query) => {
          const normalized = normalizeExpenseCategoryName(query);
          if (categories.some(({ id, badge, name }) =>
            id !== originalId && badge === "Archived" && normalizeExpenseCategoryName(name) === normalized)) {
            return "This category is archived. Choose an active category or use a different name.";
          }
        }}
        canCreate={(query) => {
          const normalized = normalizeExpenseCategoryName(query);
          return expenseCategoryNameSchema.safeParse(query).success
            && !categories.some(({ name }) => normalizeExpenseCategoryName(name) === normalized);
        }}
        createLabel={(query) => `Create “${query}”`}
        onSelect={({ id }) => onChange({ id })}
        onCreate={(name) => onChange({ newName: expenseCategoryNameSchema.parse(name) })}
        clearLabel="Clear category" onClear={selection ? () => onChange(null) : undefined}
      />
      {newName && <p className="mt-1.5 text-meta text-muted-foreground">This category will be created when you save.</p>}
    </div>
  );
}
