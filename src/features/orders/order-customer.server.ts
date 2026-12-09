import { and, eq, getTableColumns } from "drizzle-orm";
import { customer, order, type Db } from "@/db";
import { customerProfileColumns } from "@/features/customers/customers.server";

export const orderCustomerJoin = and(eq(customer.id, order.customerId), eq(customer.userId, order.userId));

export function getOrderWithCustomer(db: Db, userId: string, id: string) {
  return db.select({ order: getTableColumns(order), customer: customerProfileColumns })
    .from(order)
    .leftJoin(customer, orderCustomerJoin)
    .where(and(eq(order.id, id), eq(order.userId, userId)))
    .get();
}
