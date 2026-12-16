# Quick Pantry

Quick Pantry keeps your recipes, customer orders, and grocery lists in one place.

[Open Quick Pantry](https://quickpantry.app)

## What You Can Do

### Import recipes

Add recipes from a URL, from a cookbook or recipe photo when photo import is
available, or by entering one manually. Review the imported draft before saving
it to your collection.

### Organize your recipes

Browse and search your saved recipes, filter them with tags, view ingredients
and instructions, and edit, duplicate, or delete recipes.

### Build a grocery list

Create an order from selected recipes and batch sizes. Quick Pantry combines the
ingredients into a grocery list, converts compatible units, and estimates the
cost for each batch.

### Manage your kitchen

Maintain your ingredient catalog and manage your account from Profile. Profile
settings include your name, password, connected Google account, and integrations.

### Reset your password

Use [Forgot password](https://quickpantry.app/forgot-password) to receive a
reset link by email. Transactional email is sent from `noreply@quickpantry.app`.

## Getting Started

1. [Create an account](https://quickpantry.app/register) or [sign in](https://quickpantry.app/login).
2. Add your first recipe from a URL, a photo if the option is available, or manual entry.
3. Review and save the recipe.
4. Create an order to generate your grocery list and cost estimate.

Your recipes, ingredients, and orders are private to your account unless you choose to publish a recipe.

## Install on iPhone

1. Open [Quick Pantry](https://quickpantry.app) in Safari.
2. Tap the **Share** button.
3. Select **Add to Home Screen**, then tap **Add**.

The first PWA release requires a network connection to load live recipes, meal
plans, orders, grocery lists, and edits. If the connection is unavailable,
Quick Pantry shows an offline message until you reconnect.

## AI-Powered Import

Recipe URLs are parsed for structured recipe data, while photo-based recipe
extraction uses Cloudflare Workers AI. Import features include clear error and
loading states, and expensive import requests are rate limited. The new recipe
form starts empty; entering a source URL and selecting **Import URL**, or
uploading a recipe photo when available, fills that same editable form. A
successful import replaces any existing form edits. Photo import may be
enabled selectively, so the photo upload is not available for every account.

## MCP Integration

Quick Pantry can connect to AI clients that support the Model Context Protocol
(MCP).

### ChatGPT

The [Quick Pantry plugin package](plugins/quick-pantry/README.md) connects ChatGPT
to your account with OAuth. Start the connection in ChatGPT, sign in to Quick
Pantry, review the requested permissions, and choose **Allow connection**. Tool
results appear in normal ChatGPT responses.

Open **Profile → ChatGPT connection** to disconnect. Disconnecting rejects new
tool requests and token refreshes; it does not remove information ChatGPT already
received. Publisher setup and public-directory submission instructions are in the
package README.

### MCP keys

For clients that accept a fixed bearer token:

1. Sign in and open **Profile**.
2. Create a named MCP key for the client you want to connect.
3. Copy the key immediately. Quick Pantry cannot show it again.
4. Configure the client with the MCP endpoint and bearer token.

The hosted MCP endpoint is:

```text
https://quickpantry.app/mcp
```

Each key authenticates access to your own Quick Pantry account. You can revoke
keys from Profile at any time. Treat MCP keys like passwords.

### Tools

These recipe tools accept OAuth or MCP keys:

- `create_recipe` creates a recipe in your account. Ingredients use structured
  objects with `quantity`, `unit`, `displayText`, and optional `rawText` and
  `sectionName` fields. Set `ingredientId` to link a catalog ingredient, or omit
  it or pass `null` to leave the line unmapped.
  Pass optional `tags` as tag names to reuse existing tags or create missing ones
  in your account. Names are trimmed and duplicates are ignored. To copy a
  display photo into Quick Pantry, pass a public HTTPS `photoSourceUrl` instead
  of `imageUrl` (JPEG, PNG, or WebP; maximum 4 MB).
- `import_recipe_from_url` fetches and saves a recipe from a URL.
- `search_recipes` searches your recipes. Pass an optional `tag` name to only
  search recipes with that tag. Natural-language search across ingredients,
  instructions, and notes is rolling out gradually; otherwise it matches titles.
- `search_ingredients` searches your custom ingredients and the shared catalog
  by name. Use a result's `id` as `ingredientId` on a recipe line.
- `get_ingredient` returns purchase and conversion details by catalog ID.
- `create_ingredient` creates a custom catalog entry and returns its ID.
  `edit_ingredient` updates a custom entry by ID. Supply only the fields you
  want to change. Purchase prices on writes are in dollars;
  `get_ingredient` returns `purchasePriceCents`.
- `delete_ingredient` deletes a custom entry after confirmation. Shared
  ingredients are read-only, and entries still linked to recipes cannot be deleted.
- `get_recipe` returns the complete recipe for a recipe ID, including ordered
  instructions, structured ingredients, and tag names. Each ingredient has a
  `lineId` and an `ingredientId`, which is `null` when unmapped.
- `edit_recipe` partially edits a recipe by ID. Omitted fields remain unchanged,
  `null` clears optional metadata, and supplied ingredients or instructions
  replace the complete ordered list. Replacement lists must contain at least one
  item. Supply `tags` as tag names to replace all tags, or `[]` to clear them.
  Omit `tags` to keep the current tags. The result includes the saved tag names.
  Pass `photoSourceUrl` to replace the display photo with a copied image.
  When replacing ingredients, reuse each existing line's `lineId`. Omit
  `ingredientId` to keep its link, pass `null` to clear it, or pass a catalog ID
  to change it. Omit `sectionName` to keep the section, or pass `null` to remove
  it. A line without `lineId` is new. If you remove a linked line, explicitly
  set `ingredientId` on each new line so links cannot be dropped by accident.

Customer order tools also accept MCP keys. If you use ChatGPT with OAuth,
reconnect to grant the order permissions.

- `list_orders` returns order summaries, optionally filtered by status. Pass
  `nextCursor` as `cursor` with the same filter to fetch the next page.
- `get_order` reads a saved order, including customer and delivery details,
  recipe batches, and packaging materials.
- `get_order_grocery_list` returns consolidated ingredients and any unresolved
  lines or conversion warnings. Ingredient and packaging estimates are separate
  from the customer total. An incomplete estimate reports only known costs.
- `create_order` saves a draft using saved recipe IDs and batch counts. It
  returns the order ID and link. Generate a UUID for `requestId` and reuse it
  with the same inputs if the request needs to be retried.
- `update_order_status` sets the status of a saved order by ID.
- `edit_order` updates only the fields you supply. Pass `null` to clear optional
  text, dates or times. Supplied recipe or material lists replace those lists.
- `delete_order` permanently removes a saved order and its lines. Confirm
  the specific order before deleting. Use `update_order_status` to cancel an order
  and keep it in your account.
- `list_materials` optionally filters your packaging and supplies by name. Use
  a result's `id` as `materialId` in `create_order`. `get_material` returns one
  catalog entry and its price per usage unit.
- `create_material` and `edit_material` take package prices in integer cents
  and package quantities in the selected usage unit. Edits replace catalog
  details; previous orders keep the material price saved with the order.

Example structured ingredient:

```json
{
  "quantity": 2,
  "unit": "COUNT",
  "displayText": "cans tomatoes",
  "rawText": "2 cans tomatoes"
}
```

MCP recipe tools do not currently link ingredients to pantry ingredient records.

## For Contributors

Quick Pantry is an Astro application deployed to Cloudflare Workers.

### Stack

- Astro 7 with server-rendered pages and React islands
- Cloudflare Workers with D1, KV sessions, Workers AI, feature flags, and Email Sending
- Drizzle ORM for database access
- Better Auth for email/password and Google account authentication
- Tailwind CSS v4
- Vitest and Zod

### Prerequisites

- Node.js `22.23.4+`, `24.22.0+`, or `26.12.0+` within those major versions
- pnpm `10.11.1`

### Local development

```bash
pnpm install
cp .dev.vars.example .dev.vars
pnpm db:migrate:local
pnpm dev
```

The development server runs on `http://localhost:4321` by default. Fill in the
local values in `.dev.vars` before using authenticated or AI-backed features.
For Google sign-in locally, configure `GOOGLE_CLIENT_ID` and
`GOOGLE_CLIENT_SECRET`.

To initialize local D1 with the test fixtures, run:

```bash
pnpm db:migrate:local
pnpm db:seed local
```

Add representative synthetic examples to `scripts/pantry-fixtures.ts` as
new test cases come up. Keep fixture IDs stable so reseeding preserves edits.

### Search on paginated lists

Use [Recipes](src/pages/recipes/index.astro) as the example. Read search,
filters, sort, and page from the URL. Apply the criteria in D1 before fetching a
bounded page, and server-render the results. Use a GET form and pagination
links so the list works without JavaScript. When criteria change, submit without
`page`; when paging, keep the current criteria in the links.

For text search, put [`ListSearchField`](src/components/ui/ListSearchField.tsx)
inside the GET form and include
[`DebouncedListSearch`](src/components/ui/DebouncedListSearch.astro) on the Astro
page. It submits after 300 ms of idle typing. Enter and the Search button
submit immediately and cancel any pending automatic submit. Both paths use
the same route, query parameters, and server-rendered results.
Keep focus and typed text on automatic updates, wait for text composition to
finish, and let Back and Forward restore the search and results from the URL.

Before deploying Recipes pagination, apply the D1 migrations and run
`pnpm db:backfill-recipe-search production` against the production database.
If merging triggers a production deploy, complete these steps before merging.
For local development or Worker Previews, use `local` or `preview` after applying
that database's migrations. The remote targets use `CLOUDFLARE_API_TOKEN` with
D1 write access to the selected database's account. The command can be rerun
and leaves recipe timestamps intact. Run it again after the previous Worker
stops serving writes. If you roll back and later redeploy, repeat the backfill:
older Workers invalidate keys when they rename recipes.

### Testing the recipe sharing flag

The `public-recipe-sharing` Flagship flag defaults to off. To enable it in a
local Worker only, use the `app_id` for `FLAGS` in `wrangler.jsonc`:

```bash
pnpm exec wrangler flagship flags create <app-id> public-recipe-sharing --local --default on
pnpm build
pnpm exec wrangler dev --local --port 4321
```

Use the local app origin in `AUTH_URL`. To test recipe sharing on a Worker
Preview, bind `FLAGS` to the same Flagship app under `previews.flagship`.
Apply the recipe visibility migration to the Preview database before enabling
`public-recipe-sharing` in that app.

Production email uses the `EMAIL` Cloudflare Email Sending binding and the
onboarded `quickpantry.app` domain. Local development keeps using the remote
Email Sending binding from `wrangler.jsonc`.

### Enabling the Expenses beta

In the Cloudflare Flagship app bound as `FLAGS`, create a boolean flag named
`expense-tracking`. Keep the default `false`. Add a targeting rule that returns
`true` when `email` is `in` the list of lowercase tester addresses. For Worker
Previews, `previews.flagship` uses the same app as the top-level `FLAGS`
binding, so flags and targeting rules are shared with production. Apply the
expense migrations to the shared Preview D1 and reconcile any earlier
migration history before applying the renumbered migration.

Signed-in accounts can access Expenses when the flag allows their account email,
including password accounts with unverified addresses. Check that an allowlisted
account can open Expenses and that a second account can't open it from navigation
or a direct link. Disabling the flag with its default set to `false` hides
Expenses and blocks its actions without deleting saved expenses.

#### Private receipts and CSV downloads

Receipt uploads use the dedicated `EXPENSE_RECEIPTS` R2 binding:
`quickpantry-expense-receipts` in production and
`quickpantry-expense-receipts-preview` for Worker Previews. Create both buckets
separately before deploying, and keep them private: do not enable `r2.dev` access
or attach a public custom domain. The hourly `0 * * * *` scheduled handler
retries queued object deletion and removes unattached objects older than 24 hours.
Deleting a receipt, expense, or account removes its D1 attachment first, so the
owner-only download route stops serving it while storage cleanup retries.

The Expenses page's CSV download uses the current filters and sort order and
exports one row per confirmed purchase. It includes saved business-marked lines
and their stored allocations, but excludes drafts and personal-marked lines.
Downloads over 10,000 purchases require narrower filters.

### Recipe display photos

Manual and imported recipe editors can upload a JPEG, PNG, or WebP display photo
up to 4 MB. The `RECIPE_PHOTOS` R2 binding uses `quickpantry-recipe-photos` in
production and `quickpantry-recipe-photos-preview` for Worker Previews. Create
both buckets in the account from `wrangler.jsonc` before deploying and apply
the committed D1 migration with the appropriate `db:migrate:*` command.
Keep both buckets private: do not enable `r2.dev` access or attach a public
custom domain. Uploaded photos use the owner-only `/recipe-photos/{recipeId}`
route. Shared recipes serve photos through `/r/{slug}/photo` with a fresh
visibility check. Keep `/r/*` and `/recipe-photos/*` out of any Cloudflare
cache rules that override the application's `Cache-Control: no-store` header.
Photo URLs from MCP require the owner's browser session when hosted by Quick Pantry.

### ChatGPT OAuth

Use the existing `AUTH_SECRET` and set `AUTH_URL` to the application's origin,
such as `http://localhost:4321` locally or `https://quickpantry.app` in production.
OAuth discovery derives the issuer and MCP resource from `AUTH_URL`.

Apply the committed D1 migrations before running the OAuth handlers. Migrations
`0004` and `0005` add the provider tables and per-user revocation versions:

```bash
pnpm db:migrate:local
pnpm test
pnpm exec astro check
pnpm build
```

At release time, confirm the production target in `wrangler.jsonc`, then run:

```bash
pnpm db:migrate:remote
pnpm db:backfill-recipe-search production
pnpm deploy
```

Run `pnpm db:backfill-recipe-search production` again once the previous Worker
stops serving writes. Then verify the OAuth setup:

1. Sign in as an administrator and open **Profile → ChatGPT publisher setup**.
2. Save the exact redirect URI shown in ChatGPT's MCP server settings. The
   pre-registered public client is `quick-pantry-chatgpt`; it uses PKCE `S256`
   and no client secret.
3. Configure `OPENAI_APPS_CHALLENGE` on the Worker with the portal's exact domain
   challenge text when preparing a public submission. The challenge endpoint
   returns `404` until you set this value.
4. Verify discovery, account linking, tool calls, refresh, and Profile disconnect
   against the deployed endpoint before submitting the plugin.

The token endpoint accepts server-to-server form POSTs. Application middleware
retains Astro's form-origin protection for other routes. Keep
`src/lib/request-origin.ts`, its tests, and the `security.checkOrigin` setting
together when upgrading Astro.

See the [plugin maintainer guide](plugins/quick-pantry/README.md) for scopes,
discovery URLs, release packaging, reviewer fixtures, and publication steps.

### Worker Previews

[Cloudflare Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/build-branches/)
creates or updates a native Worker Preview on pushes to non-production
branches. Cloudflare posts a link on the associated PR. If it links to a
specific deployment, sign-in and registration redirect to the stable branch URL.
If auto-delete is enabled for a Preview, deleting the Git branch also removes
its Preview.

Branches created before this setup need the Preview configuration and
`scripts/preview-origin.mjs` from `main` before their next Preview build.

Previews are public. Use only synthetic recipes, photos, and test accounts with
unique passwords. Previews share non-production KV and R2. The Preview deploy
command determines whether D1 is shared or isolated by branch. Sign in
with email and password. Google sign-in and password-reset email aren't
configured, and recipe search uses D1 title matching.

#### One-time setup

1. Confirm that the Preview D1, KV, and R2 resources in `cloudflare.config.ts` exist
   and contain test data only. Apply the base branch's migrations to the
   shared Preview D1 database with `pnpm db:migrate:preview`, then run
   `pnpm db:backfill-recipe-search preview`.
2. In `pantry-plan`'s **Previews Base** runtime settings, set a Preview-only
   `AUTH_SECRET`. Check that Previews Base has no production bindings or
   credentials. Existing Previews may need the secret set individually.
3. Once the repo changes are on GitHub, open **Settings → Build** for
   `pantry-plan`. If it still uses legacy branch previews, switch it to
   [Worker Previews](https://developers.cloudflare.com/workers/ci-cd/builds/build-branches/#existing-workers-connected-to-builds).
   Enable Preview Builds. Both deploy scripts run the Astro build and pass
   its output to `cf` with `--prebuilt`. Leave the separate build commands
   blank.

   | Setting | Command |
   | --- | --- |
   | Production deploy command | `pnpm run deploy` |
   | Preview command | `pnpm run deploy:preview` |

   The Preview script derives `PREVIEW_AUTH_URL` from `WORKERS_CI_BRANCH`
   before Astro builds. Set `PREVIEW_AUTH_URL` explicitly for manual deploys.

4. Open a test PR. Follow the Cloudflare comment to sign in and save a test
   recipe. Push another commit and verify that the same branch URL serves the
   update. Keep the normalized branch name short enough to fit with
   `-pantry-plan` in a 63-character DNS label.

#### Isolating D1 by branch

With `pnpm run deploy:preview:ci` as the Cloudflare Workers Builds **Preview
command**, branches use shared Preview D1 by default. The command creates a
database named `pantry-plan-prv-<branch-prefix>-<hash>` if the branch changes
`src/db/migrations/` since it diverged from `main`, or if its Preview build
settings set `PREVIEW_ISOLATE_D1=true`. Isolated Preview builds apply
migrations and seed missing fixtures before deploying. Each branch keeps its
database, test data, and Preview URL across pushes. Shared Preview builds
skip seeding.

To pilot the command:

1. Set a secret named `PREVIEW_D1_API_TOKEN` in the Workers Builds Preview
   environment. Use an account-scoped D1 Write token. The existing Workers
   Builds token still deploys the Worker. Only enable the command for branches
   trusted to use account-level credentials.
2. Set the Preview command on two existing pilot Previews to
   `pnpm run deploy:preview:ci`. Existing Previews have their own build
   settings, so set the secret on each pilot Preview too. Keep the Preview
   Base and production commands as they are during the pilot.
3. Start with two branches without migration changes. Verify both use shared
   D1. Set `PREVIEW_ISOLATE_D1=true` on one and add a migration on the other.
   Verify they get different D1 UUIDs and cannot see each other's test data.
   Push an update and check that the first Preview keeps its UUID, URL, and
   recipe. Check that a failed migration prevents deployment.
4. Set the GitHub Actions secret `PREVIEW_CLEANUP_API_TOKEN` before merging the
   cleanup workflow. Use a [user-owned Cloudflare API token](https://developers.cloudflare.com/workers/ci-cd/builds/api-reference/#create-an-api-token)
   scoped to this account, with D1 Edit, Workers Scripts Edit, and access to
   read Workers Builds Configuration. Once the workflow is on `main`, delete
   a pilot branch after its build stops and verify that only its Preview and
   D1 database disappear.

The **Clean up branch Preview D1** workflow runs when a branch is deleted and
uses code from the default branch. It checks that the branch is gone and
refuses to delete D1 while a remaining Preview has an active build. If
Cloudflare already removed the Preview, cleanup can remove the orphaned D1
database. Rerun a failed cleanup after its build finishes, or use **Run
workflow** on the default branch with the deleted branch name. Closing a PR
without deleting its branch keeps its Preview data.

After the pilot, set the new command and secret in Preview Base for new
trusted branches. Update existing Previews individually once their branches
have the script. Existing data in shared Preview D1 stays there.

#### Testing a PR with D1 migrations on the shared Preview route

The shared Preview command does not apply remote migrations. Test migrations
locally first. For a PR that changes the schema, use a dedicated test D1
database. Temporarily point the Preview `DB` in `cloudflare.config.ts` and
`PREVIEW_DB` in `wrangler.preview-migrations.jsonc` at that database, then run
`pnpm db:migrate:preview` and `pnpm db:backfill-recipe-search preview` before
deploying. Remove the temporary binding changes before merging and clean up
the dedicated database separately after review. After merge, apply migrations
from updated `main` to shared Preview D1 and run any required backfills.

#### Updating Preview test data

To seed an existing isolated Preview outside a build, run
`pnpm db:seed preview <branch>` with a D1 Edit token and the Preview seed
secret in your environment.

Record needed test data in the PR description. If the PR uses a dedicated
Preview database, add test records there first. After merge, add only the
synthetic records needed to verify the feature to shared Preview D1 under the
appropriate Preview test account, and preserve existing data used by other
branches.

For a manual Preview, pass its stable origin, for example:

```bash
PREVIEW_AUTH_URL=https://my-test-pantry-plan.jamesqquick.workers.dev pnpm deploy:preview --preview-name my-test
```

For manual deploys, configure a Preview-only `AUTH_SECRET` in the Previews Base
configuration first or supply a protected `--secrets-file` with that secret.

### Recipe search (Cloudflare AI Search)

MCP `search_recipes` uses a Cloudflare AI Search instance for hybrid semantic
and keyword search. Each recipe is uploaded as a Markdown document keyed
`users/{userId}/recipes/{recipeId}.md`, with `user_id` and `recipe_id`
metadata. Every query filters on `user_id`, and every result is re-checked
against D1 before it is returned.

- **Binding:** `AI_SEARCH` is an AI Search namespace binding. It always talks
  to the real service, even in local dev. `AI_SEARCH_INSTANCE` selects the
  instance: `quickpantry-recipes` in production. Set
  `AI_SEARCH_INSTANCE=quickpantry-recipes-dev` in `.dev.vars`; local dev
  refuses to use the production instance.
- **Indexing:** recipe writes mark rows in the `RecipeSearchIndex` table and
  upload changes in the background. A content hash skips unchanged recipes.
  Missed uploads are picked up on the user's next search. Failed uploads retry
  after a backoff (1, 4, 16, then 64 minutes, up to 5 attempts); editing the
  recipe or an admin reindex retries right away. Indexing runs whether or not
  the flag below is on.
- **Flag:** the Flagship flag `recipe-ai-search` turns on AI Search queries.
  MCP evaluates it with the key owner's `email` and `userId`.
  When it is off, or AI Search fails, search falls back to D1 title matching.
- **Backfill:** admins can call the `searchIndex.reindex` action, with
  `restart: true` first, repeating until `remaining` is `0`.
- **Cache:** keep the instance cache disabled. Requests also disable it, since
  a shared semantic cache could return another user's results.
