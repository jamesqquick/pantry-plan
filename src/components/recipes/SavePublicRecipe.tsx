import { useState } from "react";
import { actions } from "astro:actions";
import { Spinner } from "@/components/ui/Spinner";
import { publicRecipeSavedToastKey } from "./RecipeVisibilityToast";

const MIN_SAVING_TIME_MS = 500;

export function SavePublicRecipe({ slug }: { slug: string }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsSignIn, setNeedsSignIn] = useState(false);

  async function save() {
    if (pending) return;
    const startedAt = performance.now();
    setPending(true);
    setError(null);
    setNeedsSignIn(false);
    const form = new FormData();
    form.set("slug", slug);
    try {
      const response = await actions.recipes.savePublicRecipe(form);
      if (response.error?.code === "UNAUTHORIZED") {
        setNeedsSignIn(true);
      } else if (response.error) {
        setError(response.error.message);
      } else {
        const { id, kind } = response.data;
        const remaining = MIN_SAVING_TIME_MS - (performance.now() - startedAt);
        if (remaining > 0) {
          await new Promise<void>((resolve) => window.setTimeout(resolve, remaining));
        }
        if (kind === "saved") {
          try {
            sessionStorage.setItem(publicRecipeSavedToastKey(id), "true");
          } catch {
            // Navigation still works when browser storage is unavailable.
          }
        }
        window.location.href = `/recipes/${encodeURIComponent(id)}`;
      }
    } catch {
      setError("Could not save this recipe. Please try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col items-start gap-2 print:hidden">
      <button className="btn-secondary min-h-11!" type="button" disabled={pending} onClick={() => void save()}>
        {pending && <span aria-hidden="true"><Spinner className="size-4 motion-reduce:animate-none" /></span>}
        {pending ? "Saving…" : "Save to My Recipes"}
      </button>
      {needsSignIn ? (
        <p role="status" className="text-sm"><a className="underline" href="/login">Sign in</a> to save this recipe.</p>
      ) : error && (
        <p role="alert" className="text-sm text-destructive">{error}</p>
      )}
    </div>
  );
}
