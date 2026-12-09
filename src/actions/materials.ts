import { ActionError, defineAction } from "astro:actions";
import { materialCreateSchema, materialUpdateSchema } from "@/features/materials/materials.schemas";
import { createMaterial, MaterialNotFoundError, updateMaterial } from "@/features/materials/materials.server";
import { getDb, requireUser } from "./_shared";
import { withSafeActionError } from "./action-error";

const SAVE_ERROR = "Couldn't save the material. Check your connection and try again.";

export const materials = {
  create: defineAction({
    input: materialCreateSchema,
    handler: (input, ctx) => withSafeActionError("materials.create", SAVE_ERROR, async () => {
      const user = requireUser(ctx);
      return createMaterial(getDb(), user.id, input);
    }),
  }),
  update: defineAction({
    input: materialUpdateSchema,
    handler: (input, ctx) => withSafeActionError("materials.update", SAVE_ERROR, async () => {
      const user = requireUser(ctx);
      try {
        return await updateMaterial(getDb(), user.id, input);
      } catch (error) {
        if (error instanceof MaterialNotFoundError) {
          throw new ActionError({ code: "NOT_FOUND", message: error.message });
        }
        throw error;
      }
    }),
  }),
};
