import { useRef, useState } from "react";
import { actions } from "astro:actions";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";
import { createPublicRecipeSaveReturnPath, publicRecipeSavedToastKey } from "@/lib/recipes/public-recipe-save-intent";

const MIN_SAVING_TIME_MS = 500;

export function SavePublicRecipe({ slug, isSignedIn }: { slug: string; isSignedIn: boolean }) {
  const [pending, setPending] = useState(false);
  const saving = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [needsSignIn, setNeedsSignIn] = useState(false);

  function signIn() {
    const next = createPublicRecipeSaveReturnPath(slug);
    window.location.href = `/login?${new URLSearchParams({ next })}`;
  }

  async function save() {
    if (saving.current) return;
    saving.current = true;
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
      saving.current = false;
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col items-start gap-2 print:hidden">
      <Button
        variant="secondary"
        className="min-h-11"
        type="button"
        disabled={pending}
        onClick={isSignedIn && !needsSignIn ? save : signIn}
      >
        {pending && <span aria-hidden="true"><Spinner className="size-4 motion-reduce:animate-none" /></span>}
        {pending ? "Saving…" : "Save to My Recipes"}
      </Button>
      {needsSignIn ? (
        <p role="status" className="text-sm">Sign in again to save this recipe.</p>
      ) : error && (
        <p role="alert" className="text-sm text-destructive">{error}</p>
      )}
    </div>
  );
}
