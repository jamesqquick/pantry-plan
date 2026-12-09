import { and, eq, getTableColumns } from "drizzle-orm";
import { customer, order, type Db } from "@/db";

export const orderCustomerJoin = and(eq(customer.id, order.customerId), eq(customer.userId, order.userId));

const orderCustomerColumns = {
  id: customer.id,
  name: customer.name,
  phone: customer.phone,
  email: customer.email,
};

export function getOrderWithCustomer(db: Db, userId: string, id: string) {
  return db.select({ order: getTableColumns(order), customer: orderCustomerColumns })
    .from(order)
    .leftJoin(customer, orderCustomerJoin)
    .where(and(eq(order.id, id), eq(order.userId, userId)))
    .get();
}
