import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unstable_readConfig } from "wrangler";
import { recipeTitleKey } from "../src/lib/search/recipe-title-key.ts";

class BackfillError extends Error {}

const targets: Record<string, { binding: string; config: string }> = {
  local: { binding: "DB", config: "wrangler.jsonc" },
  production: { binding: "DB", config: "wrangler.jsonc" },
  preview: { binding: "PREVIEW_DB", config: "wrangler.preview-migrations.jsonc" },
};
const [target] = process.argv.slice(2);
if (process.argv.length !== 3 || !Object.hasOwn(targets, target)) {
  throw new BackfillError("Specify exactly one database target: local, preview, or production.");
}

type QueryResult<Row> = { success: boolean; results: Row[] };

function localQuery<Row>(sql: string): QueryResult<Row>[] {
  const directory = mkdtempSync(join(tmpdir(), "recipe-search-"));
  try {
    const file = join(directory, "query.sql");
    writeFileSync(file, sql, { mode: 0o600 });
    return JSON.parse(execFileSync("wrangler", [
      "d1", "execute", targets.local.binding, "--config", targets.local.config, "--local", "--json", "--file", file,
    ], {
      encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 16 * 1024 * 1024,
    }));
  } catch {
    throw new BackfillError("Local D1 query failed. Check local migrations and rerun.");
  } finally {
    rmSync(directory, { recursive: true });
  }
}

const { binding, config } = targets[target];
const remote = target === "local" ? undefined : unstable_readConfig({ config });
const token = process.env.CLOUDFLARE_API_TOKEN;
const database = remote?.d1_databases.find(
  (entry: { binding: string }) => entry.binding === binding,
);
const databaseId = database?.database_id;
if (remote && (!token || !remote.account_id || !databaseId)) {
  throw new BackfillError(`Set CLOUDFLARE_API_TOKEN with D1 write access and check the ${target} database configuration.`);
}

async function execute<Row>(sql: string) {
  let results: QueryResult<Row>[];
  if (remote) {
    const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${remote.account_id}/d1/database/${databaseId}/query`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ sql }),
    });
    if (!response.ok) throw new BackfillError(`D1 query failed for ${target} (HTTP ${response.status}).`);
    const payload = await response.json() as { success: boolean; result: QueryResult<Row>[] };
    results = payload.success ? payload.result : [];
  } else {
    results = localQuery<Row>(sql);
  }
  if (!results[0]?.success) throw new BackfillError(`D1 query did not succeed for ${target}.`);
  return results[0].results;
}

function sqlText(value: string) {
  return `CAST(X'${Buffer.from(value).toString("hex")}' AS TEXT)`;
}

let processed = 0;
for (;;) {
  const rows = await execute<{ id: string; titleHex: string }>(
    "SELECT id, hex(title) AS titleHex FROM Recipe WHERE titleSearchKey IS NULL ORDER BY userId, id LIMIT 100",
  );
  if (!rows.length) break;

  const values: string[] = [];
  let bytes = 0;
  for (const { id, titleHex } of rows) {
    const title = Buffer.from(titleHex, "hex").toString("utf8");
    const row = `(${sqlText(id)}, CAST(X'${titleHex}' AS TEXT), '${recipeTitleKey(title)}')`;
    // Keep the ASCII SQL payload below D1's 100 KB statement limit.
    if (bytes + row.length > 80_000) {
      if (!values.length) throw new BackfillError("A recipe title is too large for the backfill statement.");
      break;
    }
    values.push(row);
    bytes += row.length + 2;
  }
  const updated = await execute<{ id: string }>(`
    WITH pending(id, title, key) AS (VALUES ${values.join(", ")})
    UPDATE Recipe SET titleSearchKey = pending.key
    FROM pending
    WHERE Recipe.id = pending.id
      AND Recipe.title = pending.title
      AND Recipe.titleSearchKey IS NULL
    RETURNING id
  `);
  processed += updated.length;
  console.log(`Updated ${processed} recipe search keys on ${target}.`);
}
console.log(`No missing recipe search keys on ${target}.`);
