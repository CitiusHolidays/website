import { describe, expect, test } from "bun:test";
import { FIGURES } from "@convex/crm/figureLists";
import {
  buildDashboardKpiHref,
  buildDashboardListUrl,
  buildQueryTypeTileHref,
  buildUrgentActionHref,
  buildUrgentViewAllHref,
} from "./dashboardLinks.js";
import { getListFilterConfig } from "./listFilterConfig";
import { PORTAL_ROUTES } from "./portalRouteManifest";

function parsed(url) {
  return new URL(url, "https://portal.test");
}

describe("DashboardLinks", () => {
  test("Builds KPI hrefs with date range and list filter params", () => {
    const range = { from: "2026-01-01", to: "2026-01-31" };
    const proposalsUrl = parsed(buildDashboardKpiHref("proposalsSent", range));

    expect(proposalsUrl.pathname).toBe("/portal/proposals");
    expect(proposalsUrl.searchParams.get("from")).toBe("2026-01-01");
    expect(proposalsUrl.searchParams.get("to")).toBe("2026-01-31");
    expect(proposalsUrl.searchParams.get("f_status")).toBe("Sent");

    const activeUrl = parsed(buildDashboardKpiHref("activeQueries", range));
    expect(activeUrl.pathname).toBe("/portal/queries");
    expect(activeUrl.searchParams.get("f_show")).toBe("active");
    expect(activeUrl.searchParams.get("from")).toBe("2026-01-01");

    const jobCardsUrl = parsed(buildDashboardKpiHref("jobCardsOpen", range));
    expect(jobCardsUrl.pathname).toBe("/portal/job-cards");
    expect(jobCardsUrl.searchParams.get("f_show")).toBe("open");
  });

  test("Total revenue opens every invoice, not the outstanding payments", () => {
    expect(buildDashboardKpiHref("revenuePipeline")).toBe("/portal/finance?tab=invoices");
    expect(buildDashboardKpiHref("outstanding")).toBe("/portal/finance?f_show=unpaid");
  });

  test("Every figure's page knows each filter its link sets, so none is dropped from the address", () => {
    const oldPages = [];
    for (const { filters, view } of Object.values(FIGURES)) {
      if (!Object.hasOwn(PORTAL_ROUTES, view)) {
        // The old address reads `f_show` and goes on to People with a filter of its own.
        oldPages.push(`${view} ${Object.entries(filters).flat().join(" ")}`);
        continue;
      }
      const config = getListFilterConfig(view);
      for (const [field, value] of Object.entries(filters)) {
        const options = config.find((definition) => definition.field === field)?.options ?? [];
        expect([view, field, options.some((option) => option.value === value)]).toEqual([
          view,
          field,
          true,
        ]);
      }
    }
    expect(oldPages.sort()).toEqual([
      "travellers show detailsMissing",
      "travellers show visaNotReady",
      "travellers show withoutHotel",
      "travellers show withoutPassport",
      "travellers show withoutTourManager",
      "visa show pending",
    ]);
  });

  test("Builds dashboard list urls with filters and deep-link params", () => {
    const url = parsed(
      buildDashboardListUrl({
        deepLink: { open: "jobCard", queryId: "query_1" },
        listFilters: { status: "Open" },
        view: "accounts-job-cards",
      })
    );

    expect(url.pathname).toBe("/portal/accounts/job-cards");
    expect(url.searchParams.get("f_status")).toBe("Open");
    expect(url.searchParams.get("open")).toBe("jobCard");
    expect(url.searchParams.get("queryId")).toBe("query_1");
  });

  test("Prefers server-built urgent action hrefs", () => {
    expect(
      buildUrgentActionHref({
        entityId: "invoice_1",
        entityType: "invoice",
        href: "/portal/finance",
        id: "invoice_1",
        type: "finance",
      })
    ).toBe("/portal/finance");
  });

  test("Falls back to notification-style urgent action links", () => {
    expect(
      buildUrgentActionHref({
        entityId: "query_1",
        entityType: "query",
        id: "query_1",
        type: "accounts",
      })
    ).toBe("/portal/accounts/job-cards?open=jobCard&queryId=query_1");
  });

  test("Builds query type tile hrefs with bucket filters", () => {
    const url = parsed(buildQueryTypeTileHref("closed", "MICE"));

    expect(url.pathname).toBe("/portal/queries");
    expect(url.searchParams.get("f_queryType")).toBe("MICE");
    expect(url.searchParams.get("f_salesStatus")).toBe("Order Lost");
  });

  test("Builds view-all hrefs for urgent action groups", () => {
    const url = parsed(buildUrgentViewAllHref("ticketing"));

    expect(url.pathname).toBe("/portal/tickets");
    expect(url.searchParams.get("f_show")).toBe("attention");
  });
});
