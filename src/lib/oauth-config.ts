export const CHATGPT_CLIENT_ID = "quick-pantry-chatgpt";
export const MCP_API_KEY_SCOPES = ["recipes:read", "recipes:write", "meal-plans:write"] as const;
export const MCP_SCOPES = [...MCP_API_KEY_SCOPES, "orders:read", "orders:write"] as const;
export const OAUTH_SCOPES = [...MCP_SCOPES, "offline_access"];
export const MCP_GRANT_CLAIM = "https://quickpantry.app/oauth/grant";
export const OAUTH_SCOPE_LABELS: Record<string, string> = {
  "recipes:read": "Search and read your saved recipes.",
  "recipes:write": "Create, edit, and import recipes into your account.",
  "meal-plans:write": "Replace or clear a full week of planned meals using your saved recipes.",
  "orders:read": "Read your customer orders, including contact and delivery details.",
  "orders:write": "Create draft customer orders and update order status.",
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
