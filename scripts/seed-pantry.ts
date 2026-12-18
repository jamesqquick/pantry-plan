import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { unstable_readConfig } from "wrangler";
import { hashPassword } from "../src/lib/password.ts";
import { fixtureUsers, localExpenseReceiptFixtures, pantryFixtures } from "./pantry-fixtures.ts";
import { PreviewDatabaseError, previewDatabaseName, requireIsolatedDatabaseId } from "./preview-database.mjs";

class PantrySeedError extends Error {
  name = "PantrySeedError";
}

type QueryResult = { success: boolean; results: Record<string, string>[] };

function sqlValue(value: string | number | null) {
  if (value === null) return "NULL";
  if (typeof value === "number") return String(value);
  return `'${value.replaceAll("'", "''")}'`;
}

async function seed() {
  const [target, branch, ...extra] = process.argv.slice(2);
  if (extra.length || !((target === "local" && !branch) || (target === "preview" && branch && branch !== "main"))) {
    throw new PantrySeedError("Use `pnpm db:seed local` or `pnpm db:seed preview <branch>`.");
  }
  const localPassword = target === "local" && existsSync(".dev.vars")
    ? parseEnv(readFileSync(".dev.vars", "utf8")).SEED_TEST_PASSWORD
    : undefined;
  const password = process.env.SEED_TEST_PASSWORD ?? localPassword;
  if (!password || password.length < 8 || password.length > 128) {
    const location = target === "local" ? ".dev.vars" : "the Preview seed environment";
    throw new PantrySeedError(`Set SEED_TEST_PASSWORD in ${location} to a test-only password of 8–128 characters.`);
  }

  let label = "local D1";
  let runBatch = async (statements: string[]): Promise<QueryResult[]> => {
    const directory = mkdtempSync(join(tmpdir(), "pantry-seed-"));
    try {
      const file = join(directory, "fixtures.sql");
      writeFileSync(file, statements.join(";\n"), { mode: 0o600 });
      const env = { ...process.env };
      delete env.SEED_TEST_PASSWORD;
      return JSON.parse(execFileSync("wrangler", [
        "d1", "execute", "DB", "--local", "--json", "--file", file,
      ], { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] }));
    } catch (error) {
      const failure = error as NodeJS.ErrnoException & { status?: number; signal?: string };
      const reason = failure.code ?? failure.signal ?? failure.status ?? "invalid response";
      throw new PantrySeedError(`Local D1 query failed (${reason}). Check migrations and fixture conflicts before retrying.`);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  };

  if (target === "preview" && branch) {
    try {
      execFileSync("git", ["check-ref-format", `refs/heads/${branch}`], { stdio: "ignore" });
    } catch {
      throw new PantrySeedError("Specify the exact Git branch name of the isolated Preview.");
    }
    const token = process.env.CLOUDFLARE_API_TOKEN;
    const accountId = unstable_readConfig({ config: "wrangler.jsonc" }).account_id;
    if (!token || !accountId) {
      throw new PantrySeedError("Set CLOUDFLARE_API_TOKEN with D1 Edit access for the Preview account.");
    }
    const api = `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database`;
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
    async function request<T>(url: string, init?: RequestInit): Promise<T> {
      const response = await fetch(url, { ...init, headers });
      const payload = await response.json() as { success: boolean; result: T };
      if (!response.ok || !payload.success) {
        throw new PantrySeedError(`Preview D1 request failed (HTTP ${response.status}). Check token access, migrations and fixture conflicts.`);
      }
      return payload.result;
    }
    const name = previewDatabaseName(branch);
    const databases = await request<{ uuid: string; name: string }[]>(`${api}?name=${encodeURIComponent(name)}`);
    const matches = databases.filter(database => database.name === name);
    if (matches.length !== 1) {
      throw new PantrySeedError(`Expected one isolated D1 database named ${name}. Run the branch's Preview build first.`);
    }
    const id = requireIsolatedDatabaseId(matches[0]!.uuid);
    const expectedId = process.env.PREVIEW_D1_DATABASE_ID;
    if (expectedId !== undefined && id !== requireIsolatedDatabaseId(expectedId)) {
      throw new PantrySeedError(`The isolated database for ${branch} changed during the build.`);
    }
    label = `${name} (${id})`;
    runBatch = statements => request<QueryResult[]>(`${api}/${id}/query`, {
      method: "POST", body: JSON.stringify({ batch: statements.map(sql => ({ sql })) }),
    });
  }

  const ids = fixtureUsers.map(user => sqlValue(user.id)).join(", ");
  const emails = fixtureUsers.map(user => sqlValue(user.email)).join(", ");
  const [existing] = await runBatch([`SELECT id, email FROM user WHERE id IN (${ids}) OR lower(email) IN (${emails})`]);
  if (!existing?.success) throw new PantrySeedError(`Could not verify fixture accounts in ${label}.`);
  for (const { id, email } of existing.results) {
    const isFixtureUser = fixtureUsers.some(user => user.id === id);
    const emailBelongsToFixture = fixtureUsers.some(user => user.email.toLowerCase() === email.toLowerCase());
    if (!isFixtureUser && emailBelongsToFixture) {
      throw new PantrySeedError("A fixture user ID or email already belongs to another account. No data was seeded.");
    }
  }

  const hashes = await Promise.all(fixtureUsers.map(() => hashPassword(password)));
  const tables = pantryFixtures(hashes);
  if (target === "local") {
    const receipts = localExpenseReceiptFixtures.map(({ filePath, ...receipt }) => ({
      ...receipt,
      size: readFileSync(filePath).byteLength,
    }));
    for (const { storageKey, contentType, filePath } of localExpenseReceiptFixtures) {
      try {
        execFileSync("wrangler", [
          "r2", "object", "put", `quickpantry-expense-receipts/${storageKey}`,
          "--local", "--persist-to", ".wrangler/state",
          "--file", filePath, "--content-type", contentType, "--force",
        ], { stdio: ["ignore", "pipe", "pipe"] });
      } catch (error) {
        const failure = error as NodeJS.ErrnoException & { status?: number; signal?: string };
        const reason = failure.code ?? failure.signal ?? failure.status ?? "invalid response";
        throw new PantrySeedError(`Local receipt fixture upload failed (${reason}).`);
      }
    }
    tables.set("ExpenseReceipt", receipts);
  }
  const statements = [];
  for (const [table, rows] of tables) {
    const columns = Object.keys(rows[0]!).map(key => `"${key}"`).join(", ");
    const conflictClause = table === "ExpenseReceipt"
      ? `ON CONFLICT("expenseId") DO UPDATE SET
        "storageKey" = excluded."storageKey",
        "contentType" = excluded."contentType",
        "size" = excluded."size"
        WHERE "ExpenseReceipt"."storageKey" = excluded."storageKey"`
      : table === "user"
        ? `ON CONFLICT("id") DO UPDATE SET
          "name" = excluded."name",
          "email" = excluded."email"`
        : table === "account"
          ? `ON CONFLICT("id") DO UPDATE SET
            "password" = excluded."password"
            WHERE "account"."userId" = excluded."userId"
              AND "account"."providerId" = excluded."providerId"`
          : `ON CONFLICT("id") DO NOTHING`;
    for (let start = 0; start < rows.length; start += 25) {
      const values = rows.slice(start, start + 25).map(row => `(${Object.values(row).map(sqlValue).join(", ")})`).join(",\n");
      statements.push(`INSERT INTO "${table}" (${columns}) VALUES ${values} ${conflictClause}`);
    }
  }
  const results = await runBatch(statements);
  if (results.length !== statements.length || results.some(result => !result.success)) {
    throw new PantrySeedError(`Fixture batch did not complete in ${label}.`);
  }
  console.log(`Pantry Plan fixtures available in ${label}: ${fixtureUsers.map(user => user.email).join(", ")}.`);
}

try {
  await seed();
} catch (error) {
  console.error(error instanceof PantrySeedError || error instanceof PreviewDatabaseError
    ? error.message
    : "Could not seed Pantry Plan fixtures.");
  process.exitCode = 1;
}
