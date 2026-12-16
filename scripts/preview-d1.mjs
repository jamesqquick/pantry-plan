import { execFileSync, spawnSync } from "node:child_process";
import { PreviewDatabaseError, previewDatabaseName, requireIsolatedDatabaseId } from "./preview-database.mjs";

const worker = "pantry-plan";
const workerTag = "60e26435a13b4e16aac8cca8eeaa0436";
const repository = "https://github.com/jamesqquick/pantry-plan.git";
const migrationDirectory = "src/db/migrations";
const [operation, cleanupBranch] = process.argv.slice(2);
const branch = operation === "deploy" ? process.env.WORKERS_CI_BRANCH : cleanupBranch;

function cf(args, env = process.env) {
  const output = execFileSync("pnpm", ["exec", "cf", ...args], {
    encoding: "utf8", env, stdio: ["ignore", "pipe", "inherit"],
  });
  return output.trim() ? JSON.parse(output) : undefined;
}

function branchHead() {
  const result = spawnSync("git", ["ls-remote", "--exit-code", "--heads", repository, `refs/heads/${branch}`], {
    encoding: "utf8", stdio: ["ignore", "pipe", "inherit"],
  });
  if (result.status === 0) return result.stdout.split("\t")[0];
  if (result.status === 2) return undefined;
  throw new PreviewDatabaseError("Could not read the branch head from GitHub.");
}

function requireCurrentBranch() {
  const head = branchHead();
  if (!head) throw new PreviewDatabaseError("The Preview branch no longer exists on GitHub.");
  const commit = process.env.WORKERS_CI_COMMIT_SHA;
  if (commit && head !== commit) throw new PreviewDatabaseError("A newer commit is already on the Preview branch.");
}

function findDatabase(name, env) {
  const databases = cf(["d1", "list", "--name", name], env).filter((database) => database.name === name);
  if (databases.length > 1) throw new PreviewDatabaseError(`Multiple D1 databases named ${name}.`);
  return databases[0];
}

function hasMigrationChanges() {
  const base = "refs/remotes/preview-base/main";
  const shallow = execFileSync("git", ["rev-parse", "--is-shallow-repository"], { encoding: "utf8" }).trim() === "true";
  execFileSync("git", [
    "fetch", "--no-tags", ...(shallow ? ["--unshallow"] : []),
    repository, `+refs/heads/main:${base}`, `refs/heads/${branch}`,
  ], { stdio: "inherit" });
  const diff = spawnSync("git", ["diff", "--quiet", `${base}...HEAD`, "--", migrationDirectory], {
    stdio: "inherit",
  });
  if (diff.status === 0) return false;
  if (diff.status === 1) return true;
  throw new PreviewDatabaseError("Could not compare the branch migrations with main.");
}

function findPreview() {
  const perPage = 50;
  for (let page = 1; ; page++) {
    const previews = cf(["builds", "previews", "list", "--worker", workerTag, "--per-page", `${perPage}`, "--page", `${page}`]);
    const preview = previews.find((entry) => entry.branch === branch);
    if (preview || previews.length < perPage) return preview;
  }
}

function deploy(name) {
  const { PREVIEW_D1_API_TOKEN: token, SEED_TEST_PASSWORD: seedPassword, ...buildEnv } = process.env;
  if (!token) throw new PreviewDatabaseError("Set PREVIEW_D1_API_TOKEN in the Workers Builds Preview environment.");
  const origin = execFileSync(process.execPath, ["scripts/preview-origin.mjs"], { encoding: "utf8" }).trim();
  requireCurrentBranch();

  const deployEnv = { ...buildEnv, PREVIEW_AUTH_URL: origin };
  delete deployEnv.PREVIEW_D1_REQUIRED;
  delete deployEnv.PREVIEW_D1_DATABASE_ID;

  const d1Env = { ...buildEnv, CLOUDFLARE_API_TOKEN: token };
  let database = findDatabase(name, d1Env);
  if (!database && process.env.PREVIEW_ISOLATE_D1 !== "true" && !hasMigrationChanges()) {
    requireCurrentBranch();
    console.log("Using shared Preview D1.");
    execFileSync("pnpm", ["run", "deploy:preview"], { env: deployEnv, stdio: "inherit" });
    return;
  }

  if (!seedPassword) throw new PreviewDatabaseError("Set SEED_TEST_PASSWORD in the Workers Builds Preview environment.");
  requireCurrentBranch();
  if (!database) {
    try {
      database = cf(["d1", "create", "--name", name], d1Env);
    } catch (error) {
      // Another build may have created the same database.
      database = findDatabase(name, d1Env);
      if (!database) throw error;
    }
  }
  if (database?.name !== name) throw new PreviewDatabaseError(`Expected the D1 database named ${name}.`);
  const id = requireIsolatedDatabaseId(database.uuid);
  requireCurrentBranch();
  console.log(`Applying migrations to ${name} (${id}).`);
  cf(["d1", "migrations", "apply", id, "--dir", migrationDirectory], d1Env);

  requireCurrentBranch();
  console.log(`Seeding fixtures in ${name} (${id}).`);
  execFileSync(process.execPath, ["scripts/seed-pantry.ts", "preview", branch], {
    env: {
      ...d1Env,
      PREVIEW_D1_DATABASE_ID: id,
      SEED_TEST_PASSWORD: seedPassword,
    },
    stdio: "inherit",
  });

  requireCurrentBranch();
  deployEnv.PREVIEW_D1_REQUIRED = "true";
  deployEnv.PREVIEW_D1_DATABASE_ID = id;
  execFileSync("pnpm", ["run", "deploy:preview"], { env: deployEnv, stdio: "inherit" });
}

function cleanup(name) {
  if (branchHead()) {
    console.log(`Keeping Preview resources because ${branch} exists on GitHub.`);
    return;
  }
  const database = findDatabase(name);
  if (!database) return;
  const id = requireIsolatedDatabaseId(database.uuid);
  let preview = findPreview();
  if (preview) {
    const builds = cf(["builds", "previews", "list-builds", "--worker", workerTag, preview.preview_id, "--per-page", "50"]);
    if (builds.some((build) => build.status !== "stopped")) {
      throw new PreviewDatabaseError("A Preview build is still active. Rerun cleanup after it stops.");
    }
    if (branchHead()) throw new PreviewDatabaseError("The branch was recreated during cleanup.");
    try {
      cf(["previews", "delete", "--worker", worker, preview.preview_id, "--force"]);
    } catch (error) {
      if (findPreview()) throw error;
    }
    preview = findPreview();
  }
  if (preview || branchHead()) throw new PreviewDatabaseError("The branch or its Preview still exists.");
  console.log(`Deleting ${name} (${id}).`);
  try {
    cf(["d1", "delete", id, "--force"]);
  } catch (error) {
    if (findDatabase(name)) throw error;
  }
  if (findDatabase(name)) throw new PreviewDatabaseError(`D1 database ${name} still exists.`);
}

try {
  if (!branch || branch === "main" || !["deploy", "cleanup"].includes(operation)) {
    throw new PreviewDatabaseError("Use deploy with WORKERS_CI_BRANCH or cleanup with a non-main branch.");
  }
  execFileSync("git", ["check-ref-format", `refs/heads/${branch}`], { stdio: "ignore" });
  const name = previewDatabaseName(branch);
  if (operation === "deploy") {
    deploy(name);
  } else {
    cleanup(name);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
