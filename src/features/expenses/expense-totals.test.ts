import { describe, expect, it } from "vitest";
import { z } from "zod";
import { calculateExpenseTotals, expenseCalculationDraftSchema } from "./expense-totals";

const noAdjustments = { taxMinor: 0, discountMinor: 0, feesMinor: 0 };
const usd = { currency: "USD", sharedAdjustments: noAdjustments };

describe("calculateExpenseTotals", () => {
  it("rounds a fractional single-item purchase half up to cents", () => {
    const result = calculateExpenseTotals({
      ...usd,
      lines: [{ quantityMicros: 1_250_000, unitPriceMicros: 2_004_000, isBusiness: true }],
      reportedTotals: { transactionTotalMinor: 251 },
    });
    expect(result).toMatchObject({
      subtotalMinor: 251,
      transactionTotalMinor: 251,
      businessTotalMinor: 251,
      personalTotalMinor: 0,
      items: [{ lineTotalMinor: 251, allocatedTotalMinor: 251 }],
    });
  });

  it("allocates attributed and shared adjustments across business and personal lines", () => {
    const input = {
      ...usd,
      sharedAdjustments: { taxMinor: 1, discountMinor: 1, feesMinor: 1 },
      lines: [
        { lineTotalMinor: 100, isBusiness: true, adjustments: { taxMinor: 3, discountMinor: 1, feesMinor: 2 } },
        { lineTotalMinor: 100, isBusiness: false },
        { lineTotalMinor: 0, isBusiness: false, adjustments: { ...noAdjustments, feesMinor: 1 } },
      ],
      reportedTotals: { subtotalMinor: 200, taxMinor: 4, discountMinor: 2, feesMinor: 4, transactionTotalMinor: 206 },
    };
    const result = calculateExpenseTotals(input);

    expect(result).toMatchObject({
      ...input.reportedTotals,
      businessTotalMinor: 105,
      personalTotalMinor: 101,
      items: [
        { taxMinor: 4, discountMinor: 2, feesMinor: 3, allocatedTotalMinor: 105 },
        { ...noAdjustments, allocatedTotalMinor: 100 },
        { ...noAdjustments, feesMinor: 1, allocatedTotalMinor: 1 },
      ],
    });
    expect(result.items.reduce((total, item) => total + item.allocatedTotalMinor, 0))
      .toBe(result.transactionTotalMinor);
    expect(result.businessTotalMinor + result.personalTotalMinor).toBe(result.transactionTotalMinor);

    const personal = calculateExpenseTotals({
      ...input, lines: input.lines.map((line) => ({ ...line, isBusiness: false })),
    });
    expect(personal).toMatchObject({ transactionTotalMinor: 206, businessTotalMinor: 0, personalTotalMinor: 206 });
    expect(personal.items.map((line) => line.allocatedTotalMinor))
      .toEqual(result.items.map((line) => line.allocatedTotalMinor));
  });

  it("awards spare cents by largest remainder, using input order for ties", () => {
    const result = calculateExpenseTotals({
      ...usd,
      sharedAdjustments: { ...noAdjustments, taxMinor: 2 },
      lines: [2, 5, 5].map((lineTotalMinor) => ({ lineTotalMinor, isBusiness: true })),
    });
    expect(result.items.map((item) => item.taxMinor)).toEqual([0, 1, 1]);

    const tie = calculateExpenseTotals({
      ...usd,
      sharedAdjustments: { ...noAdjustments, taxMinor: 1 },
      lines: [5, 5].map((lineTotalMinor) => ({ lineTotalMinor, isBusiness: true })),
    });
    expect(tie.items.map((item) => item.taxMinor)).toEqual([1, 0]);
  });

  it("caps a shared discount after attributed discounts and redistributes the rest", () => {
    const result = calculateExpenseTotals({
      ...usd,
      sharedAdjustments: { ...noAdjustments, discountMinor: 15 },
      lines: [
        { lineTotalMinor: 100, isBusiness: true, adjustments: { ...noAdjustments, discountMinor: 95 } },
        { lineTotalMinor: 25, isBusiness: false },
      ],
    });
    expect(result.items.map((item) => item.discountMinor)).toEqual([100, 10]);
    expect(result).toMatchObject({ transactionTotalMinor: 15, businessTotalMinor: 0, personalTotalMinor: 15 });
  });

  it("allows zero totals and rejects shared adjustments without eligible value", () => {
    const free = { ...usd, lines: [{ lineTotalMinor: 0, isBusiness: true }] };
    expect(calculateExpenseTotals(free)).toMatchObject({ transactionTotalMinor: 0, businessTotalMinor: 0 });
    expect(() => calculateExpenseTotals({
      ...free, sharedAdjustments: { ...noAdjustments, feesMinor: 1 },
    })).toThrow(expect.objectContaining({ path: ["sharedAdjustments", "feesMinor"] }));
  });

  it("rejects discounts above the available pre-tax subtotal", () => {
    const input = { ...usd, lines: [{ lineTotalMinor: 5, isBusiness: true }] };
    expect(() => calculateExpenseTotals({
      ...input, sharedAdjustments: { ...noAdjustments, taxMinor: 1, discountMinor: 6 },
    })).toThrow(expect.objectContaining({ path: ["sharedAdjustments", "discountMinor"] }));
    expect(() => calculateExpenseTotals({
      ...input,
      lines: [{ ...input.lines[0], adjustments: { ...noAdjustments, discountMinor: 6 } }],
    })).toThrow(expect.objectContaining({ path: ["lines", 0, "adjustments", "discountMinor"] }));
  });

  it("preserves incomplete draft values and rejects them at confirmation", () => {
    const draft = {
      currency: "CAD",
      lines: [{ lineTotalMinor: null, isBusiness: null }],
      sharedAdjustments: { taxMinor: null, feesMinor: 0 },
      reportedTotals: { transactionTotalMinor: 150, subtotalMinor: null },
    };
    expect(expenseCalculationDraftSchema.parse(draft)).toEqual(draft);
    expect(() => calculateExpenseTotals({ ...draft, currency: "USD" })).toThrow(z.ZodError);
    expect(() => calculateExpenseTotals({
      ...usd, currency: "CAD", lines: [{ lineTotalMinor: 150, isBusiness: true }],
    })).toThrow("Confirm expenses in USD.");
  });

  it("requires explicitly unknown line adjustments to be resolved before confirmation", () => {
    const line = { lineTotalMinor: 100, isBusiness: true };
    const draft = { ...usd, lines: [{ ...line, adjustments: null }] };
    expect(expenseCalculationDraftSchema.parse(draft)).toEqual(draft);
    expect(() => calculateExpenseTotals(draft)).toThrow(z.ZodError);
    expect(calculateExpenseTotals({ ...usd, lines: [line] }).transactionTotalMinor).toBe(100);
    expect(calculateExpenseTotals({
      ...usd, lines: [{ ...line, adjustments: noAdjustments }],
    }).transactionTotalMinor).toBe(100);
  });

  it.each(["quantityMicros", "unitPriceMicros"] as const)(
    "rejects nonzero line totals when only %s is known and is zero",
    (field) => {
      const line = { [field]: 0, lineTotalMinor: 100, isBusiness: true };
      expect(() => calculateExpenseTotals({ ...usd, lines: [line] }))
        .toThrow(expect.objectContaining({ path: ["lines", 0, "lineTotalMinor"] }));
      expect(calculateExpenseTotals({
        ...usd, lines: [{ ...line, lineTotalMinor: 0 }],
      }).transactionTotalMinor).toBe(0);
      expect(calculateExpenseTotals({
        ...usd, lines: [{ ...line, [field]: 1_000_000 }],
      }).transactionTotalMinor).toBe(100);
    },
  );

  it.each([
    [Number.MAX_SAFE_INTEGER + 1, z.ZodError],
    [1.5, z.ZodError],
    [-1, z.ZodError],
  ] as const)("rejects invalid minor amounts: %s", (lineTotalMinor, error) => {
    expect(() => calculateExpenseTotals({ ...usd, lines: [{ lineTotalMinor, isBusiness: true }] })).toThrow(error);
  });

  it("rejects derived amounts outside the safe integer range", () => {
    const max = Number.MAX_SAFE_INTEGER;
    expect(() => calculateExpenseTotals({
      ...usd, lines: [{ quantityMicros: max, unitPriceMicros: max, isBusiness: true }],
    })).toThrow(expect.objectContaining({ path: ["subtotalMinor"] }));
    expect(() => calculateExpenseTotals({
      ...usd,
      sharedAdjustments: { ...noAdjustments, taxMinor: 2 },
      lines: [{ lineTotalMinor: max - 1, isBusiness: true }, { lineTotalMinor: 1, isBusiness: false }],
    })).toThrow(expect.objectContaining({ path: ["lines", 0, "allocatedTotalMinor"] }));
    expect(() => calculateExpenseTotals({
      ...usd,
      sharedAdjustments: { ...noAdjustments, taxMinor: 1 },
      lines: [{ lineTotalMinor: max - 1, isBusiness: true }, { lineTotalMinor: 1, isBusiness: false }],
    })).toThrow(expect.objectContaining({ path: ["transactionTotalMinor"] }));
  });

  it("rejects inconsistent reported receipt totals and entered line amounts", () => {
    const line = { quantityMicros: 1_000_000, unitPriceMicros: 1_000_000, isBusiness: true };
    expect(() => calculateExpenseTotals({
      ...usd, lines: [line], reportedTotals: { transactionTotalMinor: 99 },
    })).toThrow(expect.objectContaining({ path: ["reportedTotals", "transactionTotalMinor"] }));
    expect(() => calculateExpenseTotals({
      ...usd, lines: [line], reportedTotals: { taxMinor: 1 },
    })).toThrow(expect.objectContaining({ path: ["reportedTotals", "taxMinor"] }));
    expect(() => calculateExpenseTotals({
      ...usd, lines: [{ ...line, lineTotalMinor: 99 }],
    })).toThrow(expect.objectContaining({ path: ["lines", 0, "lineTotalMinor"] }));
  });
});
