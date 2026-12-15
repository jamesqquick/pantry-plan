import { z } from "zod";
import { ORDER_FULFILLMENT_METHODS } from "@/db/schema/enums";
import { orderDateSchema, orderStatusSchema } from "./orders.schemas";

export const ORDERS_PAGE_SIZE = 25;
export const ORDER_SEARCH_MAX_LENGTH = 200;

export const ORDER_SORTS = {
  "due-desc": "Due date: latest first",
  "due-asc": "Due date: earliest first",
  "created-desc": "Date created: newest first",
  "created-asc": "Date created: oldest first",
};

export const ORDER_DATE_FILTERS = {
  today: "Today",
  week: "This week",
  undated: "No due date",
  custom: "Custom range",
};

function keys<T extends Record<string, string>>(options: T) {
  return Object.keys(options) as Array<keyof T & string>;
}

const querySchema = z.object({
  search: z.string().trim().max(ORDER_SEARCH_MAX_LENGTH).optional().catch(undefined),
  status: orderStatusSchema.optional().catch(undefined),
  fulfillment: z.enum(ORDER_FULFILLMENT_METHODS).optional().catch(undefined),
  date: z.enum(keys(ORDER_DATE_FILTERS)).optional().catch(undefined),
  startDate: orderDateSchema.optional().catch(undefined),
  endDate: orderDateSchema.optional().catch(undefined),
  tz: z.string().max(100).optional().catch(undefined),
  sort: z.enum(keys(ORDER_SORTS)).optional().catch(undefined),
  page: z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.int().positive()).catch(1),
});

export type OrderListQuery = z.output<typeof querySchema>;

export function parseOrderListQuery(params: URLSearchParams): OrderListQuery {
  const query = querySchema.parse(Object.fromEntries(params));
  if (query.date !== "custom") {
    query.startDate = undefined;
    query.endDate = undefined;
  } else if (!query.startDate && !query.endDate) {
    query.date = undefined;
  } else if (query.startDate && query.endDate && query.startDate > query.endDate) {
    [query.startDate, query.endDate] = [query.endDate, query.startDate];
  }
  if (query.date !== "today" && query.date !== "week") query.tz = undefined;
  return query;
}

export function orderListParams(query: OrderListQuery) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (!value || (key === "page" && value === 1)) continue;
    if (key === "tz" && query.date !== "today" && query.date !== "week") continue;
    if ((key === "startDate" || key === "endDate") && query.date !== "custom") continue;
    params.set(key, String(value));
  }
  return params;
}

export function orderListHref(query: OrderListQuery) {
  const params = orderListParams(query);
  return params.size ? `/orders?${params}` : "/orders";
}
