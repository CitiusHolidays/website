import { describe, expect, test } from "bun:test";
import { getNotificationHref } from "./notificationPaths";
import { buildModalInitial, isDeepLinkDataReady, resolveDeepLink } from "./notificationTargets";

describe("NotificationTargets", () => {
  test("Maps query notifications to team assignment on queries list", () => {
    expect(
      getNotificationHref({
        entityId: "query123",
        entityType: "query",
        title: "New query received",
      })
    ).toBe("/portal/queries?open=assignQueryTeams&id=query123");
    expect(
      getNotificationHref({
        entityId: "query123",
        entityType: "query",
        title: "Query ready for assignment",
      })
    ).toBe("/portal/queries?open=assignQueryTeams&id=query123");
  });

  test("Maps proposal review notifications to sales decision", () => {
    expect(
      getNotificationHref({
        entityId: "query123",
        entityType: "query",
        title: "Proposal ready for review",
      })
    ).toBe("/portal/queries?open=salesDecision&id=query123");
  });

  test("Maps confirmed orders to job card creation", () => {
    expect(
      getNotificationHref({
        entityId: "query123",
        entityType: "query",
        title: "Order confirmed",
      })
    ).toBe("/portal/accounts/job-cards?open=jobCard&queryId=query123");
    expect(
      getNotificationHref({
        entityId: "query123",
        entityType: "query",
        title: "Order confirmed — open Job Card",
      })
    ).toBe("/portal/accounts/job-cards?open=jobCard&queryId=query123");
    expect(
      getNotificationHref({
        entityId: "query123",
        entityType: "query",
        title: "Order confirmed — assign owners",
      })
    ).toBe("/portal/queries?open=query&id=query123");
  });

  test("Maps inbound intent notifications to the inbound lead review workspace", () => {
    expect(
      getNotificationHref({
        entityId: "inbound123",
        entityType: "inboundQueryIntent",
        title: "New inbound enquiry",
      })
    ).toBe("/portal/inbound-leads?open=inboundIntent&id=inbound123");
  });

  test("Maps job card notifications to the Job Card, and assignment ones to their form", () => {
    expect(
      getNotificationHref({
        entityId: "job123",
        entityType: "jobCard",
        title: "Job Card opened",
      })
    ).toBe("/portal/job-cards/job123");
    expect(
      getNotificationHref({
        entityId: "job123",
        entityType: "jobCard",
        title: "Assign contracting SPOC",
      })
    ).toBe("/portal/job-cards?open=assignContractingOwner&id=job123");
    expect(
      getNotificationHref({
        entityId: "job123",
        entityType: "jobCard",
        title: "Assign operations owner",
      })
    ).toBe("/portal/job-cards?open=assignOperationsOwner&id=job123");
    expect(
      getNotificationHref({
        entityId: "job123",
        entityType: "jobCard",
        title: "Assign ticketing owner",
      })
    ).toBe("/portal/job-cards?open=assignTicketingOwner&id=job123");
  });

  test("Maps Tour Manager allocation notifications to the assignment's Job Card", () => {
    for (const title of ["Tour Manager allocated", "Tour Manager allocation updated"]) {
      expect(
        getNotificationHref({ entityId: "assignment123", entityType: "tourManager", title })
      ).toBe("/portal/job-cards/tour-manager/assignment123");
    }
  });

  test("Builds proposal edit prefill with multi-query links", () => {
    const initial = buildModalInitial(
      "proposal",
      { entityId: "prop1", queryId: null },
      {
        proposals: [
          {
            airfarePerPax: 50,
            clientName: "Acme",
            id: "prop1",
            itinerarySummary: "5 days",
            landCostPerPax: 100,
            queries: [
              { id: "q1", paxCount: 4, queryCode: "QY-1" },
              { id: "q2", paxCount: 99, queryCode: "QY-2" },
            ],
            queryId: "q1",
            queryIds: ["q1", "q2"],
            sellingPrice: 200,
          },
        ],
      }
    );

    expect(initial).toMatchObject({
      entityId: "prop1",
      landCostPerPax: "100",
      paxCount: "4",
      queryId: "q1",
      queryIds: ["q1", "q2"],
    });
  });

  test("Builds query edit prefill from list rows", () => {
    const initial = buildModalInitial(
      "query",
      { entityId: "query123", queryId: null },
      {
        queries: [
          {
            budgetAmount: 1000,
            clientName: "Acme",
            contactMobile: "999",
            contactPerson: "Jane",
            destination: "Paris",
            id: "query123",
            notes: "VIP",
            paxCount: 12,
            queryType: "MICE",
            salesOwnerName: "Sam",
            source: "Client",
            travelEndDate: "2026-06-10",
            travelStartDate: "2026-06-01",
            travelType: "International Travel",
          },
        ],
      }
    );

    expect(initial).toMatchObject({
      budgetAmount: "1000",
      clientName: "Acme",
      entityId: "query123",
      paxCount: "12",
    });
  });

  test.each(["queryStatus", "salesDecision"])("A notice opens %s with its query named", (modal) => {
    const open = (row) =>
      buildModalInitial(
        modal,
        { entityId: "q1", queryId: null },
        { queries: [{ id: "q1", ...row }] }
      );

    expect(open({ clientName: "Acme", queryCode: "Q-0007" })._subject).toBe("Q-0007 · Acme");
    // The line is left out when there is nothing to say, so it is never half or "undefined".
    expect(open({ clientName: " ", queryCode: "Q-0007" })._subject).toBe("Q-0007");
    expect(open({})._subject).toBe("");
  });

  test("Waits for required collections before opening deep links", () => {
    expect(isDeepLinkDataReady("ticket", { tickets: undefined })).toBe(false);
    expect(isDeepLinkDataReady("ticket", { tickets: [] })).toBe(true);
  });

  test("BuildModalInitial returns null when deep-linked row is missing", () => {
    expect(
      buildModalInitial("query", { entityId: "missing", queryId: null }, { queries: [] })
    ).toBeNull();
  });

  test("Falls back to activity when metadata is missing", () => {
    expect(getNotificationHref({ entityId: "", entityType: "", title: "Test" })).toBe(
      "/portal/activity"
    );
  });

  test("ResolveDeepLink reports missing targets when id is absent", () => {
    expect(resolveDeepLink({ id: null, open: "jobCard" }, { queries: [] })).toEqual({
      status: "missing",
    });
    expect(
      resolveDeepLink({ id: null, open: "jobCard", queryId: "missing" }, { queries: [] })
    ).toEqual({
      status: "missing",
    });
  });
});
