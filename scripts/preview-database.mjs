import { createHash } from "node:crypto";

export const productionDatabaseId = "c34f212d-1ce2-478a-9366-bb6f764d9f23";
export const sharedPreviewDatabaseId = "6617e043-58cb-4687-8544-7ca607e0fc45";

export class PreviewDatabaseError extends Error {
  name = "PreviewDatabaseError";
}

export function previewDatabaseName(branch) {
  const prefix = branch.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 28);
  const hash = createHash("sha256").update(branch).digest("hex").slice(0, 16);
  return `pantry-plan-prv-${prefix || "branch"}-${hash}`;
}

export function requireIsolatedDatabaseId(id) {
  if (typeof id !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) {
    throw new PreviewDatabaseError("An isolated Preview D1 database UUID is required.");
  }
  const normalized = id.toLowerCase();
  if (normalized === productionDatabaseId || normalized === sharedPreviewDatabaseId) {
    throw new PreviewDatabaseError("Production and shared Preview D1 databases cannot be used for branch isolation.");
  }
  return normalized;
}
