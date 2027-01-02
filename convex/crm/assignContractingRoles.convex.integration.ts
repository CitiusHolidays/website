import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";

/**
 * Who may choose the contracting person of a query (owner, 1 January 2027): not the Head of Ticketing,
 * also when it is sent past the form, which never shows them that choice. Synthetic people only.
 */
const ISSUER = "https://assign-contracting.test";
const NOW = 1000;
type Roles = Doc<"staffUsers">["roles"];

async function queryFor(roles: Roles, { isAssigned = false } = {}) {
  const t = convexTest({ modules, schema });
  const ids = await t.run(async (ctx) => {
    const addStaff = (name: string, staffRoles: Roles) =>
      ctx.db.insert("staffUsers", {
        active: true,
        authUserId: `${ISSUER}|${name}`,
        createdAt: NOW,
        email: "",
        emailNormalized: "",
        name,
        roles: staffRoles,
        updatedAt: NOW,
      });
    const [old, next, ticketing] = await Promise.all([
      addStaff("Old Contact", ["Contracting"]),
      addStaff("New Contact", ["Contracting"]),
      addStaff("Ticketing Contact", ["Ticketing"]),
      addStaff("caller", roles),
    ]);
    const queryId = await ctx.db.insert("queries", {
      clientName: "Acme",
      contractingOwnerId: isAssigned ? old : undefined,
      contractingOwnerName: isAssigned ? "Old Contact" : undefined,
      contractingStatus: "Query Received",
      createdAt: NOW,
      createdBy: `${ISSUER}|caller`,
      paxCount: 1,
      queryCode: "Q-TEST",
      queryType: "FIT",
      salesOwnerId: `${ISSUER}|caller`,
      salesStatus: "Proposal in discussion",
      submittedToContractingAt: NOW,
      travelType: "Domestic Travel",
      updatedAt: NOW,
    });
    return { next, old, queryId, ticketing };
  });
  const actor = t.withIdentity({
    issuer: ISSUER,
    subject: "caller",
    tokenIdentifier: `${ISSUER}|caller`,
  });
  const everything = () =>
    t.run(async (ctx) => ({
      assignments: await ctx.db.query("contractingAssignments").collect(),
      logs: await ctx.db.query("activityLogs").collect(),
      notifications: await ctx.db.query("notifications").collect(),
      query: await ctx.db.get("queries", ids.queryId),
    }));
  const assign = (fields: {
    contractingStaffId?: string;
    ticketingScope?: "Domestic";
    ticketingStaffId?: string;
  }) => actor.mutation(api.crm.queries.assignQueryTeams, { queryId: ids.queryId, ...fields });
  return { ...ids, actor, assign, everything };
}

describe("the Head of Ticketing", () => {
  test.each([false, true])(
    "is refused a contracting person, and nothing is written (assigned: %s)",
    async (isAssigned) => {
      const { actor, assign, everything, next, old, queryId, ticketing } = await queryFor(
        ["Head of Ticketing"],
        { isAssigned }
      );
      const before = await everything();
      const both = { ticketingScope: "Domestic", ticketingStaffId: ticketing } as const;
      for (const contractingStaffId of [next, old]) {
        // biome-ignore lint/performance/noAwaitInLoops: each try stands alone.
        await expect(assign({ ...both, contractingStaffId })).rejects.toThrow("ticketing only");
        await expect(assign({ contractingStaffId })).rejects.toThrow("ticketing only");
      }
      await expect(
        actor.mutation(api.crm.queries.assignContracting, { queryId, staffId: next })
      ).rejects.toThrow();
      expect(await everything()).toEqual(before);
    }
  );

  test("assigns ticketing as before, and the contracting person stays", async () => {
    const { assign, everything, old, ticketing } = await queryFor(["Head of Ticketing"], {
      isAssigned: true,
    });
    await assign({ ticketingScope: "Domestic", ticketingStaffId: ticketing });
    expect((await everything()).query).toMatchObject({
      contractingOwnerId: old,
      ticketingOwnerId: ticketing,
      ticketingScope: "Domestic",
    });
  });
});

describe("somebody with a second role keeps what each role may do", () => {
  test.each<[Roles]>([
    [["Head of Ticketing", "Contracting Head"]],
    [["Head of Ticketing", "Operations Head"]],
    [["Head of Ticketing", "Directors"]],
  ])("%s changes both", async (roles) => {
    const { assign, everything, next, ticketing } = await queryFor(roles, { isAssigned: true });
    await assign({ contractingStaffId: next, ticketingStaffId: ticketing });
    expect((await everything()).query).toMatchObject({
      contractingOwnerId: next,
      ticketingOwnerId: ticketing,
    });
  });

  test("Sales with it gives a new query its first team, and does not change one that has", async () => {
    const roles: Roles = ["Head of Ticketing", "Sales"];
    const fresh = await queryFor(roles);
    await fresh.assign({
      contractingStaffId: fresh.next,
      ticketingScope: "Domestic",
      ticketingStaffId: fresh.ticketing,
    });
    expect((await fresh.everything()).query).toMatchObject({
      contractingOwnerId: fresh.next,
      ticketingOwnerId: fresh.ticketing,
    });
    const taken = await queryFor(roles, { isAssigned: true });
    await expect(
      taken.assign({ contractingStaffId: taken.next, ticketingScope: "Domestic" })
    ).rejects.toThrow("Only heads can reassign");
  });
});
