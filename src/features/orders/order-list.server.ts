import { and, asc, count, desc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { customer, order, orderItem, type Db } from "@/db";
import { getWeekDates, getWeekStartString, parseDateString } from "@/lib/meal-plan/week-dates";
import { fuzzyTextRank } from "@/lib/search/fuzzy-recipe";
import { orderCustomerJoin } from "./order-customer.server";
import { ORDERS_PAGE_SIZE, type OrderListQuery } from "./order-list";

function dateRange(query: OrderListQuery, now: Date) {
  if (query.date === "custom") return [query.startDate, query.endDate];
  if (query.date !== "today" && query.date !== "week") return [];

  let today = now.toISOString().slice(0, 10);
  if (query.tz) {
    try {
      today = new Intl.DateTimeFormat("en-CA", { timeZone: query.tz, dateStyle: "short" }).format(now);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
  }
  if (query.date === "today") return [today, today];
  const week = getWeekDates(getWeekStartString(parseDateString(today)));
  return [week[0], week[6]];
}

const SORT_COLUMNS = {
  "due-desc": [sql`${order.dueDate} desc nulls last`, sql`${order.dueTime} desc nulls last`],
  "due-asc": [sql`${order.dueDate} asc nulls last`, sql`${order.dueTime} asc nulls last`],
  "created-desc": [desc(order.createdAt)],
  "created-asc": [asc(order.createdAt)],
};

export async function loadOrderList(db: Db, userId: string, query: OrderListQuery, now = new Date()) {
  const [start, end] = dateRange(query, now);
  const where = and(
    eq(order.userId, userId),
    query.status ? eq(order.status, query.status) : undefined,
    query.fulfillment ? eq(order.fulfillmentMethod, query.fulfillment) : undefined,
    query.date === "undated" ? isNull(order.dueDate) : undefined,
    start ? gte(order.dueDate, start) : undefined,
    end ? lte(order.dueDate, end) : undefined,
  );
  const sort = [...SORT_COLUMNS[query.sort ?? "due-desc"], desc(order.id)];
  const readPage = (ids?: string[]) => db.select({
    id: order.id,
    name: order.name,
    totalCostCents: order.totalCostCents,
    customerName: customer.name,
    dueDate: order.dueDate,
    dueTime: order.dueTime,
    fulfillmentMethod: order.fulfillmentMethod,
    status: order.status,
    itemCount: sql<number>`(select count(*) from ${orderItem} where ${orderItem.orderId} = ${order.id})`,
  })
    .from(order)
    .leftJoin(customer, orderCustomerJoin)
    .where(ids ? and(where, inArray(order.id, ids)) : where);

  const needle = query.search?.toLowerCase();
  let matchingIds: string[] | undefined;
  let totalCount: number;
  if (needle) {
    const candidates = await db
      .select({ id: order.id, name: order.name, customerName: customer.name })
      .from(order)
      .leftJoin(customer, orderCustomerJoin)
      .where(where)
      .orderBy(...sort);
    const matches = candidates.map((row) => ({
      id: row.id,
      rank: Math.max(fuzzyTextRank(row.name, needle), fuzzyTextRank(row.customerName, needle)),
    })).filter((match) => match.rank > 0);
    if (!query.sort) matches.sort((a, b) => b.rank - a.rank);
    matchingIds = matches.map(({ id }) => id);
    totalCount = matchingIds.length;
  } else {
    const [result] = await db.select({ total: count() }).from(order).where(where);
    totalCount = result?.total ?? 0;
  }

  const totalPages = Math.max(1, Math.ceil(totalCount / ORDERS_PAGE_SIZE));
  const page = Math.min(query.page, totalPages);
  const offset = (page - 1) * ORDERS_PAGE_SIZE;
  const pageIds = matchingIds?.slice(offset, offset + ORDERS_PAGE_SIZE);
  let orders: Awaited<ReturnType<typeof readPage>> = [];
  if (pageIds?.length) {
    const rows = new Map((await readPage(pageIds)).map((row) => [row.id, row]));
    orders = pageIds.flatMap((id) => rows.get(id) ?? []);
  } else if (!pageIds && totalCount) {
    orders = await readPage().orderBy(...sort).limit(ORDERS_PAGE_SIZE).offset(offset);
  }
  return { orders, query: { ...query, page }, totalCount, totalPages };
}

export type OrderListResult = Awaited<ReturnType<typeof loadOrderList>>;
