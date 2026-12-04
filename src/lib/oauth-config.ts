export const CHATGPT_CLIENT_ID = "quick-pantry-chatgpt";
export const MCP_SCOPES = ["recipes:read", "recipes:write", "meal-plans:write", "orders:read", "orders:write"] as const;
export const OAUTH_SCOPES = [...MCP_SCOPES, "offline_access"];
export const MCP_GRANT_CLAIM = "https://quickpantry.app/oauth/grant";
export const OAUTH_SCOPE_LABELS: Record<string, string> = {
  "recipes:read": "Search and read your saved recipes and ingredient catalog.",
  "recipes:write": "Create, edit, and import recipes; create, edit, and delete custom ingredients in your account.",
  "meal-plans:write": "Replace or clear a full week of planned meals using your saved recipes.",
  "orders:read": "Read your materials catalog and customer orders, including contact and delivery details, grocery lists, and cost estimates.",
  "orders:write": "Create, edit, and delete customer orders, update order status, and create or edit catalog materials.",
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
