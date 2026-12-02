import { and, asc, eq, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { expenseCategory, type Db } from "@/db";

const categoryName = z.string().max(256)
  .transform((name) => name.normalize("NFC").replace(/\s+/gu, " ").trim())
  .pipe(z.string().max(80).regex(
    /[^\p{White_Space}\p{Default_Ignorable_Code_Point}\p{Cc}]/u,
    "Enter a visible category name.",
  ));
const categoryId = z.string().min(1).max(100);
const listOptions = z.object({ includeArchived: z.boolean().default(false) });

export class ExpenseCategoryError extends Error {
  constructor(readonly code: "name_taken" | "not_found") {
    super(code === "name_taken" ? "A category with this name already exists." : "Category not found.");
    this.name = "ExpenseCategoryError";
  }
}

export function listExpenseCategories(db: Db, userId: string, options: z.input<typeof listOptions> = {}) {
  const { includeArchived } = listOptions.parse(options);
  return db.select().from(expenseCategory).where(and(
    or(isNull(expenseCategory.userId), eq(expenseCategory.userId, userId)),
    includeArchived ? undefined : isNull(expenseCategory.archivedAt),
  )).orderBy(asc(expenseCategory.normalizedName), asc(expenseCategory.id));
}

async function availableName(db: Db, input: string) {
  const name = categoryName.parse(input);
  const normalizedName = name.normalize("NFKC").replace(/\s+/gu, " ").trim().toLowerCase();
  const [existingDefault] = await db.select({ id: expenseCategory.id }).from(expenseCategory)
    .where(and(isNull(expenseCategory.userId), eq(expenseCategory.normalizedName, normalizedName)))
    .limit(1);
  if (existingDefault) throw new ExpenseCategoryError("name_taken");
  return { name, normalizedName };
}

function ownedActiveCategory(userId: string, id: string) {
  return and(
    eq(expenseCategory.id, categoryId.parse(id)),
    eq(expenseCategory.userId, userId),
    isNull(expenseCategory.archivedAt),
  );
}

export async function createExpenseCategory(db: Db, userId: string, name: string) {
  const values = await availableName(db, name);
  const [created] = await db.insert(expenseCategory).values({ userId, ...values })
    .onConflictDoNothing({ target: [expenseCategory.userId, expenseCategory.normalizedName] })
    .returning();
  if (!created) throw new ExpenseCategoryError("name_taken");
  return created;
}

export async function renameExpenseCategory(db: Db, userId: string, id: string, name: string) {
  const owned = ownedActiveCategory(userId, id);
  const values = await availableName(db, name);
  try {
    const [renamed] = await db.update(expenseCategory).set(values).where(owned).returning();
    if (!renamed) throw new ExpenseCategoryError("not_found");
    return renamed;
  } catch (error) {
    // Drizzle wraps the underlying SQLite/D1 constraint failure as its cause.
    const cause: unknown = error instanceof Error ? error.cause : undefined;
    if (cause instanceof Error &&
        cause.message.includes("UNIQUE constraint failed: ExpenseCategory.userId, ExpenseCategory.normalizedName")) {
      throw new ExpenseCategoryError("name_taken");
    }
    throw error;
  }
}

export async function archiveExpenseCategory(db: Db, userId: string, id: string) {
  const [archived] = await db.update(expenseCategory).set({ archivedAt: new Date() })
    .where(ownedActiveCategory(userId, id)).returning();
  if (!archived) throw new ExpenseCategoryError("not_found");
  return archived;
}
