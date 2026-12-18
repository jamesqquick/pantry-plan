# Local data in Git worktrees

The main checkout is the primary checkout shown first by `git worktree list`. The fixtures in `scripts/pantry-fixtures.ts` are the baseline for manual testing.

## When creating a worktree

- Copy `.dev.vars` from the main checkout into the new worktree. Verify Git ignores the destination file.
- Run `pnpm db:migrate:local` and `pnpm db:seed local` in the new worktree, then verify the local app can read the seeded data.
- Flagship uses per-checkout local state at `.wrangler/state` (configured in `astro.config.mjs`); do not copy it when creating worktrees. Seed rules needed for local feature testing into that worktree's store and verify the expected test-account context. Dashboard changes are remote and are not automatically available in forced-local mode.
- When a feature adds a useful test case, update `scripts/pantry-fixtures.ts` in the same PR. Keep existing fixture IDs stable.

## Before handing off a worktree

- Pick a free localhost port and set `AUTH_URL` to the matching origin in the worktree's `.dev.vars`. Run with local bindings, verify sign-in and the changed page, then leave the server running and share the direct URL.

## After merging a PR

- Confirm the PR merged. In the primary checkout, verify you're on `main` and run `git pull --ff-only origin main`. If local changes or diverging history block the pull, preserve the changes and report the blocker.
- Run `pnpm db:migrate:local` if migrations are pending and verify the app can read the database. If production needs a migration before automatic deploy, agree on the sequence before merging.
- Preserve useful worktree test data as described below. If `main` can't be updated, keep the worktree or save a targeted fixture export.
- Remove the clean worktree and delete the merged local branch. Verify both are gone, and report sync status, migrations run, and any blockers.

## Before removing a worktree after a PR closes

- Review the worktree's local data for one-off test cases worth preserving in the main checkout. Keep only the records needed to reproduce those cases.
- Review local Flagship rules for reusable test access. After merge, apply only the needed rules to the main checkout's `.wrangler/state`, preserving unrelated flags. Leave one-off overrides in the worktree; never replace or copy the entire state directory.
- Before importing, back up the main checkout's local database and confirm its code and schema support the changes. Apply migrations from the main checkout only after it contains them. If it is still on an older checkout, preserve a targeted fixture export and report what needs to be imported later.
- Merge selected rows or fields in a transaction using stable IDs and the correct local owner. Keep related rows together and preserve unrelated edits made in the main checkout. Never replace the main database with a worktree snapshot. Verify the affected records through a local query or the app before removing the worktree. If there is nothing useful to bring back, say so.

## Preview D1

- For PRs that change the schema or need new test data, record the Preview D1 follow-up in the PR description.
- Verify migrations and fixtures in the branch's isolated database. Follow the [Worker Previews guide](README.md#worker-previews).
