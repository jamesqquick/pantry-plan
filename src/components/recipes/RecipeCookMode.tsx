import { useEffect, useMemo, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ChefHat, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";
import { toggleCheckedItem } from "./cook-mode-state";
import { RecipeScaleControl } from "./RecipeScaleControl";
import {
  RECIPE_SCALE_VALUES,
  scaleRecipeIngredient,
  type RecipeIngredientForScaling,
  type RecipeScale,
} from "@/features/recipes/recipe-scaling";
import { groupIngredients } from "@/features/recipes/group-ingredients";

interface RecipeMetaItem {
  label: string;
  value: string;
}

interface RecipeCookModeProps {
  reviewQuantitiesHref?: string;
  showTriggerIcon?: boolean;
  title: string;
  meta: RecipeMetaItem[];
  ingredients: RecipeIngredientForScaling[];
  instructions: string[];
}

export function RecipeCookMode({
  reviewQuantitiesHref,
  showTriggerIcon = true,
  title,
  meta,
  ingredients,
  instructions,
}: RecipeCookModeProps) {
  const [isActive, setIsActive] = useState(false);
  const [scale, setScale] = useState<RecipeScale>(1);
  const [checkedIngredients, setCheckedIngredients] = useState<Set<string>>(
    () => new Set(),
  );
  const [checkedInstructions, setCheckedInstructions] = useState<Set<number>>(
    () => new Set(),
  );

  function exitCookMode() {
    setIsActive(false);
    setScale(1);
    setCheckedIngredients(new Set());
    setCheckedInstructions(new Set());
  }

  useEffect(() => {
    if (!isActive) return;

    const previousOverflow = document.body.style.overflow;
    let wakeLock: WakeLockSentinel | null = null;
    let wakeLockRequest: Promise<WakeLockSentinel> | null = null;
    let disposed = false;

    document.body.style.overflow = "hidden";

    async function requestWakeLock() {
      if (!("wakeLock" in navigator)) {
        return;
      }
      if (
        document.visibilityState !== "visible" ||
        wakeLock ||
        wakeLockRequest
      ) {
        return;
      }

      const request = navigator.wakeLock.request("screen");
      wakeLockRequest = request;
      try {
        const lock = await request;
        if (wakeLockRequest === request) wakeLockRequest = null;
        if (disposed) {
          await lock.release();
          return;
        }
        if (document.visibilityState !== "visible" || wakeLock) {
          await lock.release();
          return;
        }

        wakeLock = lock;
        lock.addEventListener("release", () => {
          if (wakeLock !== lock) return;
          wakeLock = null;
        });
      } catch {
        if (wakeLockRequest === request) wakeLockRequest = null;
      }
    }

    function handleVisibilityChange() {
      if (document.visibilityState === "hidden") {
        const lock = wakeLock;
        wakeLock = null;
        void lock?.release();
        return;
      }
      void requestWakeLock();
    }

    void requestWakeLock();
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      const lock = wakeLock;
      wakeLock = null;
      void lock?.release();
      document.body.style.overflow = previousOverflow;
    };
  }, [isActive]);

  const ingredientOptions = useMemo(() => {
    if (!isActive) return [];
    return ingredients.map((ingredient) => {
      const amounts = RECIPE_SCALE_VALUES.map((size) => scaleRecipeIngredient(ingredient, size));
      return {
        amounts,
        sectionName: ingredient.sectionName,
        texts: [...new Set(amounts.map(({ text }) => text))],
        mayNeedReview: amounts.some(({ status }) => status === "needs-review"),
      };
    });
  }, [ingredients, isActive]);
  const scaleIndex = RECIPE_SCALE_VALUES.indexOf(scale);
  const originalIndex = RECIPE_SCALE_VALUES.indexOf(1);
  const canScale = ingredientOptions.some(({ amounts }) => amounts[originalIndex]?.status === "scalable");
  const reviewCount = scale === 1 ? 0 : ingredientOptions.filter(({ amounts }) => amounts[scaleIndex]?.status === "needs-review").length;
  const showScaleControl = canScale || reviewQuantitiesHref != null;
  const showReviewLink = reviewQuantitiesHref && (!canScale || ingredientOptions.some(({ mayNeedReview }) => mayNeedReview));

  const panel = (
    <DialogPrimitive.Content
      className="fixed inset-0 z-[60] overflow-y-auto bg-background text-foreground wrap-anywhere"
    >
      <DialogPrimitive.Description className="sr-only">
        A focused cooking view with checkable ingredients and instructions.
      </DialogPrimitive.Description>
      <header className="sticky top-0 z-10 border-b border-border bg-background/95 pt-[env(safe-area-inset-top)] backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 py-3 pl-[max(1.25rem,env(safe-area-inset-left))] pr-[max(1.25rem,env(safe-area-inset-right))] sm:pl-[max(2rem,env(safe-area-inset-left))] sm:pr-[max(2rem,env(safe-area-inset-right))]">
          <p className="font-ui text-xs font-semibold uppercase tracking-[0.16em] text-primary">
            Cook mode
          </p>
          <DialogPrimitive.Close asChild>
            <Button
              variant="secondary"
              size="sm"
              className="min-h-11 shrink-0 gap-1.5"
            >
              <X className="h-4 w-4" aria-hidden="true" />
              Exit
            </Button>
          </DialogPrimitive.Close>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-8 py-6 pb-[calc(2rem+env(safe-area-inset-bottom))] pl-[max(1.25rem,env(safe-area-inset-left))] pr-[max(1.25rem,env(safe-area-inset-right))] sm:py-8 sm:pl-[max(2rem,env(safe-area-inset-left))] sm:pr-[max(2rem,env(safe-area-inset-right))]">
        <DialogPrimitive.Title asChild>
          <h1 className="font-editorial text-2xl leading-tight sm:text-3xl">{title}</h1>
        </DialogPrimitive.Title>
        {(showScaleControl || meta.length > 0) && (
          <div className="space-y-4 border-b border-divider pb-6 font-ui text-body">
            {showScaleControl && (
              <RecipeScaleControl value={scale} onChange={setScale} disabled={!canScale} />
            )}
            {!canScale && reviewQuantitiesHref && (
              <p className="text-muted-foreground">Add ingredient quantities to use batch scaling.</p>
            )}
            <p role="status" className="sr-only">
              {reviewCount > 0 && `Check ${reviewCount} ingredient amount${reviewCount === 1 ? "" : "s"}.`}
            </p>
            {showReviewLink && (
              <a href={reviewQuantitiesHref} className="inline-flex min-h-11 items-center font-semibold text-primary-on-card underline underline-offset-4">
                Review quantities
              </a>
            )}
            {meta.length > 0 && (
              <div className="flex flex-wrap gap-x-6 gap-y-3 pt-1">
                {meta.map((item) => (
                  <div key={item.label} className="flex items-baseline gap-1.5">
                    <span className="text-muted-foreground">{item.label}</span>
                    <span className="font-semibold tabular-nums">{item.value}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="grid gap-10 lg:grid-cols-5 lg:gap-12">
          <section className="lg:col-span-2" aria-labelledby="cook-ingredients-title">
            <h2 id="cook-ingredients-title" className="font-editorial text-3xl">
              Ingredients
            </h2>
            {ingredients.length === 0 ? (
              <p className="mt-4 text-muted-foreground">No ingredients listed.</p>
            ) : (
              groupIngredients(ingredientOptions).map(({ name, rows }) => (
                <div key={rows[0]!.amounts[scaleIndex]!.id} className="mt-4">
                  {name && <h3 className="break-words font-semibold">{name}</h3>}
                  <ul className="divide-y divide-divider">
                    {rows.map(({ amounts, texts, mayNeedReview }) => {
                      const ingredient = amounts[scaleIndex]!;
                      const checked = checkedIngredients.has(ingredient.id);
                      const needsReview = scale !== 1 && ingredient.status === "needs-review";
                      return (
                        <li key={ingredient.id}>
                          <label className="flex min-h-12 cursor-pointer items-start gap-3 py-3 text-base leading-relaxed">
                            <input
                              type="checkbox"
                              aria-label={ingredient.text}
                              aria-describedby={needsReview ? `cook-review-${ingredient.id}` : undefined}
                              checked={checked}
                              onChange={() =>
                                setCheckedIngredients((current) =>
                                  toggleCheckedItem(current, ingredient.id),
                                )
                              }
                              className="mt-0.5 h-5 w-5 shrink-0 accent-primary"
                            />
                            <span
                              className={cn(
                                "min-w-0 flex-1 transition-opacity",
                                checked && "text-muted-foreground line-through opacity-70",
                              )}
                            >
                              {/* Stack every batch size so the longest wrapped amount sets the row height. */}
                              <span className="grid grid-cols-1">
                                {texts.map((text) => (
                                  <span key={text} className={cn("col-start-1 row-start-1", text !== ingredient.text && "invisible")} aria-hidden={text !== ingredient.text || undefined}>
                                    {text}
                                  </span>
                                ))}
                              </span>
                              {canScale && mayNeedReview && (
                                <span id={`cook-review-${ingredient.id}`} className={cn("mt-1 block text-meta font-normal text-muted-foreground", !needsReview && "invisible")} aria-hidden={!needsReview || undefined}>
                                  <span className="font-semibold text-foreground">Check amount</span>
                                  {" · Original amount shown for 1×"}
                                </span>
                              )}
                            </span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))
            )}
          </section>

          <section className="lg:col-span-3" aria-labelledby="cook-instructions-title">
            <h2 id="cook-instructions-title" className="font-editorial text-3xl">
              Instructions
            </h2>
            {instructions.length === 0 ? (
              <p className="mt-4 text-muted-foreground">No instructions listed.</p>
            ) : (
              <ol className="mt-4 space-y-3">
                {instructions.map((instruction, index) => {
                  const checked = checkedInstructions.has(index);
                  return (
                    <li key={`${instruction}-${index}`}>
                      <label
                        className={cn(
                          "flex min-h-14 cursor-pointer gap-4 rounded-xl border border-divider bg-card px-4 py-4 text-card-foreground transition-colors hover:border-primary/35",
                          checked && "bg-secondary/60",
                        )}
                      >
                        <input
                          type="checkbox"
                          aria-label={`Step ${index + 1}: ${instruction}`}
                          checked={checked}
                          onChange={() =>
                            setCheckedInstructions((current) =>
                              toggleCheckedItem(current, index),
                            )
                          }
                          className="mt-0.5 h-5 w-5 shrink-0 accent-primary"
                        />
                        <span className="flex min-w-0 gap-3">
                          <span className="font-ui font-bold tabular-nums text-primary">
                            {index + 1}
                          </span>
                          <span
                            className={cn(
                              "whitespace-pre-wrap text-base leading-relaxed transition-opacity",
                              checked && "text-muted-foreground opacity-70",
                            )}
                          >
                            {instruction}
                          </span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        </div>
      </main>
    </DialogPrimitive.Content>
  );

  return (
    <DialogPrimitive.Root
      open={isActive}
      onOpenChange={(open) => {
        if (open) setIsActive(true);
        else exitCookMode();
      }}
    >
      <DialogPrimitive.Trigger asChild>
        <Button variant="primary" size="sm" className="min-h-11 gap-1.5">
          {showTriggerIcon && <ChefHat className="h-3.5 w-3.5" aria-hidden="true" />}
          Cook mode
        </Button>
      </DialogPrimitive.Trigger>
      <DialogPrimitive.Portal>{panel}</DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
