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

it("applies the expense migrations without changing existing customers, orders, or costing data", () => {
  const db = databaseBefore("0021_expenses.sql");
  db.exec(`
    INSERT INTO user (id, name, email, createdAt, updatedAt) VALUES
      ('cook', 'Cook', 'cook@example.test', 1, 1);
    INSERT INTO Ingredient (id, userId, name, normalizedName, costBasisUnit, estimatedCentsPerBasisUnit)
      VALUES ('flour', 'cook', 'Flour', 'flour', 'G', 0.3995);
    INSERT INTO Material (id, userId, name, category, usageUnit, packageQuantity, packagePriceCents)
      VALUES ('box', 'cook', 'Box', 'packaging', 'each', 10, 2500);
    INSERT INTO Recipe (id, userId, title) VALUES ('bread', 'cook', 'Bread');
    INSERT INTO RecipeIngredient (id, recipeId, ingredientId, displayText, rawText, quantity, unit, sortOrder)
      VALUES ('recipe-flour', 'bread', 'flour', '500 g flour', '500 g flour', 500, 'G', 0);
    INSERT INTO Customer (id, userId, name, searchName) VALUES ('customer', 'cook', 'Baker', 'baker');
    INSERT INTO "Order" (id, userId, customerId, totalCostCents) VALUES ('order', 'cook', 'customer', 1175);
    INSERT INTO OrderItem (id, orderId, recipeId, batches) VALUES ('order-bread', 'order', 'bread', 2);
    INSERT INTO OrderMaterial (id, orderId, materialId, name, usageUnit, unitCostCents, quantity)
      VALUES ('order-box', 'order', 'box', 'Box', 'each', 250, 2);
  `);
  const queries = [
    "user", "Customer", "Ingredient", "Material", "Recipe", "RecipeIngredient", "Order", "OrderItem", "OrderMaterial",
  ].map((table) => db.prepare(`SELECT * FROM "${table}" ORDER BY id`));
  const existingRows = queries.map((query) => query.all());

  for (const migration of ["0021_expenses.sql", "0022_expense_categories.sql", "0023_expense_service.sql", "0024_expense_item_category_lookup.sql"]) {
    applyMigration(db, migration);
  }

  expect(queries.map((query) => query.all())).toEqual(existingRows);
  expect(db.prepare("SELECT * FROM Expense").all()).toEqual([]);
  expect(db.prepare("SELECT * FROM ExpenseItem").all()).toEqual([]);
  expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
});

it("adds seeded categories without reclassifying existing expense items", () => {
  const migration = "0022_expense_categories.sql";
  const db = databaseBefore(migration);
  db.exec(`
    INSERT INTO user (id, name, email, createdAt, updatedAt)
      VALUES ('cook', 'Cook', 'cook@example.test', 1, 1);
    INSERT INTO Expense (id, userId, transactionTotalMinor) VALUES ('purchase', 'cook', 2500);
    INSERT INTO ExpenseItem (id, expenseId, sortOrder, name, lineTotalMinor, isBusiness)
      VALUES ('line', 'purchase', 0, 'Flour', 2500, 1);
  `);
  const purchase = db.prepare("SELECT * FROM Expense").get();
  const line = db.prepare("SELECT * FROM ExpenseItem").get();

  applyMigration(db, migration);

  expect(db.prepare("SELECT * FROM Expense").get()).toEqual(purchase);
  expect(db.prepare("SELECT * FROM ExpenseItem").get()).toEqual({ ...line, categoryId: null });
  expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);

  const categories = db.prepare("SELECT * FROM ExpenseCategory ORDER BY id");
  const seeded = categories.all();
  expect(seeded).toHaveLength(10);
  const seed = readFileSync(path.join(migrationsDir, migration), "utf8")
    .split("--> statement-breakpoint")
    .find((statement) => statement.trimStart().startsWith("INSERT INTO `ExpenseCategory`"));
  expect(seed).toBeDefined();
  db.exec(seed!);
  expect(categories.all()).toEqual(seeded);
});

it("retains earlier expense records, categories, and assignment guards after the service migration", () => {
  const migration = "0023_expense_service.sql";
  const db = databaseBefore(migration);
  db.exec(`
    INSERT INTO user (id, name, email) VALUES ('cook', 'Cook', 'cook@example.test');
    INSERT INTO Expense (id, userId, status, transactionTotalMinor, businessTotalMinor)
      VALUES ('purchase', 'cook', 'confirmed', 2500, 2500);
    INSERT INTO ExpenseCategory (id, userId, name, normalizedName)
      VALUES ('flour', 'cook', 'Flour', 'flour');
    INSERT INTO ExpenseItem (id, expenseId, sortOrder, categoryId, lineTotalMinor)
      VALUES ('line', 'purchase', 0, 'flour', 2500);
    UPDATE ExpenseCategory SET archivedAt = 1 WHERE id = 'flour';
  `);
  const purchase = db.prepare("SELECT * FROM Expense").get();
  const line = db.prepare("SELECT * FROM ExpenseItem").get();
  const categories = db.prepare("SELECT * FROM ExpenseCategory ORDER BY id").all();

  applyMigration(db, migration);

  expect(db.prepare("SELECT * FROM Expense").get())
    .toEqual({ ...purchase, revision: "", sharedAdjustments: null, reportedTotals: null });
  expect(db.prepare("SELECT * FROM ExpenseItem").get())
    .toEqual({ ...line, adjustments: null, allocatedTotalMinor: null, reportedLineTotalMinor: 2500 });
  expect(db.prepare("SELECT * FROM ExpenseCategory ORDER BY id").all()).toEqual(categories);
  expect(() => db.exec(`
    INSERT INTO ExpenseItem (id, expenseId, sortOrder, categoryId) VALUES ('new', 'purchase', 1, 'flour')
  `)).toThrow(/Expense category is unavailable/);
  expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
});

it("converts legacy itemized purchases to one total and first-item category while retaining receipts", () => {
  const migration = "0030_expense_level_expenses.sql";
  const db = databaseBefore(migration);
  db.exec(`
    INSERT INTO user (id, name, email) VALUES ('cook', 'Cook', 'cook@example.test');
    INSERT INTO ExpenseCategory (id, userId, name, normalizedName) VALUES
      ('first-category', 'cook', 'First category', 'first category'),
      ('later-category', 'cook', 'Later category', 'later category');
    INSERT INTO Expense
      (id, userId, merchant, purchaseDate, notes, source, status, currency, transactionTotalMinor, businessTotalMinor)
    VALUES
      ('business-total', 'cook', 'Market', '2026-12-01', 'saved note', 'receipt', 'confirmed', 'USD', 2400, 1700),
      ('fallback-total', 'cook', 'Mill', '2026-12-02', NULL, 'manual', 'confirmed', 'USD', 750, NULL);
    INSERT INTO ExpenseItem (id, expenseId, sortOrder, name, categoryId, isBusiness, lineTotalMinor)
    VALUES
      ('first-line', 'business-total', 0, 'First item', 'first-category', 1, 1000),
      ('later-line', 'business-total', 1, 'Later item', 'later-category', 0, 1400),
      ('null-first-line', 'fallback-total', 0, 'First item', NULL, 0, 500),
      ('later-categorized-line', 'fallback-total', 1, 'Later item', 'later-category', 1, 250);
    INSERT INTO ExpenseReceipt (expenseId, storageKey, contentType, size)
      VALUES ('business-total', 'expense-receipts/kept.pdf', 'application/pdf', 512);
  `);

  applyMigration(db, migration);

  const purchases = db.prepare(`
    SELECT id, merchant, purchaseDate, notes, status, currency, totalMinor, categoryId
    FROM Expense ORDER BY id
  `).all();
  expect(purchases).toEqual([
    {
      id: "business-total", merchant: "Market", purchaseDate: "2026-12-01", notes: "saved note",
      status: "confirmed", currency: "USD", totalMinor: 1700, categoryId: "first-category",
    },
    {
      id: "fallback-total", merchant: "Mill", purchaseDate: "2026-12-02", notes: null,
      status: "confirmed", currency: "USD", totalMinor: 750, categoryId: null,
    },
  ]);
  expect(db.prepare("SELECT * FROM ExpenseReceipt").all()).toEqual([{
    expenseId: "business-total", storageKey: "expense-receipts/kept.pdf",
    contentType: "application/pdf", size: 512, createdAt: expect.any(Number),
  }]);
  expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ExpenseItem'").get())
    .toBeUndefined();
  const columns = db.prepare("PRAGMA table_info('Expense')").all().map((column) => column.name);
  expect(columns).toContain("totalMinor");
  expect(columns).toContain("categoryId");
  expect(columns).not.toContain("businessTotalMinor");
  expect(columns).not.toContain("transactionTotalMinor");
  expect(columns).not.toContain("source");
  expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  expect(() => db.exec(`
    INSERT INTO Expense (id, userId, categoryId) VALUES ('foreign-category', 'cook', 'missing')
  `)).toThrow(/Expense category is unavailable/);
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
