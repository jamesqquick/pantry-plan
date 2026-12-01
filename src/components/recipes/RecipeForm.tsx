import { useEffect, useRef, useState } from "react";
import { actions } from "astro:actions";
import { ChevronDown, Plus } from "lucide-react";
import { arrayMove } from "@dnd-kit/helpers";
import { INGREDIENT_UNITS, type IngredientUnit } from "@/db/schema/enums";
import { parseQuantityText } from "@/lib/quantity/quantity";
import { Button } from "@/components/ui/Button";
import {
  MobileFormActions,
  mobileFormActionButtonClass,
} from "@/components/ui/MobileFormActions";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { RecipeTags } from "@/components/recipes/RecipeTags";
import { IngredientMapper } from "@/components/recipes/IngredientMapper";
import { requiredIngredientMeasurementsSchema } from "@/features/recipes/ingredient-measurements";
import { MAX_INGREDIENT_SECTION_NAME, type RecipeIngredientItemInput } from "@/features/recipes/recipe-ingredients.schemas";
import { SortableRecipeList } from "./SortableRecipeList";
import { useRecipeEditorRows } from "./useRecipeEditorRows";
import { RecipePhotoFields } from "./RecipePhotoFields";
import { RecipeSharing, type RecipeSharingSettings } from "./RecipeSharing";
import { recipeVisibilityToastKey } from "./RecipeVisibilityToast";

export type RecipeFormMode = "create" | "edit";
const UNSECTIONED = "unsectioned";

export type RecipeIngredientDraft = {
  displayText: string;
  sectionName?: string | null;
  quantityText: string;
  unit: IngredientUnit | "";
  rawText: string | null;
  ingredientId: string | null;
  ingredientName?: string | null;
  createIngredientName?: string | null;
};

export interface RecipeFormInitial {
  id?: string;
  title: string;
  sourceUrl: string;
  imageUrl: string;
  servings: string;
  prepTimeMinutes: string;
  cookTimeMinutes: string;
  totalTimeMinutes: string;
  notes: string;
  instructions: string[];
  ingredients: RecipeIngredientDraft[];
  tagIds: string[];
}

export interface RecipeFormProps {
  mode: RecipeFormMode;
  initial: RecipeFormInitial;
  allTags: { id: string; name: string }[];
  onBusyChange?: (busy: boolean) => void;
  sharing?: RecipeSharingSettings;
}

/** Blank ingredient row for the repeater. */
function emptyIngredient(): RecipeIngredientDraft {
  return {
    displayText: "",
    quantityText: "",
    unit: "",
    rawText: null,
    ingredientId: null,
    createIngredientName: null,
  };
}

/** Parse a numeric-ish form field to int|undefined for the action payload. */
function parseIntOr(value: string): number | undefined {
  const trimmed = value.trim();
  if (trimmed === "") return undefined;
  const n = parseInt(trimmed, 10);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

export default function RecipeForm({
  mode,
  initial,
  allTags,
  onBusyChange,
  sharing,
}: RecipeFormProps) {
  const [title, setTitle] = useState(initial.title);
  const [sourceUrl, setSourceUrl] = useState(initial.sourceUrl);
  const [imageUrl, setImageUrl] = useState(initial.imageUrl);
  const [photo, setPhoto] = useState<File | null>(null);
  const [savedRecipeId, setSavedRecipeId] = useState<string | null>(null);
  const [servings, setServings] = useState(initial.servings);
  const [prepTime, setPrepTime] = useState(initial.prepTimeMinutes);
  const [cookTime, setCookTime] = useState(initial.cookTimeMinutes);
  const [totalTime, setTotalTime] = useState(initial.totalTimeMinutes);
  const [notes, setNotes] = useState(initial.notes);
  const [sections, setSections] = useState(() =>
    [...new Set(initial.ingredients.map((row) => row.sectionName).filter((name): name is string => !!name))]
      .map((name) => ({ id: `section-${name}`, name })),
  );
  const ingredientInitial = initial.ingredients.map((row) => ({
    ...row,
    sectionId: row.sectionName ? `section-${row.sectionName}` : UNSECTIONED,
    persisted: mode === "edit",
  }));
  const ingredients = useRecipeEditorRows(
    ingredientInitial,
    () => ({ ...emptyIngredient(), sectionId: UNSECTIONED, persisted: false }),
  );
  const groups = [{ id: UNSECTIONED, name: "Unsectioned" }, ...sections].map((section) => ({
    ...section,
    rows: ingredients.rows.filter(({ value }) => value.sectionId === section.id),
  }));
  const orderedIngredients = groups.flatMap((group) => group.rows);
  const instructions = useRecipeEditorRows(initial.instructions, () => "");
  const [tagIds, setTagIds] = useState<Set<string>>(new Set(initial.tagIds));
  const [ingredientsOpen, setIngredientsOpen] = useState(mode === "create");
  const [instructionsOpen, setInstructionsOpen] = useState(mode === "create");
  const [newTagNames, setNewTagNames] = useState<string[]>([]);

  const [pending, setPending] = useState(false);
  const saving = useRef(false);
  const [savedSharing, setSavedSharing] = useState(sharing?.initialState);
  const [draftPublic, setDraftPublic] = useState(sharing?.initialState.isPublic ?? false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [invalidFieldId, setInvalidFieldId] = useState<string | null>(null);

  function showFieldErrors(fields: Record<string, string[]>) {
    setFieldErrors(fields);
    if (Object.keys(fields).some((key) => key.startsWith("ingredients"))) {
      setIngredientsOpen(true);
    }
    if (Object.keys(fields).some((key) => key.startsWith("instructions"))) {
      setInstructionsOpen(true);
    }
  }

  useEffect(() => {
    onBusyChange?.(pending);
  }, [pending, onBusyChange]);

  function setIngredient(id: string, patch: Partial<RecipeIngredientDraft>) {
    setError(null);
    setInvalidFieldId(null);
    ingredients.update(id, (row) => ({ ...row, ...patch }));
  }
  function addIngredient(sectionId = UNSECTIONED) {
    setError(null);
    setInvalidFieldId(null);
    return ingredients.add({ ...emptyIngredient(), sectionId, persisted: false });
  }
  function removeIngredient(id: string) {
    setError(null);
    setInvalidFieldId(null);
    ingredients.remove(id);
  }

  function addSection() {
    const id = `section-${crypto.randomUUID()}`;
    setSections((current) => [...current, { id, name: "" }]);
    requestAnimationFrame(() => document.getElementById(id)?.focus());
  }

  function removeSection(sectionId: string) {
    setSections((current) => current.filter(({ id }) => id !== sectionId));
    ingredients.setRows((current) => current.map((row) => row.value.sectionId === sectionId
      ? { ...row, value: { ...row.value, sectionId: UNSECTIONED } }
      : row));
  }

  function moveIngredient(id: string, to: number) {
    const from = orderedIngredients.findIndex((row) => row.id === id);
    const destination = orderedIngredients[to];
    if (from < 0 || from === to || !destination) return;
    const moved = arrayMove(orderedIngredients, from, to);
    const row = moved[to]!;
    moved[to] = { ...row, value: { ...row.value, sectionId: destination.value.sectionId } };
    ingredients.setRows(moved);
  }

  function moveIngredientToSection(id: string, sectionId: string) {
    ingredients.setRows((current) => {
      const row = current.find((item) => item.id === id);
      if (!row || row.value.sectionId === sectionId) return current;
      return [...current.filter((item) => item.id !== id), {
        ...row,
        value: { ...row.value, sectionId },
      }];
    });
  }

  function toggleTag(id: string) {
    setTagIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleSubmit(e: React.SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving.current) return;
    setError(null);
    setFieldErrors({});
    setInvalidFieldId(null);

    // Build payload. Shape must match features/recipes/recipes.schemas.ts
    // extended with ingredientsStructured (see src/actions/recipes.ts).
    const cleanInstructions = instructions.rows
      .map(({ value }) => value.trim())
      .filter(Boolean);
    const cleanIngredients: Array<
      RecipeIngredientItemInput & { createIngredientName?: string }
    > = [];
    const savedSectionNames = new Map<string, string>();
    for (const [idx, { id, value: row }] of orderedIngredients.entries()) {
      const displayText = row.displayText.trim();
      const quantityText = row.quantityText.trim();
      if (!row.persisted && !displayText && !quantityText && !row.unit &&
          !row.rawText?.trim() && !row.ingredientId && !row.ingredientName?.trim() &&
          !row.createIngredientName?.trim()) {
        continue;
      }

      const label = displayText || row.rawText?.trim() || `ingredient ${idx + 1}`;
      const measurements = requiredIngredientMeasurementsSchema.safeParse({
        quantity: parseQuantityText(quantityText),
        unit: row.unit,
      });
      if (!measurements.success) {
        const invalidQuantity = measurements.error.issues.some((issue) => issue.path[0] === "quantity");
        const fieldId = `${id}-${invalidQuantity ? "quantity" : "unit"}`;
        setError(invalidQuantity
          ? quantityText === ""
            ? `Quantity is required for "${label}".`
            : `Quantity for "${label}" must be a valid number or fraction that is 0 or greater.`
          : `Choose a unit for "${label}".`);
        setInvalidFieldId(fieldId);
        setIngredientsOpen(true);
        window.setTimeout(() => document.getElementById(fieldId)?.focus(), 0);
        return;
      }

      if (!displayText) {
        const fieldId = id;
        setError(`Ingredient name is required for "${label}".`);
        setInvalidFieldId(fieldId);
        setIngredientsOpen(true);
        window.setTimeout(() => document.getElementById(fieldId)?.focus(), 0);
        return;
      }

      const sectionName = sections.find((section) => section.id === row.sectionId)?.name.trim();
      if (sectionName !== undefined) {
        const key = sectionName.toLowerCase();
        const existingSectionId = savedSectionNames.get(key);
        if (!sectionName || (existingSectionId !== undefined && existingSectionId !== row.sectionId)) {
          setError(sectionName ? "Use a different name for each ingredient section." : "Name each section that has ingredients.");
          setIngredientsOpen(true);
          requestAnimationFrame(() => document.getElementById(row.sectionId)?.focus());
          return;
        }
        savedSectionNames.set(key, row.sectionId);
      }
      cleanIngredients.push({
        sortOrder: cleanIngredients.length,
        ...(sectionName ? { sectionName } : {}),
        displayText,
        rawText: row.rawText,
        ingredientId: row.createIngredientName ? "" : row.ingredientId ?? "",
        ...(row.createIngredientName
          ? { createIngredientName: row.createIngredientName }
          : {}),
        ...measurements.data,
      });
    }

    const payload = {
      title: title.trim(),
      sourceUrl: sourceUrl.trim(),
      ...(!photo && (mode === "create" || imageUrl !== initial.imageUrl)
        ? { imageUrl: imageUrl.trim() }
        : {}),
      servings: parseIntOr(servings),
      prepTimeMinutes: parseIntOr(prepTime),
      cookTimeMinutes: parseIntOr(cookTime),
      totalTimeMinutes: parseIntOr(totalTime),
      notes: notes.trim() || undefined,
      ingredients: [],
      instructions: cleanInstructions,
      ingredientsStructured: cleanIngredients,
      tagIds: Array.from(tagIds),
      newTagNames,
    };

    if (cleanInstructions.length === 0) {
      setError("At least one instruction is required.");
      if (mode === "edit") {
        setInstructionsOpen(true);
        window.setTimeout(() => document.getElementById(instructions.rows[0]!.id)?.focus(), 0);
      }
      return;
    }

    saving.current = true;
    setPending(true);
    let recipeSaved = false;
    let navigating = false;
    let revoked = sharing?.initialState.isPublic === true && savedSharing?.isPublic === false;
    try {
      let recipeId = savedRecipeId ?? (mode === "edit" ? initial.id : undefined);
      // Revoke access before saving edits intended for a private recipe.
      if (mode === "edit" && recipeId && savedSharing?.isPublic && !draftPublic) {
        const { data, error } = await actions.recipes.unpublish({ id: recipeId });
        if (error || !data) {
          setError(error?.message || "Could not make the recipe private. Your edits were not saved.");
          return;
        }
        setSavedSharing(data);
        revoked = true;
      }
      if (mode === "create" && !recipeId) {
        const { data, error: err } = await actions.recipes.create(payload);
        if (err) {
          setError(err.message || "Could not create recipe");
          if ("fields" in err && err.fields) {
            showFieldErrors(err.fields as Record<string, string[]>);
          }
          return;
        }
        if (data) recipeId = data.id;
      } else {
        if (!recipeId) {
          setError("Missing recipe id");
          return;
        }
        const { data, error: err } = await actions.recipes.update({
          ...payload,
          id: recipeId,
        });
        if (err) {
          const message = err.message || "Could not update recipe";
          setError(revoked ? `The recipe is now private, but the other edits were not saved. ${message}` : message);
          if ("fields" in err && err.fields) {
            showFieldErrors(err.fields as Record<string, string[]>);
          }
          return;
        }
        if (data) recipeId = data.id;
      }
      if (!recipeId) return;
      recipeSaved = true;
      if (photo) {
        setSavedRecipeId(recipeId);
        const formData = new FormData();
        formData.set("recipeId", recipeId);
        formData.set("image", photo);
        const { error: uploadError } = await actions.recipes.uploadPhoto(formData);
        if (uploadError) {
          setError(`Recipe saved, but the photo upload failed: ${uploadError.message}. Save again to retry.`);
          return;
        }
      }
      let published = false;
      if (mode === "edit" && draftPublic && savedSharing && !savedSharing.isPublic) {
        const { data, error } = await actions.recipes.publish({ id: recipeId }).catch(() => ({ data: undefined, error: undefined }));
        if (error || !data) {
          const message = error?.message || "Could not make the recipe public.";
          setError(`Recipe saved, but visibility did not change. ${message} Save again to retry.`);
          return;
        }
        setSavedSharing(data);
        published = true;
      }
      if (published || revoked) {
        try {
          sessionStorage.setItem(recipeVisibilityToastKey(recipeId), published ? "public" : "private");
        } catch {
          // Continue to the saved recipe when browser storage is unavailable.
        }
      }
      window.location.href = `/recipes/${recipeId}`;
      navigating = true;
    } catch {
      if (recipeSaved && photo) {
        setError("Recipe saved, but the photo upload failed. Save again to retry.");
      } else {
        setError(revoked ? "The recipe is now private, but the other edits could not be saved. Please try again." : "Could not save recipe. Please try again.");
      }
    } finally {
      if (!navigating) {
        saving.current = false;
        setPending(false);
      }
    }
  }

  const photoField = (
    <RecipePhotoFields
      id="image"
      title={title}
      imageUrl={imageUrl}
      photo={photo}
      onPhotoChange={setPhoto}
      onRemove={() => {
        setImageUrl("");
        setPhoto(null);
      }}
      disabled={pending}
    />
  );
  const sourceUrlField = (
    <div>
      <label htmlFor="sourceUrl" className="mb-1 block text-sm font-medium">
        Source URL
        <span className="ml-1 text-muted-foreground">(optional)</span>
      </label>
      <Input
        id="sourceUrl"
        name="sourceUrl"
        type="url"
        autoComplete="url"
        value={sourceUrl}
        onChange={(e) => setSourceUrl(e.target.value)}
        placeholder="https://example.com/recipe"
      />
    </div>
  );
  const recipeDetails = (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
      {[
        {
          id: "servings",
          label: "Servings",
          value: servings,
          setter: setServings,
        },
        {
          id: "prepTime",
          label: "Prep (min)",
          value: prepTime,
          setter: setPrepTime,
        },
        {
          id: "cookTime",
          label: "Cook (min)",
          value: cookTime,
          setter: setCookTime,
        },
        {
          id: "totalTime",
          label: "Total (min)",
          value: totalTime,
          setter: setTotalTime,
        },
      ].map((field) => (
        <div key={field.id}>
          <label
            htmlFor={field.id}
            className="mb-1 block text-sm font-medium"
          >
            {field.label}
          </label>
          <Input
            id={field.id}
            type="number"
            min={0}
            inputMode="numeric"
            autoComplete="off"
            value={field.value}
            onChange={(e) => field.setter(e.target.value)}
          />
        </div>
      ))}
    </div>
  );

  return (
    <form onSubmit={handleSubmit} className="space-y-8" noValidate>
      {mode === "edit" && initial.id && sharing && savedSharing && (
        <RecipeSharing
          recipeId={initial.id}
          canPublish={sharing.canPublish}
          isPublic={draftPublic}
          publicUrl={savedSharing.publicUrl}
          savedIsPublic={savedSharing.isPublic}
          pending={pending}
          onToggle={() => setDraftPublic((value) => !value)}
        />
      )}
      <section className="space-y-4">
        <div className={mode === "edit" ? "flex flex-col gap-5 md:flex-row md:items-start" : ""}>
          {mode === "edit" && (
            <div className="recipe-photo-hero w-full md:w-48 md:shrink-0">
              {photoField}
            </div>
          )}
          <div className={mode === "edit" ? "min-w-0 flex-1 space-y-4" : ""}>
            <div>
              <label htmlFor="title" className="mb-1 block text-sm font-medium">
                Title
              </label>
              <Input
                id="title"
                name="title"
                required
                autoComplete="off"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                aria-invalid={!!fieldErrors.title}
              />
              {fieldErrors.title?.[0] && (
                <p className="mt-1 text-meta text-destructive">
                  {fieldErrors.title[0]}
                </p>
              )}
            </div>
            {mode === "edit" && recipeDetails}
            {mode === "edit" && sourceUrlField}
          </div>
        </div>

        {mode === "create" && (
          <div className="grid gap-4 sm:grid-cols-2">
            {sourceUrlField}
            {photoField}
          </div>
        )}

        {mode === "create" && recipeDetails}
      </section>

      <section id="recipe-ingredients" className="scroll-mt-24 space-y-3">
        <h2 className="font-display text-xl text-foreground">
          {mode === "edit" ? (
            <button
              type="button"
              aria-label={`Ingredients, ${ingredients.rows.length} ${ingredients.rows.length === 1 ? "ingredient" : "ingredients"}`}
              aria-expanded={ingredientsOpen}
              aria-controls="recipe-ingredients-content"
              onClick={() => setIngredientsOpen((open) => !open)}
              className="flex min-h-11 w-full items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
            >
              <span className="flex-1">Ingredients</span>
              <span className="font-ui text-sm font-normal text-muted-foreground">
                {ingredients.rows.length} {ingredients.rows.length === 1 ? "ingredient" : "ingredients"}
              </span>
              <ChevronDown className={`size-5 shrink-0 transition-transform motion-reduce:transition-none ${ingredientsOpen ? "rotate-180" : ""}`} aria-hidden="true" />
            </button>
          ) : "Ingredients"}
        </h2>
        <div id="recipe-ingredients-content" hidden={mode === "edit" && !ingredientsOpen} className="space-y-3">
        <SortableRecipeList
          kind="ingredient"
          rows={orderedIngredients}
          disabled={pending}
          onAdd={addIngredient}
          onMove={moveIngredient}
          onRemove={removeIngredient}
          onDropInSection={moveIngredientToSection}
          sections={sections.length ? groups.map((group, index) => {
            const start = groups.slice(0, index).reduce((count, { rows }) => count + rows.length, 0);
            return {
              id: group.id,
              label: group.name.trim() || `Section ${index}`,
              start,
              end: start + group.rows.length,
              heading: group.id !== UNSECTIONED ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    id={group.id}
                    aria-label="Ingredient section name"
                    placeholder="e.g. Cookie dough"
                    value={group.name}
                    maxLength={MAX_INGREDIENT_SECTION_NAME}
                    disabled={pending}
                    className="h-11 min-w-40 flex-1"
                    onChange={(event) => {
                      const name = event.target.value;
                      setError(null);
                      setSections((current) => current.map((section) =>
                        section.id === group.id ? { ...section, name } : section));
                    }}
                  />
                  <Button type="button" variant="secondary" size="sm" disabled={pending}
                    onClick={() => {
                      const id = addIngredient(group.id);
                      requestAnimationFrame(() => document.getElementById(id)?.focus());
                    }}>
                    Add ingredient here
                  </Button>
                  <Button type="button" variant="ghost" size="sm" disabled={pending}
                    title="Move ingredients back to Unsectioned"
                    onClick={() => removeSection(group.id)}>
                    Remove section
                  </Button>
                </div>
              ) : <p className="text-sm font-semibold">Unsectioned</p>,
            };
          }) : undefined}
          getText={(row) =>
            [row.quantityText, row.unit.toLowerCase(), row.displayText]
              .filter(Boolean)
              .join(" ")
          }
        >
          {({ id, value: row }, idx) => (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-[5rem_5rem_minmax(0,1fr)]">
                <div className="min-w-0 space-y-1">
                  <label
                    htmlFor={`${id}-quantity`}
                    className="block text-meta font-medium text-muted-foreground"
                  >
                    Quantity
                  </label>
                  <Input
                    id={`${id}-quantity`}
                    value={row.quantityText}
                    onChange={(e) =>
                      setIngredient(id, { quantityText: e.target.value })
                    }
                    placeholder="e.g. 1/2"
                    required
                    aria-required="true"
                    aria-invalid={invalidFieldId === `${id}-quantity`}
                    aria-describedby={invalidFieldId === `${id}-quantity` ? "recipe-form-error" : undefined}
                    inputMode="decimal"
                    autoComplete="off"
                    className="h-11"
                  />
                </div>
                <div className="min-w-0 space-y-1">
                  <label
                    htmlFor={`${id}-unit`}
                    className="block text-meta font-medium text-muted-foreground"
                  >
                    Unit
                  </label>
                  <Select
                    value={row.unit}
                    onValueChange={(value) =>
                      setIngredient(id, {
                        unit: (value === "unselected" ? "" : value) as IngredientUnit | "",
                      })
                    }
                  >
                    <SelectTrigger
                      id={`${id}-unit`}
                      aria-required="true"
                      aria-invalid={invalidFieldId === `${id}-unit`}
                      aria-describedby={invalidFieldId === `${id}-unit` ? "recipe-form-error" : undefined}
                      className="h-11"
                    >
                      <SelectValue placeholder="Unit" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="unselected">Select unit</SelectItem>
                      {INGREDIENT_UNITS.map((unit) => (
                        <SelectItem key={unit} value={unit}>
                          {unit.toLowerCase()}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="col-span-2 min-w-0 space-y-1 sm:col-span-1">
                  <label
                    htmlFor={id}
                    className="block text-meta font-medium text-muted-foreground"
                  >
                    Ingredient name
                  </label>
                  <Input
                    id={id}
                    value={row.displayText}
                    onChange={(e) =>
                      setIngredient(id, { displayText: e.target.value })
                    }
                    placeholder="e.g. all-purpose flour"
                    aria-label={`Ingredient ${idx + 1} name`}
                    aria-invalid={invalidFieldId === id}
                    aria-describedby={invalidFieldId === id ? "recipe-form-error" : undefined}
                    className="h-11"
                  />
                </div>
              </div>
              <div className="mt-3">
                <IngredientMapper
                  ingredientId={row.ingredientId}
                  ingredientName={row.ingredientName}
                  createIngredientName={row.createIngredientName}
                  disabled={pending}
                  onMap={(ingredientId, name) =>
                    setIngredient(id, {
                      ingredientId,
                      ingredientName: name,
                      createIngredientName: null,
                    })
                  }
                  onCreate={(name) =>
                    setIngredient(id, {
                      ingredientId: null,
                      ingredientName: name,
                      createIngredientName: name,
                    })
                  }
                  onClear={() =>
                    setIngredient(id, {
                      ingredientId: null,
                      ingredientName: null,
                      createIngredientName: null,
                    })
                  }
                />
              </div>
              {sections.length > 0 && (
                <label className="mt-3 flex flex-wrap items-center gap-2 text-meta text-muted-foreground">
                  Move to section
                  <select
                    aria-label={`Move ingredient ${idx + 1} to section`}
                    className="min-h-11 min-w-0 rounded-input border border-border bg-background px-2 text-foreground"
                    value={row.sectionId}
                    onChange={(event) => moveIngredientToSection(id, event.target.value)}
                  >
                    {groups.map((group, index) => (
                      <option key={group.id} value={group.id}>{group.name.trim() || `Section ${index}`}</option>
                    ))}
                  </select>
                </label>
              )}
            </>
          )}
        </SortableRecipeList>
        <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={addSection}>
          <Plus className="size-4" aria-hidden="true" />
          Add section
        </Button>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="font-display text-xl text-foreground">
          {mode === "edit" ? (
            <button
              type="button"
              aria-label={`Instructions, ${instructions.rows.length} ${instructions.rows.length === 1 ? "step" : "steps"}`}
              aria-expanded={instructionsOpen}
              aria-controls="recipe-instructions-content"
              onClick={() => setInstructionsOpen((open) => !open)}
              className="flex min-h-11 w-full items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
            >
              <span className="flex-1">Instructions</span>
              <span className="font-ui text-sm font-normal text-muted-foreground">
                {instructions.rows.length} {instructions.rows.length === 1 ? "step" : "steps"}
              </span>
              <ChevronDown className={`size-5 shrink-0 transition-transform motion-reduce:transition-none ${instructionsOpen ? "rotate-180" : ""}`} aria-hidden="true" />
            </button>
          ) : "Instructions"}
        </h2>
        <div id="recipe-instructions-content" hidden={mode === "edit" && !instructionsOpen} className="space-y-3">
        <SortableRecipeList
          kind="step"
          rows={instructions.rows}
          disabled={pending}
          onAdd={instructions.add}
          onMove={instructions.move}
          onRemove={instructions.remove}
          getText={(text) => text}
        >
          {({ id, value }, idx) => (
            <>
              <label htmlFor={id} className="sr-only">
                Step {idx + 1}
              </label>
              <Textarea
                id={id}
                value={value}
                onChange={(e) => instructions.update(id, e.target.value)}
                rows={3}
                placeholder={`Describe step ${idx + 1}`}
                className="min-h-24 resize-y [field-sizing:content]"
              />
            </>
          )}
        </SortableRecipeList>
        {fieldErrors.instructions?.[0] && (
          <p className="text-meta text-destructive">
            {fieldErrors.instructions[0]}
          </p>
        )}
        </div>
      </section>

      <RecipeTags
        allTags={allTags}
        selectedTagIds={tagIds}
        newTagNames={newTagNames}
        onToggleTag={toggleTag}
        onNewTagNamesChange={setNewTagNames}
        disabled={pending}
      />

      <section className="space-y-2">
        <label htmlFor="notes" className="block text-sm font-medium">
          Notes
          <span className="ml-1 text-muted-foreground">
            (markdown supported)
          </span>
        </label>
        <Textarea
          id="notes"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={5}
          placeholder="Anything else worth remembering — substitutions, timing, serving ideas…"
          className="min-h-[7rem]"
        />
      </section>

      {error && (
        <div
          id="recipe-form-error"
          role="alert"
          className="rounded-input border border-destructive/40 bg-destructive/5 px-4 py-3 text-body text-destructive"
        >
          {error}
        </div>
      )}

      <MobileFormActions className="flex-row sm:justify-end sm:gap-3">
        <Button
          variant="secondary"
          className={mobileFormActionButtonClass}
          href={
            mode === "edit" && initial.id
              ? `/recipes/${initial.id}`
              : "/recipes"
          }
        >
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={pending}
          className={`${mobileFormActionButtonClass} w-full px-5 sm:w-auto`}
        >
          {pending
            ? mode === "create"
              ? "Creating…"
              : "Saving…"
            : mode === "create"
              ? "Create recipe"
              : "Save changes"}
        </Button>
      </MobileFormActions>
    </form>
  );
}
