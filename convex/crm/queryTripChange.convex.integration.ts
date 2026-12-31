import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";

const ISSUER = "https://trip-change.test";
const PEOPLE = {
  accounts: "Accounts",
  contracting: "Contracting",
  contractingHead: "Contracting Head",
  operationsHead: "Operations Head",
  sales: "Sales",
  ticketing: "Ticketing",
  ticketingHead: "Head of Ticketing",
} satisfies Record<string, Doc<"staffUsers">["roles"][number]>;
type Person = keyof typeof PEOPLE;
const DATES = { travelEndDate: "2027-03-15", travelStartDate: "2027-03-10" };
const NEW_DATES = { travelEndDate: "2027-03-25", travelStartDate: "2027-03-20" };

async function setup() {
  const t = convexTest({ modules, schema });
  const people = await t.run(async (ctx) => {
    const ids: [string, Id<"staffUsers">][] = [];
    for (const [person, role] of Object.entries(PEOPLE)) {
      ids.push([
        person,
        await ctx.db.insert("staffUsers", {
          active: true,
          authUserId: `${ISSUER}|${person}`,
          createdAt: 1,
          email: `${person}@example.invalid`,
          emailNormalized: `${person.toLowerCase()}@example.invalid`,
          name: person,
          roles: [role],
          updatedAt: 1,
        }),
      ]);
    }
    return ids;
  });
  const staff = new Map(people);
  const sales = t.withIdentity({
    issuer: ISSUER,
    subject: "sales",
    tokenIdentifier: `${ISSUER}|sales`,
  });
  const seed = async (fields: Partial<Doc<"queries">> = {}) =>
    await t.run(
      async (ctx) =>
        await ctx.db.insert("queries", {
          clientName: "Made-up client",
          contractingOwnerId: staff.get("contracting"),
          contractingStatus: "Proposal in progress",
          createdAt: 1,
          createdBy: `${ISSUER}|sales`,
          destination: "Baku",
          leadStage: "Proposal",
          paxCount: 10,
          queryCode: "Q-TRIP",
          queryType: "MICE",
          salesOwnerId: `${ISSUER}|sales`,
          salesStatus: "Proposal in discussion",
          ticketingOwnerId: staff.get("ticketing"),
          ticketingScope: "Both",
          travelType: "International Travel",
          updatedAt: 1,
          ...DATES,
          ...fields,
        })
    );
  /** Who hears what, as "person or role: title", with every body. */
  const told = async (queryId: Id<"queries">) => {
    const rows = await t.run(
      async (ctx) =>
        await ctx.db
          .query("notifications")
          .withIndex("by_entity", (q) => q.eq("entityType", "query").eq("entityId", queryId))
          .collect()
    );
    const names = new Map([...staff].map(([person, id]) => [String(id), person]));
    return {
      bodies: [...new Set(rows.map((row) => row.body))],
      who: rows
        .map((row) => names.get(String(row.recipientStaffId)) ?? row.recipientRole ?? "nobody")
        .sort(),
    };
  };
  const mail = async (queryId: Id<"queries">) =>
    await t.run(async (ctx) =>
      (await ctx.db.query("notificationEmailOutbox").collect())
        .filter((row) => row.entityId === String(queryId))
        .map((row) => row.recipient)
        .sort()
    );
  const read = async (queryId: Id<"queries">) =>
    await t.run(async (ctx) => await ctx.db.get("queries", queryId));
  const newest = async () => {
    const row = await t.run(async (ctx) => await ctx.db.query("queries").order("desc").first());
    if (!row) {
      throw new Error("No query was made");
    }
    return row._id;
  };
  return { mail, newest, read, sales, seed, staff, t, told };
}

const REVISION_AUDIENCE = [
  "contracting",
  "contractingHead",
  "operationsHead",
  "ticketing",
  "ticketingHead",
];

test("new dates typed into a query that is being priced act as the Sales decision", async () => {
  const { read, sales, seed, told } = await setup();
  const [edited, decided] = [await seed(), await seed()];

  await sales.mutation(api.crm.queries.update, { queryId: edited, ...NEW_DATES });
  await sales.mutation(api.crm.queries.applySalesDecision, {
    queryId: decided,
    salesStatus: "Date/Destination Change Required",
    ...NEW_DATES,
  });

  const [a, b] = await Promise.all([read(edited), read(decided)]);
  const outcome = (row: typeof a) => ({
    contractingStatus: row?.contractingStatus,
    leadStage: row?.leadStage,
    reassignToTeams: row?.reassignToTeams,
    salesStatus: row?.salesStatus,
    travelEndDate: row?.travelEndDate,
    travelStartDate: row?.travelStartDate,
  });
  expect(outcome(a)).toEqual({
    contractingStatus: "Proposal in progress",
    leadStage: "Negotiation",
    reassignToTeams: true,
    salesStatus: "Date/Destination Change Required",
    ...NEW_DATES,
  });
  expect(outcome(a)).toEqual(outcome(b));
  const notices = await told(edited);
  expect(notices.bodies).toEqual((await told(decided)).bodies);
  expect(notices.who).toEqual(REVISION_AUDIENCE);
  expect(notices.bodies).toEqual([
    "Q-TRIP needs a revised proposal. Destination: Baku → Baku. Travel dates: 10/03/2027 – 15/03/2027 → 20/03/2027 – 25/03/2027.",
  ]);
});

test.each([
  { destination: "Tbilisi" },
  { travelStartDate: "2027-03-11" },
  { travelEndDate: "2027-03-16" },
])("one save with %o tells each person once", async (change) => {
  const { read, sales, seed, told } = await setup();
  const queryId = await seed({ contractingStatus: "Proposal sent" });
  await sales.mutation(api.crm.queries.update, { notes: "Also a note", queryId, ...change });
  expect((await told(queryId)).who).toEqual(REVISION_AUDIENCE);
  expect(await read(queryId)).toMatchObject({
    ...change,
    contractingStatus: "Proposal in progress",
    notes: "Also a note",
    salesStatus: "Date/Destination Change Required",
  });
});

test("a query put back at Query Received with a proposal on it still counts as begun", async () => {
  const { read, sales, seed, t, told } = await setup();
  const queryId = await seed({ contractingStatus: "Query Received" });
  await t.run(async (ctx) => {
    const proposalId = await ctx.db.insert("proposals", {
      clientName: "Made-up client",
      createdAt: 1,
      createdBy: "fixture",
      preparedBy: "contracting",
      proposalCode: "P-TRIP",
      queryId,
      status: "Draft",
      updatedAt: 1,
    });
    await ctx.db.insert("proposalQueryLinks", {
      createdAt: 1,
      createdBy: "fixture",
      proposalId,
      queryId,
    });
  });
  await sales.mutation(api.crm.queries.update, { queryId, ...NEW_DATES });
  expect((await read(queryId))?.salesStatus).toBe("Date/Destination Change Required");
  expect((await told(queryId)).who).toEqual(REVISION_AUDIENCE);
});

test("before any work has begun the people assigned are told and no status moves", async () => {
  const { read, sales, seed, told } = await setup();
  const queryId = await seed({ contractingStatus: "Query Received" });
  await sales.mutation(api.crm.queries.update, { destination: "Tbilisi", queryId });
  expect(await read(queryId)).toMatchObject({
    contractingStatus: "Query Received",
    leadStage: "Proposal",
    salesStatus: "Proposal in discussion",
  });
  expect(await told(queryId)).toEqual({
    bodies: [
      "Q-TRIP was changed by sales. Destination: Baku → Tbilisi. Travel dates: 10/03/2027 – 15/03/2027 → 10/03/2027 – 15/03/2027.",
    ],
    who: ["contracting", "ticketing"],
  });
});

test.each(["Order Confirmed", "Order Lost"] as const)(
  "%s stays as it is and the people assigned are told",
  async (status) => {
    const { read, sales, seed, staff, told } = await setup();
    const queryId = await seed({
      contractingStatus: status,
      jobCardCreatorStaffId: staff.get("accounts"),
      salesStatus: status,
    });
    await sales.mutation(api.crm.queries.update, { queryId, ...NEW_DATES });
    expect(await read(queryId)).toMatchObject({
      contractingStatus: status,
      salesStatus: status,
      ...NEW_DATES,
    });
    expect((await told(queryId)).who).toEqual([
      "accounts",
      "contracting",
      // The trip still happens, and there is no Job Card yet.
      ...(status === "Order Confirmed" ? ["operationsHead"] : []),
      "ticketing",
    ]);
  }
);

test("saving the same values, or another field, tells nobody", async () => {
  const { mail, read, sales, seed, told } = await setup();
  const queryId = await seed();
  await sales.mutation(api.crm.queries.update, { destination: " Baku ", queryId, ...DATES });
  await sales.mutation(api.crm.queries.update, { notes: "Vegetarian group", queryId });
  expect((await told(queryId)).who).toEqual([]);
  expect(await mail(queryId)).toEqual([]);
  expect((await read(queryId))?.salesStatus).toBe("Proposal in discussion");
});

test("new dates on a Job Card tell the people assigned to it, but not whoever typed them", async () => {
  const { sales, seed, staff, t } = await setup();
  const queryId = await seed({
    contractingStatus: "Order Confirmed",
    salesStatus: "Order Confirmed",
  });
  const jobCardId = await t.run(
    async (ctx) =>
      await ctx.db.insert("jobCards", {
        clientName: "Made-up client",
        confirmedPax: 4,
        contractingOwnerId: staff.get("contracting"),
        createdAt: 1,
        createdBy: "fixture",
        destination: "Baku",
        jobCode: "JC-TRIP",
        operationsOwnerId: staff.get("operationsHead"),
        queryId,
        status: "Open",
        ticketingOwnerId: staff.get("ticketing"),
        updatedAt: 1,
        ...DATES,
      })
  );
  const operations = t.withIdentity({
    issuer: ISSUER,
    subject: "operationsHead",
    tokenIdentifier: `${ISSUER}|operationsHead`,
  });
  const notices = async () =>
    await t.run(
      async (ctx) =>
        await ctx.db
          .query("notifications")
          .withIndex("by_entity", (q) => q.eq("entityType", "jobCard").eq("entityId", jobCardId))
          .collect()
    );
  await operations.mutation(api.crm.jobCards.update, { jobCardId, ...DATES });
  expect(await notices()).toEqual([]);
  await operations.mutation(api.crm.jobCards.update, { jobCardId, ...NEW_DATES });
  const rows = await notices();
  expect(new Set(rows.map((row) => row.recipientStaffId))).toEqual(
    new Set([staff.get("contracting"), staff.get("ticketing")])
  );
  expect(rows[0].body).toContain("10/03/2027 – 15/03/2027 → 20/03/2027 – 25/03/2027");
  await expect(sales.mutation(api.crm.jobCards.update, { jobCardId, ...DATES })).rejects.toThrow(
    "FORBIDDEN"
  );
});

const NEW_QUERY = {
  clientName: "Made-up client",
  paxCount: 4,
  queryType: "MICE",
  travelType: "Domestic Travel",
} as const;
const personMail = (person: Person) => `${person.toLowerCase()}@example.invalid`;

test("a new query with a blank Ticketing Scope tells the Head of Ticketing, once", async () => {
  const { mail, newest, sales, staff, told } = await setup();
  await sales.mutation(api.crm.queries.create, NEW_QUERY);
  const queryId = await newest();
  const first = await told(queryId);
  expect(first.who).toEqual(["Head of Ticketing", "contractingHead", "operationsHead"]);
  expect(first.bodies.filter((body) => body.endsWith("Ticketing Scope is not set."))).toHaveLength(
    1
  );
  expect(await mail(queryId)).not.toContain(personMail("ticketingHead"));

  await sales.mutation(api.crm.queries.assignQueryTeams, {
    contractingStaffId: String(staff.get("contracting")),
    queryId,
    ticketingScope: "Domestic",
  });
  // From here on it is a ticketing query, and the Head of Ticketing hears as before.
  const titles = await titlesFor(await toldRows(queryId), staff.get("ticketingHead"));
  expect(titles).toEqual(["Assign Ticketing SPOC"]);

  async function toldRows(id: Id<"queries">) {
    return await sales.run(
      async (ctx) =>
        await ctx.db
          .query("notifications")
          .withIndex("by_entity", (q) => q.eq("entityType", "query").eq("entityId", id))
          .collect()
    );
  }
});

function titlesFor(rows: Doc<"notifications">[], staffId: Id<"staffUsers"> | undefined) {
  return rows.filter((row) => row.recipientStaffId === staffId).map((row) => row.title);
}

test("a new query that needs no ticketing does not tell the Head of Ticketing", async () => {
  const { mail, newest, sales, staff, told } = await setup();
  await sales.mutation(api.crm.queries.create, {
    ...NEW_QUERY,
    contractingStaffId: String(staff.get("contracting")),
    ticketingScope: "Not required",
  });
  const queryId = await newest();
  expect((await told(queryId)).who).not.toContain("ticketingHead");
  expect(await mail(queryId)).not.toContain(personMail("ticketingHead"));
});

test("a new head count on a priced query tells Contracting and Ticketing in the app, once", async () => {
  const { mail, sales, seed, told } = await setup();
  const queryId = await seed();
  await sales.mutation(api.crm.queries.update, { paxCount: 24, queryId });
  await sales.mutation(api.crm.queries.update, { paxCount: 24, queryId });
  expect(await told(queryId)).toEqual({
    bodies: ["Q-TRIP was changed by sales. Pax: 10 → 24."],
    who: ["contracting", "ticketing"],
  });
  expect(await mail(queryId)).toEqual([]);
});

test.each([
  ["nobody has priced", { contractingStatus: "Query Received" }],
  ["is lost", { contractingStatus: "Order Lost", salesStatus: "Order Lost" }],
] as const)("a new head count on a query that %s tells nobody", async (_when, fields) => {
  const { sales, seed, told } = await setup();
  const queryId = await seed(fields);
  await sales.mutation(api.crm.queries.update, { paxCount: 24, queryId });
  expect((await told(queryId)).who).toEqual([]);
});

test("a new price on a proposal Sales already has tells the Sales owner in the app", async () => {
  const { mail, seed, staff, t, told } = await setup();
  const queryId = await seed();
  const contracting = t.withIdentity({
    issuer: ISSUER,
    subject: "contracting",
    tokenIdentifier: `${ISSUER}|contracting`,
  });
  const { id: proposalId } = await contracting.mutation(api.crm.proposals.create, {
    clientName: "Made-up client",
    itinerarySummary: "Five nights",
    landCostPerPax: 2000,
    queryIds: [queryId],
    sellingPrice: 2500,
  });
  const edit = (fields: { itinerarySummary?: string; sellingPrice?: number }) =>
    contracting.mutation(api.crm.proposals.update, { proposalId, ...fields });
  const heard = async () => {
    const rows = await t.run(async (ctx) =>
      (await ctx.db.query("notifications").collect()).filter(
        (row) => row.title === "Proposal price changed"
      )
    );
    return rows.map((row) => [row.recipientStaffId, row.body]);
  };
  await edit({ sellingPrice: 2600 });
  expect(await heard()).toEqual([]);

  const proposal = await t.run((ctx) => ctx.db.get("proposals", proposalId));
  await contracting.mutation(api.crm.proposals.sendToSales, {
    commandId: crypto.randomUUID(),
    proposalId,
    proposalRevision: proposal?.proposalRevision ?? 1,
    queryId,
  });
  const before = await mail(queryId);
  await edit({ itinerarySummary: "Six nights" });
  expect(await heard()).toEqual([]);
  await edit({ sellingPrice: 2800 });
  await edit({ sellingPrice: 2800 });
  const rows = await heard();
  expect(rows).toHaveLength(1);
  expect(rows[0]?.[0]).toBe(staff.get("sales"));
  expect(rows[0]?.[1]).toMatch(/2,600.*2,800/);
  expect(await mail(queryId)).toEqual(before);
  expect((await told(queryId)).who).toContain("sales");
});
