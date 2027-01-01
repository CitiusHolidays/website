import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { saved } from "../../test-helpers/saved";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";

/**
 * The owner decides who gets an email and when. Every list below was written by the website as it was
 * on 31 December 2026, before the new notices, which are in the app only. Two steps differ, by the
 * owner's word of that day: a second invitation of the same colleague to a proposal sends nothing, and
 * a staff address corrected before the first invitation gets the only one. A third
 * difference needs the owner first.
 */
const ISSUER = "https://emails-stay.test";
const DATES = { travelEndDate: "2027-03-15", travelStartDate: "2027-03-10" };
const NEW_DATES = { travelEndDate: "2027-03-25", travelStartDate: "2027-03-20" };
type Step = () => Promise<object> | Promise<void>;
type Fields<Table extends "jobCards" | "queries"> = Partial<Doc<Table>>;

const PEOPLE = {
  accounts: { roles: ["Accounts"] },
  accountsHead: { roles: ["Accounts Head"] },
  admin: { roles: ["Admin"] },
  // Gets the copies of three heads by an alert setting, and holds none of their roles.
  alerts: {
    emailAlertRoles: ["Contracting Head", "Head of Ticketing", "Operations Head"],
    roles: ["Directors"],
  },
  contracting: { roles: ["Contracting"] },
  contractingHead: { roles: ["Contracting Head"] },
  finance: { roles: ["Finance"] },
  hr: { roles: ["HR"] },
  operations: { roles: ["Operations"] },
  operationsHead: { roles: ["Operations Head"] },
  sales: { roles: ["Sales"] },
  ticketing: { roles: ["Ticketing"] },
  ticketingHead: { roles: ["Head of Ticketing"] },
} satisfies Record<string, Partial<Doc<"staffUsers">>>;
type Name = keyof typeof PEOPLE;

beforeEach(() => {
  // Nothing scheduled runs, so the queue keeps what each step put there.
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse("2026-12-31T06:00:00Z"));
});
afterEach(() => vi.useRealTimers());

async function office() {
  const t = convexTest({ modules, schema });
  rateLimiterTest.register(t, "rateLimiter");
  const made = await t.run(async (ctx) => {
    const ids: [string, Id<"staffUsers">][] = [];
    for (const [name, person] of Object.entries<Partial<Doc<"staffUsers">>>(PEOPLE)) {
      ids.push([
        name,
        await ctx.db.insert("staffUsers", {
          active: true,
          authUserId: `${ISSUER}|${name}`,
          createdAt: 1,
          email: `${name}@example.invalid`,
          emailNormalized: `${name.toLowerCase()}@example.invalid`,
          name,
          roles: [],
          updatedAt: 1,
          ...person,
        }),
      ]);
    }
    return ids;
  });
  const staff = new Map(made);
  const idOf = (name: Name) => {
    const found = staff.get(name);
    if (!found) {
      throw new Error(`Nobody is called ${name}`);
    }
    return found;
  };
  const names = new Map(
    Object.keys(PEOPLE).map((name) => [`${name.toLowerCase()}@example.invalid`, name])
  );
  const queued = () =>
    t.run(async (ctx) =>
      (await ctx.db.query("notificationEmailOutbox").collect()).map(
        (row) => `${names.get(row.recipient?.toLowerCase() ?? "") ?? "sent"}: ${row.title}`
      )
    );
  /** The emails that `step` puts in the queue, as "person: kind", one line for each. */
  const emails = async (step: Step) => {
    const before = (await queued()).length;
    await step();
    return (await queued()).slice(before).sort();
  };
  return {
    as: (name: Name) =>
      t.withIdentity({ issuer: ISSUER, subject: name, tokenIdentifier: `${ISSUER}|${name}` }),
    /** The emails of each step, taken one after the other. */
    each: async (steps: [string, Step][]) => {
      const lines: [string, string[]][] = [];
      for (const [name, step] of steps) {
        lines.push([name, await emails(step)]);
      }
      return Object.fromEntries(lines);
    },
    emails,
    idOf,
    job: (fields: Fields<"jobCards"> = {}) =>
      t.run((ctx) =>
        ctx.db.insert("jobCards", {
          clientName: "Made-up client",
          confirmedPax: 10,
          contractingOwnerId: idOf("contracting"),
          createdAt: 1,
          createdBy: "someone",
          jobCode: "JC-1",
          operationsOwnerId: idOf("operations"),
          queryType: "MICE",
          status: "Open",
          ticketingOwnerId: idOf("ticketing"),
          updatedAt: 1,
          ...DATES,
          ...fields,
        })
      ),
    query: (fields: Fields<"queries"> = {}) =>
      t.run((ctx) =>
        ctx.db.insert("queries", {
          clientName: "Made-up client",
          contractingOwnerId: idOf("contracting"),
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
          ticketingOwnerId: idOf("ticketing"),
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
type Decision = "Date/Destination Change Required" | "Order Lost";
type Office = Awaited<ReturnType<typeof office>>;

const BLANK = { ticketingOwnerId: undefined, ticketingScope: undefined };
const DECIDED = (status: "Order Confirmed" | "Order Lost") => ({
  contractingStatus: status,
  salesStatus: status,
});

test("new dates typed into a query", async () => {
  const o = await office();
  const edit = (fields: Fields<"queries">) => async () => {
    const queryId = await o.query({ jobCardCreatorStaffId: o.idOf("accounts"), ...fields });
    await o.as("sales").mutation(api.crm.queries.update, { queryId, ...NEW_DATES });
  };
  expect(
    await o.each([
      ["begun", edit({})],
      ["begun, blank scope", edit(BLANK)],
      ["confirmed", edit(DECIDED("Order Confirmed"))],
      ["lost", edit(DECIDED("Order Lost"))],
      ["not begun", edit({ contractingStatus: "Query Received" })],
      [
        "typed by a head who is SPOC",
        async () => {
          const queryId = await o.query({ contractingOwnerId: o.idOf("admin") });
          await o.as("admin").mutation(api.crm.queries.update, { destination: "Rome", queryId });
        },
      ],
    ])
  ).toMatchInlineSnapshot(`
    {
      "begun": [],
      "begun, blank scope": [],
      "confirmed": [],
      "lost": [],
      "not begun": [],
      "typed by a head who is SPOC": [],
    }
  `);
});

test("the Sales Decision", async () => {
  const o = await office();
  const decide =
    (salesStatus: Decision, fields: Fields<"queries"> = {}) =>
    async () => {
      const queryId = await o.query(fields);
      await o.as("sales").mutation(api.crm.queries.applySalesDecision, {
        queryId,
        salesStatus,
        ...(salesStatus === "Order Lost" ? { lostReason: "Price" } : NEW_DATES),
      });
    };
  const confirm = (edit: Partial<typeof NEW_DATES>) => async () => {
    const queryId = await o.query();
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
  };
  const revise = "Date/Destination Change Required";
  expect(
    await o.each([
      ["confirmed as it was", confirm({})],
      ["confirmed with other dates", confirm(NEW_DATES)],
      ["lost", decide("Order Lost")],
      ["new dates", decide(revise)],
      ["new dates, blank scope", decide(revise, BLANK)],
      [
        "new dates, SPOC is a head",
        decide(revise, { contractingOwnerId: o.idOf("contractingHead") }),
      ],
    ])
  ).toMatchInlineSnapshot(`
    {
      "confirmed as it was": [
        "accounts: Order confirmed — open Job Card",
        "accountsHead: Order confirmed — open Job Card",
        "alerts: Order confirmed — prepare operations",
        "contracting: Order confirmed on your query",
        "contractingHead: Order confirmed — prepare operations",
        "finance: Order confirmed",
        "operationsHead: Order confirmed — prepare operations",
        "sales: Proposal ready for review",
        "ticketing: Order confirmed on your query",
        "ticketingHead: Order confirmed — prepare operations",
      ],
      "confirmed with other dates": [
        "accounts: Order confirmed — open Job Card",
        "accountsHead: Order confirmed — open Job Card",
        "alerts: Order confirmed — prepare operations",
        "contracting: Order confirmed on your query",
        "contractingHead: Order confirmed — prepare operations",
        "finance: Order confirmed",
        "operationsHead: Order confirmed — prepare operations",
        "sales: Proposal ready for review",
        "ticketing: Order confirmed on your query",
        "ticketingHead: Order confirmed — prepare operations",
      ],
      "lost": [
        "alerts: Order lost",
        "contracting: Order lost on your query",
        "contractingHead: Order lost",
        "ticketing: Order lost on your query",
      ],
      "new dates": [
        "alerts: Sales revision — contracting oversight",
        "alerts: Sales revision — operations oversight",
        "alerts: Sales revision — ticketing oversight",
        "contracting: Revise proposal",
        "contractingHead: Sales revision — contracting oversight",
        "operationsHead: Sales revision — operations oversight",
        "ticketing: Revise proposal costing",
        "ticketingHead: Sales revision — ticketing oversight",
      ],
      "new dates, SPOC is a head": [
        "alerts: Sales revision — contracting oversight",
        "alerts: Sales revision — operations oversight",
        "alerts: Sales revision — ticketing oversight",
        "contractingHead: Revise proposal",
        "contractingHead: Sales revision — contracting oversight",
        "operationsHead: Sales revision — operations oversight",
        "ticketing: Revise proposal costing",
        "ticketingHead: Sales revision — ticketing oversight",
      ],
      "new dates, blank scope": [
        "alerts: Sales revision — contracting oversight",
        "alerts: Sales revision — operations oversight",
        "contracting: Revise proposal",
        "contractingHead: Sales revision — contracting oversight",
        "operationsHead: Sales revision — operations oversight",
      ],
    }
  `);
});

test("a new query and its team", async () => {
  const o = await office();
  const create = (fields: {
    contractingStaffId?: string;
    ticketingScope?: "Both" | "Not required";
  }) =>
    o.as("sales").mutation(api.crm.queries.create, {
      clientName: "Made-up client",
      paxCount: 4,
      queryType: "MICE",
      travelType: "International Travel",
      ...fields,
    });
  let queryId = "";
  const assign = (fields: { ticketingScope?: "Both"; ticketingStaffId?: string }) => () =>
    o.as("contractingHead").mutation(api.crm.queries.assignQueryTeams, {
      contractingStaffId: o.idOf("contracting"),
      queryId,
      ...fields,
    });
  expect(
    await o.each([
      [
        "created with a blank scope",
        async () => {
          queryId = (await create({})).id;
        },
      ],
      [
        "created with a scope",
        () => create({ contractingStaffId: o.idOf("contracting"), ticketingScope: "Both" }),
      ],
      [
        "created with no ticketing",
        () => create({ contractingStaffId: o.idOf("contracting"), ticketingScope: "Not required" }),
      ],
      ["then assigned, still blank", assign({})],
      ["then with a scope", assign({ ticketingScope: "Both" })],
      [
        "then with a Ticketing SPOC",
        assign({ ticketingScope: "Both", ticketingStaffId: o.idOf("ticketing") }),
      ],
    ])
  ).toMatchInlineSnapshot(`
    {
      "created with a blank scope": [
        "admin: Query ready for assignment",
        "alerts: Query ready for assignment",
        "contractingHead: Query ready for assignment",
        "operationsHead: Query ready for assignment",
      ],
      "created with a scope": [
        "admin: Assign Ticketing SPOC",
        "alerts: Assign Ticketing SPOC",
        "contracting: Contracting assignment",
        "contractingHead: Assign Ticketing SPOC",
        "operationsHead: Assign Ticketing SPOC",
        "ticketingHead: Assign Ticketing SPOC",
      ],
      "created with no ticketing": [
        "admin: Query team assigned by Sales",
        "alerts: Query team assigned by Sales",
        "contracting: Contracting assignment",
        "contractingHead: Query team assigned by Sales",
        "operationsHead: Query team assigned by Sales",
      ],
      "then assigned, still blank": [
        "admin: Query team assignment updated",
        "alerts: Query team assignment updated",
        "contracting: Contracting assignment",
        "contractingHead: Query team assignment updated",
        "operationsHead: Query team assignment updated",
      ],
      "then with a Ticketing SPOC": [
        "ticketing: Ticketing assignment",
      ],
      "then with a scope": [
        "admin: Query team assignment updated",
        "alerts: Query team assignment updated",
        "contractingHead: Query team assignment updated",
        "operationsHead: Query team assignment updated",
        "ticketingHead: Query team assignment updated",
      ],
    }
  `);
});

test("price, head count, Job Card dates and Travel in Series", async () => {
  const o = await office();
  const [queryId, jobCardId] = await Promise.all([o.query(), o.job()]);
  const { id: proposalId } = await o.as("contracting").mutation(api.crm.proposals.create, {
    clientName: "Made-up client",
    itinerarySummary: "Five nights",
    landCostPerPax: 10,
    queryIds: [queryId],
    sellingPrice: 20,
  });
  const ops = o.as("operationsHead");
  const { id: travelBatchId } = await ops.mutation(api.crm.jobCards.createTravelBatch, {
    confirmedPax: 5,
    jobCardId,
  });
  expect(
    await o.each([
      [
        "proposal sent",
        () =>
          o.as("contracting").mutation(api.crm.proposals.sendToSales, {
            commandId: crypto.randomUUID(),
            proposalId,
            proposalRevision: 1,
            queryId,
          }),
      ],
      [
        "another Tour Manager",
        () => ops.mutation(api.crm.ops.createTourManager, { jobCardId, name: "Asha" }),
      ],
      [
        "head count",
        () => o.as("sales").mutation(api.crm.queries.update, { paxCount: 24, queryId }),
      ],
      ["Job Card dates", () => ops.mutation(api.crm.jobCards.update, { jobCardId, ...NEW_DATES })],
      [
        "price changed after that",
        () =>
          o.as("contracting").mutation(api.crm.proposals.update, { proposalId, sellingPrice: 30 }),
      ],
      [
        "Travel in Series dates",
        () => ops.mutation(api.crm.jobCards.updateTravelBatch, { travelBatchId, ...NEW_DATES }),
      ],
    ])
  ).toMatchInlineSnapshot(`
    {
      "Job Card dates": [],
      "Travel in Series dates": [],
      "another Tour Manager": [],
      "head count": [],
      "price changed after that": [],
      "proposal sent": [
        "sales: Proposal ready for review",
      ],
    }
  `);
});

test("a colleague invited twice", async () => {
  const o = await office();
  const [queryId, jobCardId] = await Promise.all([o.query(), o.job()]);
  const { id: proposalId } = await o.as("contracting").mutation(api.crm.proposals.create, {
    clientName: "Made-up client",
    queryIds: [queryId],
  });
  const share = () => {
    vi.advanceTimersByTime(1000);
    return o.as("admin").mutation(api.crm.proposals.addCollaborator, {
      proposalId,
      staffId: o.idOf("ticketing"),
    });
  };
  const shareJob = () => {
    vi.advanceTimersByTime(1000);
    return o.as("admin").mutation(api.crm.jobCards.addCollaborator, {
      jobCardId,
      staffId: o.idOf("operationsHead"),
    });
  };
  expect(
    await o.each([
      ["Job Card, first", shareJob],
      ["Job Card, second", shareJob],
      ["proposal, first", share],
      ["proposal, second", share],
    ])
  ).toMatchInlineSnapshot(`
    {
      "Job Card, first": [
        "operationsHead: Job Card access shared",
      ],
      "Job Card, second": [
        "operationsHead: Job Card access shared",
      ],
      "proposal, first": [
        "ticketing: Proposal access shared",
      ],
      "proposal, second": [],
    }
  `);
});

test("leave", async () => {
  const o = await office();
  const request = (startDate: string) =>
    o.as("sales").mutation(api.crm.leave.create, {
      endDate: startDate,
      leaveType: "Casual",
      reason: "Synthetic",
      startDate,
    });
  const ids: Id<"staffLeaveRecords">[] = [];
  const decide = (index: number, status: "Approved" | "Rejected", by: Name) => () =>
    o.as(by).mutation(api.crm.leave.decide, { decisionNote: "Note", leaveId: ids[index], status });
  expect(
    await o.each([
      [
        "1 asked",
        async () => {
          ids.push((await request("2027-02-01")).id);
        },
      ],
      ["2 approved by a Director", decide(0, "Approved", "admin")],
      ["3 approved by HR", decide(0, "Approved", "hr")],
      [
        "4 another, rejected",
        async () => {
          ids.push((await request("2027-03-01")).id);
          await decide(1, "Rejected", "admin")();
        },
      ],
    ])
  ).toMatchInlineSnapshot(`
    {
      "1 asked": [
        "admin: Leave awaiting your approval",
        "alerts: Leave awaiting your approval",
        "hr: Leave submitted for HR review",
      ],
      "2 approved by a Director": [
        "hr: Leave ready for HR approval",
      ],
      "3 approved by HR": [],
      "4 another, rejected": [
        "admin: Leave awaiting your approval",
        "alerts: Leave awaiting your approval",
        "hr: Leave submitted for HR review",
      ],
    }
  `);
});

test("Run nudges now, by day and in the first hours of a day in India", async () => {
  const at = async (time: string) => {
    vi.setSystemTime(Date.parse(time));
    const o: Office = await office();
    const queryId = await o.query(DECIDED("Order Confirmed"));
    const jobCardId = await o.job({ queryId, travelStartDate: "2027-01-16" });
    await o.t.run(async (ctx) => {
      await ctx.db.insert("travellers", {
        callingStatus: "Pending",
        createdAt: 1,
        createdBy: "someone",
        foodPreference: "Veg",
        fullName: "Synthetic traveller",
        guestType: "Employee",
        jobCardId,
        passportStatus: "Pending",
        paymentType: "Company Paid",
        roomType: "Double",
        ticketStatus: "Pending Issue",
        updatedAt: 1,
        visaRequired: true,
        visaStatus: "Not Started",
      });
      await ctx.db.insert("invoices", {
        balanceAmount: 5,
        createdAt: 1,
        createdBy: "someone",
        dueDate: "2027-01-01",
        expectedAmount: 5,
        invoiceNumber: "I-1",
        jobCardId,
        receivedAmount: 0,
        status: "Generated",
        updatedAt: 1,
      });
    });
    return await o.emails(async () => {
      await o.as("admin").mutation(api.crm.workflowNudges.runNudgesNow, {});
      await o.t.finishAllScheduledFunctions(vi.runAllTimers);
    });
  };
  expect({
    "02:00": await at("2027-01-02T02:00:00+05:30"),
    "09:00": await at("2027-01-02T09:00:00+05:30"),
  }).toMatchInlineSnapshot(`
    {
      "02:00": [],
      "09:00": [
        "sent: Invoice has overdue balance",
        "sent: Ticket blockers before departure",
        "sent: Ticket blockers before departure",
        "sent: Visa blockers before departure",
        "sent: Visa blockers before departure",
      ],
    }
  `);
});

test("the invitation of a person whose address is corrected before they signed in", async () => {
  const o = await office();
  const save = (fields: { email: string; staffId?: string }) =>
    o.as("admin").mutation(api.crm.staff.upsertStaff, {
      active: true,
      name: "Synthetic new",
      roles: ["Sales"],
      ...fields,
    });
  const { id: staffId } = saved(await save({ email: "wrong@example.invalid" }));
  await save({ email: "right@example.invalid", staffId: String(staffId) });
  const planned = await o.t.run(async (ctx) =>
    (await ctx.db.system.query("_scheduled_functions").collect())
      .filter((row) => row.name.includes("staffAction"))
      .map((row) => `${row.name} ${row.args[0]?.email ?? ""}`.trim())
  );
  // One invitation as before. `staffEmailCorrection` follows it to the address it goes to: the right one.
  expect(planned).toMatchInlineSnapshot(`
    [
      "crm/staffAction:provisionStaffUser wrong@example.invalid",
    ]
  `);
});
