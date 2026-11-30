import { useEffect, useState } from "react";

export function recipeVisibilityToastKey(recipeId: string) {
  return `recipe-visibility-saved:${recipeId}`;
}

export function publicRecipeSavedToastKey(recipeId: string) {
  return `public-recipe-saved:${recipeId}`;
}

export function RecipeVisibilityToast({ recipeId }: { recipeId: string }) {
  const [message, setMessage] = useState("");

  useEffect(() => {
    const key = recipeVisibilityToastKey(recipeId);
    const savedKey = publicRecipeSavedToastKey(recipeId);
    try {
      const visibility = sessionStorage.getItem(key);
      const wasSaved = sessionStorage.getItem(savedKey) === "true";
      sessionStorage.removeItem(key);
      sessionStorage.removeItem(savedKey);
      if (wasSaved) {
        setMessage("Recipe saved.");
      } else if (visibility === "public" || visibility === "private") {
        setMessage(`Recipe is now ${visibility}.`);
      } else {
        return;
      }
      const timeout = window.setTimeout(() => setMessage(""), 3000);
      return () => window.clearTimeout(timeout);
    } catch {
      // Saving still works when browser storage is unavailable.
    }
  }, [recipeId]);

  return (
    <div
      role="status"
      aria-atomic="true"
      className={message
        ? "fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] left-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 rounded-lg border border-green-600/30 bg-green-600 px-4 py-3 text-center text-body font-medium text-white shadow-lg animate-toast-in lg:bottom-[calc(1rem+env(safe-area-inset-bottom))]"
        : "sr-only"}
    >
      {message}
    </div>
  );
}
