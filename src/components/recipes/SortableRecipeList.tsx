import { useMemo, useState, type ReactNode } from "react";
import {
  Accessibility,
  PointerActivationConstraints,
  PointerSensor,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/dom";
import { DragDropProvider, DragOverlay } from "@dnd-kit/react";
import { isSortable, useSortable } from "@dnd-kit/react/sortable";
import { ArrowDown, ArrowUp, GripVertical, Plus, X } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/Tooltip";
import { cn } from "@/lib/utils";
import { RecipeEditorSection, type RecipeEditorSectionOptions } from "./RecipeEditorSection";
import type { RecipeEditorRow } from "./useRecipeEditorRows";

type RowKind = "ingredient" | "step";
const rowLabels = { ingredient: "Ingredient", section: "Section", step: "Step" };

interface SortableRecipeListProps<T> {
  kind: RowKind;
  rows: RecipeEditorRow<T>[];
  disabled?: boolean;
  onAdd: () => string;
  onAddSection?: () => string;
  onMove: (id: string, to: number) => void;
  onRemove: (id: string) => void;
  getText: (value: T) => string;
  isSection?: (value: T) => boolean;
  section?: RecipeEditorSectionOptions;
  error?: string;
  children: (row: RecipeEditorRow<T>, index: number) => ReactNode;
}

const pointerSensor = PointerSensor.configure({
  activationConstraints(event) {
    return event.pointerType === "touch"
      ? [new PointerActivationConstraints.Delay({ value: 180, tolerance: 8 })]
      : [new PointerActivationConstraints.Distance({ value: 5 })];
  },
});

const accessibility = Accessibility.configure({
  screenReaderInstructions: {
    draggable:
      "Press Space or Enter to pick up this item. Use the up and down arrow keys to move it. Press Space or Enter to drop, or Escape to cancel. You can also use the move up and move down buttons.",
  },
  announcements: {
    dragstart({ operation: { source } }: DragStartEvent) {
      if (!isSortable(source)) return;
      return `${source.data.label} picked up. Position ${source.initialIndex + 1} of ${source.data.count}.`;
    },
    dragover({ operation: { source } }: DragOverEvent) {
      if (!isSortable(source)) return;
      return `${source.data.label}, position ${source.index + 1} of ${source.data.count}.`;
    },
    dragend({ canceled, operation: { source } }: DragEndEvent) {
      if (canceled) return "Reordering canceled. Order unchanged.";
      if (!isSortable(source)) return;
      return `${source.data.label} moved to position ${source.index + 1} of ${source.data.count}.`;
    },
  },
});

const controlClassName =
  "flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-input text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-default disabled:opacity-30 motion-reduce:transition-none";

function SortableRecipeRow({
  id,
  index,
  count,
  kind,
  number,
  text,
  disabled,
  dragging,
  canRemove,
  nested,
  onMove,
  onRemove,
  children,
}: {
  id: string;
  index: number;
  count: number;
  kind: RowKind | "section";
  number: number;
  text: string;
  disabled: boolean;
  dragging: boolean;
  canRemove: boolean;
  nested: boolean;
  onMove: SortableRecipeListProps<unknown>["onMove"];
  onRemove: SortableRecipeListProps<unknown>["onRemove"];
  children: ReactNode;
}) {
  const label = `${rowLabels[kind]} ${number}`;
  const data = useMemo(
    () => ({ label, text: text.trim() || label, count }),
    [label, text, count],
  );
  const sortable = useSortable({
    id,
    index,
    disabled: disabled || count < 2,
    data,
    transition: { duration: 180, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
  });
  const { ref, handleRef, isDragSource } = sortable;

  return (
    <li
      ref={ref}
      data-recipe-row={kind}
      className={cn(
        "relative min-w-0 rounded-xl border border-border transition-[border-color,box-shadow] motion-reduce:transition-none",
        kind === "section" ? "bg-muted/50 p-2" : "bg-card p-3 sm:p-4",
        nested && "ms-2 sm:ms-4",
        isDragSource && "border-primary/50 bg-primary/5 ring-2 ring-primary/15",
      )}
    >
      <div className={cn("flex items-center gap-1", kind === "section" ? "flex-wrap" : "-mx-1 -mt-1 mb-2")}>
        <button
          ref={handleRef}
          type="button"
          disabled={disabled || count < 2}
          aria-label={`Reorder ${kind} ${number}`}
          title="Hold and drag to reorder"
          className={cn(
            controlClassName,
            "touch-none select-none hover:bg-transparent active:cursor-grabbing active:bg-transparent enabled:cursor-grab",
          )}
        >
          <GripVertical className="size-5" aria-hidden="true" />
        </button>
        {kind === "section" ? (
          <fieldset disabled={disabled || dragging} className="min-w-32 flex-1">
            {children}
          </fieldset>
        ) : (
          <span className="ml-1 min-w-0 flex-1 text-meta font-semibold text-muted-foreground">
            {kind === "ingredient" ? (
              <span className="sr-only">{label}</span>
            ) : (
              <>
                <span className="sr-only sm:not-sr-only">Step{" "}</span>
                <span className="inline-flex size-7 items-center justify-center rounded-full bg-secondary text-secondary-foreground sm:size-auto sm:bg-transparent sm:text-muted-foreground">
                  {number}
                </span>
              </>
            )}
          </span>
        )}
        <div className="ml-auto flex gap-1">
          <button
            type="button"
            aria-label={`Move ${kind} ${number} up`}
            title="Move up"
            disabled={disabled || dragging || index === 0}
            onClick={() => onMove(id, index - 1)}
            className={cn(controlClassName, "mobile-action-control")}
          >
            <ArrowUp className="size-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label={`Move ${kind} ${number} down`}
            title="Move down"
            disabled={disabled || dragging || index === count - 1}
            onClick={() => onMove(id, index + 1)}
            className={cn(controlClassName, "mobile-action-control")}
          >
            <ArrowDown className="size-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label={`Remove ${kind} ${number}`}
            title={`Remove ${kind}`}
            disabled={disabled || dragging || !canRemove}
            onClick={() => onRemove(id)}
            className={cn(
              controlClassName,
              "mobile-action-control mobile-action-control-destructive hover:bg-destructive/10 hover:text-destructive",
            )}
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
      </div>
      {kind !== "section" && (
        <fieldset disabled={disabled || dragging} className="min-w-0">
          {children}
        </fieldset>
      )}
    </li>
  );
}

export function SortableRecipeList<T>({
  kind,
  rows,
  disabled = false,
  onAdd,
  onAddSection,
  onMove,
  onRemove,
  getText,
  isSection,
  section,
  error,
  children,
}: SortableRecipeListProps<T>) {
  const [dragging, setDragging] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const List = kind === "step" ? "ol" : "ul";
  let rowNumber = 0;
  let sectionNumber = 0;
  const items = rows.map((row) => isSection?.(row.value)
    ? { row, kind: "section" as const, number: ++sectionNumber }
    : { row, kind, number: ++rowNumber });
  const firstSectionIndex = items.findIndex((item) => item.kind === "section");

  function moveRow(id: string, to: number) {
    const from = rows.findIndex((row) => row.id === id);
    if (disabled || from < 0 || to < 0 || to >= rows.length || from === to) return;
    const item = items[from]!;
    onMove(id, to);
    setAnnouncement("");
    requestAnimationFrame(() => {
      setAnnouncement(
        `${rowLabels[item.kind]} ${item.number} moved to position ${to + 1} of ${rows.length}.`,
      );
    });
  }

  function renderRow({ row, kind, number }: (typeof items)[number], index: number) {
    return (
      <SortableRecipeRow
        key={row.id}
        id={row.id}
        index={index}
        count={rows.length}
        kind={kind}
        number={number}
        text={getText(row.value)}
        disabled={disabled}
        dragging={dragging}
        canRemove={kind === "section" || rowNumber > 1}
        nested={kind === "ingredient" && firstSectionIndex >= 0 && index > firstSectionIndex}
        onMove={moveRow}
        onRemove={onRemove}
      >
        {children(row, number - 1)}
      </SortableRecipeRow>
    );
  }

  const addInHeader = Boolean(section?.disclosure);

  function renderAddButton(add: () => string, label: string) {
    return (
      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={disabled || dragging}
        className={cn("min-h-11", addInHeader ? "gap-1.5 border-transparent bg-secondary px-2 sm:px-3" : "w-full sm:w-auto")}
        onClick={() => {
          const id = add();
          requestAnimationFrame(() => {
            const field = document.getElementById(id);
            field?.focus({ preventScroll: addInHeader });
            if (addInHeader) field?.scrollIntoView?.({ block: "nearest" });
          });
        }}
      >
        <Plus className="size-4" aria-hidden="true" />
        {label}
      </Button>
    );
  }

  const addActions = (
    <div className={cn("flex flex-wrap", addInHeader ? "gap-1.5" : "gap-2")}>
      {renderAddButton(onAdd, `Add ${kind}`)}
      {onAddSection && (
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>{renderAddButton(onAddSection, "Add section")}</TooltipTrigger>
            <TooltipContent>
              Sections group ingredients under headings like Dough or Filling.
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      )}
    </div>
  );

  const list = (
    <>
      <p className="text-meta leading-relaxed text-muted-foreground">
        {sectionNumber > 0
          ? "Drag rows or use the arrows. Ingredients belong to the section heading above them."
          : "Hold the grip to drag, or use the arrows to reorder."}
      </p>
      <List
        aria-label={kind === "ingredient" ? "Ingredients" : "Instructions"}
        className="space-y-3"
      >
        {items.map(renderRow)}
      </List>
      {error && <p className="text-meta text-destructive">{error}</p>}
    </>
  );

  return (
    <DragDropProvider
      sensors={(defaults) => [
        ...defaults.filter((sensor) => sensor !== PointerSensor),
        pointerSensor,
      ]}
      plugins={(defaults) => [...defaults, accessibility]}
      onDragStart={() => {
        setDragging(true);
        setAnnouncement("");
      }}
      onDragEnd={(event) => {
        setDragging(false);
        const { source } = event.operation;
        if (disabled || event.canceled || !isSortable(source)) return;
        if (source.index !== source.initialIndex) onMove(String(source.id), source.index);
      }}
    >
      {section
        ? <RecipeEditorSection {...section} actions={addActions} dragging={dragging}>{list}</RecipeEditorSection>
        : <>{list}{addActions}</>}
      <span
        role="status"
        aria-label={`${kind === "ingredient" ? "Ingredient" : "Step"} order`}
        className="sr-only"
        aria-live="polite"
        aria-atomic="true"
      >
        {announcement}
      </span>
      <DragOverlay
        dropAnimation={{ duration: 160, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }}
        style={{ height: "auto", maxWidth: "24rem" }}
      >
        {(source) => (
          <div
            aria-hidden="true"
            className="flex items-center gap-3 rounded-xl border-2 border-primary bg-card p-3 text-card-foreground shadow-lg"
          >
            <GripVertical className="size-5 shrink-0 text-primary-on-card" />
            <div className="min-w-0">
              <p className="text-meta font-semibold text-primary-on-card">{source.data.label}</p>
              <p className="line-clamp-2 break-words text-body">{source.data.text}</p>
            </div>
          </div>
        )}
      </DragOverlay>
    </DragDropProvider>
  );
}
