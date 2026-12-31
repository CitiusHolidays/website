import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";

// Synthetic data only. Who hears of a change to a trip, how often, and by which way.
const ISSUER = "https://trip-notices.test";
const DATES = { travelEndDate: "2027-03-15", travelStartDate: "2027-03-10" };
const NEW_DATES = { travelEndDate: "2027-03-25", travelStartDate: "2027-03-20" };
const CHANGED = "Travel dates or destination changed";
type Role = Doc<"staffUsers">["roles"][number];
interface Person {
  emailAlertRoles?: Role[];
  roles: Role[];
}

async function office<Name extends string>(people: Record<Name, Person>) {
  const t = convexTest({ modules, schema });
  const made = await t.run(async (ctx) => {
    const ids: [string, Id<"staffUsers">][] = [];
    for (const [name, person] of Object.entries<Person>(people)) {
      ids.push([
        name,
        await ctx.db.insert("staffUsers", {
          active: true,
          authUserId: `${ISSUER}|${name}`,
          createdAt: 1,
          email: `${name}@example.invalid`,
          emailNormalized: `${name}@example.invalid`,
          name,
          updatedAt: 1,
          ...person,
        }),
      ]);
    }
    return ids;
  });
  const staff = new Map(made);
  const names = new Map([...staff].map(([name, id]) => [String(id), name]));
  const idOf = (name: Name) => {
    const found = staff.get(name);
    if (!found) {
      throw new Error(`Nobody is called ${name}`);
    }
    return found;
  };
  return {
    as: (name: Name) =>
      t.withIdentity({ issuer: ISSUER, subject: name, tokenIdentifier: `${ISSUER}|${name}` }),
    /** Who has a bell, as "person: title". */
    bells: () =>
      t.run(async (ctx) =>
        (await ctx.db.query("notifications").collect())
          .map(
            (row) => `${names.get(String(row.recipientStaffId)) ?? row.recipientRole}: ${row.title}`
          )
          .sort()
      ),
    bodies: () =>
      t.run(async (ctx) => (await ctx.db.query("notifications").collect()).map((row) => row.body)),
    idOf,
    job: (fields: Partial<Doc<"jobCards">> = {}) =>
      t.run((ctx) =>
        ctx.db.insert("jobCards", {
          clientName: "Made-up client",
          confirmedPax: 10,
          createdAt: 1,
          createdBy: "someone",
          jobCode: "JC-1",
          queryType: "MICE",
          status: "Open",
          updatedAt: 1,
          ...DATES,
          ...fields,
        })
      ),
    mail: () =>
      t.run(async (ctx) =>
        (await ctx.db.query("notificationEmailOutbox").collect())
          .map((row) => String(row.recipient).split("@")[0])
          .sort()
      ),
    query: (fields: Partial<Doc<"queries">> = {}) =>
      t.run((ctx) =>
        ctx.db.insert("queries", {
          clientName: "Made-up client",
          contractingStatus: "Proposal in progress",
          createdAt: 1,
          createdBy: `${ISSUER}|sales`,
          destination: "Baku",
          leadStage: "Proposal",
          paxCount: 10,
          queryCode: "Q-1",
          queryType: "MICE",
          salesOwnerId: `${ISSUER}|sales`,
          salesStatus: "Proposal in discussion",
          ticketingScope: "Both",
          travelType: "International Travel",
          updatedAt: 1,
          ...DATES,
          ...fields,
        })
      ),
    t,
  };
}

const TEAM = {
  accounts: { roles: ["Accounts"] },
  contracting: { roles: ["Contracting"] },
  contractingHead: { roles: ["Contracting Head"] },
  operations: { roles: ["Operations"] },
  operationsHead: { roles: ["Operations Head"] },
  sales: { roles: ["Sales"] },
  ticketing: { roles: ["Ticketing"] },
  ticketingHead: { roles: ["Head of Ticketing"] },
} satisfies Record<string, Person>;

describe("New dates on a query whose work has begun", () => {
  test("reach somebody who holds two parts once", async () => {
    const o = await office({
      alerts: { emailAlertRoles: ["Contracting Head", "Operations Head"], roles: ["Directors"] },
      head: { roles: ["Contracting Head", "Operations Head"] },
      sales: { roles: ["Sales"] },
    });
    const queryId = await o.query({ contractingOwnerId: o.idOf("head") });
    await o.as("sales").mutation(api.crm.queries.update, { queryId, ...NEW_DATES });
    expect(await o.bells()).toEqual(["head: Revise proposal"]);
    expect(await o.mail()).toEqual([]);
  });

  test("do not come back to whoever typed them", async () => {
    const o = await office({
      director: { roles: ["Directors", "Contracting Head"] },
      sales: { roles: ["Sales"] },
    });
    const queryId = await o.query({ contractingOwnerId: o.idOf("director") });
    await o.as("director").mutation(api.crm.queries.update, { queryId, ...NEW_DATES });
    expect(await o.bells()).toEqual([]);
    expect(await o.mail()).toEqual([]);
  });

  test("reach the Head of Ticketing by bell while the scope is blank, and say that it is", async () => {
    const o = await office(TEAM);
    const queryId = await o.query({
      contractingOwnerId: o.idOf("contracting"),
      ticketingScope: undefined,
    });
    await o.as("sales").mutation(api.crm.queries.update, { queryId, ...NEW_DATES });
    expect(await o.bells()).toContain("ticketingHead: Sales revision — ticketing oversight");
    expect((await o.bodies()).filter((body) => body.endsWith("Scope is not set."))).toHaveLength(1);
    expect(await o.mail()).toEqual([]);
  });

  test("leave the Head of Ticketing out when no ticketing is needed", async () => {
    const o = await office(TEAM);
    const queryId = await o.query({ ticketingScope: "Not required" });
    await o.as("sales").mutation(api.crm.queries.update, { queryId, ...NEW_DATES });
    expect((await o.bells()).filter((bell) => bell.startsWith("ticketing"))).toEqual([]);
  });
});

test.each([
  ["with other dates", NEW_DATES, true],
  ["as it was", {}, false],
] as const)(
  "an order confirmed %s: everybody told of it hears that too, in the app",
  async (_, edit, changed) => {
    const o = await office(TEAM);
    const queryId = await o.query({
      contractingOwnerId: o.idOf("contracting"),
      ticketingOwnerId: o.idOf("ticketing"),
    });
    const { id: proposalId } = await o.as("contracting").mutation(api.crm.proposals.create, {
      clientName: "Made-up client",
      itinerarySummary: "Five nights",
      landCostPerPax: 10,
      queryIds: [queryId],
      sellingPrice: 20,
    });
    await o.as("contracting").mutation(api.crm.proposals.sendToSales, {
      commandId: crypto.randomUUID(),
      proposalId,
      proposalRevision: 1,
      queryId,
    });
    await o.as("sales").mutation(api.crm.queries.applySalesDecision, {
      commandId: crypto.randomUUID(),
      confirmedPax: 10,
      proposalId,
      proposalRevision: 1,
      queryId,
      salesStatus: "Order Confirmed",
      ...edit,
    });
    const told = (await o.bells()).filter((bell) => bell.endsWith(CHANGED));
    const everybody = [
      "accounts",
      "contracting",
      "contractingHead",
      "operationsHead",
      "ticketing",
      "ticketingHead",
    ];
    expect(told).toEqual(changed ? everybody.map((name) => `${name}: ${CHANGED}`) : []);
  }
);

describe("Changes that are told in the app only", () => {
  const confirmed = {
    contractingStatus: "Order Confirmed",
    salesStatus: "Order Confirmed",
  } as const;

  test("new dates on a confirmed query reach the Operations SPOC of its Job Card", async () => {
    const o = await office(TEAM);
    const queryId = await o.query({ ...confirmed, contractingOwnerId: o.idOf("contracting") });
    await o.job({ operationsOwnerId: o.idOf("operations"), queryId });
    await o.as("sales").mutation(api.crm.queries.update, { queryId, ...NEW_DATES });
    expect(await o.bells()).toEqual([`contracting: ${CHANGED}`, `operations: ${CHANGED}`]);
    expect(await o.mail()).toEqual([]);
  });

  test("and the Operations Head while there is no Job Card", async () => {
    const o = await office(TEAM);
    const queryId = await o.query(confirmed);
    await o.as("sales").mutation(api.crm.queries.update, { queryId, ...NEW_DATES });
    expect(await o.bells()).toEqual([`operationsHead: ${CHANGED}`]);
    expect(await o.mail()).toEqual([]);
  });

  test("new dates on Travel in Series reach its SPOCs once, not whoever typed them", async () => {
    const o = await office(TEAM);
    const jobCardId = await o.job({
      contractingOwnerId: o.idOf("contracting"),
      operationsOwnerId: o.idOf("operationsHead"),
      ticketingOwnerId: o.idOf("ticketing"),
    });
    const { id: travelBatchId } = await o
      .as("operationsHead")
      .mutation(api.crm.jobCards.createTravelBatch, { confirmedPax: 5, jobCardId });
    const before = await o.bells();
    const save = () =>
      o
        .as("operationsHead")
        .mutation(api.crm.jobCards.updateTravelBatch, { travelBatchId, ...NEW_DATES });
    await save();
    await save();
    expect(before).toEqual([]);
    expect(await o.bells()).toEqual([`contracting: ${CHANGED}`, `ticketing: ${CHANGED}`]);
    expect(await o.mail()).toEqual([]);
  });

  test("another Tour Manager on a Job Card, or none, reaches its SPOCs", async () => {
    const o = await office({ ...TEAM, admin: { roles: ["Admin"] } });
    const jobCardId = await o.job({ operationsOwnerId: o.idOf("operations") });
    const told = async () =>
      (await o.t.run((ctx) => ctx.db.query("notifications").collect()))
        .filter((row) => row.title === "Tour Manager changed")
        .map((row) => row.body.split("Tour Manager: ")[1]);
    const add = (name: string) =>
      o.as("admin").mutation(api.crm.ops.createTourManager, { jobCardId, name });
    await add("Asha");
    const { id: tourManagerId } = await add("Ravi");
    await o.as("admin").mutation(api.crm.ops.updateTourManager, { notes: "Calls", tourManagerId });
    await o.as("admin").mutation(api.crm.ops.updateTourManager, { jobCardId: "", tourManagerId });
    expect(await told()).toEqual(["Not set → Asha.", "Asha → Ravi.", "Ravi → Asha."]);
    expect(await o.mail()).toEqual([]);
  });
});
