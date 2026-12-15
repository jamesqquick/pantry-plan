// @vitest-environment jsdom

import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { OrderListResult } from "@/features/orders/order-list.server";
import OrderList from "./OrderList.astro";

it("renders order rows, GET controls, and filter-preserving links without hydration", async () => {
  const results: OrderListResult = {
    orders: [{
      id: "order", name: "Holiday order", customerName: "Cake Club", itemCount: 1, totalCostCents: 1000,
      dueDate: "2026-12-03", dueTime: null, fulfillmentMethod: "PICKUP", status: "READY",
    }],
    query: {
      search: "ckclb", status: "READY", date: "custom", startDate: "2026-12-01", endDate: "2026-12-05",
      sort: "created-asc", page: 2,
    },
    totalCount: 55,
    totalPages: 3,
  };
  const astro = await AstroContainer.create();
  astro.addServerRenderer({
    name: "@astrojs/react",
    renderer: {
      check: async () => true,
      renderToStaticMarkup: async (component, props) => ({
        html: renderToStaticMarkup(createElement(component as ComponentType, props)),
      }),
    },
  });

  const html = await astro.renderToString(OrderList, { props: results });
  const rendered = new DOMParser().parseFromString(html, "text/html");
  expect(rendered.querySelector("astro-island")).toBeNull();
  expect(rendered.querySelector('ul[aria-label="Orders"] a[href="/orders/order"]')?.textContent).toContain("Cake Club");
  expect(rendered.querySelector('[role="status"]')?.textContent).toContain("55 orders found");
  expect(rendered.querySelector('a[href="/orders?sort=created-asc"]')?.textContent?.trim()).toBe("Clear search and filters");

  const form = rendered.querySelector("form")!;
  expect(form.getAttribute("action")).toBe("/orders");
  expect(form.method).toBe("get");
  const submitButtons = form.querySelectorAll('button[type="submit"]');
  expect(submitButtons).toHaveLength(1);
  expect(submitButtons[0].textContent?.trim()).toBe("Apply filters");
  expect(submitButtons[0].hasAttribute("data-list-search-submit")).toBe(true);
  expect(Object.fromEntries(new FormData(form))).toMatchObject({
    search: "ckclb", status: "READY", date: "custom", startDate: "2026-12-01", endDate: "2026-12-05",
    sort: "created-asc",
  });
  expect(new FormData(form).has("page")).toBe(false);

  const pageParams = (rel: string) => new URL(
    rendered.querySelector(`a[rel="${rel}"]`)!.getAttribute("href")!,
    "https://quickpantry.app",
  ).searchParams;
  expect(Object.fromEntries(pageParams("next"))).toMatchObject({
    search: "ckclb", status: "READY", date: "custom", startDate: "2026-12-01", endDate: "2026-12-05",
    sort: "created-asc", page: "3",
  });
  expect(pageParams("prev").has("page")).toBe(false);
});
