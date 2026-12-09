import { z } from "zod";
import { formatDollars } from "@/lib/money";

const minorAmount = z.number().int().nonnegative();
const unknownAmount = minorAmount.nullish();
const draftAdjustments = z.object({
  taxMinor: unknownAmount,
  discountMinor: unknownAmount,
  feesMinor: unknownAmount,
});
const adjustments = z.object({
  taxMinor: minorAmount,
  discountMinor: minorAmount,
  feesMinor: minorAmount,
});
const reportedTotals = draftAdjustments.extend({
  subtotalMinor: unknownAmount,
  transactionTotalMinor: unknownAmount,
});
export type ExpenseAdjustmentInput = z.infer<typeof draftAdjustments>;
export type ExpenseReportedTotalsInput = z.infer<typeof reportedTotals>;
const draftLine = z.object({
  quantityMicros: unknownAmount,
  unitPriceMicros: unknownAmount,
  lineTotalMinor: unknownAmount,
  isBusiness: z.boolean().nullish(),
  adjustments: draftAdjustments.nullish(),
});

export const expenseCalculationDraftSchema = z.object({
  currency: z.string().regex(/^[A-Z]{3}$/).nullish(),
  lines: z.array(draftLine),
  sharedAdjustments: draftAdjustments.nullish(),
  reportedTotals: reportedTotals.nullish(),
});

const confirmationLine = draftLine.extend({
  isBusiness: z.boolean(),
  adjustments: adjustments.optional(),
}).refine(
  (line) => line.lineTotalMinor != null ||
    (line.quantityMicros != null && line.unitPriceMicros != null),
  { path: ["lineTotalMinor"], message: "Enter a line total or both a quantity and a unit price." },
);

const confirmationSchema = expenseCalculationDraftSchema.extend({
  currency: z.literal("USD", { error: "Confirm expenses in USD." }),
  lines: z.array(confirmationLine).min(1),
  sharedAdjustments: adjustments,
});

type FieldPath = (string | number)[];

export class ExpenseCalculationError extends Error {
  constructor(readonly path: FieldPath, message: string) {
    super(message);
    this.name = "ExpenseCalculationError";
  }
}

const zeroAdjustments = { taxMinor: 0, discountMinor: 0, feesMinor: 0 };
const maxMinor = BigInt(Number.MAX_SAFE_INTEGER);
// Quantity and major-unit price both have six decimal places; USD has 100 cents per dollar.
const productPerCent = 10_000_000_000n;

function safeMinor(amount: bigint, path: FieldPath): number {
  if (amount > maxMinor) {
    throw new ExpenseCalculationError(path, "Amount exceeds the safe integer range in cents.");
  }
  return Number(amount);
}

function sum(amounts: bigint[]): bigint {
  return amounts.reduce((total, amount) => total + amount, 0n);
}

function allocateShared(
  amount: number,
  weights: bigint[],
  field: keyof typeof zeroAdjustments,
  capacities?: bigint[],
): bigint[] {
  const allocations = weights.map(() => 0n);
  let remaining = BigInt(amount);
  let eligible = weights.map((weight, index) => ({ weight, index }))
    .filter(({ weight, index }) => weight > 0n && (capacities == null || capacities[index]! > 0n));

  while (remaining > 0n) {
    const totalWeight = sum(eligible.map(({ weight }) => weight));
    if (totalWeight === 0n) {
      throw new ExpenseCalculationError(
        ["sharedAdjustments", field],
        "Shared adjustment exceeds what can be allocated to eligible lines.",
      );
    }

    const shares = eligible.map(({ weight, index }) => {
      const numerator = remaining * weight;
      return { weight, index, floor: numerator / totalWeight, remainder: numerator % totalWeight };
    });
    const capped = shares.filter(({ index, floor }) => capacities != null && floor >= capacities[index]!);
    if (capacities && capped.length > 0) {
      const cappedIndices = new Set(capped.map(({ index }) => index));
      for (const { index } of capped) {
        allocations[index] = capacities[index]!;
        remaining -= capacities[index]!;
      }
      eligible = eligible.filter(({ index }) => !cappedIndices.has(index));
      continue;
    }

    const pennies = Number(remaining - sum(shares.map(({ floor }) => floor)));
    for (const { index, floor } of shares) allocations[index] = floor;
    const ranked = shares.sort((a, b) => {
      if (a.remainder === b.remainder) return a.index - b.index;
      return a.remainder > b.remainder ? -1 : 1;
    });
    for (const { index } of ranked.slice(0, pennies)) allocations[index]! += 1n;
    break;
  }

  return allocations;
}

/**
 * Derive confirmed USD amounts. Require explicit shared amounts, including zero
 * when a shared adjustment is absent. Omit line adjustments if none apply.
 * Keep reported receipt figures as independent inputs and reject any known
 * figure that fails to reconcile.
 *
 * Round quantity × unit price half up to cents once per line. An entered line
 * total is already in cents and must agree when both rate and quantity are known.
 * Apply attributed adjustments first, then shared discounts, tax and fees.
 * Shared amounts use positive pre-adjustment line totals as weights, including
 * personal lines. Cap discounts at the remaining line subtotal and redistribute
 * excess across eligible lines. Largest remainders get spare pennies; ties use
 * input order, so callers should pass lines in their saved order. A free line
 * can carry attributed tax or fees but receives no shared adjustment.
 */
export function calculateExpenseTotals(input: unknown) {
  const { lines, sharedAdjustments, reportedTotals } = confirmationSchema.parse(input);
  const bases = lines.map(({ quantityMicros, unitPriceMicros, lineTotalMinor }, index) => {
    const linePath = ["lines", index, "lineTotalMinor"];
    if (quantityMicros === 0 || unitPriceMicros === 0) {
      if (lineTotalMinor != null && lineTotalMinor !== 0) {
        throw new ExpenseCalculationError(linePath, "A zero quantity or unit price requires a zero line total.");
      }
      return 0n;
    }
    if (quantityMicros == null || unitPriceMicros == null) return BigInt(lineTotalMinor!);

    const product = BigInt(quantityMicros) * BigInt(unitPriceMicros);
    const rounded = (product + productPerCent / 2n) / productPerCent;
    if (lineTotalMinor != null && BigInt(lineTotalMinor) !== rounded) {
      throw new ExpenseCalculationError(linePath, "Line total does not match quantity × unit price.");
    }
    return rounded;
  });
  const subtotalMinor = safeMinor(sum(bases), ["subtotalMinor"]);
  const attributed = lines.map((line) => line.adjustments ?? zeroAdjustments);
  const discountCapacities = bases.map((base, index) => {
    const capacity = base - BigInt(attributed[index]!.discountMinor);
    if (capacity < 0n) {
      throw new ExpenseCalculationError(
        ["lines", index, "adjustments", "discountMinor"], "Discount exceeds the line subtotal.",
      );
    }
    return capacity;
  });
  const discount = allocateShared(sharedAdjustments.discountMinor, bases, "discountMinor", discountCapacities);
  const tax = allocateShared(sharedAdjustments.taxMinor, bases, "taxMinor");
  const fees = allocateShared(sharedAdjustments.feesMinor, bases, "feesMinor");

  const items = lines.map(({ isBusiness }, index) => {
    const base = bases[index]!;
    const line = attributed[index]!;
    const discountMinor = BigInt(line.discountMinor) + discount[index]!;
    const taxMinor = BigInt(line.taxMinor) + tax[index]!;
    const feesMinor = BigInt(line.feesMinor) + fees[index]!;
    const path = ["lines", index];
    return {
      isBusiness,
      lineTotalMinor: safeMinor(base, [...path, "lineTotalMinor"]),
      discountMinor: safeMinor(discountMinor, [...path, "discountMinor"]),
      taxMinor: safeMinor(taxMinor, [...path, "taxMinor"]),
      feesMinor: safeMinor(feesMinor, [...path, "feesMinor"]),
      allocatedTotalMinor: safeMinor(base - discountMinor + taxMinor + feesMinor, [...path, "allocatedTotalMinor"]),
    };
  });

  const totals = {
    subtotalMinor,
    discountMinor: safeMinor(sum(items.map((item) => BigInt(item.discountMinor))), ["discountMinor"]),
    taxMinor: safeMinor(sum(items.map((item) => BigInt(item.taxMinor))), ["taxMinor"]),
    feesMinor: safeMinor(sum(items.map((item) => BigInt(item.feesMinor))), ["feesMinor"]),
    transactionTotalMinor: safeMinor(sum(items.map((item) => BigInt(item.allocatedTotalMinor))), ["transactionTotalMinor"]),
  };
  for (const field of Object.keys(totals) as (keyof typeof totals)[]) {
    const reported = reportedTotals?.[field];
    if (reported != null && reported !== totals[field]) {
      throw new ExpenseCalculationError(
        ["reportedTotals", field],
        `Reported ${formatDollars(reported)} does not match calculated ${formatDollars(totals[field])}.`,
      );
    }
  }

  const businessTotalMinor = items.reduce(
    (total, item) => item.isBusiness ? total + item.allocatedTotalMinor : total, 0,
  );
  return { ...totals, businessTotalMinor, personalTotalMinor: totals.transactionTotalMinor - businessTotalMinor, items };
}
