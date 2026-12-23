import { describe, expect, test } from "bun:test";
import { fromPartial } from "@total-typescript/shoehorn";
import type { Id } from "../_generated/dataModel";
import {
  canEditProposalRecord,
  canSeeProposalRecord,
  canSeeQueryRecord,
  type PortalAccess,
} from "./lib";
import { canSeeEveryJobCard, canSeeJobCardRecord } from "./lib/recordScope";
import { ALL_ROLES } from "./lib/rolePolicy";

function access(overrides: Partial<PortalAccess>): PortalAccess {
  return {
    allowed: true,
    email: "staff@citiusholidays.com",
    name: "Staff User",
    permissions: [],
    roles: ["Ticketing"],
    ...overrides,
  };
}

describe("Sales flow record visibility", () => {
  test("Ticketing SPOC sees assigned query", () => {
    // SAFETY: This test controls the asserted value at the framework boundary below.
    const staffId = fromPartial<Id<"staffUsers">>("staff_ticketing");
    const viewer = access({
      permissions: ["view:queries", "view:proposals"],
      roles: ["Ticketing"],
      staffId,
    });
    const query = {
      queryCode: "Q-0001",
      queryType: "FIT",
      ticketingOwnerId: staffId,
      ticketingOwnerName: "Staff User",
    };

    expect(canSeeQueryRecord(viewer, query)).toBe(true);
  });

  test("Ticketing user does not see unassigned queries", () => {
    const viewer = access({
      permissions: ["view:queries", "view:proposals"],
      roles: ["Ticketing"],
      // SAFETY: This test controls the asserted value at the framework boundary below.
      staffId: fromPartial<Id<"staffUsers">>("staff_ticketing"),
    });
    const query = {
      queryCode: "Q-0002",
      queryType: "FIT",
      salesOwnerName: "Other Sales",
    };

    expect(canSeeQueryRecord(viewer, query)).toBe(false);
  });

  test("Head of ticketing sees department queries", () => {
    const viewer = access({
      permissions: ["view:queries", "view:proposals"],
      roles: ["Head of Ticketing"],
    });
    const query = {
      queryCode: "Q-0003",
      queryType: "FIT",
      salesOwnerName: "Other Sales",
    };

    expect(canSeeQueryRecord(viewer, query)).toBe(true);
  });

  test("Proposal visibility follows linked query assignment", () => {
    // SAFETY: This test controls the asserted value at the framework boundary below.
    const staffId = fromPartial<Id<"staffUsers">>("staff_ticketing");
    const viewer = access({
      permissions: ["view:queries", "view:proposals"],
      roles: ["Ticketing"],
      staffId,
    });
    const linkedQuery = {
      queryCode: "Q-0004",
      queryType: "FIT",
      ticketingOwnerId: staffId,
      ticketingOwnerName: "Staff User",
    };
    const proposal = {
      preparedBy: "Contracting User",
      proposalCode: "P-0001",
    };

    expect(canSeeProposalRecord(viewer, proposal, linkedQuery)).toBe(true);
  });

  test("Ticketing SPOC can edit assigned proposal costing", () => {
    // SAFETY: This test controls the asserted value at the framework boundary below.
    const staffId = fromPartial<Id<"staffUsers">>("staff_ticketing");
    const viewer = access({
      permissions: ["manage:proposals"],
      roles: ["Ticketing"],
      staffId,
    });
    const linkedQuery = {
      ticketingOwnerId: staffId,
      ticketingOwnerName: "Staff User",
    };
    const proposal = { preparedBy: "Contracting User" };

    expect(canEditProposalRecord(viewer, proposal, [linkedQuery])).toBe(true);
  });

  test("Accounts head sees department queries", () => {
    const viewer = access({
      permissions: ["view:queries"],
      roles: ["Accounts Head"],
    });
    const query = {
      queryCode: "Q-0005",
      queryType: "FIT",
      salesOwnerName: "Other Sales",
    };

    expect(canSeeQueryRecord(viewer, query)).toBe(true);
  });
});

describe("Seeing every Job Card", () => {
  // Nothing on this Job Card belongs to the viewer.
  const strangersJob = { createdBy: "auth_other", queryType: "MICE" };
  const pairs = ALL_ROLES.flatMap((first) => ALL_ROLES.map((second) => [first, second]));

  test("is true for exactly the roles that open a stranger's Job Card without its query", () => {
    for (const roles of pairs) {
      const viewer = access({ authUserId: "auth_viewer", roles });
      expect({ every: canSeeEveryJobCard(viewer), roles }).toEqual({
        every: canSeeJobCardRecord(viewer, strangersJob, null),
        roles,
      });
    }
  });

  test("is never true for an external tour manager's login or a Cement role", () => {
    for (const role of ALL_ROLES) {
      expect(canSeeEveryJobCard(access({ externalTourManager: true, roles: [role] }))).toBe(false);
    }
    expect(canSeeEveryJobCard(access({ roles: ["Accounts", "Sales Cement"] }))).toBe(false);
  });
});
