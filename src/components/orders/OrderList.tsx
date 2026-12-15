import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Search, ShoppingCart } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { DateRangePicker } from "@/components/ui/DateRangePicker";
import { Input } from "@/components/ui/Input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/Select";
import { ORDER_STATUS_LABELS } from "@/db/schema/enums";
import {
  ORDER_DATE_FILTERS,
  ORDER_SEARCH_MAX_LENGTH,
  ORDER_SORTS,
  orderListHref,
  orderListParams,
  type OrderListQuery,
} from "@/features/orders/order-list";
import type { OrderListResult } from "@/features/orders/order-list.server";
import { formatDollars } from "@/lib/money";
import { formatDueDate, formatDueTime } from "./formatDue";
import { OrderStatusBadge } from "./OrderStatusBadge";

function OrderListSelect<T extends string>({ label, value, options, onChange }: {
  label: string;
  value: T;
  options: Record<T, string>;
  onChange: (value: T) => void;
}) {
  return (
    <Select value={value} onValueChange={(next) => onChange(next as T)}>
      <SelectTrigger aria-label={label} className="min-h-11 min-w-0">
        <SelectValue>{options[value]}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {Object.entries<string>(options).map(([key, text]) => (
          <SelectItem key={key} value={key}>{text}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function OrderList({ initial }: { initial: OrderListResult }) {
  const [results, setResults] = useState(initial);
  const [search, setSearch] = useState(initial.query.search ?? "");
  const [editingDates, setEditingDates] = useState(false);
  const [searchError, setSearchError] = useState<"retry" | "sign-in">();
  const searchRef = useRef<HTMLInputElement>(null);
  const filterFormRef = useRef<HTMLFormElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const request = useRef<AbortController | undefined>(undefined);
  const navigating = useRef(false);
  const { orders, query, totalCount, totalPages } = results;

  const cancelSearch = useCallback(() => {
    clearTimeout(timer.current);
    request.current?.abort();
  }, []);

  useEffect(() => {
    function startNavigation() {
      navigating.current = true;
      cancelSearch();
    }
    function finishNavigation() {
      navigating.current = false;
    }
    function focusSearch(event: KeyboardEvent) {
      if (
        event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey ||
        event.shiftKey || event.isComposing || event.defaultPrevented
      ) return;
      if (event.target instanceof Element &&
        event.target.closest("input, textarea, select, [role='combobox'], [contenteditable]:not([contenteditable='false'])")
      ) return;
      if (!searchRef.current) return;
      event.preventDefault();
      searchRef.current.focus();
    }
    document.addEventListener("keydown", focusSearch);
    document.addEventListener("astro:before-preparation", startNavigation);
    document.addEventListener("astro:page-load", finishNavigation);
    window.addEventListener("popstate", cancelSearch);
    return () => {
      document.removeEventListener("keydown", focusSearch);
      document.removeEventListener("astro:before-preparation", startNavigation);
      document.removeEventListener("astro:page-load", finishNavigation);
      window.removeEventListener("popstate", cancelSearch);
      cancelSearch();
    };
  }, [cancelSearch]);

  useEffect(() => {
    // Astro can follow a redirect on Back without updating the address bar.
    const url = new URL(window.location.href);
    if (url.pathname === "/orders" && Number(url.searchParams.get("page")) > initial.query.page) {
      window.history.replaceState(window.history.state, "", orderListHref(initial.query));
    }
  }, [initial.query]);

  async function refreshSearch(value: string) {
    if (navigating.current) return;
    cancelSearch();
    setSearchError(undefined);
    const controller = new AbortController();
    request.current = controller;
    const startingUrl = window.location.href;
    const isCurrent = () => !navigating.current && !controller.signal.aborted && window.location.href === startingUrl;
    const href = orderListHref({ ...query, search: value.trim(), page: 1 });
    try {
      const response = await fetch(href, {
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
      if (!isCurrent()) return;
      if (response.redirected && new URL(response.url).pathname === "/login") {
        setSearchError("sign-in");
        return;
      }
      if (!response.ok) {
        setSearchError("retry");
        return;
      }
      const next: OrderListResult = await response.json();
      if (!isCurrent()) return;
      window.history.replaceState(window.history.state, "", orderListHref(next.query));
      setResults(next);
    } catch {
      if (isCurrent()) setSearchError("retry");
    }
  }

  function changeFilters(changes: Partial<OrderListQuery>) {
    const form = filterFormRef.current;
    if (!form || navigating.current) return;
    cancelSearch();
    setSearchError(undefined);
    setEditingDates(false);
    const params = orderListParams({ ...query, search: search.trim(), ...changes, page: 1 });
    form.replaceChildren(...Array.from(params, ([name, value]) => {
      const input = document.createElement("input");
      input.type = "hidden";
      input.name = name;
      input.value = value;
      return input;
    }));
    form.requestSubmit();
  }

  const hasFilters = Boolean(query.search || query.status || query.fulfillment || query.date);
  const showCustomRange = editingDates || query.date === "custom";
  const previous = query.page > 1 ? orderListHref({ ...query, page: query.page - 1 }) : undefined;
  const next = query.page < totalPages ? orderListHref({ ...query, page: query.page + 1 }) : undefined;
  const awaitingSearch = search.trim() !== (query.search ?? "");
  const linkClass = "inline-flex min-h-11 items-center gap-1 text-muted-foreground hover:text-foreground";

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <form ref={filterFormRef} action="/orders" method="get" hidden />
        <form action="/orders" method="get" onSubmit={(event) => {
          event.preventDefault();
          void refreshSearch(search);
        }}>
          {Array.from(orderListParams({ ...query, search: undefined, page: 1 }))
            .map(([key, value]) => <input key={key} type="hidden" name={key} value={value} />)}
          <label className="relative block">
            <span className="sr-only">Search orders by order or customer name</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              ref={searchRef}
              type="search"
              name="search"
              value={search}
              maxLength={ORDER_SEARCH_MAX_LENGTH}
              className="min-h-11 pl-9 sm:pr-12"
              placeholder="Search by order or customer name…"
              aria-keyshortcuts="/"
              onChange={(event) => {
                const value = event.target.value;
                setSearch(value);
                setSearchError(undefined);
                cancelSearch();
                if (!navigating.current && value.trim() !== (query.search ?? "")) {
                  timer.current = setTimeout(() => void refreshSearch(value), 300);
                }
              }}
            />
            <kbd className="pointer-events-none absolute top-1/2 right-3 hidden -translate-y-1/2 rounded border border-border px-1.5 text-xs text-muted-foreground sm:block" aria-hidden="true">/</kbd>
          </label>
        </form>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_1fr_1fr_1.4fr]">
          <OrderListSelect
            label="Status"
            value={query.status ?? "all"}
            options={{ all: "All statuses", ...ORDER_STATUS_LABELS }}
            onChange={(status) => changeFilters({ status: status === "all" ? undefined : status })}
          />
          <OrderListSelect
            label="Due date"
            value={showCustomRange ? "custom" : query.date ?? "all"}
            options={{ all: "Any due date", ...ORDER_DATE_FILTERS }}
            onChange={(date) => {
              if (date === "custom") {
                setEditingDates(true);
                return;
              }
              const tz = date === "today" || date === "week" ? Intl.DateTimeFormat().resolvedOptions().timeZone : undefined;
              changeFilters({ date: date === "all" ? undefined : date, tz });
            }}
          />
          <OrderListSelect
            label="Fulfillment"
            value={query.fulfillment ?? "all"}
            options={{ all: "All fulfillment", PICKUP: "Pickup", DELIVERY: "Delivery" }}
            onChange={(fulfillment) => changeFilters({ fulfillment: fulfillment === "all" ? undefined : fulfillment })}
          />
          {query.search ? (
            <OrderListSelect
              label="Sort by"
              value={query.sort ?? "relevance"}
              options={{ relevance: "Best match", ...ORDER_SORTS }}
              onChange={(sort) => changeFilters({ sort: sort === "relevance" ? undefined : sort })}
            />
          ) : (
            <OrderListSelect
              label="Sort by"
              value={query.sort ?? "due-desc"}
              options={ORDER_SORTS}
              onChange={(sort) => changeFilters({ sort })}
            />
          )}
        </div>

        {showCustomRange && (
          <form action="/orders" method="get" className="flex flex-wrap items-end gap-2">
            {Array.from(orderListParams({
              ...query, search: search.trim(), date: "custom", startDate: undefined, endDate: undefined, page: 1,
            })).map(([key, value]) => <input key={key} type="hidden" name={key} value={value} />)}
            <DateRangePicker key={`${query.startDate ?? ""}:${query.endDate ?? ""}`} startDate={query.startDate} endDate={query.endDate} />
            <Button type="submit" variant="secondary" className="min-h-11">Apply dates</Button>
          </form>
        )}
      </div>

      {searchError === "retry" && <p role="alert" className="text-sm text-muted-foreground">Couldn’t update orders. Press Enter in the search field to try again.</p>}
      {searchError === "sign-in" && (
        <p role="alert" className="text-sm text-muted-foreground">
          Your session expired. <a className="underline" href={`/login?${new URLSearchParams({ next: orderListHref({ ...query, search: search.trim(), page: 1 }) })}`}>Sign in again</a> to continue.
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p role="status" className="text-meta text-muted-foreground">
          {`${totalCount} ${totalCount === 1 ? "order" : "orders"} found`}
        </p>
        {hasFilters && <a className="text-sm text-muted-foreground underline hover:text-foreground" href={orderListHref({ sort: query.sort, page: 1 })}>Clear search and filters</a>}
      </div>

      {orders.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border bg-card/50 p-12 text-center">
          <div className="mx-auto mb-4 inline-flex size-14 items-center justify-center rounded-full bg-primary-icon-bg text-primary-icon-fg">
            <ShoppingCart className="size-7" aria-hidden="true" />
          </div>
          <h2 className="font-display text-xl text-card-foreground">{hasFilters ? "No orders match" : "No orders yet"}</h2>
          <p className="mt-1 text-body text-muted-foreground">
            {hasFilters ? "Try another search or clear the filters." : "Record a customer request, choose recipes, and set batch sizes to build an order grocery list."}
          </p>
        </div>
      ) : (
        <ul className="space-y-3" aria-label="Orders">
          {orders.map((order) => (
            <li key={order.id}>
              <a
                href={`/orders/${order.id}`}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 rounded-lg border border-border bg-card px-4 py-4 transition-colors hover:border-input hover:bg-primary/5 sm:grid-cols-[minmax(0,1.6fr)_minmax(140px,1fr)_minmax(80px,0.6fr)_auto_16px] sm:gap-5"
              >
                <div className="col-start-1 row-start-1 min-w-0">
                  <p className="break-words font-medium text-card-foreground">{order.name || "Untitled order"}</p>
                  <p className="mt-1 break-words text-meta text-muted-foreground">
                    {`${order.customerName || "Customer not added"} · ${order.itemCount} ${order.itemCount === 1 ? "recipe" : "recipes"}`}
                  </p>
                  <p className="mt-1 text-sm font-medium tabular-nums text-card-foreground">
                    <span className="sr-only">Order total: </span>
                    {formatDollars(order.totalCostCents)}
                  </p>
                </div>
                <div className="col-start-1 row-start-2 text-sm text-muted-foreground sm:col-start-2 sm:row-start-1">
                  <span className="font-medium text-foreground sm:hidden">Due </span>
                  {formatDueDate(order.dueDate) ?? "No due date"}
                  {order.dueTime && <span className="block text-xs sm:mt-1">{formatDueTime(order.dueTime)}</span>}
                </div>
                <div className="col-start-2 row-start-2 text-right text-sm text-muted-foreground sm:col-start-3 sm:row-start-1 sm:text-left">
                  <span className="sr-only sm:not-sr-only sm:mr-1">Fulfillment:</span>
                  {order.fulfillmentMethod === "DELIVERY" ? "Delivery" : "Pickup"}
                </div>
                <OrderStatusBadge
                  status={order.status}
                  className="col-start-2 row-start-1 justify-self-end sm:col-start-4 sm:row-start-1"
                />
                <ChevronRight className="hidden size-4 shrink-0 text-muted-foreground sm:col-start-5 sm:row-start-1 sm:block" aria-hidden="true" />
              </a>
            </li>
          ))}
        </ul>
      )}

      {totalPages > 1 && (
        <nav aria-label="Orders pagination" className="flex items-center justify-between gap-4 text-sm">
          {previous ? (
            <a href={awaitingSearch ? undefined : previous} aria-disabled={awaitingSearch || undefined} className={linkClass}>
              <ChevronLeft className="size-4" aria-hidden="true" /> Previous
            </a>
          ) : <span />}
          <span className="text-muted-foreground tabular-nums">Page {query.page} of {totalPages}</span>
          {next ? (
            <a href={awaitingSearch ? undefined : next} aria-disabled={awaitingSearch || undefined} className={linkClass}>
              Next <ChevronRight className="size-4" aria-hidden="true" />
            </a>
          ) : <span />}
        </nav>
      )}
    </div>
  );
}
