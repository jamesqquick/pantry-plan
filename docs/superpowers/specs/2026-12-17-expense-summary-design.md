# Expense-level tracking and spending summary

## Goal

Complete expense reporting with a simple purchase-level model. One expense records one purchase, its user-entered business total, and an optional receipt attachment. A receipt may show any number of products, but Quick Pantry does not ask users to enter or split those products.

## Product decisions

- An expense contains merchant, purchase date, one optional category, notes, currency, one `totalMinor`, and optionally one private receipt.
- The recorded total is the amount the user wants counted as business spending from that receipt.
- Receipts are optional. Attaching one does not run extraction or change the entered expense.
- Do not model receipt line items, business/personal allocations, or separate tax, discount, and fee amounts.
- Keep one optional category per expense. Search matches merchant and notes.
- A category filter selects expenses in that category; reporting and CSV include the full total of each matching expense.
- The Expenses page defaults to the current month using the browser's local calendar. The list, summary, and CSV share the same URL filters. Users can choose a custom range or explicit **All time**.

## Data and migration

- Move category ownership from expense items to the expense record. When migrating existing data, use the category from the first item by sort order, even if later items have different categories.
- Preserve the existing business amount as the new expense total (`businessTotalMinor`, falling back to `transactionTotalMinor` when the business amount is absent). Keep owner, merchant, date, currency, notes, status, and receipt data.
- Remove expense-item records and the itemization, business/personal, and tax/discount/fee breakdown fields from the application schema and write/read paths. Replace `transactionTotalMinor` with the simpler expense-level `totalMinor`. Keep receipt storage and cleanup.
- Preserve each expense record and its receipt during migration. Item descriptions and per-item breakdowns are intentionally discarded as part of this product simplification.

## Reporting and UI

- Add one owner-scoped reporting query that selects confirmed expenses using the existing list filters and canonical expense total. Drafts are excluded. Each expense counts once.
- Use the shared query for purchase-level CSV rows and aggregate total/count so equivalent filters reconcile. CSV no longer filters by line-level business flags.
- Keep current search, category, date, and sort filters; do not add merchant or source filter controls in this work.
- Export one row per confirmed expense with its date, merchant, category, notes, total, and currency; do not export item-level details.
- Show a compact total and purchase count on `/expenses`, below the page heading and above filters/results. Render empty and error states accessibly.
- Apply the local current-month default to the list, summary, and CSV. Preserve selected dates in the URL, and support an explicit all-time mode.

## Testing

- Verify migration preserves each purchase's business amount, category mapping, owner, and receipt reference.
- Cover confirmed versus draft expenses, old line flags, multi-item legacy records, category filtering, search over merchant/notes, date boundaries, sorting, all-time mode, browser-local month boundaries, empty results, owner isolation, and bounded exports.
- Verify CSV and summary totals/counts reconcile under equivalent filters, including legacy records with mixed business flags.
- Cover accessible summary rendering for populated, empty, and error states.
- Update `scripts/pantry-fixtures.ts` to seed the expense-level category and total fields, keeping existing fixture IDs stable.

## Out of scope

- Receipt OCR or line extraction.
- Ingredient/Material linking and price updates based on receipt items.
- Merchant/source filter controls, charts, comparisons, and MCP expense tools.
- Changes to the status of future roadmap issues; re-scope those separately.
