const STORAGE_KEY = "public-recipe-save-intent";
const INTENT_LIFETIME_MS = 30 * 60 * 1000;

export function publicRecipeSavedToastKey(recipeId: string) {
  return `public-recipe-saved:${recipeId}`;
}

export function publicRecipeSaveReturnPath(next: string | null | undefined) {
  return next && /^\/r\/[a-z][a-z0-9]{23}\/save\?saveIntent=[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(next)
    ? next
    : undefined;
}

export function createPublicRecipeSaveReturnPath(slug: string) {
  const path = `/r/${slug}/save?saveIntent=${crypto.randomUUID()}`;
  try {
    sessionStorage.setItem(STORAGE_KEY, `${path} ${Date.now() + INTENT_LIFETIME_MS}`);
  } catch {
    // Visitors can still save manually after signing in.
  }
  return path;
}

export function consumePublicRecipeSaveIntent(path: string) {
  if (!publicRecipeSaveReturnPath(path)) return false;
  try {
    const [pendingPath, expiresAt] = (sessionStorage.getItem(STORAGE_KEY) ?? "").split(" ");
    if (pendingPath !== path) return false;
    sessionStorage.removeItem(STORAGE_KEY);
    return Number(expiresAt) > Date.now();
  } catch {
    return false;
  }
}
