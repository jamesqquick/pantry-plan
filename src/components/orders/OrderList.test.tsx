// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { OrderListResult } from "@/features/orders/order-list.server";
import { OrderList } from "./OrderList";

const initial: OrderListResult = {
  orders: [{
    id: "order", name: "Holiday order", customerName: "Cake Club", itemCount: 1, totalCostCents: 1000,
    dueDate: "2026-12-03", dueTime: null, fulfillmentMethod: "PICKUP", status: "READY",
  }],
  query: { status: "READY", page: 1 },
  totalCount: 30,
  totalPages: 2,
};

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  history.replaceState(null, "", "/");
});

it("pauses pagination while search is pending and applies the query on page one without stealing focus", async () => {
  vi.useFakeTimers();
  history.replaceState({ index: 2 }, "", "/orders?status=READY");
  const fetchResults = vi.fn().mockResolvedValue(Response.json({
    ...initial, query: { ...initial.query, search: "ckclb" }, totalCount: 1, totalPages: 1,
  }));
  vi.stubGlobal("fetch", fetchResults);
  render(<OrderList initial={initial} />);
  const input = screen.getByRole("searchbox");
  fireEvent.keyDown(document.body, { key: "/" });
  expect(document.activeElement).toBe(input);
  const next = screen.getByRole("link", { name: "Next" });
  expect(next.getAttribute("href")).toBe("/orders?status=READY&page=2");
  fireEvent.change(input, { target: { value: "ckclb" } });
  fireEvent.click(next);
  expect(next.hasAttribute("href")).toBe(false);
  expect(location.search).toBe("?status=READY");

  await act(() => vi.advanceTimersByTimeAsync(300));
  expect(fetchResults).toHaveBeenCalledWith("/orders?status=READY&search=ckclb", expect.anything());
  expect(screen.getByRole("status").textContent).toBe("1 order found");
  expect(document.activeElement).toBe(input);
  expect(history.state.index).toBe(2);
});

it("does not start a new search or apply a stale response while Astro is navigating back", async () => {
  vi.useFakeTimers();
  history.replaceState({ index: 2 }, "", "/orders?status=READY");
  let resolveSearch!: (response: Response) => void;
  const fetchResults = vi.fn<typeof fetch>().mockReturnValue(new Promise((resolve) => {
    resolveSearch = resolve;
  }));
  vi.stubGlobal("fetch", fetchResults);
  render(<OrderList initial={initial} />);
  const input = screen.getByRole("searchbox");
  fireEvent.change(input, { target: { value: "first" } });
  await act(() => vi.advanceTimersByTimeAsync(300));
  history.replaceState({ index: 1 }, "", "/orders?status=CONFIRMED");
  window.dispatchEvent(new PopStateEvent("popstate"));
  document.dispatchEvent(new Event("astro:before-preparation"));
  fireEvent.change(input, { target: { value: "second" } });
  fireEvent.submit(input.closest("form")!);
  await act(() => vi.advanceTimersByTimeAsync(300));
  await act(async () => resolveSearch(Response.json({ ...initial, orders: [], totalCount: 0 })));
  expect(fetchResults).toHaveBeenCalledTimes(1);
  expect(fetchResults.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  expect(location.search).toBe("?status=CONFIRMED");
  expect(screen.getByText("Holiday order")).toBeTruthy();
});
