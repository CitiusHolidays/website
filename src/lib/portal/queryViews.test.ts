import { describe, expect, test } from "bun:test";
import { isQueryCalendarOpen, queryViewHrefs } from "./queryViews";
import { calendarMonthParam } from "./urlFilterState";

const filters = {
  dateRange: { from: "2026-12-01", to: "" },
  jobCardFilter: "",
  listFilters: { contractingStatus: "Proposal sent", queryType: "MICE", salesStatus: "Order Lost" },
  search: "Kerala",
};

describe("Sales Queries views in the URL", () => {
  test("Only Sales Queries opens the calendar", () => {
    const params = new URLSearchParams("tab=calendar");
    expect(isQueryCalendarOpen("queries", params)).toBe(true);
    expect(isQueryCalendarOpen("queries", new URLSearchParams("tab=hotels"))).toBe(false);
    expect(isQueryCalendarOpen("hotels", params)).toBe(false);
  });

  test("An unreadable month is ignored", () => {
    expect(calendarMonthParam(new URLSearchParams("month=2027-03"))).toBe("2027-03");
    expect(calendarMonthParam(new URLSearchParams("month=2027-13"))).toBeNull();
    expect(calendarMonthParam(new URLSearchParams())).toBeNull();
  });

  test("List, calendar and board all keep every filter", () => {
    const hrefs = queryViewHrefs(filters);
    const list = new URL(hrefs.list, "https://citius.test");
    expect(list.pathname).toBe("/portal/queries");
    expect(Object.fromEntries(list.searchParams)).toEqual({
      f_contractingStatus: "Proposal sent",
      f_queryType: "MICE",
      f_salesStatus: "Order Lost",
      from: "2026-12-01",
      q: "Kerala",
    });
    expect(hrefs.calendar).toBe(`${hrefs.list}&tab=calendar`);
    const board = new URL(hrefs.board, "https://citius.test");
    expect(board.pathname).toBe("/portal/pipeline");
    expect(board.search).toBe(list.search);
  });

  test("Lost picked as a stage on the board is the lost history in the list", () => {
    const hrefs = queryViewHrefs({
      dateRange: {},
      jobCardFilter: "",
      listFilters: { leadStage: "Lost" },
      search: "",
    });
    expect(hrefs.list).toBe("/portal/queries?f_salesStatus=Order+Lost");
  });

  test("Without filters the addresses stay short", () => {
    expect(
      queryViewHrefs({
        dateRange: { from: null, to: null },
        jobCardFilter: "",
        listFilters: {},
        search: " ",
      })
    ).toEqual({
      board: "/portal/pipeline",
      calendar: "/portal/queries?tab=calendar",
      list: "/portal/queries",
    });
  });
});
