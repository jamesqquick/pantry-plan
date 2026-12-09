import { and, eq, or, sql } from "drizzle-orm";
import type { z } from "zod";
import { customer, type Db } from "@/db";
import type { customerCreateSchema, customerSearchSchema, customerUpdateSchema } from "./customers.schemas";

export class CustomerNotFoundError extends Error {
  constructor() {
    super("Customer not found.");
    this.name = "CustomerNotFoundError";
  }
}

export const customerProfileColumns = {
  id: customer.id,
  name: customer.name,
  phone: customer.phone,
  email: customer.email,
  deliveryAddress: customer.deliveryAddress,
};
const foldName = (name: string) => name.normalize("NFC").toLowerCase();
const digits = (phone: string) => phone.replace(/[^0-9]/g, "");
const ownedCustomer = (userId: string, id: string) => and(eq(customer.userId, userId), eq(customer.id, id));

export async function searchCustomers(db: Db, userId: string, { query, limit }: z.infer<typeof customerSearchSchema>) {
  const text = foldName(query);
  const phone = /^[0-9+().\s-]+$/.test(query) ? digits(query) : "";
  const rows = await db.select(customerProfileColumns).from(customer).where(and(eq(customer.userId, userId), or(
    sql`instr(${customer.searchName}, ${text}) > 0`,
    sql`instr(lower(${customer.email}), ${text}) > 0`,
    sql`instr(${customer.phone}, ${query}) > 0`,
    phone ? sql`instr(${customer.phoneDigits}, ${phone}) > 0` : undefined,
  ))).orderBy(customer.searchName, customer.id).limit(limit + 1);
  return { customers: rows.slice(0, limit), hasMore: rows.length > limit };
}

export async function getCustomer(db: Db, userId: string, id: string) {
  const saved = await db.select(customerProfileColumns).from(customer).where(ownedCustomer(userId, id)).get();
  if (!saved) throw new CustomerNotFoundError();
  return saved;
}

export async function createCustomer(db: Db, userId: string, input: z.infer<typeof customerCreateSchema>) {
  const [saved] = await db.insert(customer).values({
    ...input,
    userId,
    searchName: foldName(input.name),
    phoneDigits: input.phone ? digits(input.phone) : null,
  }).returning(customerProfileColumns);
  return saved!;
}

export async function updateCustomer(db: Db, userId: string, { id, ...patch }: z.infer<typeof customerUpdateSchema>) {
  const [saved] = await db.update(customer).set({
    ...patch,
    searchName: patch.name === undefined ? undefined : foldName(patch.name),
    phoneDigits: patch.phone === undefined ? undefined : patch.phone === null ? null : digits(patch.phone),
  }).where(ownedCustomer(userId, id)).returning(customerProfileColumns);
  if (!saved) throw new CustomerNotFoundError();
  return saved;
}
