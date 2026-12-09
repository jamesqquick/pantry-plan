import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { eq } from "drizzle-orm";
import { ingredient, material, mcpOrderRequest, oauthAccessToken, oauthClient, oauthConsent, oauthRefreshToken, order, orderItem, orderMaterial, plannedMeal, recipe, recipeIngredient, recipeSearchIndex, recipeTag, session, tag, user, verification } from "@/db";
import { orderGroceryItems } from "@/features/orders/order-grocery.server";
import { createTestDb } from "@/test/d1";
import { createAuth } from "./auth";
import { CHATGPT_CLIENT_ID, getOAuthUrls, OAUTH_SCOPES } from "./oauth";
import { configureChatgptClient, disconnectChatgpt, getChatgptConnection } from "./oauth-connections";
import { createMcpApiKey, revokeMcpApiKey } from "./mcp/api-keys";
import { createMcpRecipe } from "./mcp/create-recipe";
import { handleMcpRequest } from "./mcp/server";

const databases: DatabaseSync[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const database of databases.splice(0)) database.close();
});

const redirectUri = "https://chatgpt.com/connector_platform_oauth_redirect";
type Account = { id: string; email: string; password: string; cookie: string };
type Authorization = { url: URL; verifier: string };
type Grant = Authorization & { callback: URL };
type Tokens = { access_token: string; refresh_token: string; scope: string };

async function setup() {
  const { db, binding, sqlite } = createTestDb();
  databases.push(sqlite);
  const origin = "http://localhost:4321";
  const env = {
    DB: binding,
    AUTH_URL: origin,
    AUTH_SECRET: crypto.randomUUID() + crypto.randomUUID(),
    EMAIL: { send: async () => ({ messageId: "test" }) },
    GOOGLE_CLIENT_ID: "test-client",
    GOOGLE_CLIENT_SECRET: "test-client-secret",
    AI_RATE_LIMIT: undefined as RateLimit | undefined,
  };
  const auth = createAuth(env);
  const post = (path: string, body: unknown, cookie = "") => auth.handler(new Request(`${origin}/api/auth${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin, cookie, accept: "application/json" },
    body: JSON.stringify(body),
  }));

  async function signUp(email: string): Promise<Account> {
    const password = crypto.randomUUID();
    const response = await post("/sign-up/email", { name: email, email, password });
    expect(response.status).toBe(200);
    const body = await response.json() as { user: { id: string } };
    return { id: body.user.id, email, password, cookie: sessionCookie(response) };
  }

  async function authorization(overrides: Record<string, string> = {}): Promise<Authorization> {
    const verifier = crypto.randomUUID() + crypto.randomUUID();
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    const url = new URL(`${origin}/api/auth/oauth2/authorize`);
    url.search = new URLSearchParams({
      client_id: CHATGPT_CLIENT_ID,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: OAUTH_SCOPES.join(" "),
      resource: getOAuthUrls(origin).resource,
      state: crypto.randomUUID(),
      code_challenge: Buffer.from(digest).toString("base64url"),
      code_challenge_method: "S256",
      prompt: "consent",
      ...overrides,
    }).toString();
    return { url, verifier };
  }

  async function approve(account: Account, request: Authorization): Promise<Grant> {
    const response = await auth.handler(new Request(request.url, { headers: { cookie: account.cookie } }));
    const consent = new URL(response.headers.get("location")!, origin);
    expect(consent.pathname, consent.toString()).toBe("/oauth/consent");
    const accepted = await post("/oauth2/consent", { accept: true, oauth_query: consent.search.slice(1) }, account.cookie);
    expect(accepted.status).toBe(200);
    const body = await accepted.json() as { redirect: boolean; url: string };
    expect(body.redirect).toBe(true);
    const callback = new URL(body.url);
    expect(callback.searchParams.get("error")).toBeNull();
    expect(callback.searchParams.get("state")).toBe(request.url.searchParams.get("state"));
    return { ...request, callback };
  }

  const token = (body: Record<string, string>) => auth.handler(new Request(`${origin}/api/auth/oauth2/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body),
  }));
  const exchange = (grant: Grant, overrides: Record<string, string> = {}) => token({
    grant_type: "authorization_code",
    client_id: CHATGPT_CLIENT_ID,
    code: grant.callback.searchParams.get("code")!,
    redirect_uri: redirectUri,
    code_verifier: grant.verifier,
    resource: getOAuthUrls(origin).resource,
    ...overrides,
  });
  const refresh = (refreshToken: string, overrides: Record<string, string> = {}) => token({
    grant_type: "refresh_token",
    client_id: CHATGPT_CLIENT_ID,
    refresh_token: refreshToken,
    resource: getOAuthUrls(origin).resource,
    ...overrides,
  });

  async function connect(account: Account, scope = OAUTH_SCOPES.join(" ")) {
    const grant = await approve(account, await authorization({ scope }));
    const response = await exchange(grant);
    expect(response.status, await response.clone().text()).toBe(200);
    return response.json() as Promise<Tokens>;
  }

  async function mcp(accessToken: string | null, method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
    const pending: Promise<unknown>[] = [];
    const response = await handleMcpRequest(new Request(`${origin}/mcp`, {
      method: "POST",
      headers: {
        ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-11-25",
        host: "localhost:4321",
        ...headers,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }), db, env as unknown as Cloudflare.Env, {
      waitUntil: (promise: Promise<unknown>) => { pending.push(promise); },
    } as unknown as ExecutionContext);
    const text = await response.text();
    await Promise.all(pending);
    const data = text.startsWith("{") ? text : text.split("\n").find((line) => line.startsWith("data: "))?.slice(6);
    return { response, body: data ? JSON.parse(data) as unknown : text };
  }

  const callTool = (token: string, name: string, input: Record<string, unknown>) =>
    mcp(token, "tools/call", { name, arguments: input });

  const admin = await signUp("admin@example.com");
  await db.update(user).set({ role: "ADMIN" }).where(eq(user.id, admin.id));
  await configureChatgptClient(db, auth, new Headers({ cookie: admin.cookie }), origin, redirectUri);
  const owner = await signUp("owner@example.com");
  return { db, sqlite, auth, env, origin, post, signUp, authorization, approve, exchange, refresh, connect, mcp, callTool, admin, owner };
}

function sessionCookie(response: Response) {
  return response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");
}

function challengedScopes(body: unknown) {
  expect(body).toMatchObject({ result: { isError: true } });
  const challenge = (body as { result: { _meta: { "mcp/www_authenticate": string[] } } })
    .result._meta["mcp/www_authenticate"][0];
  return challenge.match(/scope="([^"]+)"/)?.[1] ?? "";
}

describe("Quick Pantry OAuth", () => {
  it("runs signed email login, consent, PKCE exchange, and an authenticated MCP call", async () => {
    const { db, auth, origin, post, authorization, exchange, mcp, owner } = await setup();
    const request = await authorization({ scope: "recipes:read offline_access" });
    const started = await auth.handler(new Request(request.url));
    const login = new URL(started.headers.get("location")!, origin);
    expect(login.pathname, login.toString()).toBe("/login");
    const loggedIn = await post("/sign-in/email", { email: owner.email, password: owner.password, oauth_query: login.search.slice(1) });
    expect(loggedIn.status).toBe(200);
    const continued = await loggedIn.json() as { redirect: boolean; url: string };
    expect(continued.redirect).toBe(true);
    const consent = new URL(continued.url, origin);
    expect(consent.pathname).toBe("/oauth/consent");
    const cookie = sessionCookie(loggedIn);
    const accepted = await post("/oauth2/consent", { accept: true, oauth_query: consent.search.slice(1) }, cookie);
    expect(accepted.status).toBe(200);
    const acceptedBody = await accepted.json() as { redirect: boolean; url: string };
    expect(acceptedBody.redirect).toBe(true);
    const callback = new URL(acceptedBody.url);
    expect(callback.searchParams.get("state")).toBe(request.url.searchParams.get("state"));
    expect(callback.searchParams.get("iss")).toBe(getOAuthUrls(origin).issuer);
    const tokenResponse = await exchange({ ...request, callback });
    expect(tokenResponse.status).toBe(200);
    const tokens = await tokenResponse.json() as { access_token: string; refresh_token: string; scope: string };
    expect(tokens.refresh_token).toBeTruthy();
    expect(tokens.access_token.split(".")).toHaveLength(1);
    await expect(auth.api.verifyMcpAccessToken({ body: { token: tokens.access_token } })).resolves.toEqual({
      userId: owner.id,
      clientId: CHATGPT_CLIENT_ID,
      scopes: ["recipes:read", "offline_access"],
      grantedScopes: ["recipes:read", "offline_access"],
    });
    const saved = await createMcpRecipe(db, owner.id, {
      title: "Private tomato soup",
      ingredients: [{ quantity: 2, unit: "COUNT", displayText: "tomatoes" }],
      instructions: ["Simmer the tomatoes."],
    });
    const { response, body } = await mcp(tokens.access_token, "tools/call", { name: "get_recipe", arguments: { recipeId: saved.recipeId } });
    expect(response.status).toBe(200);
    expect(body).toMatchObject({ result: { structuredContent: { id: saved.recipeId, title: "Private tomato soup" } } });
  });

  it("keeps normal signup and login responses and protects publisher configuration", async () => {
    const { db, auth, origin, post, admin, owner } = await setup();
    const login = await post("/sign-in/email", { email: owner.email, password: owner.password });
    expect(login.status).toBe(200);
    expect(await login.json()).toMatchObject({ user: { id: owner.id } });
    await expect(configureChatgptClient(db, auth, new Headers({ cookie: owner.cookie }), origin, redirectUri)).rejects.toThrow();
    const nextRedirect = "https://chatgpt.com/connector/oauth/updated_123";
    await configureChatgptClient(db, auth, new Headers({ cookie: admin.cookie }), origin, nextRedirect);
    const clients = await db.query.oauthClient.findMany();
    expect(clients).toHaveLength(1);
    expect(clients[0]).toMatchObject({ clientId: CHATGPT_CLIENT_ID, tokenEndpointAuthMethod: "none", clientSecret: null, requirePKCE: true, skipConsent: false });
    expect(JSON.parse(clients[0]!.redirectUris)).toEqual([nextRedirect]);
    const internal = await post("/mcp/verify-token", { token: "not-a-token" });
    expect(internal.status).toBe(404);
  });

  it("uses only the base scopes for ChatGPT connections that omit scope", async () => {
    const { db, auth, origin, admin, owner, authorization, approve, exchange } = await setup();
    expect(await db.query.oauthClient.findFirst()).toMatchObject({ scopes: null });
    await db.update(oauthClient).set({ scopes: JSON.stringify(["recipes:read", "offline_access"]) });
    await configureChatgptClient(db, auth, new Headers({ cookie: admin.cookie }), origin, redirectUri);
    expect(await db.query.oauthClient.findFirst()).toMatchObject({ scopes: null });

    const request = await authorization();
    request.url.searchParams.delete("scope");
    const response = await exchange(await approve(owner, request));
    expect(response.status).toBe(200);
    const token = await response.json() as Tokens;
    expect(token.scope.split(" ").sort()).toEqual(["offline_access", "orders:read", "orders:write", "recipes:read", "recipes:write"]);
  });

  it("advertises pre-registered public-client support without opening dynamic registration", async () => {
    const { db, auth, post } = await setup();
    const metadata = await auth.api.getOAuthServerConfig();
    expect(metadata.token_endpoint_auth_methods_supported).toContain("none");
    expect(metadata.registration_endpoint).toBeUndefined();
    expect(metadata.code_challenge_methods_supported).toEqual(["S256"]);
    expect(metadata.scopes_supported).toEqual(expect.arrayContaining(["customers:read", "customers:write"]));
    const registration = await post("/oauth2/register", { client_name: "Untrusted client", redirect_uris: [redirectUri], token_endpoint_auth_method: "none" });
    expect(registration.status).toBeGreaterThanOrEqual(400);
    expect(registration.status).toBeLessThan(500);
    expect(await db.query.oauthClient.findMany()).toHaveLength(1);
  });

  it("lets another administrator maintain the application-owned publisher client", async () => {
    const { db, auth, origin, signUp } = await setup();
    const administrator = await signUp("another-admin@example.com");
    await db.update(user).set({ role: "ADMIN" }).where(eq(user.id, administrator.id));
    const headers = new Headers({ cookie: administrator.cookie });
    const nextRedirect = "https://chatgpt.com/connector/oauth/another_admin";
    await configureChatgptClient(db, auth, headers, origin, nextRedirect);
    const client = await db.query.oauthClient.findFirst();
    expect(client).toMatchObject({ userId: null, referenceId: CHATGPT_CLIENT_ID });
    expect(JSON.parse(client!.redirectUris)).toEqual([nextRedirect]);

    await db.update(user).set({ role: "USER" }).where(eq(user.id, administrator.id));
    await expect(configureChatgptClient(db, auth, headers, origin, redirectUri)).rejects.toThrow();
    expect(JSON.parse((await db.query.oauthClient.findFirst())!.redirectUris)).toEqual([nextRedirect]);
  });

  it("rejects tampered signed consent and preserves state when consent is declined", async () => {
    const { db, auth, origin, post, authorization, owner } = await setup();
    const request = await authorization({ scope: "recipes:read offline_access" });
    const started = await auth.handler(new Request(request.url, { headers: { cookie: owner.cookie } }));
    const consent = new URL(started.headers.get("location")!, origin);
    const tampered = new URLSearchParams(consent.search);
    tampered.set("scope", OAUTH_SCOPES.join(" "));
    const invalid = await post("/oauth2/consent", { accept: true, oauth_query: tampered.toString() }, owner.cookie);
    expect(invalid.status).toBe(400);
    const declined = await post("/oauth2/consent", { accept: false, oauth_query: consent.search.slice(1) }, owner.cookie);
    expect(declined.status).toBe(200);
    const callback = new URL((await declined.json() as { url: string }).url);
    expect(callback.searchParams.get("error")).toBe("access_denied");
    expect(callback.searchParams.get("state")).toBe(request.url.searchParams.get("state"));
    expect(callback.searchParams.has("code")).toBe(false);
    expect(await db.query.oauthConsent.findMany()).toHaveLength(0);
    expect(await db.query.oauthAccessToken.findMany()).toHaveLength(0);
  });

  it.each([
    [{ resource: "https://other.example/mcp" }, "invalid_target"],
    [{ scope: "recipes:delete" }, "invalid_scope"],
    [{ code_challenge_method: "plain" }, "invalid_request"],
  ])("rejects invalid authorization parameters %j", async (overrides, error) => {
    const { db, auth, authorization, owner } = await setup();
    const request = await authorization(overrides);
    const response = await auth.handler(new Request(request.url, { headers: { cookie: owner.cookie } }));
    expect(response.status).toBeLessThan(500);
    expect(response.headers.get("location") ?? await response.text()).toContain(error);
    expect(await db.query.oauthAccessToken.findMany()).toHaveLength(0);
    expect(await db.query.oauthConsent.findMany()).toHaveLength(0);
  });

  it("never redirects an authorization result to an unregistered callback", async () => {
    const { auth, origin, authorization, owner } = await setup();
    const request = await authorization({ redirect_uri: "https://unregistered.example/callback" });
    const response = await auth.handler(new Request(request.url, { headers: { cookie: owner.cookie } }));
    expect(response.status).toBe(302);
    const errorPage = new URL(response.headers.get("location")!, origin);
    expect(errorPage.origin).toBe(origin);
    expect(errorPage.searchParams.get("error")).toBe("invalid_redirect");
    expect(errorPage.searchParams.has("code")).toBe(false);
  });

  it("checks PKCE and callback binding, consumes codes once, and rejects code replay", async () => {
    const { authorization, approve, exchange, connect, mcp, owner } = await setup();
    const wrongVerifier = await approve(owner, await authorization());
    expect((await exchange(wrongVerifier, { code_verifier: crypto.randomUUID() + crypto.randomUUID() })).status).toBe(401);
    const wrongCallback = await approve(owner, await authorization());
    expect((await exchange(wrongCallback, { redirect_uri: "https://chatgpt.com/connector/oauth/not_registered" })).status).toBe(400);
    const grant = await approve(owner, await authorization());
    const response = await exchange(grant);
    expect(response.status).toBe(200);
    const tokens = await response.json() as Tokens;
    expect((await exchange(grant)).status).toBe(400);
    expect((await mcp(tokens.access_token, "tools/list")).response.status).toBe(401);
    expect((await connect(owner)).access_token).toBeTruthy();
  });

  it("rotates refresh tokens, disallows added scopes/resources, and detects refresh replay", async () => {
    const { connect, refresh, mcp, owner } = await setup();
    const initial = await connect(owner, "recipes:read offline_access");
    const widened = await refresh(initial.refresh_token, { scope: "recipes:read recipes:write offline_access" });
    expect(widened.status).toBe(400);
    expect(await widened.json()).toMatchObject({ error: "invalid_scope" });
    const otherResource = await refresh(initial.refresh_token, { resource: "https://other.example/mcp" });
    expect(otherResource.status).toBe(400);
    expect(await otherResource.json()).toMatchObject({ error: "invalid_target" });
    const rotated = await refresh(initial.refresh_token);
    expect(rotated.status).toBe(200);
    const current = await rotated.json() as Tokens;
    expect(current.refresh_token).not.toBe(initial.refresh_token);
    expect(current.access_token).not.toBe(initial.access_token);
    expect(current.scope).toBe("recipes:read offline_access");
    expect((await mcp(current.access_token, "tools/list")).response.status).toBe(200);
    expect((await refresh(initial.refresh_token)).status).toBe(400);
    expect((await refresh(current.refresh_token)).status).toBe(400);
    expect((await mcp(current.access_token, "tools/list")).response.status).toBe(401);
  });

  it("rejects expired access/refresh tokens and tokens for a disabled client", async () => {
    const { db, connect, refresh, mcp, owner } = await setup();
    const initial = await connect(owner);
    await db.update(oauthAccessToken).set({ expiresAt: new Date(Date.now() - 1_000) });
    expect((await mcp(initial.access_token, "tools/list")).response.status).toBe(401);
    const response = await refresh(initial.refresh_token);
    expect(response.status).toBe(200);
    const current = await response.json() as Tokens;
    expect((await mcp(current.access_token, "tools/list")).response.status).toBe(200);
    await db.update(oauthRefreshToken).set({ expiresAt: new Date(Date.now() - 1_000) });
    expect((await refresh(current.refresh_token)).status).toBe(400);
    await db.update(oauthClient).set({ disabled: true });
    expect((await mcp(current.access_token, "tools/list")).response.status).toBe(401);
  });

  it("requires reauthorization instead of issuing unusable tokens after session expiry", async () => {
    const { db, connect, refresh, mcp, owner } = await setup();
    const tokens = await connect(owner);
    const stored = await db.query.oauthRefreshToken.findFirst({ where: eq(oauthRefreshToken.userId, owner.id) });
    expect(stored?.sessionId).toBeTruthy();
    expect(stored!.expiresAt.getTime()).toBeGreaterThan(Date.now());
    await db.update(session).set({ expiresAt: new Date(Date.now() - 1_000) }).where(eq(session.id, stored!.sessionId!));
    expect((await mcp(tokens.access_token, "tools/list")).response.status).toBe(401);
    const response = await refresh(tokens.refresh_token);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "invalid_grant" });
  });

  it("advertises the tools with input/output contracts and matching security metadata", async () => {
    const { connect, mcp, owner } = await setup();
    const tokens = await connect(owner);
    const { response, body } = await mcp(tokens.access_token, "tools/list");
    expect(response.status).toBe(200);
    const expected = [
      ["create_recipe", "recipes:write", false, false, false, false],
      ["get_recipe", "recipes:read", true, false, true, false],
      ["edit_recipe", "recipes:write", false, true, false, false],
      ["import_recipe_from_url", "recipes:write", false, false, false, true],
      ["search_recipes", "recipes:read", false, false, true, false],
      ["search_ingredients", "recipes:read", true, false, true, false],
      ["get_ingredient", "recipes:read", true, false, true, false],
      ["create_ingredient", "recipes:write", false, false, false, false],
      ["edit_ingredient", "recipes:write", false, true, true, false],
      ["delete_ingredient", "recipes:write", false, true, true, false],
      ["list_orders", "orders:read", true, false, true, false],
      ["get_order", "orders:read", true, false, true, false],
      ["get_order_grocery_list", "orders:read", true, false, true, false],
      ["create_order", "orders:write", false, false, true, false],
      ["update_order_status", "orders:write", false, true, true, false],
      ["edit_order", "orders:write", false, true, false, false],
      ["delete_order", "orders:write", false, true, true, false],
      ["list_materials", "orders:read", true, false, true, false],
      ["get_material", "orders:read", true, false, true, false],
      ["create_material", "orders:write", false, false, false, false],
      ["edit_material", "orders:write", false, true, false, false],
      ["search_customers", "customers:read", true, false, true, false],
      ["create_customer", "customers:write", false, false, false, false],
      ["edit_customer", "customers:write", false, true, true, false],
    ] as const;
    expect(body).toMatchObject({ result: { tools: expected.map(([name, scope, readOnlyHint, destructiveHint, idempotentHint, openWorldHint]) => ({
      name,
      title: expect.any(String),
      inputSchema: { type: "object", additionalProperties: false },
      outputSchema: { type: "object", additionalProperties: false },
      securitySchemes: [{ type: "oauth2", scopes: [scope] }],
      _meta: { securitySchemes: [{ type: "oauth2", scopes: [scope] }] },
      annotations: { readOnlyHint, destructiveHint, idempotentHint, openWorldHint },
    })) } });
    const { tools } = (body as { result: { tools: { name: string; inputSchema: unknown }[] } }).result;
    expect(tools).toHaveLength(expected.length);
    for (const name of ["create_order", "edit_order"]) {
      const inputSchema = tools.find((tool) => tool.name === name)?.inputSchema;
      expect(inputSchema).toMatchObject({ properties: { customerId: {
        anyOf: [expect.objectContaining({ type: "string" }), { type: "null" }],
        description: expect.stringContaining("customers:read"),
      } } });
      expect(inputSchema).not.toMatchObject({ required: expect.arrayContaining(["customerId"]) });
    }
    expect(tools.find(({ name }) => name === "search_customers")?.inputSchema).toMatchObject({
      required: ["query"], properties: { limit: { type: "integer", minimum: 1, default: 10 } },
    });
    const createInput = tools.find(({ name }) => name === "create_ingredient")?.inputSchema;
    const editInput = tools.find(({ name }) => name === "edit_ingredient")?.inputSchema;
    for (const inputSchema of [createInput, editInput]) {
      expect(inputSchema).toMatchObject({ properties: {
        purchasePrice: { anyOf: [{ type: "number", minimum: 0 }, { type: "null" }] },
        purchaseQuantity: { anyOf: [{ type: "number", exclusiveMinimum: 0 }, { type: "null" }] },
      } });
    }
    expect(editInput).toMatchObject({ required: ["id"] });
    expect(editInput).not.toHaveProperty("properties.baseIngredientId");
    const listMaterialsInput = tools.find(({ name }) => name === "list_materials")?.inputSchema;
    expect(listMaterialsInput).toMatchObject({ properties: {
      limit: { type: "integer", minimum: 1, maximum: 50, default: 20 },
      offset: { type: "integer", minimum: 0, default: 0 },
    } });
    const createMaterialInput = tools.find(({ name }) => name === "create_material")?.inputSchema;
    expect(createMaterialInput).toMatchObject({ properties: {
      packageQuantity: { type: "number", exclusiveMinimum: 0, description: expect.stringContaining("unit price") },
      packagePriceCents: { type: "integer", minimum: 0 },
      productUrl: { description: expect.stringContaining("http:// or https://") },
    } });
  });

  it("guards every tool before reading, fetching, or changing data without its scope", async () => {
    const { db, connect, mcp, owner } = await setup();
    const saved = await createMcpRecipe(db, owner.id, { title: "Keep this recipe", ingredients: [{ quantity: 2, unit: "COUNT", displayText: "tomatoes" }], instructions: ["Simmer."] });
    await db.insert(plannedMeal).values({ userId: owner.id, recipeId: saved.recipeId, date: new Date("2026-09-06T00:00:00Z"), mealSlot: "DINNER" });
    const beforeMeals = await db.query.plannedMeal.findMany();
    const beforeRecipes = await db.query.recipe.findMany();
    const tokens = await connect(owner, "offline_access");
    const fetch = vi.spyOn(globalThis, "fetch");
    const calls = [
      ["get_recipe", "recipes:read", { recipeId: saved.recipeId }],
      ["search_recipes", "recipes:read", { query: "Keep" }],
      ["search_ingredients", "recipes:read", { query: "Salt" }],
      ["get_ingredient", "recipes:read", { id: "example" }],
      ["create_ingredient", "recipes:write", { name: "Unapproved ingredient" }],
      ["edit_ingredient", "recipes:write", { id: "example", name: "Unapproved ingredient" }],
      ["delete_ingredient", "recipes:write", { id: "example" }],
      ["create_recipe", "recipes:write", { title: "Unapproved", ingredients: [{ quantity: 1, unit: "CUP", displayText: "beans" }], instructions: ["Cook."] }],
      ["edit_recipe", "recipes:write", { recipeId: saved.recipeId, title: "Unapproved" }],
      ["import_recipe_from_url", "recipes:write", { url: "https://example.com/recipe" }],
      ["list_orders", "orders:read", {}],
      ["get_order", "orders:read", { orderId: "example" }],
      ["get_order_grocery_list", "orders:read", { orderId: "example" }],
      ["create_order", "orders:write", { requestId: crypto.randomUUID(), name: "Denied", items: [{ recipeId: saved.recipeId, batches: 1 }] }],
      ["update_order_status", "orders:write", { orderId: "example", status: "READY" }],
      ["edit_order", "orders:write", { orderId: "example", name: "Denied" }],
      ["delete_order", "orders:write", { orderId: "example", confirm: true }],
      ["list_materials", "orders:read", {}],
      ["get_material", "orders:read", { id: "example" }],
      ["create_material", "orders:write", { name: "Box", category: "Boxes & containers", usageUnit: "each", packageQuantity: 1, packagePriceCents: 100 }],
      ["edit_material", "orders:write", { id: "example", name: "Box", category: "Boxes & containers", usageUnit: "each", packageQuantity: 1, packagePriceCents: 100 }],
      ["search_customers", "customers:read", { query: "Unapproved" }],
      ["create_customer", "customers:write", { name: "Unapproved" }],
      ["edit_customer", "customers:write", { id: "example", name: "Unapproved" }],
    ] as const;
    for (const [name, scope, input] of calls) {
      const { response, body } = await mcp(tokens.access_token, "tools/call", { name, arguments: input });
      expect(response.status).toBe(200);
      expect(challengedScopes(body).split(" ")).toContain(scope);
    }
    expect(fetch).not.toHaveBeenCalled();
    expect(await db.query.recipe.findMany()).toEqual(beforeRecipes);
    expect(await db.query.plannedMeal.findMany()).toEqual(beforeMeals);
    expect(await db.select().from(order)).toEqual([]);
  });

  it("creates a draft once, reads its saved details, and updates its status through MCP", async () => {
    const { db, connect, callTool, origin, owner } = await setup();
    const { access_token: token } = await connect(owner);
    await db.insert(recipe).values({ id: "cookies", userId: owner.id, title: "Chocolate cookies" });
    await db.insert(material).values({
      id: "boxes", userId: owner.id, name: "Boxes", category: "Boxes", usageUnit: "each",
      packageQuantity: 10, packagePriceCents: 200,
    });
    const input = {
      name: "Friday cookies", requestId: crypto.randomUUID(),
      customerName: "Sam", customerContact: "sam@example.test", deliveryAddress: "10 Test St",
      dueDate: "2026-12-04", dueTime: "15:30", fulfillmentMethod: "DELIVERY", totalCostCents: 2500,
      items: [{ recipeId: "cookies", batches: 0.5 }], materials: [{ materialId: "boxes", quantity: 2 }],
    };
    expect((await callTool(token, "create_order", { ...input, status: "READY" })).body)
      .toMatchObject({ result: { isError: true } });
    const calls = await Promise.all([callTool(token, "create_order", input), callTool(token, "create_order", input)]);
    const [saved] = await db.select().from(order);
    expect(await db.select().from(order)).toHaveLength(1);
    expect(saved.status).toBe("DRAFT");
    const link = { orderId: saved.id, orderUrl: `${origin}/orders/${saved.id}` };
    for (const call of calls) expect(call.body).toMatchObject({ result: { structuredContent: link } });
    expect((await callTool(token, "create_order", { ...input, name: "Different order" })).body)
      .toMatchObject({ result: { isError: true, content: [{ text: expect.stringContaining("already belongs") }] } });
    const details = await callTool(token, "get_order", { orderId: saved.id });
    expect(details.body).toMatchObject({ result: { structuredContent: {
      ...link, status: "DRAFT", customerName: "Sam", customerContact: "sam@example.test", deliveryAddress: "10 Test St",
      dueDate: "2026-12-04", dueTime: "15:30", fulfillmentMethod: "DELIVERY", totalCostCents: 2500,
      items: [{ recipeId: "cookies", recipeTitle: "Chocolate cookies", batches: 0.5 }],
      materials: [{ materialId: "boxes", name: "Boxes", quantity: 2, unitCostCents: 20 }],
    } } });
    expect(JSON.stringify(details.body)).not.toContain(input.requestId);
    const ready = { orderId: saved.id, status: "READY" };
    expect((await callTool(token, "update_order_status", ready)).body)
      .toMatchObject({ result: { structuredContent: { ...link, status: "READY" } } });
    expect((await callTool(token, "create_order", input)).body).toMatchObject({ result: { structuredContent: link } });
    expect(await db.select().from(order)).toMatchObject([{ id: saved.id, status: "READY", customerName: "Sam" }]);
    await db.delete(order).where(eq(order.id, saved.id));
    expect((await callTool(token, "create_order", input)).body)
      .toMatchObject({ result: { isError: true, content: [{ text: expect.stringContaining("was deleted") }] } });
    expect(await db.select().from(order)).toHaveLength(0);
    const pickup = {
      ...input, requestId: crypto.randomUUID(), fulfillmentMethod: "PICKUP",
    };
    expect((await callTool(token, "create_order", pickup)).body)
      .toMatchObject({ result: { structuredContent: { orderId: expect.any(String) } } });
    expect(await db.select().from(order)).toMatchObject([{ fulfillmentMethod: "PICKUP", deliveryAddress: null }]);
  });

  it("consolidates scaled, linked ingredients and estimates packaging at saved order prices", async () => {
    const { db, connect, callTool, origin, owner } = await setup();
    const { access_token: token } = await connect(owner, "orders:read");
    await db.insert(order).values({
      id: "order", userId: owner.id, totalCostCents: 3000, customerContact: "private@example.test",
    });
    await db.insert(recipe).values([
      { id: "cookies", userId: owner.id, title: "Cookies" },
      { id: "cake", userId: owner.id, title: "Cake" },
    ]);
    await db.insert(orderItem).values([
      { orderId: "order", recipeId: "cookies", batches: 2 },
      { orderId: "order", recipeId: "cake", batches: 0.5 },
    ]);
    await db.insert(ingredient).values({
      id: "flour", name: "Flour", normalizedName: "flour",
      costBasisUnit: "G", gramsPerCup: 120, estimatedCentsPerBasisUnit: 0.2,
    });
    await db.insert(recipeIngredient).values([
      { recipeId: "cookies", ingredientId: "flour", quantity: 100, unit: "G", displayText: "plain flour", sortOrder: 0 },
      { recipeId: "cake", ingredientId: "flour", quantity: 1, unit: "CUP", displayText: "all-purpose flour", sortOrder: 0 },
    ]);
    await db.insert(material).values([
      { id: "box", userId: owner.id, name: "Box", category: "Boxes & containers", usageUnit: "each", packageQuantity: 1, packagePriceCents: 100 },
      { id: "bag", userId: owner.id, name: "Bag", category: "Boxes & containers", usageUnit: "each", packageQuantity: 1, packagePriceCents: 200 },
    ]);
    await db.insert(orderMaterial).values([
      { orderId: "order", materialId: "box", name: "Box", usageUnit: "each", quantity: 1, unitCostCents: 1.25 },
      { orderId: "order", materialId: "bag", name: "Bag", usageUnit: "each", quantity: 1, unitCostCents: 1.25 },
    ]);

    const getGroceryList = () => callTool(token, "get_order_grocery_list", { orderId: "order" });
    const { body } = await getGroceryList();
    expect(body).toMatchObject({ result: { structuredContent: {
      orderId: "order", orderUrl: `${origin}/orders/order`, customerTotalCents: 3000,
      ingredients: [{
        groupKey: "flour:G", ingredientId: "flour", name: "Flour", quantity: 260, unit: "G",
        displayQuantity: "260 g", displayWarning: null, estimatedCostCents: 52,
      }],
      issues: { unavailableRecipeCount: 0, costOutOfRange: [], unmapped: [], missingQuantityOrUnit: [], cannotConvert: [], missingCost: [] },
      costs: { ingredientSubtotalCents: 52, packagingSubtotalCents: 2, knownTotalCostCents: 54, estimatedTotalCostCents: 54 },
    } } });
    expect(JSON.stringify(body)).not.toContain("private@example.test");

    const highUnitCost = 100_000_000 / 0.02;
    await db.update(orderMaterial).set({ unitCostCents: highUnitCost, quantity: 1_000_000 });
    expect((await getGroceryList()).body).toMatchObject({ result: { structuredContent: {
      ingredients: [{ ingredientId: "flour", quantity: 260, estimatedCostCents: 52 }],
      issues: { costOutOfRange: ["packaging"] },
      costs: { ingredientSubtotalCents: 52, packagingSubtotalCents: null, knownTotalCostCents: null, estimatedTotalCostCents: null },
    } } });
  });

  it("reports missing prices, unresolved lines, and conversion warnings without claiming a full estimate", async () => {
    const { db, connect, callTool, owner } = await setup();
    const { access_token: token } = await connect(owner, "orders:read");
    await db.insert(order).values({ id: "order", userId: owner.id });
    await db.insert(recipe).values({ id: "cake", userId: owner.id, title: "Cake" });
    await db.insert(orderItem).values({ orderId: "order", recipeId: "cake", batches: 2 });
    await db.insert(ingredient).values([
      { id: "sugar", userId: owner.id, name: "Sugar", normalizedName: "sugar", costBasisUnit: "G" },
      { id: "flour", userId: owner.id, name: "Flour", normalizedName: "flour", costBasisUnit: "G",
        preferredDisplayUnit: "GRAM", estimatedCentsPerBasisUnit: 1 },
    ]);
    await db.insert(recipeIngredient).values([
      { recipeId: "cake", ingredientId: "sugar", quantity: 20, unit: "G", displayText: "sugar", sortOrder: 0 },
      { recipeId: "cake", ingredientId: "flour", quantity: 0.5, unit: "CUP", displayText: "flour", sortOrder: 1 },
      { recipeId: "cake", quantity: 1, unit: "TSP", displayText: "vanilla", sortOrder: 2 },
    ]);

    const getGroceryList = () => callTool(token, "get_order_grocery_list", { orderId: "order" });
    expect((await getGroceryList()).body).toMatchObject({ result: { structuredContent: {
      ingredients: [
        { ingredientId: "flour", quantity: 1, unit: "CUP", displayWarning: expect.stringContaining("showing"), estimatedCostCents: null },
        { ingredientId: "sugar", quantity: 40, unit: "G", estimatedCostCents: null },
      ],
      issues: {
        unmapped: [{ recipeId: "cake", displayText: "vanilla", quantity: 1, unit: "TSP", batches: 2 }],
        cannotConvert: [{ kind: "missing-conversion", recipeId: "cake", ingredientId: "flour", reason: expect.any(String) }],
        missingCost: [
          { ingredientId: "sugar", reason: "missing-price" },
          { ingredientId: "flour", reason: "missing-conversion" },
        ],
      },
      costs: { ingredientSubtotalCents: null, packagingSubtotalCents: 0, knownTotalCostCents: null, estimatedTotalCostCents: null },
    } } });

    await db.update(ingredient).set({ estimatedCentsPerBasisUnit: 0 }).where(eq(ingredient.id, "sugar"));
    expect((await getGroceryList()).body).toMatchObject({ result: { structuredContent: { costs: {
      ingredientSubtotalCents: 0, packagingSubtotalCents: 0, knownTotalCostCents: 0, estimatedTotalCostCents: null,
    } } } });

    await db.insert(material).values({
      id: "box", userId: owner.id, name: "Box", category: "Boxes & containers",
      usageUnit: "each", packageQuantity: 1, packagePriceCents: 125,
    });
    await db.insert(orderMaterial).values({
      orderId: "order", materialId: "box", name: "Box", usageUnit: "each", quantity: 1, unitCostCents: 125,
    });
    expect((await getGroceryList()).body).toMatchObject({ result: { structuredContent: { costs: {
      ingredientSubtotalCents: 0, packagingSubtotalCents: 125, knownTotalCostCents: 125, estimatedTotalCostCents: null,
    } } } });
  });

  it("keeps order grocery lists and linked catalog data account-scoped", async () => {
    const { db, connect, callTool, signUp, owner } = await setup();
    const other = await signUp("other@example.test");
    const { access_token: token } = await connect(owner, "orders:read");
    await db.insert(order).values([{ id: "mine", userId: owner.id }, { id: "theirs", userId: other.id }]);
    await db.insert(recipe).values([
      { id: "cake", userId: owner.id, title: "Cake" },
      { id: "private-recipe", userId: other.id, title: "Private recipe" },
    ]);
    await db.insert(ingredient).values({
      id: "private-ingredient", userId: other.id, name: "Private ingredient",
      normalizedName: "private ingredient", costBasisUnit: "G", estimatedCentsPerBasisUnit: 100,
    });
    await db.insert(recipeIngredient).values({
      recipeId: "cake", ingredientId: "private-ingredient", quantity: 10, unit: "G", displayText: "flour", sortOrder: 0,
    });
    await db.insert(orderItem).values([
      { orderId: "mine", recipeId: "cake", batches: 1 },
      { orderId: "mine", recipeId: "private-recipe", batches: 1 },
      { orderId: "theirs", recipeId: "private-recipe", batches: 1 },
    ]);
    expect(await orderGroceryItems(db, owner.id, "mine")).toEqual([
      { recipeId: "private-recipe", recipeTitle: null, batches: 1 },
      { recipeId: "cake", recipeTitle: "Cake", batches: 1 },
    ]);
    for (const orderId of ["theirs", "absent"]) {
      expect((await callTool(token, "get_order_grocery_list", { orderId })).body)
        .toMatchObject({ result: { isError: true, content: [{ text: "Order not found." }] } });
    }
    const { body } = await callTool(token, "get_order_grocery_list", { orderId: "mine" });
    expect(body).toMatchObject({ result: { structuredContent: {
      ingredients: [],
      issues: { unavailableRecipeCount: 1, cannotConvert: [{ kind: "missing-ingredient", ingredientId: null }] },
      costs: { ingredientSubtotalCents: null, estimatedTotalCostCents: null, knownTotalCostCents: null },
    } } });
    expect(JSON.stringify(body)).not.toMatch(/private[- ](?:recipe|ingredient)/i);
  });

  it("patches an order without changing omitted fields, and preserves material price snapshots on list edits", async () => {
    const { db, connect, callTool, origin, owner } = await setup();
    const { access_token: token } = await connect(owner);
    await db.insert(recipe).values([
      { id: "cookies", userId: owner.id, title: "Cookies" },
      { id: "brownies", userId: owner.id, title: "Brownies" },
    ]);
    await db.insert(material).values({
      id: "boxes", userId: owner.id, name: "Boxes", category: "Boxes & containers",
      usageUnit: "each", packageQuantity: 10, packagePriceCents: 200,
    });
    const input = {
      name: "Friday delivery", customerName: "Sam", customerContact: "sam@example.test",
      deliveryAddress: "10 Test St", fulfillmentMethod: "DELIVERY",
      totalCostCents: 2500, dueDate: "2026-12-04", dueTime: "15:30", notes: "Doorbell",
      requestId: crypto.randomUUID(), items: [{ recipeId: "cookies", batches: 1 }],
      materials: [{ materialId: "boxes", quantity: 1 }],
    };
    const created = await callTool(token, "create_order", input);
    expect(created.body).toMatchObject({ result: { structuredContent: { orderId: expect.any(String) } } });
    const [saved] = await db.select().from(order);
    const orderId = saved!.id;
    const beforeItems = await db.select().from(orderItem);
    const beforeMaterials = await db.select().from(orderMaterial);
    const edit = (patch: Record<string, unknown>) => callTool(token, "edit_order", { orderId, ...patch });
    const link = { result: { structuredContent: { orderId, orderUrl: `${origin}/orders/${orderId}` } } };

    expect((await edit({ name: "Friday pickup" })).body).toMatchObject(link);
    const [renamed] = await db.select().from(order);
    expect(renamed).toEqual({ ...saved, name: "Friday pickup", updatedAt: renamed!.updatedAt });
    expect(await db.select().from(orderItem)).toEqual(beforeItems);
    expect(await db.select().from(orderMaterial)).toEqual(beforeMaterials);

    await db.update(material).set({ packagePriceCents: 500 }).where(eq(material.id, "boxes"));
    expect((await edit({
      fulfillmentMethod: "PICKUP", customerName: null, customerContact: null, dueDate: null, dueTime: null,
      notes: null, totalCostCents: 0, items: [{ recipeId: "brownies", batches: 0.5 }],
      materials: [{ materialId: "boxes", quantity: 3 }],
    })).body).toMatchObject(link);
    expect((await callTool(token, "get_order", { orderId })).body).toMatchObject({ result: { structuredContent: {
      orderId, name: "Friday pickup", fulfillmentMethod: "PICKUP", deliveryAddress: null, status: "DRAFT",
      customerName: null, customerContact: null, dueDate: null, dueTime: null, notes: null, totalCostCents: 0,
      items: [{ recipeId: "brownies", batches: 0.5 }],
      materials: [{ materialId: "boxes", unitCostCents: 20, quantity: 3 }],
    } } });
    expect((await edit({ materials: [] })).body).toMatchObject(link);
    expect(await db.select().from(orderMaterial)).toEqual([]);
    expect(await db.select().from(orderItem)).toMatchObject([{ orderId, recipeId: "brownies", batches: 0.5 }]);
    expect((await edit({ deliveryAddress: "Hidden address" })).body).toMatchObject(link);
    expect((await edit({ fulfillmentMethod: "DELIVERY" })).body).toMatchObject(link);
    expect((await callTool(token, "get_order", { orderId })).body)
      .toMatchObject({ result: { structuredContent: { deliveryAddress: null } } });
    expect((await edit({ deliveryAddress: "12 Test St" })).body).toMatchObject(link);
    expect((await callTool(token, "get_order", { orderId })).body)
      .toMatchObject({ result: { structuredContent: { deliveryAddress: "12 Test St" } } });
    expect((await callTool(token, "create_order", input)).body).toMatchObject(link);
  });

  it("rolls back order details and recipe changes if the material write fails", async () => {
    const { db, sqlite, connect, callTool, owner } = await setup();
    const { access_token: token } = await connect(owner);
    await db.insert(order).values({ id: "order", userId: owner.id, name: "Original" });
    await db.insert(recipe).values([
      { id: "cookies", userId: owner.id, title: "Cookies" },
      { id: "brownies", userId: owner.id, title: "Brownies" },
    ]);
    await db.insert(orderItem).values({ orderId: "order", recipeId: "cookies", batches: 1 });
    await db.insert(material).values({
      id: "boxes", userId: owner.id, name: "Boxes", category: "Boxes & containers",
      usageUnit: "each", packageQuantity: 10, packagePriceCents: 200,
    });
    sqlite.exec(`CREATE TRIGGER fail_material_insert BEFORE INSERT ON "OrderMaterial"
      BEGIN SELECT RAISE(ABORT, 'material insert failed'); END`);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await callTool(token, "edit_order", {
      orderId: "order", name: "Updated", items: [{ recipeId: "brownies", batches: 2 }],
      materials: [{ materialId: "boxes", quantity: 1 }],
    })).body).toMatchObject({ result: { isError: true, content: [{ text: "Could not edit the order." }] } });
    expect(log).toHaveBeenCalled();
    expect(await db.select().from(order)).toMatchObject([{ id: "order", name: "Original" }]);
    expect(await db.select().from(orderItem)).toMatchObject([{ orderId: "order", recipeId: "cookies", batches: 1 }]);
    expect(await db.select().from(orderMaterial)).toEqual([]);
  });

  it("returns not found if deletion wins after recipe validation", async () => {
    const { db, sqlite, env, connect, callTool, owner } = await setup();
    const { access_token: token } = await connect(owner);
    await db.insert(order).values({ id: "order", userId: owner.id });
    await db.insert(recipe).values({ id: "cookies", userId: owner.id, title: "Cookies" });
    const batch = env.DB.batch.bind(env.DB);
    const race = vi.spyOn(env.DB, "batch").mockImplementationOnce((statements) => {
      sqlite.prepare('DELETE FROM "Order" WHERE id = ?').run("order");
      return batch(statements);
    });
    expect((await callTool(token, "edit_order", {
      orderId: "order", items: [{ recipeId: "cookies", batches: 1 }],
    })).body).toMatchObject({ result: { isError: true, content: [{ text: "Order not found." }] } });
    expect(race).toHaveBeenCalledOnce();
    expect(await db.select().from(orderItem)).toEqual([]);
  });

  it("keeps cancellation separate from confirmed deletion and does not recreate deleted orders on retry", async () => {
    const { db, connect, callTool, owner } = await setup();
    const { access_token: token } = await connect(owner);
    await db.insert(recipe).values({ id: "cookies", userId: owner.id, title: "Cookies" });
    await db.insert(material).values({
      id: "boxes", userId: owner.id, name: "Boxes", category: "Boxes & containers",
      usageUnit: "each", packageQuantity: 10, packagePriceCents: 200,
    });
    const input = { name: "Cookie order", requestId: crypto.randomUUID(),
      items: [{ recipeId: "cookies", batches: 1 }], materials: [{ materialId: "boxes", quantity: 1 }],
    };
    expect((await callTool(token, "create_order", input)).body)
      .toMatchObject({ result: { structuredContent: { orderId: expect.any(String) } } });
    const [saved] = await db.select().from(order);
    const orderId = saved!.id;
    for (const args of [{ orderId }, { orderId, confirm: false }]) {
      expect((await callTool(token, "delete_order", args)).body).toMatchObject({ result: { isError: true } });
    }
    expect((await callTool(token, "update_order_status", { orderId, status: "CANCELLED" })).body)
      .toMatchObject({ result: { structuredContent: { orderId, status: "CANCELLED" } } });
    expect(await db.select().from(orderItem)).toHaveLength(1);
    expect(await db.select().from(orderMaterial)).toHaveLength(1);

    expect((await callTool(token, "delete_order", { orderId, confirm: true })).body)
      .toMatchObject({ result: { structuredContent: { orderId } } });
    for (const table of [order, orderItem, orderMaterial]) expect(await db.select().from(table)).toEqual([]);
    expect(await db.select().from(recipe)).toHaveLength(1);
    expect(await db.select().from(material)).toHaveLength(1);
    expect(await db.select().from(mcpOrderRequest)).toMatchObject([{ orderId, requestId: input.requestId }]);
    expect((await callTool(token, "create_order", input)).body)
      .toMatchObject({ result: { isError: true, content: [{ text: expect.stringContaining("was deleted") }] } });
  });

  it("rejects foreign order, recipe, and material IDs without changing owned rows", async () => {
    const { db, connect, callTool, signUp, owner } = await setup();
    const other = await signUp("other@example.test");
    const { access_token: token } = await connect(owner);
    await db.insert(order).values([{ id: "mine", userId: owner.id }, { id: "theirs", userId: other.id }]);
    await db.insert(recipe).values({ id: "foreign-recipe", userId: other.id, title: "Private" });
    await db.insert(material).values({
      id: "foreign-material", userId: other.id, name: "Boxes", category: "Boxes & containers",
      usageUnit: "each", packageQuantity: 10, packagePriceCents: 200,
    });
    const before = await db.select().from(order);
    const missing = { result: { isError: true, content: [{ text: "Order not found." }] } };
    for (const orderId of ["theirs", "unknown"]) {
      expect((await callTool(token, "edit_order", { orderId, notes: "Changed", materials: [] })).body).toMatchObject(missing);
      expect((await callTool(token, "delete_order", { orderId, confirm: true })).body).toMatchObject(missing);
    }
    for (const patch of [
      { items: [{ recipeId: "foreign-recipe", batches: 1 }], notes: "Changed" },
      { materials: [{ materialId: "foreign-material", quantity: 1 }], notes: "Changed" },
      { items: [] }, { status: "CANCELLED" }, { dueDate: "2026-02-30" }, { totalCostCents: null }, {},
    ]) {
      expect((await callTool(token, "edit_order", { orderId: "mine", ...patch })).body)
        .toMatchObject({ result: { isError: true } });
    }
    expect(await db.select().from(order)).toEqual(before);
    expect(await db.select().from(orderItem)).toEqual([]);
    expect(await db.select().from(orderMaterial)).toEqual([]);
    // Orders created before name was required are still editable.
    expect((await callTool(token, "edit_order", { orderId: "mine", notes: "Legacy order" })).body)
      .toMatchObject({ result: { structuredContent: { orderId: "mine" } } });
    expect(await db.select().from(order).where(eq(order.id, "mine"))).toMatchObject([{ name: null, notes: "Legacy order" }]);
  });

  it("uses catalog material IDs in orders and snapshots prices at order creation", async () => {
    const { db, connect, callTool, owner } = await setup();
    const { access_token: token } = await connect(owner, "orders:read orders:write offline_access");
    await db.insert(recipe).values({ id: "cookies", userId: owner.id, title: "Cookies" });
    const entry = {
      name: "Cookie boxes", category: "Boxes & containers", usageUnit: "each",
      packageQuantity: 12, packagePriceCents: 250, supplier: "Packaging Co",
    };
    const created = await callTool(token, "create_material", entry);
    expect(created.body).toMatchObject({ result: { structuredContent: { id: expect.any(String) } } });
    const { id } = (created.body as { result: { structuredContent: { id: string } } }).result.structuredContent;
    const found = await callTool(token, "list_materials", { query: " COOKIE " });
    expect(found.body).toMatchObject({ result: { structuredContent: {
      materials: [{ ...entry, id, unitCostCents: 250 / 12, notes: null, productUrl: null }], nextOffset: null,
    } } });
    expect(JSON.stringify(found.body)).not.toContain(owner.id);
    const { materials: [selected] } = (found.body as {
      result: { structuredContent: { materials: { id: string }[] } };
    }).result.structuredContent;

    const input = {
      name: "Cookies", items: [{ recipeId: "cookies", batches: 1 }],
      materials: [{ materialId: selected!.id, quantity: 2 }],
    };
    const first = await callTool(token, "create_order", { ...input, requestId: crypto.randomUUID() });
    expect(first.body).toMatchObject({ result: { structuredContent: { orderId: expect.any(String) } } });
    const { orderId } = (first.body as { result: { structuredContent: { orderId: string } } }).result.structuredContent;
    const { supplier: _supplier, ...requiredFields } = entry;
    expect((await callTool(token, "edit_material", { ...requiredFields, id, packagePriceCents: 480 })).body)
      .toMatchObject({ result: { structuredContent: { id } } });
    expect((await callTool(token, "get_material", { id })).body)
      .toMatchObject({ result: { structuredContent: { id, unitCostCents: 40, supplier: null } } });
    expect((await callTool(token, "get_order", { orderId })).body)
      .toMatchObject({ result: { structuredContent: {
        materials: [{ materialId: id, unitCostCents: 250 / 12, name: "Cookie boxes", usageUnit: "each" }],
      } } });
    const next = await callTool(token, "create_order", { ...input, requestId: crypto.randomUUID() });
    expect(next.body).toMatchObject({ result: { structuredContent: { orderId: expect.any(String) } } });
    const { orderId: nextOrderId } = (next.body as { result: { structuredContent: { orderId: string } } }).result.structuredContent;
    expect((await callTool(token, "get_order", { orderId: nextOrderId })).body)
      .toMatchObject({ result: { structuredContent: { materials: [{ materialId: id, unitCostCents: 40 }] } } });
  });

  it("paginates only owned materials, treats search literally, and rejects foreign IDs and invalid writes", async () => {
    const { db, connect, signUp, callTool, owner } = await setup();
    const other = await signUp("other@example.test");
    const { access_token: token } = await connect(owner);
    const entry = {
      name: "100% Paper", category: "Wrapping & liners", usageUnit: "ft",
      packageQuantity: 8, packagePriceCents: 250,
    } as const;
    await db.insert(material).values([
      { ...entry, id: "paper-2", userId: owner.id },
      { ...entry, id: "paper-1", userId: owner.id },
      { ...entry, id: "foreign-paper", userId: other.id },
      { ...entry, id: "other-own", name: "Plain paper", userId: owner.id },
    ]);
    for (const [offset, id, nextOffset] of [[0, "paper-1", 1], [1, "paper-2", null]] as const) {
      expect((await callTool(token, "list_materials", { query: "%", limit: 1, offset })).body)
        .toMatchObject({ result: { structuredContent: { materials: [{ id }], nextOffset } } });
    }
    const missing = { result: { isError: true, content: [{ text: "Material not found." }] } };
    for (const id of ["foreign-paper", "absent"]) {
      expect((await callTool(token, "get_material", { id })).body).toMatchObject(missing);
      expect((await callTool(token, "edit_material", { ...entry, id, packagePriceCents: 99 })).body).toMatchObject(missing);
    }
    for (const invalid of [
      { usageUnit: "cups" }, { packagePriceCents: 2.5 }, { packageQuantity: 1e-20 },
      { productUrl: "ftp://example.test/item" }, { userId: other.id },
    ]) {
      expect((await callTool(token, "create_material", { ...entry, ...invalid })).body)
        .toMatchObject({ result: { isError: true } });
      expect((await callTool(token, "edit_material", { ...entry, id: "paper-1", ...invalid })).body)
        .toMatchObject({ result: { isError: true } });
    }
    expect(await db.select().from(material)).toHaveLength(4);
    for (const [id, userId] of [["foreign-paper", other.id], ["paper-1", owner.id]]) {
      expect(await db.select().from(material).where(eq(material.id, id))).toMatchObject([{ ...entry, userId }]);
    }
    await db.insert(recipe).values({ id: "cookies", userId: owner.id, title: "Cookies" });
    expect((await callTool(token, "create_order", {
      name: "Cookies", requestId: crypto.randomUUID(), items: [{ recipeId: "cookies", batches: 1 }],
      materials: [{ materialId: "foreign-paper", quantity: 1 }],
    })).body).toMatchObject({ result: { isError: true } });
    expect(await db.select().from(order)).toEqual([]);
    const { access_token: readToken } = await connect(owner, "orders:read offline_access");
    expect((await callTool(readToken, "get_material", { id: "paper-1" })).body)
      .toMatchObject({ result: { structuredContent: { id: "paper-1" } } });
    expect(challengedScopes((await callTool(readToken, "edit_material", { ...entry, id: "paper-1" })).body))
      .toContain("orders:write");
  });

  it("paginates status-filtered summaries without contact details and isolates orders by owner", async () => {
    const { db, connect, signUp, callTool, owner } = await setup();
    const other = await signUp("other@example.test");
    const { access_token: token } = await connect(owner);
    await db.insert(recipe).values({ id: "other-recipe", userId: other.id, title: "Other recipe" });
    const createdAt = new Date("2026-12-01T12:00:00.000Z");
    await db.insert(order).values([
      { id: "ready-1", userId: owner.id, status: "READY", customerContact: "sam@example.test", createdAt },
      { id: "ready-2", userId: owner.id, status: "READY", deliveryAddress: "10 Test St", createdAt },
      { id: "draft", userId: owner.id },
      { id: "another-account", userId: other.id, status: "READY", name: "Private order" },
    ]);
    const filters = { status: "READY", limit: 1 };
    const first = await callTool(token, "list_orders", filters);
    const cursor = { createdAt: createdAt.getTime(), orderId: "ready-2" };
    expect(first.body).toMatchObject({ result: { structuredContent: { nextCursor: cursor, orders: [{ orderId: "ready-2" }] } } });
    expect((await callTool(token, "update_order_status", { orderId: "ready-2", status: "COMPLETED" })).body)
      .toMatchObject({ result: { structuredContent: { status: "COMPLETED" } } });
    const second = await callTool(token, "list_orders", { ...filters, cursor });
    expect(second.body).toMatchObject({ result: { structuredContent: { nextCursor: null, orders: [{ orderId: "ready-1" }] } } });
    expect(JSON.stringify([first.body, second.body])).not.toMatch(/customerContact|deliveryAddress|Private order/);
    for (const [tool, input] of [
      ["get_order", { orderId: "another-account" }],
      ["update_order_status", { orderId: "another-account", status: "DRAFT" }],
      ["create_order", { requestId: crypto.randomUUID(), name: "Rejected", items: [{ recipeId: "other-recipe", batches: 1 }] }],
    ] as const) {
      expect((await callTool(token, tool, input)).body).toMatchObject({ result: { isError: true } });
    }
    expect(await db.select().from(order)).toHaveLength(4);
    expect(await db.query.order.findFirst({ where: eq(order.id, "another-account") })).toMatchObject({ status: "READY" });
  });

  it("does not add customer permissions to existing OAuth tokens, refreshes, or keys", async () => {
    const { auth, db, connect, callTool, refresh, owner, mcp, authorization, approve, exchange } = await setup();
    const base = "orders:read orders:write offline_access";
    const legacy = await connect(owner, base);
    const key = await createMcpApiKey(db, owner.id, "Existing client");
    for (const scope of ["customers:read", "customers:write"]) {
      expect((await refresh(legacy.refresh_token, { scope: `${base} ${scope}` })).status).toBe(400);
    }
    const denied = await callTool(legacy.access_token, "search_customers", { query: "Sam" });
    const requested = challengedScopes(denied.body);
    expect(requested.split(" ").sort()).toEqual(["customers:read", "offline_access", "orders:read", "orders:write"]);
    const request = await authorization({ scope: requested });
    request.url.searchParams.delete("prompt");
    const exchangeResponse = await exchange(await approve(owner, request));
    expect(exchangeResponse.status).toBe(200);
    const approved = await exchangeResponse.json() as Tokens;
    const refreshed = await refresh(legacy.refresh_token);
    expect(refreshed.status).toBe(200);
    const rotated = await refreshed.json() as Tokens;
    expect(rotated.scope.split(" ").sort()).toEqual(base.split(" ").sort());
    for (const token of [legacy.access_token, rotated.access_token, key.token]) {
      expect(challengedScopes((await callTool(token, "search_customers", { query: "Sam" })).body)).toContain("customers:read");
      expect(challengedScopes((await callTool(token, "create_customer", { name: "Sam" })).body)).toContain("customers:write");
      expect((await callTool(token, "list_orders", {})).body).toMatchObject({ result: { structuredContent: { orders: [] } } });
    }
    expect((await callTool(approved.access_token, "search_customers", { query: "Sam" })).body)
      .toMatchObject({ result: { structuredContent: { customers: [], hasMore: false } } });
    expect(challengedScopes((await callTool(approved.access_token, "edit_customer", { id: "unknown", name: "Sam" })).body))
      .toContain("customers:write");
    const invalidToken = await mcp(null, "tools/list");
    expect(invalidToken.response.headers.get("www-authenticate")).not.toContain("customers:");
    await expect(auth.api.verifyMcpAccessToken({ body: { token: rotated.access_token } })).resolves.toMatchObject({
      scopes: base.split(" "), grantedScopes: expect.arrayContaining(["customers:read"]),
    });
  });

  it("authorizes and exchanges both customer scopes after upgrading a persisted resource", async () => {
    const { auth, sqlite, origin, authorization, approve, exchange, owner } = await setup();
    const resource = getOAuthUrls(origin).resource;
    const priorScopes = OAUTH_SCOPES.filter((scope) => !scope.startsWith("customers:"));
    expect(sqlite.prepare("UPDATE oauthResource SET allowedScopes = ? WHERE identifier = ?")
      .run(JSON.stringify(priorScopes), resource).changes).toBe(1);

    const scope = "customers:read customers:write";
    const before = await authorization({ scope });
    const blocked = await auth.handler(new Request(before.url, { headers: { cookie: owner.cookie } }));
    expect(new URL(blocked.headers.get("location")!, origin).searchParams.get("error")).toBe("invalid_scope");

    // Only apply the new resource UPDATE; the test database already has the Customer schema.
    const migration = readFileSync(new URL("../db/migrations/0020_customer_profiles.sql", import.meta.url), "utf8");
    const resourceUpdate = migration.split("--> statement-breakpoint").find((sql) => sql.includes("UPDATE `oauthResource`"));
    expect(resourceUpdate).toBeDefined();
    sqlite.exec(resourceUpdate!);

    const response = await exchange(await approve(owner, await authorization({ scope })));
    expect(response.status).toBe(200);
    const token = await response.json() as Tokens;
    expect(token.scope).toBe(scope);
    await expect(auth.api.verifyMcpAccessToken({ body: { token: token.access_token } })).resolves.toMatchObject({
      scopes: scope.split(" "), grantedScopes: scope.split(" "),
    });
  });

  it("creates, edits, and searches only the caller's profiles with strict inputs", async () => {
    const { callTool, connect, owner, signUp } = await setup();
    const other = await signUp("other-customer-owner@example.test");
    const { access_token: writer } = await connect(owner, "customers:write");
    const { access_token: otherToken } = await connect(other, "customers:read customers:write");
    const input = { name: " Sam Public ", phone: " (202) 555-0101 ", email: " sam@example.test " };
    const created = await callTool(writer, "create_customer", input);
    expect(created.body).toMatchObject({ result: { structuredContent: {
      id: expect.any(String), name: "Sam Public", phone: "(202) 555-0101", email: "sam@example.test",
    } } });
    const { id } = (created.body as { result: { structuredContent: { id: string } } }).result.structuredContent;
    expect(challengedScopes((await callTool(writer, "search_customers", { query: "Sam" })).body)).toContain("customers:read");
    const writeOnlyEdit = await callTool(writer, "edit_customer", { id, name: "Sam Updated" });
    expect(writeOnlyEdit.body).toMatchObject({ result: { structuredContent: { id } } });
    expect(JSON.stringify(writeOnlyEdit.body)).not.toMatch(/555-0101|sam@example\.test/);
    expect((await callTool(otherToken, "search_customers", { query: "Sam" })).body)
      .toMatchObject({ result: { structuredContent: { customers: [], hasMore: false } } });
    const notFound = await callTool(otherToken, "edit_customer", { id: "missing", name: "Changed" });
    expect((await callTool(otherToken, "edit_customer", { id, name: "Changed" })).body).toEqual(notFound.body);
    expect(notFound.body).toMatchObject({ result: { isError: true, content: [{ text: "Customer not found." }] } });

    const { access_token: token } = await connect(owner, "customers:read customers:write");
    for (const [tool, args] of [
      ["search_customers", { query: " " }], ["search_customers", { query: "Sam", limit: 0 }],
      ["create_customer", { name: "Sam", userId: other.id }],
      ["edit_customer", { id }], ["edit_customer", { id, email: "not-an-email" }],
    ] as const) {
      expect((await callTool(token, tool, args)).body).toMatchObject({
        result: { isError: true, content: [{ text: expect.stringContaining("Input validation error") }] },
      });
    }
    expect((await callTool(token, "search_customers", { query: "2025550101" })).body)
      .toMatchObject({ result: { structuredContent: { customers: [{ id, name: "Sam Updated" }], hasMore: false } } });
    expect((await callTool(token, "edit_customer", { id, phone: "  ", email: null })).body)
      .toMatchObject({ result: { structuredContent: { id } } });
    expect((await callTool(token, "search_customers", { query: "Sam Updated" })).body)
      .toMatchObject({ result: { structuredContent: { customers: [{ id, name: "Sam Updated", phone: null, email: null }], hasMore: false } } });
    await callTool(token, "create_customer", { name: "Sam Alt" });
    expect((await callTool(token, "search_customers", { query: "Sam", limit: 1 })).body)
      .toMatchObject({ result: { structuredContent: { customers: [{ name: "Sam Alt" }], hasMore: true } } });
  });

  it("requires both scopes to attach a profile and reads order snapshots without profile permissions", async () => {
    const { db, connect, callTool, owner, signUp } = await setup();
    const other = await signUp("other-order-customer@example.test");
    const { access_token: ordersOnly } = await connect(owner, "orders:read orders:write");
    const { access_token: customersOnly } = await connect(owner, "customers:read customers:write");
    const { access_token: attachToken } = await connect(owner, "customers:read customers:write orders:read orders:write");
    const { access_token: otherToken } = await connect(other, "customers:write");
    const createProfile = async (token: string, name: string) => {
      const { body } = await callTool(token, "create_customer", { name, phone: "202-555-0101", email: "original@example.test" });
      expect(body).toMatchObject({ result: { structuredContent: { id: expect.any(String) } } });
      return (body as { result: { structuredContent: { id: string } } }).result.structuredContent.id;
    };
    const customerId = await createProfile(attachToken, "Original name");
    const foreignId = await createProfile(otherToken, "Private name");
    await db.insert(recipe).values({ id: "profile-order-cookies", userId: owner.id, title: "Cookies" });
    const input = { name: "Cookies", items: [{ recipeId: "profile-order-cookies", batches: 1 }] };
    const createOrder = async (token: string, fields: Record<string, unknown>) => {
      const { body } = await callTool(token, "create_order", { ...input, ...fields, requestId: crypto.randomUUID() });
      return body;
    };
    expect(challengedScopes(await createOrder(ordersOnly, { customerId })).split(" ").sort())
      .toEqual(["customers:read", "customers:write", "orders:read", "orders:write"]);
    expect(challengedScopes(await createOrder(customersOnly, { customerId }))).toContain("orders:write");
    expect(challengedScopes(await createOrder(otherToken, { customerId: foreignId })).split(" ").sort())
      .toEqual(["customers:read", "customers:write", "orders:write"]);
    const missing = await createOrder(attachToken, { customerId: "missing" });
    expect(await createOrder(attachToken, { customerId: foreignId })).toEqual(missing);
    expect(missing).toMatchObject({ result: { isError: true } });
    expect(await createOrder(attachToken, { customerId, customerContact: "conflict" })).toMatchObject({ result: { isError: true } });
    const linked = await createOrder(attachToken, { customerId });
    expect(linked).toMatchObject({ result: { structuredContent: { orderId: expect.any(String) } } });
    const { orderId } = (linked as { result: { structuredContent: { orderId: string } } }).result.structuredContent;
    const edit = (token: string, fields: Record<string, unknown>) => callTool(token, "edit_order", { orderId, ...fields });
    const read = () => callTool(ordersOnly, "get_order", { orderId });
    expect(challengedScopes((await edit(ordersOnly, { customerId })).body)).toContain("customers:read");
    expect(challengedScopes((await edit(customersOnly, { customerId })).body)).toContain("orders:write");
    expect((await edit(attachToken, { customerId: foreignId })).body).toEqual((await edit(attachToken, { customerId: "missing" })).body);
    expect((await callTool(attachToken, "edit_customer", { id: customerId, name: "Live name", phone: null, email: "live@example.test" })).body)
      .toMatchObject({ result: { structuredContent: { id: customerId } } });
    expect((await edit(ordersOnly, { notes: "New order notes" })).body).toMatchObject({ result: { structuredContent: { orderId } } });
    expect((await read()).body).toMatchObject({ result: { structuredContent: {
      customerId, customerName: "Original name", customerPhone: "202-555-0101", customerEmail: "original@example.test",
    } } });
    expect((await edit(ordersOnly, { customerId: null })).body).toMatchObject({ result: { structuredContent: { orderId } } });
    expect((await read()).body).toMatchObject({ result: { structuredContent: {
      customerId: null, customerName: null, customerContact: null, customerPhone: null, customerEmail: null,
    } } });
    expect((await edit(attachToken, { customerId })).body).toMatchObject({ result: { structuredContent: { orderId } } });
    expect((await read()).body).toMatchObject({ result: { structuredContent: {
      customerId, customerName: "Live name", customerPhone: null, customerEmail: "live@example.test",
    } } });
    expect((await edit(ordersOnly, { customerContact: "Legacy free text" })).body).toMatchObject({ result: { structuredContent: { orderId } } });
    expect((await read()).body).toMatchObject({ result: { structuredContent: {
      customerId: null, customerContact: "Legacy free text", customerEmail: null,
    } } });
  });

  it("requires a new OAuth consent for order access", async () => {
    const { connect, callTool, refresh, owner } = await setup();
    const legacyScopes = "recipes:read recipes:write meal-plans:write offline_access";
    const legacy = await connect(owner, legacyScopes);
    expect((await refresh(legacy.refresh_token, { scope: `${legacyScopes} orders:read` })).status).toBe(400);
    const { body } = await callTool(legacy.access_token, "list_orders", {});
    const requestedScopes = challengedScopes(body);
    expect(requestedScopes.split(" ").sort()).toEqual("recipes:read recipes:write offline_access orders:read".split(" ").sort());
    const current = await connect(owner, requestedScopes);
    expect((await callTool(current.access_token, "list_orders", {})).body)
      .toMatchObject({ result: { structuredContent: { orders: [] } } });
    for (const token of [legacy.access_token, current.access_token]) {
      expect((await callTool(token, "search_recipes", { query: "Cookies" })).body)
        .toMatchObject({ result: { structuredContent: { recipes: [] } } });
    }
    expect((await callTool(current.access_token, "update_order_status", { orderId: "example", status: "READY" })).body)
      .toMatchObject({ result: { isError: true, _meta: { "mcp/www_authenticate": [expect.stringContaining("orders:write")] } } });
  });

  it("hides meal planning from legacy OAuth connections and MCP keys without touching saved meals", async () => {
    const { db, auth, origin, connect, callTool, refresh, owner, mcp } = await setup();
    const legacy = await connect(owner, "recipes:read orders:read meal-plans:write offline_access");
    const key = await createMcpApiKey(db, owner.id, "Existing client");
    await db.insert(plannedMeal).values({
      id: "saved-meal", userId: owner.id, date: new Date("2026-09-06T00:00:00Z"),
      mealSlot: "DINNER", customLabel: "Keep this meal",
    });
    const before = await db.select().from(plannedMeal);
    for (const token of [legacy.access_token, key.token]) {
      const listed = await mcp(token, "tools/list");
      expect(listed.body).toMatchObject({ result: { tools: expect.any(Array) } });
      expect(JSON.stringify(listed.body)).not.toContain("create_weekly_meal_plan");
      const hidden = await callTool(token, "create_weekly_meal_plan", { weekStart: "2026-09-06", meals: [] });
      expect(hidden.body).toMatchObject({ error: { code: -32602, message: "Tool create_weekly_meal_plan not found" } });
    }
    expect(await db.select().from(plannedMeal)).toEqual(before);
    const metadata = await auth.handler(new Request(`${origin}/api/auth/.well-known/oauth-authorization-server`));
    expect(await metadata.json()).toMatchObject({ scopes_supported: OAUTH_SCOPES });
    const refreshed = await refresh(legacy.refresh_token);
    expect(refreshed.status).toBe(200);
    const { access_token: token } = await refreshed.json() as { access_token: string };
    expect((await callTool(token, "list_orders", {})).body)
      .toMatchObject({ result: { structuredContent: { orders: [] } } });
  });

  it("lets an existing API key create, complete, list, and read orders only for its owner", async () => {
    const { db, signUp, callTool, owner } = await setup();
    const key = await createMcpApiKey(db, owner.id, "Existing client");
    const other = await signUp("other-orders@example.test");
    await db.insert(recipe).values({ id: "owner-cookies", userId: owner.id, title: "Cookies" });
    await db.insert(order).values({ id: "other-order", userId: other.id, name: "Other account order" });

    const created = await callTool(key.token, "create_order", {
      requestId: crypto.randomUUID(),
      name: "Cookie order",
      items: [{ recipeId: "owner-cookies", batches: 1 }],
    });
    expect(created.body).toMatchObject({ result: { structuredContent: { orderId: expect.any(String) } } });
    const { orderId } = (created.body as { result: { structuredContent: { orderId: string } } }).result.structuredContent;
    expect((await callTool(key.token, "update_order_status", { orderId, status: "COMPLETED" })).body)
      .toMatchObject({ result: { structuredContent: { orderId, status: "COMPLETED" } } });
    expect((await callTool(key.token, "get_order", { orderId })).body)
      .toMatchObject({ result: { structuredContent: { orderId, status: "COMPLETED", name: "Cookie order" } } });
    expect((await callTool(key.token, "list_orders", {})).body)
      .toMatchObject({ result: { structuredContent: { orders: [{ orderId }], nextCursor: null } } });
    expect((await callTool(key.token, "get_order", { orderId: "other-order" })).body)
      .toMatchObject({ result: { isError: true } });
    expect((await callTool(key.token, "update_order_status", { orderId: "other-order", status: "COMPLETED" })).body)
      .toMatchObject({ result: { isError: true } });
    expect(await db.query.order.findFirst({ where: eq(order.id, "other-order") })).toMatchObject({ status: "DRAFT" });
  });

  it("keeps order access when adding recipe write permission through a tool challenge", async () => {
    const { connect, callTool, owner } = await setup();
    const existing = await connect(owner, "recipes:read orders:read offline_access");
    const input = {
      title: "Berry tart",
      ingredients: [{ quantity: 1, unit: "CUP", displayText: "berries" }],
      instructions: ["Fill the tart."],
    };
    const denied = await callTool(existing.access_token, "create_recipe", input);
    const requested = challengedScopes(denied.body);
    expect(requested.split(" ").sort()).toEqual(["offline_access", "orders:read", "recipes:read", "recipes:write"]);

    const upgraded = await connect(owner, requested);
    expect((await callTool(upgraded.access_token, "create_recipe", input)).body)
      .toMatchObject({ result: { structuredContent: { title: "Berry tart" } } });
    for (const token of [existing.access_token, upgraded.access_token]) {
      expect((await callTool(token, "list_orders", {})).body)
        .toMatchObject({ result: { structuredContent: { orders: [] } } });
    }
  });

  it("isolates recipe search, reads, and edits between linked accounts", async () => {
    const { db, signUp, connect, mcp, owner } = await setup();
    const other = await signUp("other@example.com");
    const ownerTokens = await connect(owner);
    const otherTokens = await connect(other);
    const saved = await createMcpRecipe(db, other.id, { title: "Other account secret recipe", ingredients: [{ quantity: 1, unit: "CUP", displayText: "Private ingredient" }], instructions: ["Private instruction."] });
    const search = await mcp(ownerTokens.access_token, "tools/call", { name: "search_recipes", arguments: { query: "secret" } });
    expect(search.body).toMatchObject({ result: { structuredContent: { count: 0, recipes: [] } } });
    for (const [name, input] of [
      ["get_recipe", { recipeId: saved.recipeId }],
      ["edit_recipe", { recipeId: saved.recipeId, title: "Stolen recipe" }],
    ] as const) {
      const { body } = await mcp(ownerTokens.access_token, "tools/call", { name, arguments: input });
      expect(body).toMatchObject({ result: { isError: true } });
      expect(JSON.stringify(body)).not.toContain("Other account secret recipe");
    }
    expect(await db.query.recipe.findFirst({ where: eq(recipe.id, saved.recipeId) })).toMatchObject({ userId: other.id, title: "Other account secret recipe" });
    const owned = await mcp(otherTokens.access_token, "tools/call", { name: "get_recipe", arguments: { recipeId: saved.recipeId } });
    expect(owned.body).toMatchObject({ result: { structuredContent: { id: saved.recipeId, title: "Other account secret recipe" } } });
    const forgedOwner = await mcp(ownerTokens.access_token, "tools/call", { name: "get_recipe", arguments: { recipeId: saved.recipeId, userId: other.id } });
    expect(forgedOwner.body).toMatchObject({ result: { isError: true } });
  });

  it("disconnects access, refresh, and pending codes without affecting another account or reviving old credentials", async () => {
    const { db, signUp, connect, authorization, approve, exchange, refresh, mcp, owner } = await setup();
    const other = await signUp("other@example.com");
    const tokens = await connect(owner);
    const otherTokens = await connect(other);
    const pending = await approve(owner, await authorization());
    expect(await getChatgptConnection(db, owner.id)).toMatchObject({ scopes: OAUTH_SCOPES });
    await disconnectChatgpt(db, owner.id);
    expect(await getChatgptConnection(db, owner.id)).toBeNull();
    expect((await mcp(tokens.access_token, "tools/list")).response.status).toBe(401);
    expect((await refresh(tokens.refresh_token)).status).toBe(400);
    expect((await exchange(pending)).status).toBe(400);
    expect((await mcp(otherTokens.access_token, "tools/list")).response.status).toBe(200);
    const reconnected = await connect(owner);
    expect((await mcp(reconnected.access_token, "tools/list")).response.status).toBe(200);
    expect((await mcp(tokens.access_token, "tools/list")).response.status).toBe(401);
    expect((await refresh(tokens.refresh_token)).status).toBe(400);
    expect((await exchange(pending)).status).toBe(400);
  });

  it.each(["OAuth", "MCP key"])("scopes tag creation, replacement, readback, and search to the authenticated %s account", async (credentialType) => {
    const { db, signUp, connect, mcp, owner } = await setup();
    const other = await signUp("other@example.com");
    const tokenFor = async (account: Account) => credentialType === "OAuth"
      ? (await connect(account)).access_token
      : (await createMcpApiKey(db, account.id, "Tags client")).token;
    const ownerToken = await tokenFor(owner);
    const otherToken = await tokenFor(other);
    await db.insert(tag).values([
      { id: "owner-shared", userId: owner.id, name: "Shared" },
      { id: "other-shared", userId: other.id, name: "Shared" },
      { id: "other-private", userId: other.id, name: "Private tag" },
    ]);
    const created = await mcp(ownerToken, "tools/call", {
      name: "create_recipe",
      arguments: { title: "Tagged soup", ingredients: [{ quantity: 1, unit: "CUP", displayText: "stock" }], instructions: ["Simmer."], tags: [" Shared ", "Dinner", "Shared"] },
    });
    expect(created.body).toMatchObject({ result: { structuredContent: { title: "Tagged soup" } } });
    const saved = await db.query.recipe.findFirst({ where: eq(recipe.userId, owner.id) });
    expect(saved).toBeDefined();
    const recipeId = saved!.id;
    const read = await mcp(ownerToken, "tools/call", { name: "get_recipe", arguments: { recipeId } });
    expect(read.body).toMatchObject({ result: { structuredContent: { tags: ["Dinner", "Shared"] } } });
    expect(await db.query.recipeTag.findMany({ where: eq(recipeTag.tagId, "owner-shared") })).toHaveLength(1);
    expect(await db.query.recipeTag.findMany({ where: eq(recipeTag.tagId, "other-shared") })).toHaveLength(0);
    const beforeTags = await db.query.tag.findMany();
    const beforeAssociations = await db.query.recipeTag.findMany();
    const beforeIndex = await db.query.recipeSearchIndex.findMany();
    vi.spyOn(console, "error").mockImplementation(() => {});

    for (const [name, args] of [
      ["get_recipe", { recipeId }],
      ["edit_recipe", { recipeId, tags: ["Unauthorized tag"] }],
      ["edit_recipe", { recipeId, tags: [] }],
    ] as const) {
      const rejected = await mcp(otherToken, "tools/call", { name, arguments: args });
      expect(rejected.body).toMatchObject({ result: { isError: true } });
      expect(JSON.stringify(rejected.body)).not.toContain("Dinner");
    }
    expect(await db.query.tag.findMany()).toEqual(beforeTags);
    expect(await db.query.recipeTag.findMany()).toEqual(beforeAssociations);
    expect(await db.query.recipeSearchIndex.findMany()).toEqual(beforeIndex);
    expect((await mcp(otherToken, "tools/call", { name: "search_recipes", arguments: { query: "soup", tag: "Shared" } })).body)
      .toMatchObject({ result: { structuredContent: { count: 0, recipes: [] } } });

    const edited = await mcp(ownerToken, "tools/call", { name: "edit_recipe", arguments: { recipeId, tags: ["Quick", " Quick "] } });
    expect(edited.body).toMatchObject({ result: { structuredContent: { tags: ["Quick"] } } });
    expect((await mcp(ownerToken, "tools/call", { name: "search_recipes", arguments: { query: "soup", tag: "Quick" } })).body)
      .toMatchObject({ result: { structuredContent: { count: 1, recipes: [{ id: recipeId }] } } });
    expect((await mcp(ownerToken, "tools/call", { name: "edit_recipe", arguments: { recipeId, tags: [] } })).body)
      .toMatchObject({ result: { structuredContent: { tags: [] } } });
    expect((await mcp(ownerToken, "tools/call", { name: "get_recipe", arguments: { recipeId } })).body)
      .toMatchObject({ result: { structuredContent: { tags: [] } } });
  });

  it("prevents read-only OAuth credentials from creating or clearing recipe tags", async () => {
    const { db, connect, mcp, owner } = await setup();
    const saved = await createMcpRecipe(db, owner.id, {
      title: "Keep tags",
      ingredients: [{ quantity: 1, unit: "CUP", displayText: "stock" }],
      instructions: ["Simmer."],
      tags: ["Original"],
    });
    const beforeTags = await db.query.tag.findMany();
    const beforeAssociations = await db.query.recipeTag.findMany();
    const beforeRecipes = await db.query.recipe.findMany();
    const tokens = await connect(owner, "recipes:read offline_access");
    for (const [name, input] of [
      ["edit_recipe", { recipeId: saved.recipeId, tags: [] }],
      ["edit_recipe", { recipeId: saved.recipeId, tags: ["Denied"] }],
      ["create_recipe", { title: "Denied", ingredients: [{ quantity: 1, unit: "CUP", displayText: "stock" }], instructions: ["Simmer."], tags: ["Denied"] }],
    ] as const) {
      const result = await mcp(tokens.access_token, "tools/call", { name, arguments: input });
      expect(challengedScopes(result.body).split(" ")).toContain("recipes:write");
    }
    expect(await db.query.tag.findMany()).toEqual(beforeTags);
    expect(await db.query.recipeTag.findMany()).toEqual(beforeAssociations);
    expect(await db.query.recipe.findMany()).toEqual(beforeRecipes);
    expect(await db.select().from(recipeSearchIndex)).toEqual([]);
    expect((await mcp(tokens.access_token, "tools/call", { name: "get_recipe", arguments: { recipeId: saved.recipeId } })).body)
      .toMatchObject({ result: { structuredContent: { tags: ["Original"] } } });
  });

  it("rejects stale-version credentials that finish persisting after disconnect", async () => {
    const { db, connect, authorization, approve, exchange, refresh, mcp, owner } = await setup();
    const tokens = await connect(owner);
    const pending = await approve(owner, await authorization());
    const accessRows = await db.query.oauthAccessToken.findMany();
    const refreshRows = await db.query.oauthRefreshToken.findMany();
    const consentRows = await db.query.oauthConsent.findMany();
    const codeRows = (await db.query.verification.findMany()).filter((row) => JSON.parse(row.value).type === "authorization_code");
    await disconnectChatgpt(db, owner.id);
    // Model a provider request that loaded the old grant before the disconnect batch.
    await db.insert(oauthRefreshToken).values(refreshRows);
    await db.insert(oauthAccessToken).values(accessRows);
    await db.insert(oauthConsent).values(consentRows);
    await db.insert(verification).values(codeRows);
    expect((await mcp(tokens.access_token, "tools/list")).response.status).toBe(401);
    expect((await refresh(tokens.refresh_token)).status).toBe(400);
    expect((await exchange(pending)).status).toBe(400);
    const current = await connect(owner);
    expect((await mcp(current.access_token, "tools/list")).response.status).toBe(200);
    expect((await mcp(tokens.access_token, "tools/list")).response.status).toBe(401);
    expect((await refresh(tokens.refresh_token)).status).toBe(400);
    expect((await mcp(current.access_token, "tools/list")).response.status).toBe(200);
  });

  it("keeps legacy MCP keys working independently of OAuth disconnect", async () => {
    const { db, connect, mcp, owner } = await setup();
    await connect(owner);
    const key = await createMcpApiKey(db, owner.id, "Existing client");
    await disconnectChatgpt(db, owner.id);
    const created = await mcp(key.token, "tools/call", { name: "create_recipe", arguments: { title: "Legacy client recipe", ingredients: [{ quantity: 1, unit: "CUP", displayText: "beans" }], instructions: ["Cook the beans."] } });
    expect(created.response.status).toBe(200);
    expect(created.body).toMatchObject({ result: { structuredContent: { title: "Legacy client recipe" } } });
    expect(await db.query.recipe.findFirst({ where: eq(recipe.userId, owner.id) })).toMatchObject({ title: "Legacy client recipe" });
    await revokeMcpApiKey(db, owner.id, key.id);
    expect((await mcp(key.token, "tools/list")).response.status).toBe(401);
  });

  it("uses the account ID for rate limits across access-token refresh", async () => {
    const { env, connect, refresh, mcp, owner } = await setup();
    const limit = vi.fn(async () => ({ success: true }));
    env.AI_RATE_LIMIT = { limit };
    const initial = await connect(owner, "recipes:read offline_access");
    await mcp(initial.access_token, "tools/call", { name: "search_recipes", arguments: { query: "tomatoes" } });
    const response = await refresh(initial.refresh_token);
    expect(response.status).toBe(200);
    const current = await response.json() as Tokens;
    await mcp(current.access_token, "tools/call", { name: "search_recipes", arguments: { query: "tomatoes" } });
    expect(limit.mock.calls).toEqual([[{ key: `mcp:${owner.id}` }], [{ key: `mcp:${owner.id}` }]]);
  });

  it("challenges invalid/missing bearer credentials and never authenticates MCP with browser cookies", async () => {
    const { mcp, owner } = await setup();
    for (const token of [null, "not-a-token", "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJvd25lciJ9.invalid", "pp_mcp_invalid"]) {
      const { response } = await mcp(token, "tools/list", {}, { cookie: owner.cookie });
      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toContain('resource_metadata="http://localhost:4321/.well-known/oauth-protected-resource/mcp"');
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
  });
});
