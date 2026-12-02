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

it("adds empty expense tables without changing existing accounts or costing data", () => {
  const migration = "0019_expenses.sql";
  const db = databaseBefore(migration);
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
    INSERT INTO "Order" (id, userId, totalCostCents) VALUES ('order', 'cook', 1175);
    INSERT INTO OrderItem (id, orderId, recipeId, batches) VALUES ('order-bread', 'order', 'bread', 2);
    INSERT INTO OrderMaterial (id, orderId, materialId, name, usageUnit, unitCostCents, quantity)
      VALUES ('order-box', 'order', 'box', 'Box', 'each', 250, 2);
  `);
  const queries = [
    "user", "Ingredient", "Material", "Recipe", "RecipeIngredient", "Order", "OrderItem", "OrderMaterial",
  ].map((table) => db.prepare(`SELECT * FROM "${table}" ORDER BY id`));
  const existingRows = queries.map((query) => query.all());

  applyMigration(db, migration);

  expect(queries.map((query) => query.all())).toEqual(existingRows);
  expect(db.prepare("SELECT * FROM Expense").all()).toEqual([]);
  expect(db.prepare("SELECT * FROM ExpenseItem").all()).toEqual([]);
  expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
});

it("adds seeded categories without reclassifying existing expense items", () => {
  const migration = "0020_expense_categories.sql";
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
  const migration = "0021_expense_service.sql";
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
