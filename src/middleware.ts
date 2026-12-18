import { defineMiddleware } from "astro:middleware";
import { env } from "cloudflare:workers";
import { getSessionCookie } from "better-auth/cookies";
import { pageRoutes } from "virtual:page-routes";
import { createAuth } from "@/lib/auth";
import { isForbiddenCrossOriginRequest } from "@/lib/request-origin";
import { DatabaseBudget, withDatabaseBudget } from "@/lib/database-timeout";
import { databaseUnavailableResponse } from "@/lib/database-unavailable";
import { publicRecipeSaveReturnPath } from "@/lib/recipes/public-recipe-save-intent";
import { MEAL_PLANNING_ENABLED } from "@/features/meal-plan/availability";
import { hasExpenseAccess } from "@/features/expenses/expense-access.server";

/**
 * Public routes — anything else requires auth.
 *
 * Note: Cloudflare's static-asset serving runs before the Worker (see
 * wrangler.jsonc), so requests for `/_astro/*`, `/favicon*`, and any
 * other prerendered asset never reach this middleware. We only need to
 * special-case dynamic public routes here.
 */
const PUBLIC_PATH_PREFIXES = [
  "/api/auth/",
  // Astro actions have their own auth checks via requireUser() — let them run
  // so XHR callers get a proper 401 JSON payload instead of a useless 302
  // to /login.
  "/_actions/",
];

const AUTH_ONLY_PATHS = new Set<string>(["/login", "/register"]);

const ALWAYS_PUBLIC_PATHS = new Set<string>([
  "/",
  "/login",
  "/register",
  "/forgot-password",
  "/reset-password",
  "/404",
  "/privacy",
  "/terms",
  "/support",
]);

function isPublicPath(pathname: string): boolean {
  if (ALWAYS_PUBLIC_PATHS.has(pathname)) return true;
  return PUBLIC_PATH_PREFIXES.some((p) => pathname.startsWith(p));
}

export const onRequest = defineMiddleware(async (context, next) => {
  if (isForbiddenCrossOriginRequest(context.request, context.url, context.isPrerendered)) {
    return new Response(`Cross-site ${context.request.method} form submissions are forbidden`, { status: 403 });
  }

  // Prerendering has no browser session and must not initialize the OAuth database.
  if (context.isPrerendered) return next();

  const { pathname } = context.url;
  const isRead = context.request.method === "GET" || context.request.method === "HEAD";
  // Workers Builds can link to an immutable deployment, but auth uses the branch origin.
  if (isRead && AUTH_ONLY_PATHS.has(pathname) &&
    /^[a-f0-9]{8}-pantry-plan\.jamesqquick\.workers\.dev$/.test(context.url.hostname) &&
    /^https:\/\/[a-z0-9-]+-pantry-plan\.jamesqquick\.workers\.dev$/.test(env.AUTH_URL) &&
    context.url.origin !== env.AUTH_URL
  ) {
    return context.redirect(`${env.AUTH_URL}${pathname}${context.url.search}`);
  }

  if (!MEAL_PLANNING_ENABLED && (
    pathname === "/meal-plan" || pathname.startsWith("/meal-plan/") ||
    context.routePattern === "/meal-plan" || context.routePattern === "/meal-plan/[weekStart]"
  )) {
    return new Response(null, { status: 404 });
  }
  // MCP and OAuth discovery authenticate independently of browser sessions.
  if (pathname === "/mcp" || pathname.startsWith("/.well-known/")) return next();
  const isSharedRecipePage = isRead && context.routePattern === "/r/[slug]";
  const isSharedRecipePhoto = isRead && context.routePattern === "/r/[slug]/photo";
  const isSharedRecipeRead = isSharedRecipePage || isSharedRecipePhoto;
  const isOwnerPhotoRead = isRead && context.routePattern === "/recipe-photos/[id]";

  const isAction = pathname.startsWith("/_actions/");
  const budget = new DatabaseBudget({
    route: context.routePattern ?? pathname,
    requestId: context.request.headers.get("cf-ray") ?? undefined,
    databaseTimeOnly: isAction,
  });
  const unavailable = () => {
    const response = databaseUnavailableResponse(context, budget);
    if (isSharedRecipePage) response.headers.set("X-Robots-Tag", "noindex");
    return response;
  };
  return withDatabaseBudget(budget, async () => {
    try {
      const waitUntil = context.locals.cfContext?.waitUntil.bind(context.locals.cfContext);
      const result = !isSharedRecipePhoto && getSessionCookie(context.request)
        ? await budget.run("auth.session", () => createAuth(env, waitUntil).api.getSession({
            headers: context.request.headers,
          }))
        : null;

      // Better Auth's base User type doesn't include `role` (it's an additionalField),
      // but the adapter returns it at runtime. Cast via unknown for the type narrowing.
      context.locals.user = (result?.user ?? null) as App.Locals["user"];
      context.locals.session = result?.session ?? null;

      const isAuthed = !!context.locals.session;

      // Already signed in? Don't show login/register — bounce to recipes.
      if (isAuthed && AUTH_ONLY_PATHS.has(pathname) && !context.url.searchParams.has("sig")) {
        return context.redirect(publicRecipeSaveReturnPath(context.url.searchParams.get("next")) ?? "/recipes");
      }

      // Protected area: anything not in the public list requires auth.
      // The legacy photo handler returns its own 404 when there is no owner session.
      if (!isAuthed && !isSharedRecipeRead && !isOwnerPhotoRead && !isPublicPath(pathname)) {
        const next = pathname + context.url.search;
        return context.redirect(
          `/login?next=${encodeURIComponent(next)}`
        );
      }

      const isExpenseRoute = [pathname, context.routePattern].some((path) =>
        path === "/expenses" || path?.startsWith("/expenses/"),
      );
      if (isExpenseRoute && !await hasExpenseAccess(context.locals)) {
        // Astro renders the custom error page for an empty 404 response.
        const body = pageRoutes.has(context.routePattern) ? null : "Not found";
        return new Response(body, { status: 404, headers: { "Cache-Control": "private, no-store" } });
      }

      // Astro may turn a page exception into its own 500 response before next() settles.
      // Observe our typed failure independently; never race a multi-step action handler.
      const response = isAction
        ? await next()
        : await Promise.race([next(), budget.timedOut.then(unavailable)]);
      return budget.error ? unavailable() : response;
    } catch (error) {
      if (budget.error) return unavailable();
      throw error;
    }
  });
});
