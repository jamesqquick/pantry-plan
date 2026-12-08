export const CHATGPT_CLIENT_ID = "quick-pantry-chatgpt";
// Unscoped OAuth requests and MCP keys keep the permissions they had before customer profiles.
export const MCP_BASE_SCOPES = ["recipes:read", "recipes:write", "orders:read", "orders:write"] as const;
export const MCP_SCOPES = [...MCP_BASE_SCOPES, "customers:read", "customers:write"] as const;
export const OAUTH_SCOPES = [...MCP_SCOPES, "offline_access"];
// Older connectors and refresh tokens can still include this inactive scope.
export const LEGACY_MEAL_PLAN_SCOPE = "meal-plans:write";
export const OAUTH_COMPATIBLE_SCOPES = [...OAUTH_SCOPES, LEGACY_MEAL_PLAN_SCOPE];
export const MCP_GRANT_CLAIM = "https://quickpantry.app/oauth/grant";
export const OAUTH_SCOPE_LABELS: Record<string, string> = {
  "recipes:read": "Search and read your saved recipes and ingredient catalog.",
  "recipes:write": "Create, edit, and import recipes; create, edit, and delete custom ingredients in your account.",
  "orders:read": "Read your materials catalog and customer orders, including contact and delivery details, grocery lists, and cost estimates.",
  "orders:write": "Create, edit, and delete customer orders, update order status, and create or edit catalog materials.",
  "customers:read": "Search your customer profiles, including names, phone numbers, and email addresses. With order write access, attach saved profiles to orders.",
  "customers:write": "Create and edit customer profiles, including names, phone numbers, and email addresses.",
  offline_access: "Stay connected using refresh tokens without signing in for each request.",
};

export function getOAuthUrls(baseURL: string) {
  const origin = new URL(baseURL).origin;
  return {
    origin,
    issuer: `${origin}/api/auth`,
    resource: `${origin}/mcp`,
    resourceMetadata: `${origin}/.well-known/oauth-protected-resource/mcp`,
  };
}
