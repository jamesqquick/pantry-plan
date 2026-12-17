import { expect, it } from "vitest";
import { expenseTotalSchema } from "./expense-totals";

it("accepts safe non-negative totals in minor currency units", () => {
  expect(expenseTotalSchema.parse(0)).toBe(0);
  expect(expenseTotalSchema.parse(1250)).toBe(1250);
  expect(expenseTotalSchema.parse(null)).toBeNull();
});

it.each([-1, 1.5, Number.MAX_SAFE_INTEGER + 1, "1250"])("rejects invalid expense total %s", (total) => {
  expect(() => expenseTotalSchema.parse(total)).toThrow();
});
