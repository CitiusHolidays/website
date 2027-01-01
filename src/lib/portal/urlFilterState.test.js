import { describe, expect, test } from "bun:test";
import { getListFilterConfig } from "./listFilterConfig.js";
import { RECORD_KINDS } from "./recordLink";
import {
  hasAnyFilterState,
  parseUrlFilterState,
  serializeUrlFilterState,
} from "./urlFilterState.js";

describe("UrlFilterState", () => {
  const config = getListFilterConfig("queries");

  test("Round-trips search, dates, job card, and status filters", () => {
    const params = new URLSearchParams({
      f_queryType: "MICE",
      f_salesStatus: "Inquiry",
      from: "2026-01-01",
      jc: "job1",
      q: "acme",
      to: "2026-01-31",
    });
    const parsed = parseUrlFilterState(params, config);
    expect(parsed.search).toBe("acme");
    expect(parsed.dateRange).toEqual({ from: "2026-01-01", to: "2026-01-31" });
    expect(parsed.jobCardFilter).toBe("job1");
    expect(parsed.listFilters).toEqual({
      queryType: "MICE",
      salesStatus: "Inquiry",
    });

    const serialized = serializeUrlFilterState(parsed, config);
    expect(serialized.get("q")).toBe("acme");
    expect(serialized.get("from")).toBe("2026-01-01");
    expect(serialized.get("to")).toBe("2026-01-31");
    expect(serialized.get("jc")).toBe("job1");
    expect(serialized.get("f_salesStatus")).toBe("Inquiry");
    expect(serialized.get("f_queryType")).toBe("MICE");
  });

  test("Drops list filters not in config", () => {
    const params = new URLSearchParams({
      f_salesStatus: "Inquiry",
      f_unknownField: "x",
    });
    const parsed = parseUrlFilterState(params, config);
    expect(parsed.listFilters).toEqual({ salesStatus: "Inquiry" });
  });

  test("Preserves deep-link params while modal is open", () => {
    const incoming = new URLSearchParams("open=query&id=q1&q=acme");
    const serialized = serializeUrlFilterState(
      {
        dateRange: { from: "", to: "" },
        jobCardFilter: "",
        listFilters: {},
        search: "acme",
      },
      config,
      { preserveDeepLink: true, searchParams: incoming }
    );
    expect(serialized.get("open")).toBe("query");
    expect(serialized.get("id")).toBe("q1");
    expect(serialized.get("q")).toBe("acme");
  });

  test("Keeps the link of every kind of record while a filter changes", () => {
    const state = {
      dateRange: { from: "", to: "" },
      jobCardFilter: "",
      listFilters: {},
      search: "new",
    };
    const lost = RECORD_KINDS.filter((kind) => {
      const written = serializeUrlFilterState(state, config, {
        preserveDeepLink: true,
        searchParams: new URLSearchParams({ id: "r-1", open: kind }),
      });
      return written.get("open") !== kind || written.get("id") !== "r-1";
    });
    expect(lost).toEqual([]);
  });

  test("Preserves recognized Flights tabs and entity deep links for every filter writer", () => {
    const incoming = new URLSearchParams("tab=pnrs&open=ticket&id=t1&q=old&f_unknownField=stale");
    const serialized = serializeUrlFilterState(
      {
        dateRange: { from: "2026-07-01", to: "2026-07-31" },
        jobCardFilter: "jc1",
        listFilters: { queryType: "MICE", unknownField: "stale" },
        search: "new",
      },
      config,
      { preserveRouteContext: true, searchParams: incoming }
    );

    expect(serialized.get("tab")).toBe("pnrs");
    expect(serialized.get("open")).toBe("ticket");
    expect(serialized.get("id")).toBe("t1");
    expect(serialized.get("q")).toBe("new");
    expect(serialized.get("f_unknownField")).toBeNull();
  });

  test("Keeps the Sales Queries calendar and its month for every filter writer", () => {
    const state = {
      dateRange: { from: "", to: "" },
      jobCardFilter: "",
      listFilters: {},
      search: "Kerala",
    };
    const write = (address, options) =>
      serializeUrlFilterState(state, config, {
        ...options,
        searchParams: new URLSearchParams(address),
      }).toString();
    expect(write("tab=calendar&month=2027-03", { preserveRouteContext: true })).toBe(
      "q=Kerala&tab=calendar&month=2027-03"
    );
    expect(write("tab=calendar&month=2027-03&open=query&id=q1", { preserveTab: true })).toBe(
      "q=Kerala&tab=calendar&month=2027-03"
    );
    expect(write("tab=calendar&month=soon", { preserveTab: true })).toBe("q=Kerala&tab=calendar");
    expect(write("tab=invoices&month=2027-03", { preserveTab: true })).toBe(
      "q=Kerala&tab=invoices"
    );
    expect(write("tab=pnrs", { preserveTab: true })).toBe("q=Kerala&tab=pnrs");
    expect(write("month=2027-03", { preserveTab: true })).toBe("q=Kerala");
    expect(write("tab=rooming", { preserveTab: true })).toBe("q=Kerala");
  });

  test("Drops unknown route context while retaining a valid tab", () => {
    const incoming = new URLSearchParams("tab=schedule&open=madeUp&id=x");
    const serialized = serializeUrlFilterState(
      {
        dateRange: { from: "", to: "" },
        jobCardFilter: "",
        listFilters: {},
        search: "",
      },
      config,
      { preserveRouteContext: true, searchParams: incoming }
    );

    expect(serialized.get("tab")).toBe("schedule");
    expect(serialized.get("open")).toBeNull();
    expect(serialized.get("id")).toBeNull();
  });

  test("HasAnyFilterState detects active filters", () => {
    expect(
      hasAnyFilterState({
        dateRange: { from: "", to: "" },
        jobCardFilter: "",
        listFilters: {},
        search: "",
      })
    ).toBe(false);
    expect(
      hasAnyFilterState({
        dateRange: { from: "", to: "" },
        jobCardFilter: "",
        listFilters: {},
        search: "acme",
      })
    ).toBe(true);
  });
});
