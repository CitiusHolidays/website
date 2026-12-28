import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "../_generated/api";
import schema from "../schema";
import { modules } from "../test.setup";

const ISSUER = "https://assign-query-teams.test";
const NOW = 1000;

async function setup() {
  const t = convexTest({ modules, schema });
  const seeded = await t.run(async (ctx) => {
    const insertStaff = async (name: string, roles: ("Admin" | "Contracting" | "Ticketing")[]) =>
      await ctx.db.insert("staffUsers", {
        active: true,
        authUserId: roles.includes("Admin") ? `${ISSUER}|admin` : undefined,
        createdAt: NOW,
        email: "",
        emailNormalized: "",
        name,
        roles,
        updatedAt: NOW,
      });
    const insertQuery = async (
      queryCode: string,
      team: {
        contractingOwnerId?: string;
        contractingOwnerName?: string;
        ticketingOwnerId?: string;
        ticketingOwnerName?: string;
        ticketingScope?: "Both" | "Domestic" | "International" | "Not required";
      } = {}
    ) =>
      await ctx.db.insert("queries", {
        clientName: `${queryCode} client`,
        contractingStatus: "Query Received",
        createdAt: NOW,
        createdBy: `${ISSUER}|admin`,
        paxCount: 1,
        queryCode,
        queryType: "FIT",
        salesStatus: "Proposal in discussion",
        travelType: "Domestic Travel",
        updatedAt: NOW,
        ...team,
      });
    const [admin, contractingA, ticketingA, contractingB, contractingC, ticketingC] =
      await Promise.all([
        insertStaff("Admin", ["Admin"]),
        insertStaff("Contracting A", ["Contracting"]),
        insertStaff("Ticketing A", ["Ticketing"]),
        insertStaff("Contracting B", ["Contracting"]),
        insertStaff("Contracting C", ["Contracting"]),
        insertStaff("Ticketing C", ["Ticketing"]),
      ]);
    const [queryA, queryB, queryC] = await Promise.all([
      insertQuery("Q-A", {
        contractingOwnerId: contractingA,
        contractingOwnerName: "Contracting A",
        ticketingOwnerId: ticketingA,
        ticketingOwnerName: "Ticketing A",
        ticketingScope: "Both",
      }),
      insertQuery("Q-B"),
      insertQuery("Q-C", {
        contractingOwnerId: contractingC,
        contractingOwnerName: "Contracting C",
        ticketingOwnerId: ticketingC,
        ticketingOwnerName: "Ticketing C",
        ticketingScope: "International",
      }),
    ]);
    return {
      admin,
      contractingB,
      contractingC,
      queryA,
      queryB,
      queryC,
      ticketingC,
    };
  });
  const actor = t.withIdentity({
    issuer: ISSUER,
    subject: "admin",
    tokenIdentifier: `${ISSUER}|admin`,
  });
  const queryRow = async (id: typeof seeded.queryA) =>
    await t.run(async (ctx) => await ctx.db.get("queries", id));
  return { actor, queryRow, ...seeded };
}

test("switching to an unassigned Query writes only the changes from its own form", async () => {
  const { actor, contractingB, queryA, queryB, queryRow } = await setup();
  const beforeA = await queryRow(queryA);

  await actor.mutation(api.crm.queries.assignQueryTeams, {
    contractingStaffId: contractingB,
    queryId: queryB,
    seen: { contractingStaffId: "", ticketingScope: "" },
    ticketingScope: "Domestic",
  });

  const assigned = await queryRow(queryB);
  expect(assigned).toMatchObject({
    contractingOwnerId: contractingB,
    contractingOwnerName: "Contracting B",
    contractingStatus: "Query Received",
    ticketingScope: "Domestic",
  });
  expect(assigned?.ticketingOwnerId).toBeUndefined();
  expect(assigned?.ticketingOwnerName).toBeUndefined();
  expect(await queryRow(queryA)).toEqual(beforeA);
});

test("switching to Query C changes only its edited field and keeps its own team", async () => {
  const { actor, contractingC, queryC, queryRow, ticketingC } = await setup();

  await actor.mutation(api.crm.queries.assignQueryTeams, {
    queryId: queryC,
    seen: { ticketingScope: "International" },
    ticketingScope: "Both",
  });

  expect(await queryRow(queryC)).toMatchObject({
    contractingOwnerId: contractingC,
    contractingOwnerName: "Contracting C",
    ticketingOwnerId: ticketingC,
    ticketingOwnerName: "Ticketing C",
    ticketingScope: "Both",
  });
});
