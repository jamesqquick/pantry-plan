import { ActionError, defineAction } from "astro:actions";
import { z } from "zod";
import { customerCreateSchema, customerIdSchema, customerSearchSchema, customerUpdateSchema } from "@/features/customers/customers.schemas";
import { createCustomer, CustomerNotFoundError, getCustomer, searchCustomers, updateCustomer } from "@/features/customers/customers.server";
import { getDb, requireUser } from "./_shared";
import { withSafeActionError } from "./action-error";

const SAVE_ERROR = "Couldn't save the customer. Check your connection and try again.";
// Query errors can contain contact details and search terms.
const privateError = { redactCause: true };

async function handleCustomerNotFound<T>(run: () => Promise<T>) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof CustomerNotFoundError) {
      throw new ActionError({ code: "NOT_FOUND", message: error.message });
    }
    throw error;
  }
}

export const customers = {
  search: defineAction({
    input: customerSearchSchema,
    handler: (input, ctx) => withSafeActionError("customers.search", "Couldn't search customers. Try again.", () =>
      searchCustomers(getDb(), requireUser(ctx).id, input), privateError),
  }),
  get: defineAction({
    input: z.strictObject({ id: customerIdSchema }),
    handler: ({ id }, ctx) => withSafeActionError("customers.get", "Couldn't load the customer. Try again.", () =>
      handleCustomerNotFound(() => getCustomer(getDb(), requireUser(ctx).id, id)), privateError),
  }),
  create: defineAction({
    input: customerCreateSchema,
    handler: (input, ctx) => withSafeActionError("customers.create", SAVE_ERROR, () =>
      createCustomer(getDb(), requireUser(ctx).id, input), privateError),
  }),
  update: defineAction({
    input: customerUpdateSchema,
    handler: (input, ctx) => withSafeActionError("customers.update", SAVE_ERROR, () =>
      handleCustomerNotFound(() => updateCustomer(getDb(), requireUser(ctx).id, input)), privateError),
  }),
};
