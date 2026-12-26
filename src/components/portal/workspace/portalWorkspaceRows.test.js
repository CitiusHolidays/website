import { describe, expect, test } from "bun:test";
import { getListFilterConfig } from "@/lib/portal/listFilterConfig";
import { getFilterDateRangeError } from "@/lib/portal/periodFilter";
import { buildPortalWorkspaceRows } from "./portalWorkspaceRows";

function workspaceRowsInput(overrides = {}) {
  return {
    activity: [],
    approvals: [],
    dateRange: { from: null, to: null },
    expenses: [],
    flightItinerary: [],
    hotels: [],
    invoices: [],
    jobCardFilter: "",
    jobCards: [],
    leaves: [],
    listFilterConfig: [],
    listFilters: {},
    notifications: [],
    pagination: {},
    pnrs: [],
    proposals: [],
    queries: [],
    search: "",
    seats: [],
    staff: [],
    team: [],
    tickets: [],
    tourManagers: [],
    travellersWithPassportExpiry: [],
    view: "queries",
    visas: [],
    ...overrides,
  };
}

describe("Portal workspace rows", () => {
  test("Finds a seat by its traveller, its number or its Job Card", () => {
    const seats = [
      { id: "seat_1", jobCode: "JC-1", seatNumber: "14C", travellerName: "Meera Iyer" },
      { id: "seat_2", jobCode: "JC-2", seatNumber: "15A", travellerName: "Arjun Rao" },
    ];
    const found = (search) =>
      buildPortalWorkspaceRows(
        workspaceRowsInput({ search, seats, view: "seat-allocation" })
      ).filteredSeats.map((row) => row.id);
    expect([found("meera"), found("15a"), found("jc-1"), found("nobody")]).toEqual([
      ["seat_1"],
      ["seat_2"],
      ["seat_1"],
      [],
    ]);
  });

  test("Filters passports by details check, and leaves the list whole for someone who may not", () => {
    const passport = (id, passportCheckStatus, hasPassportScan) => ({
      fullName: id,
      hasPassportScan,
      id,
      passportCheckStatus,
    });
    const listed = (travellersWithPassportExpiry, canViewPassportScans) =>
      buildPortalWorkspaceRows(
        workspaceRowsInput({
          listFilterConfig: getListFilterConfig("passport", { canViewPassportScans }),
          listFilters: { passportCheckStatus: "pending" },
          travellersWithPassportExpiry,
          view: "passport",
        })
      ).filteredPassportTravellers.map((row) => row.id);
    const office = [
      passport("scanned", "pending", true),
      passport("nothing yet", "pending", false),
      passport("done", "verified", true),
    ];
    expect(listed(office, true)).toEqual(["scanned"]);
    // Their rows have no check at all, so a shared link must not empty the list.
    const blank = [passport("a", "", false), passport("b", "", false)];
    expect(listed(blank, false)).toEqual(["a", "b"]);
  });

  test("Filters query rows by date, status, and search", () => {
    const rows = buildPortalWorkspaceRows(
      workspaceRowsInput({
        dateRange: { from: "2026-01-01", to: "2026-01-31" },
        listFilterConfig: getListFilterConfig("queries"),
        listFilters: { queryType: "Corporate" },
        queries: [
          {
            _creationTime: 1,
            _id: "queries_1",
            clientName: "Acme Industries",
            createdAt: "2026-01-10",
            destination: "Delhi",
            queryCode: "Q-001",
            queryType: "Corporate",
            salesOwnerName: "Nisha",
          },
          {
            _creationTime: 2,
            _id: "queries_2",
            clientName: "Pilgrim Group",
            createdAt: "2026-01-12",
            destination: "Varanasi",
            queryCode: "Q-002",
            queryType: "Pilgrimage",
            salesOwnerName: "Raj",
          },
          {
            _creationTime: 3,
            _id: "queries_3",
            clientName: "Acme Old",
            createdAt: "2025-12-31",
            destination: "Mumbai",
            queryCode: "Q-003",
            queryType: "Corporate",
            salesOwnerName: "Nisha",
          },
        ],
        search: "acme",
        view: "queries",
      })
    );

    expect(rows.filteredQueries.map((row) => row.queryCode)).toEqual(["Q-001"]);
    expect(rows.viewResultCount).toBe(1);
  });

  test("Filters proposal and job card rows", () => {
    const proposalRows = buildPortalWorkspaceRows(
      workspaceRowsInput({
        listFilterConfig: getListFilterConfig("proposals"),
        listFilters: { status: "Draft" },
        proposals: [
          {
            _creationTime: 1,
            _id: "proposals_1",
            clientName: "Acme Industries",
            createdAt: "2026-02-01",
            preparedBy: "Nisha",
            proposalCode: "P-001",
            status: "Draft",
          },
          {
            _creationTime: 2,
            _id: "proposals_2",
            clientName: "Acme Industries",
            createdAt: "2026-02-01",
            preparedBy: "Nisha",
            proposalCode: "P-002",
            status: "Sent",
          },
        ],
        search: "P-001",
        view: "proposals",
      })
    );
    const jobCardRows = buildPortalWorkspaceRows(
      workspaceRowsInput({
        jobCards: [
          {
            _creationTime: 1,
            _id: "jobCards_1",
            clientName: "Acme Industries",
            createdAt: "2026-02-01",
            destination: "Delhi",
            jobCode: "JC-001",
            status: "Active",
          },
          {
            _creationTime: 2,
            _id: "jobCards_2",
            clientName: "Beta Industries",
            createdAt: "2026-02-01",
            destination: "Goa",
            jobCode: "JC-002",
            status: "Closed",
          },
        ],
        listFilterConfig: getListFilterConfig("job-cards"),
        listFilters: { status: "Active" },
        search: "acme",
        view: "job-cards",
      })
    );

    expect(proposalRows.filteredProposals.map((row) => row.proposalCode)).toEqual(["P-001"]);
    expect(jobCardRows.filteredJobCards.map((row) => row.jobCode)).toEqual(["JC-001"]);
  });

  test("Reports inverted date ranges without reordering them", () => {
    const dateRange = { from: "2026-03-31", to: "2026-03-01" };
    const rows = buildPortalWorkspaceRows(
      workspaceRowsInput({
        dateRange,
        queries: [
          {
            _creationTime: 1,
            _id: "queries_1",
            clientName: "Before",
            createdAt: "2026-02-01",
            queryCode: "Q-001",
          },
          {
            _creationTime: 2,
            _id: "queries_2",
            clientName: "After",
            createdAt: "2026-04-01",
            queryCode: "Q-002",
          },
        ],
        view: "queries",
      })
    );

    expect(getFilterDateRangeError(dateRange)).toBe("From must be on or before To.");
    expect(rows.filteredQueries.map((row) => row.queryCode)).toEqual(["Q-001", "Q-002"]);
  });
});

test("a date filter carried from another workspace cannot hide unread notifications", () => {
  const rows = buildPortalWorkspaceRows(
    workspaceRowsInput({
      dateRange: { from: "2026-10-01", to: "2026-10-31" },
      notifications: [
        { createdAt: "2026-06-15", id: "old-unread", readAt: null, title: "Still needs review" },
      ],
      view: "activity",
    })
  );
  expect(rows.periodFiltered.notifications.map((row) => row.id)).toEqual(["old-unread"]);
});
