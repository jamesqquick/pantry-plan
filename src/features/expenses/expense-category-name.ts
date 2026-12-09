import { z } from "zod";

export const expenseCategoryNameSchema = z.string().max(256)
  .transform((name) => name.normalize("NFC").replace(/\s+/gu, " ").trim())
  .pipe(z.string().max(80).regex(
    /[^\p{White_Space}\p{Default_Ignorable_Code_Point}\p{Cc}]/u,
    "Enter a visible category name.",
  ));

export function normalizeExpenseCategoryName(name: string) {
  return name.normalize("NFKC").replace(/\s+/gu, " ").trim().toLowerCase();
}
