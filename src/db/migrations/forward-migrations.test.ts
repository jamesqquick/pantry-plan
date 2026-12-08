import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, expect, it } from "vitest";

const migrationsDir = path.resolve(__dirname);
let sqlite: DatabaseSync | undefined;

afterEach(() => {
  sqlite?.close();
  sqlite = undefined;
});

function applyMigration(db: DatabaseSync, file: string) {
  const migration = readFileSync(path.join(migrationsDir, file), "utf8");
  for (const statement of migration.split("--> statement-breakpoint")) {
    if (statement.trim()) db.exec(statement);
  }
}

function databaseBefore(migration: string) {
  const db = sqlite = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");

  const files = readdirSync(migrationsDir)
    .filter((file) => file.endsWith(".sql"))
    .sort();
  for (const file of files) {
    if (file === migration) break;
    applyMigration(db, file);
  }
  return db;
}

it("drops create tracking from databases that already have the legacy table", () => {
  const migration = "0014_drop_mutation_operations.sql";
  const db = databaseBefore(migration);

  db.exec(`
    INSERT INTO user (id, name, email, createdAt, updatedAt)
      VALUES ('cook', 'Cook', 'cook@example.test', 1, 1);
    INSERT INTO MutationOperation (userId, operationId, kind, requestHash)
      VALUES ('cook', 'old-operation', 'recipes.create', 'old-hash');
  `);

  applyMigration(db, migration);

  expect(db.prepare(`
    SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'MutationOperation'
  `).get()).toBeUndefined();
});

it("keeps existing and new recipes private and reserves assigned slugs after unpublishing", () => {
  const migration = "0017_recipe_visibility.sql";
  const db = databaseBefore(migration);
  db.exec(`
    INSERT INTO user (id, name, email, createdAt, updatedAt) VALUES
      ('cook', 'Cook', 'cook@example.test', 1, 1),
      ('other', 'Other', 'other@example.test', 1, 1);
    INSERT INTO Recipe (id, userId, title) VALUES ('existing', 'cook', 'Soup');
  `);

  applyMigration(db, migration);
  db.exec("INSERT INTO Recipe (id, userId, title) VALUES ('new', 'other', 'Salad')");

  const state = db.prepare("SELECT id, title, isPublic, publicSlug, publishedAt FROM Recipe ORDER BY id");
  expect(state.all()).toEqual([
    { id: "existing", title: "Soup", isPublic: 0, publicSlug: null, publishedAt: null },
    { id: "new", title: "Salad", isPublic: 0, publicSlug: null, publishedAt: null },
  ]);

  const publishedAt = 1795600000123;
  db.prepare("UPDATE Recipe SET isPublic = 1, publicSlug = 'soup-slug', publishedAt = ? WHERE id = 'existing'")
    .run(publishedAt);
  db.exec("UPDATE Recipe SET isPublic = 0 WHERE id = 'existing'");

  expect(state.all()[0]).toEqual({
    id: "existing", title: "Soup", isPublic: 0, publicSlug: "soup-slug", publishedAt,
  });
  expect(() => db.exec("UPDATE Recipe SET publicSlug = 'soup-slug' WHERE id = 'new'"))
    .toThrow(/UNIQUE constraint failed: Recipe.publicSlug/);
});

it("lets the running Worker choose ChatGPT scopes without changing existing consent or orders", () => {
  const migration = "0019_mcp_order_requests.sql";
  const db = databaseBefore(migration);
  const priorScopes = '["recipes:read","recipes:write","meal-plans:write","offline_access"]';
  db.exec(`
    INSERT INTO user (id, name, email) VALUES ('cook', 'Cook', 'cook@example.test');
    INSERT INTO "Order" (id, userId, status) VALUES ('existing', 'cook', 'CONFIRMED');
    INSERT INTO oauthClient (id, clientId, redirectUris, scopes) VALUES
      ('client', 'quick-pantry-chatgpt', '[]', '${priorScopes}'),
      ('other', 'other-client', '[]', '${priorScopes}');
    INSERT INTO oauthResource (id, identifier, name, allowedScopes) VALUES
      ('pantry', 'https://quickpantry.test/mcp', 'Quick Pantry MCP', '${priorScopes}'),
      ('other', 'https://other.test/mcp', 'Other MCP', '${priorScopes}');
    INSERT INTO oauthClientResource (id, clientId, resourceId)
      VALUES ('link', 'quick-pantry-chatgpt', 'https://quickpantry.test/mcp');
    INSERT INTO oauthConsent (id, clientId, userId, scopes)
      VALUES ('grant', 'quick-pantry-chatgpt', 'cook', '${priorScopes}');
  `);

  applyMigration(db, migration);

  const expectedScopes = [...JSON.parse(priorScopes), "orders:read", "orders:write"].sort();
  const client = db.prepare("SELECT scopes FROM oauthClient WHERE id = ?");
  const resource = db.prepare("SELECT allowedScopes FROM oauthResource WHERE id = ?");
  expect(client.get("client")).toEqual({ scopes: null });
  expect(JSON.parse(resource.get("pantry")!.allowedScopes as string).sort()).toEqual(expectedScopes);
  expect(client.get("other")).toEqual({ scopes: priorScopes });
  expect(resource.get("other")).toEqual({ allowedScopes: priorScopes });
  expect(db.prepare("SELECT scopes FROM oauthConsent WHERE id = 'grant'").get())
    .toEqual({ scopes: priorScopes });
  expect(db.prepare('SELECT status FROM "Order" WHERE id = ?').get("existing"))
    .toEqual({ status: "CONFIRMED" });
  expect(db.prepare("SELECT count(*) AS count FROM McpOrderRequest").get()).toEqual({ count: 0 });
});

it("adds customer scopes to persisted Quick Pantry MCP resources without broadening grants", () => {
  const migration = "0020_customer_profiles.sql";
  const db = databaseBefore(migration);
  const priorScopes = '["orders:read","orders:write","offline_access"]';
  const partialScopes = '["orders:read","orders:write","offline_access","customers:read"]';
  db.exec(`
    INSERT INTO user (id, name, email) VALUES ('cook', 'Cook', 'cook@example.test');
    INSERT INTO oauthClient (id, clientId, redirectUris, scopes) VALUES
      ('chatgpt', 'quick-pantry-chatgpt', '[]', NULL),
      ('registered', 'registered-client', '[]', '${priorScopes}');
    INSERT INTO oauthResource (id, identifier, name, allowedScopes) VALUES
      ('common', 'https://quickpantry.test/mcp', 'Renamed MCP', '${priorScopes}'),
      ('registered', 'https://preview.quickpantry.test/mcp', 'Quick Pantry MCP', '${partialScopes}'),
      ('unrestricted', 'https://unrestricted.quickpantry.test/mcp', 'Quick Pantry MCP', NULL),
      ('other-name', 'https://other.test/mcp', 'Other MCP', '${priorScopes}'),
      ('other-path', 'https://quickpantry.test/api', 'Quick Pantry MCP', '${priorScopes}');
    INSERT INTO oauthClientResource (id, clientId, resourceId) VALUES
      ('common-link', 'quick-pantry-chatgpt', 'https://quickpantry.test/mcp'),
      ('registered-link', 'registered-client', 'https://preview.quickpantry.test/mcp'),
      ('unrestricted-link', 'quick-pantry-chatgpt', 'https://unrestricted.quickpantry.test/mcp'),
      ('other-path-link', 'quick-pantry-chatgpt', 'https://quickpantry.test/api');
    INSERT INTO oauthConsent (id, clientId, userId, scopes)
      VALUES ('grant', 'quick-pantry-chatgpt', 'cook', '${priorScopes}');
    INSERT INTO oauthRefreshToken (id, token, clientId, userId, expiresAt, scopes)
      VALUES ('refresh', 'fixture-refresh', 'quick-pantry-chatgpt', 'cook', 10000, '${priorScopes}');
    INSERT INTO oauthAccessToken (id, token, clientId, userId, refreshId, expiresAt, scopes)
      VALUES ('access', 'fixture-access', 'quick-pantry-chatgpt', 'cook', 'refresh', 10000, '${priorScopes}');
  `);

  applyMigration(db, migration);

  const resource = db.prepare("SELECT allowedScopes FROM oauthResource WHERE id = ?");
  const expected = ["customers:read", "customers:write", "offline_access", "orders:read", "orders:write"];
  expect(JSON.parse(resource.get("common")!.allowedScopes as string).sort()).toEqual(expected);
  expect(resource.get("registered")).toEqual({ allowedScopes: partialScopes });
  expect(resource.get("unrestricted")).toEqual({ allowedScopes: null });
  for (const id of ["other-name", "other-path"]) {
    expect(resource.get(id)).toEqual({ allowedScopes: priorScopes });
  }
  expect(db.prepare("SELECT id, scopes FROM oauthClient ORDER BY id").all()).toEqual([
    { id: "chatgpt", scopes: null }, { id: "registered", scopes: priorScopes },
  ]);
  for (const table of ["oauthConsent", "oauthAccessToken", "oauthRefreshToken"]) {
    expect(db.prepare(`SELECT scopes FROM ${table}`).all()).toEqual([{ scopes: priorScopes }]);
  }
});
