import { describe, expect, test } from "bun:test";
import { ConvexError } from "convex/values";
import {
  assertConfirmedQueryIsTerminal,
  buildQueryStatusNotificationPlan,
  buildQueryStatusPatch,
  type QueryStatusArgs,
} from "./queries";
import { describeTripDetailsChange } from "./queryStatusPolicy";

const baseCurrent = {
  contractingOwnerId: "staff_contracting",
  contractingStatus: "Proposal sent",
  leadStage: "Proposal",
  queryCode: "Q-0001",
  salesStatus: "Proposal in discussion",
  ticketingOwnerId: "staff_ticketing",
};

function patch(args: QueryStatusArgs) {
  return buildQueryStatusPatch({
    args: { queryId: "queries_1", ...args },
    now: 1000,
  });
}

describe("Query status transitions", () => {
  test("Keeps Order Confirmed terminal so the immutable offer cannot be replaced", () => {
    const current = {
      contractingStatus: "Order Confirmed",
      salesStatus: "Order Confirmed",
    };
    expect(() =>
      assertConfirmedQueryIsTerminal(current, {
        queryId: "query_1",
        salesStatus: "Date/Destination Change Required",
      })
    ).toThrow("This Query is already Order Confirmed. That is final");
    expect(() =>
      assertConfirmedQueryIsTerminal(current, {
        queryId: "query_1",
        salesStatus: "Order Confirmed",
      })
    ).toThrow("This Query is already Order Confirmed. That is final");
    expect(() =>
      assertConfirmedQueryIsTerminal(
        {
          contractingStatus: "Order Confirmed",
          salesStatus: "Proposal in discussion",
        },
        {
          queryId: "query_1",
          salesStatus: "Order Lost",
        }
      )
    ).toThrow("This Query is already Order Confirmed. That is final");
  });

  test("Maps Sales Decision outcomes to canonical status transitions", () => {
    expect(patch({ salesStatus: "Proposal in discussion" })).toMatchObject({
      leadStage: "Proposal",
      reassignToTeams: false,
      salesStatus: "Proposal in discussion",
    });
    expect(patch({ salesStatus: "Date/Destination Change Required" })).toMatchObject({
      contractingStatus: "Proposal in progress",
      leadStage: "Negotiation",
      reassignToTeams: true,
      salesStatus: "Date/Destination Change Required",
    });
    expect(
      patch({
        commandId: "66666666-6666-4666-8666-666666666666",
        proposalId: "proposal_1",
        proposalRevision: 1,
        salesStatus: "Order Confirmed",
      })
    ).toMatchObject({
      confirmedAt: 1000,
      contractingStatus: "Order Confirmed",
      leadStage: "Confirmation",
      reassignToTeams: false,
      salesStatus: "Order Confirmed",
    });
  });

  test("Keeps Order Lost sales-only and requires a lost reason", () => {
    expect(() => patch({ salesStatus: "Order Lost" })).toThrow(
      new ConvexError("Select a lost reason.")
    );
    expect(() => patch({ contractingStatus: "Order Lost" })).toThrow(
      new ConvexError("Only Sales can confirm or lose an order, with Sales Decision.")
    );
    expect(patch({ lostReason: "Competition", salesStatus: "Order Lost" })).toMatchObject({
      contractingStatus: "Order Lost",
      leadStage: "Lost",
      lostReason: "Competition",
      lostReasonOther: "",
      reassignToTeams: false,
      salesStatus: "Order Lost",
    });
  });

  test("Date/Destination Change Required returns assigned Contracting and Ticketing queues", () => {
    const result = patch({ salesStatus: "Date/Destination Change Required" });

    expect(result.contractingStatus).toBe("Proposal in progress");
    expect(result.leadStage).toBe("Negotiation");
    expect(result.salesStatus).toBe("Date/Destination Change Required");
    expect(result.reassignToTeams).toBe(true);
  });

  test("Plans revision notifications for assigned SPOCs only", () => {
    const revisionBody = "Q-0001 needs a revised proposal. Destination: Not set → Baku.";
    expect(
      buildQueryStatusNotificationPlan({
        args: {
          destination: "Baku",
          queryId: "queries_1",
          salesStatus: "Date/Destination Change Required",
        },
        current: baseCurrent,
        isNewlyConfirmed: false,
        wasConfirmed: false,
      })
    ).toEqual({
      notifyJobCardCreators: false,
      notifyOrderConfirmedWorkflow: false,
      ownerNotifications: [
        {
          assignmentField: "contractingOwnerId",
          body: revisionBody,
          ownerId: "staff_contracting",
          title: "Revise proposal",
        },
        {
          assignmentField: "ticketingOwnerId",
          body: revisionBody,
          ownerId: "staff_ticketing",
          title: "Revise proposal costing",
        },
      ],
      roleNotifications: [
        {
          body: revisionBody,
          roles: ["Head of Ticketing"],
          title: "Sales revision — ticketing oversight",
        },
        {
          body: revisionBody,
          roles: ["Contracting Head"],
          title: "Sales revision — contracting oversight",
        },
        {
          body: revisionBody,
          roles: ["Operations Head"],
          title: "Sales revision — operations oversight",
        },
      ],
    });
  });
});

test("lost-query notices reach the assigned SPOC and head without waking unused Ticketing", () => {
  const plan = buildQueryStatusNotificationPlan({
    args: { queryId: "queries_1", salesStatus: "Order Lost" },
    current: { ...baseCurrent, ticketingScope: "Not required" },
    isNewlyConfirmed: false,
    wasConfirmed: false,
  });
  expect(plan.ownerNotifications.map((notice) => notice.ownerId)).toEqual(["staff_contracting"]);
  expect(plan.roleNotifications.map((notice) => notice.roles)).toEqual([["Contracting Head"]]);
});

describe("describeTripDetailsChange", () => {
  const trip = { destination: "Baku", travelEndDate: "2027-03-15", travelStartDate: "2027-03-10" };
  test.each([
    [
      { travelStartDate: "2027-03-11" },
      "Travel dates: 10/03/2027 – 15/03/2027 → 11/03/2027 – 15/03/2027.",
    ],
    [
      { travelEndDate: "2027-03-16" },
      "Travel dates: 10/03/2027 – 15/03/2027 → 10/03/2027 – 16/03/2027.",
    ],
    [{ destination: "Tbilisi" }, "Destination: Baku → Tbilisi."],
    [{ destination: "" }, "Destination: Baku → Not set."],
    [{ ...trip, destination: " Baku " }, ""],
    [
      { destination: "Tbilisi", travelEndDate: "", travelStartDate: "" },
      "Destination: Baku → Tbilisi. Travel dates: 10/03/2027 – 15/03/2027 → Not set.",
    ],
  ])("Names only what %j changes", (edit, text) => {
    expect(describeTripDetailsChange(trip, edit)).toBe(text);
  });

  test("Says the dates of a one-day trip that gets its last day", () => {
    const day = { destination: "Baku", travelStartDate: "2027-03-10" };
    expect(describeTripDetailsChange(day, { travelEndDate: "2027-03-10" })).toBe(
      "Travel dates: 10/03/2027."
    );
  });
});
