import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id, TableNames } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";
import {
  INVOICE_OUTSTANDING_PROJECTION_KEY,
  INVOICE_OUTSTANDING_PROJECTION_VERSION,
} from "./invoiceOutstandingPolicy";
import { METRIC_VERSION } from "./metricAggregates";

const ISSUER = "https://dashboard-home.test";
const TODAY = "2026-12-21";
const at = (iso: string) => Date.parse(iso);

type Role = Doc<"staffUsers">["roles"][number];

function setup() {
  const t = convexTest({ modules, schema, transactionLimits: true });
  let sequence = 0;
  const next = (prefix: string) => {
    sequence += 1;
    return `${prefix}-${String(sequence).padStart(4, "0")}`;
  };
  const staff = async (name: string, roles: Role[]) => {
    const subject = `auth-${name}`;
    const id = await t.run(async (ctx) => {
      await ctx.db.insert("authIdentityLinks", {
        canonicalAuthUserId: `${ISSUER}|${subject}`,
        createdAt: 1000,
        legacyAuthUserId: subject,
        status: "linked",
        updatedAt: 1000,
      });
      return await ctx.db.insert("staffUsers", {
        active: true,
        authUserId: subject,
        createdAt: 1000,
        email: `${name}@example.invalid`,
        emailNormalized: `${name}@example.invalid`,
        name,
        roles,
        updatedAt: 1000,
      });
    });
    const actor = t.withIdentity({
      email: `${name}@example.invalid`,
      issuer: ISSUER,
      subject,
      tokenIdentifier: `${ISSUER}|${subject}`,
    });
    return { actor, authUserId: `${ISSUER}|${subject}`, id };
  };
  const approval = (fields: Partial<Doc<"approvalRequests">> = {}) =>
    t.run((ctx) =>
      ctx.db.insert("approvalRequests", {
        createdAt: 1000,
        entityId: "none",
        entityType: "proposal",
        requestCode: next("APR"),
        requestedBy: "auth-someone",
        status: "Pending",
        summary: "Needs a decision",
        type: "Discount",
        updatedAt: 1000,
        ...fields,
      })
    );
  const enquiry = (fields: Partial<Doc<"queries">> = {}) =>
    t.run((ctx) =>
      ctx.db.insert("queries", {
        clientName: "Acme",
        contractingStatus: "Query Received",
        createdAt: 1000,
        createdBy: "auth-someone",
        destination: "Bali",
        paxCount: 2,
        queryCode: next("Q"),
        queryType: "MICE",
        salesStatus: "Proposal in discussion",
        submittedToContractingAt: 2000,
        travelStartDate: "2027-02-01",
        travelType: "Domestic Travel",
        updatedAt: 1000,
        ...fields,
      })
    );
  const job = (fields: Partial<Doc<"jobCards">> = {}) =>
    t.run((ctx) =>
      ctx.db.insert("jobCards", {
        clientName: "Acme",
        confirmedPax: 2,
        createdAt: 1000,
        createdBy: "auth-someone",
        jobCode: next("JC"),
        status: "Open",
        updatedAt: 1000,
        ...fields,
      })
    );
  const invoice = (jobCardId: Id<"jobCards">, fields: Partial<Doc<"invoices">> = {}) =>
    t.run((ctx) =>
      ctx.db.insert("invoices", {
        balanceAmount: 500,
        createdAt: 1000,
        createdBy: "auth-someone",
        expectedAmount: 500,
        hasOutstandingBalance: true,
        invoiceNumber: next("INV"),
        jobCardId,
        receivedAmount: 0,
        status: "Generated",
        updatedAt: 1000,
        ...fields,
      })
    );
  const proposal = (fields: Partial<Doc<"proposals">> = {}, queryIds: Id<"queries">[] = []) =>
    t.run(async (ctx) => {
      const id = await ctx.db.insert("proposals", {
        clientName: "Acme",
        createdAt: 1000,
        createdBy: "auth-someone",
        preparedBy: "Someone",
        proposalCode: next("P"),
        status: "Sent",
        updatedAt: 1000,
        ...fields,
      });
      await Promise.all(
        queryIds.map((queryId) =>
          ctx.db.insert("proposalQueryLinks", {
            createdAt: 1000,
            createdBy: "auth-someone",
            proposalId: id,
            queryId,
          })
        )
      );
      return id;
    });
  const ticket = (jobCardId: Id<"jobCards">, fields: Partial<Doc<"tickets">> = {}) =>
    t.run((ctx) =>
      ctx.db.insert("tickets", {
        createdAt: 1000,
        createdBy: "auth-someone",
        jobCardId,
        paymentType: "Company Paid",
        ticketStatus: "Pending Issue",
        updatedAt: 1000,
        ...fields,
      })
    );
  /** Publishes stored totals with one month of values for each Job Card. */
  const storeJobTotals = (totals: [Id<"jobCards">, Record<string, number>][]) =>
    t.run(async (ctx) => {
      await ctx.db.insert("crmMetricPublications", {
        generation: 1,
        key: "global",
        metricVersion: METRIC_VERSION,
        publishedAt: 1000,
      });
      await Promise.all(
        totals.map(([jobCardId, values]) =>
          ctx.db.insert("crmMetricBuckets", {
            periodKey: "1970-01",
            periodType: "month",
            scope: `job:${jobCardId}`,
            updatedAt: 1000,
            values,
          })
        )
      );
    });
  const summary = async (
    person: Awaited<ReturnType<typeof staff>>,
    args: FunctionArgs<typeof api.crm.dashboard.getPortalSummary> = {}
  ) => await person.actor.query(api.crm.dashboard.getPortalSummary, args);
  return { approval, enquiry, invoice, job, proposal, staff, storeJobTotals, summary, t, ticket };
}

/** Enough newer rows of other people to push the row under test off the newest page. */
const NEWER_ROWS = 240;
const bury = (add: () => Promise<Id<TableNames>>) =>
  Promise.all(Array.from({ length: NEWER_ROWS }, () => add()));

test("decisions come longest wait first, count only pending ones, and need the approvals permission", async () => {
  const f = setup();
  await f.approval({ createdAt: 9000, requestCode: "LATE" });
  await f.approval({ amount: 1200, createdAt: 3000, requestCode: "FIRST" });
  await f.approval({ createdAt: 1, requestCode: "DONE", status: "Approved" });
  const [director, sales] = await Promise.all([
    f.staff("director", ["Directors"]),
    f.staff("sales", ["Sales"]),
  ]);

  const result = await director.actor.query(api.crm.dashboard.getHomeDecisions, {});
  expect(result.rows.map((row) => row.requestCode)).toEqual(["FIRST", "LATE"]);
  expect(result.rows[0]).toMatchObject({ amount: 1200, currency: null });
  expect(result).toMatchObject({ complete: true, total: 2 });

  expect(await sales.actor.query(api.crm.dashboard.getHomeDecisions, {})).toEqual({
    complete: true,
    rows: [],
    total: 0,
  });
});

test("a decision count that stops early says so", async () => {
  const f = setup();
  await f.t.run(async (ctx) => {
    for (let index = 0; index < 241; index += 1) {
      await ctx.db.insert("approvalRequests", {
        createdAt: 1000 + index,
        entityId: "none",
        entityType: "proposal",
        requestCode: `APR-${index}`,
        requestedBy: "auth-someone",
        status: "Pending",
        summary: "Needs a decision",
        type: "Discount",
        updatedAt: 1000,
      });
    }
  });
  const director = await f.staff("director", ["Directors"]);
  const result = await director.actor.query(api.crm.dashboard.getHomeDecisions, {});
  expect(result).toMatchObject({ complete: false, total: 240 });
  expect(result.rows).toHaveLength(3);
});

test("sales sees only their own queries that wait, decisions first, with the reason and since when", async () => {
  const f = setup();
  const sales = await f.staff("sales", ["Sales"]);
  const mine = { createdBy: sales.authUserId, salesOwnerId: sales.authUserId };
  await f.enquiry({ ...mine, queryCode: "FINE", source: "Referral" });
  await f.enquiry({ ...mine, createdAt: 500, queryCode: "NO-DATE", travelStartDate: undefined });
  await f.enquiry({
    ...mine,
    contractingStageChangedAt: 7000,
    contractingStatus: "Proposal sent",
    queryCode: "DECIDE",
  });
  await f.enquiry({
    ...mine,
    createdAt: 400,
    queryCode: "NOT-SENT",
    submittedToContractingAt: undefined,
  });
  await f.enquiry({ ...mine, queryCode: "WON", salesStatus: "Order Confirmed" });
  await f.enquiry({ queryCode: "SOMEONE-ELSE", travelStartDate: undefined });

  const result = await sales.actor.query(api.crm.dashboard.getHomeQueries, { lane: "sales" });
  expect(result.needs.map(({ query, reason }) => [query.queryCode, reason])).toEqual([
    ["DECIDE", "decision"],
    ["NOT-SENT", "handoff"],
    ["NO-DATE", "dates"],
  ]);
  expect(result.needs[0].since).toBe(new Date(7000).toISOString());
  expect(result).toMatchObject({ complete: true, needsTotal: 3, openTotal: 4 });
  expect(result.breakdown?.source).toEqual([
    { count: 3, name: "Not recorded" },
    { count: 1, name: "Referral" },
  ]);
  expect(result.breakdown?.status).toEqual([{ count: 4, name: "Proposal in discussion" }]);
});

test("a stage change that was never recorded gives no waiting time", async () => {
  const f = setup();
  const head = await f.staff("head", ["Sales Head"]);
  await f.enquiry({ contractingStatus: "Proposal sent" });
  const result = await head.actor.query(api.crm.dashboard.getHomeQueries, { lane: "sales" });
  expect(result.needs[0]).toMatchObject({ reason: "decision", since: null });
});

test("contracting sees assigned queries that wait for costing, and costed ones to send first", async () => {
  const f = setup();
  const contracting = await f.staff("contracting", ["Contracting"]);
  const mine = { contractingOwnerId: contracting.id };
  const proposalId = await f.t.run((ctx) =>
    ctx.db.insert("proposals", {
      clientName: "Acme",
      createdAt: 1000,
      createdBy: "auth-someone",
      preparedBy: "auth-someone",
      proposalCode: "P-1",
      status: "Draft",
      updatedAt: 1000,
    })
  );
  await f.enquiry({ ...mine, queryCode: "NEWER", submittedToContractingAt: 6000 });
  await f.enquiry({ ...mine, queryCode: "OLDER", submittedToContractingAt: 5000 });
  await f.enquiry({
    ...mine,
    contractingStatus: "Proposal in progress",
    proposalPreview: {
      costPrice: 900,
      proposalCode: "P-1",
      proposalId,
      status: "Draft",
      updatedAt: 1,
    },
    queryCode: "COSTED",
    submittedToContractingAt: 9000,
  });
  await f.enquiry({ ...mine, contractingStatus: "Proposal sent", queryCode: "SENT" });
  await f.enquiry({ queryCode: "UNASSIGNED" });
  const result = await contracting.actor.query(api.crm.dashboard.getHomeQueries, {
    lane: "contracting",
  });
  expect(result.needs.map(({ query, reason }) => [query.queryCode, reason])).toEqual([
    ["COSTED", "send"],
    ["OLDER", "costing"],
    ["NEWER", "costing"],
  ]);
  expect(result.breakdown).toBeNull();
});

test("a query that names its owner without an id is counted, as the Queries list shows it", async () => {
  const f = setup();
  const [contracting, sales] = await Promise.all([
    f.staff("Asha Rao", ["Contracting"]),
    f.staff("Ravi Nair", ["Sales"]),
  ]);
  const named = { contractingOwnerName: " asha  RAO", salesOwnerName: "ravi nair" };
  await f.enquiry({ ...named, queryCode: "OLD" });
  await f.enquiry({
    ...named,
    confirmedAt: at("2026-12-02T10:00:00Z"),
    queryCode: "OLD-WON",
    salesStatus: "Order Confirmed",
  });
  // Someone else's costing, on a query this person only entered.
  await f.enquiry({ contractingOwnerName: "Someone", createdBy: contracting.authUserId });
  await f.enquiry({ contractingOwnerName: "", salesOwnerName: "" });
  const read = async ({ actor }: typeof sales, lane: "contracting" | "sales") => {
    const { complete, needs, openTotal } = await actor.query(api.crm.dashboard.getHomeQueries, {
      lane,
    });
    return { codes: needs.map(({ query }) => query.queryCode), complete, openTotal };
  };
  expect(await read(contracting, "contracting")).toEqual({
    codes: ["OLD"],
    complete: true,
    openTotal: 1,
  });
  expect(await read(sales, "sales")).toEqual({ codes: [], complete: true, openTotal: 1 });
  const trend = await sales.actor.query(api.crm.dashboard.getHomeTrend, {
    measure: "confirmed",
    referenceDate: TODAY,
  });
  expect(trend).toMatchObject({ complete: true });
  expect(trend?.points[5]).toEqual({ confirmed: 1, month: "2026-12" });

  // Too many such rows to read them all: the count is no longer called complete.
  await bury(() => f.enquiry({ contractingOwnerName: "Aaa", salesOwnerName: "Aaa" }));
  expect((await read(contracting, "contracting")).complete).toBe(false);
  expect((await read(sales, "sales")).complete).toBe(false);
});

test("confirmed orders are counted in the India month they were confirmed", async () => {
  const f = setup();
  const director = await f.staff("director", ["Directors"]);
  const won = { salesStatus: "Order Confirmed" } as const;
  await f.enquiry({ ...won, confirmedAt: at("2026-12-02T10:00:00Z") });
  // 1 December, 01:30 in India.
  await f.enquiry({ ...won, confirmedAt: at("2026-11-30T20:00:00Z") });
  await f.enquiry({ ...won, confirmedAt: at("2026-07-01T10:00:00Z") });
  await f.enquiry({ ...won, confirmedAt: at("2026-06-15T10:00:00Z") });
  await f.enquiry(won);
  const trend = await director.actor.query(api.crm.dashboard.getHomeTrend, {
    measure: "confirmed",
    referenceDate: TODAY,
  });
  expect(trend?.points).toEqual([
    { confirmed: 1, month: "2026-07" },
    { confirmed: 0, month: "2026-08" },
    { confirmed: 0, month: "2026-09" },
    { confirmed: 0, month: "2026-10" },
    { confirmed: 0, month: "2026-11" },
    { confirmed: 2, month: "2026-12" },
  ]);
  expect(trend).toMatchObject({ complete: true, undated: 1 });
});

test("invoice months split received from outstanding, and staff without finance get nothing", async () => {
  const f = setup();
  const [director, sales, jobCardId] = await Promise.all([
    f.staff("director", ["Directors"]),
    f.staff("sales", ["Sales"]),
    f.job(),
  ]);
  await f.invoice(jobCardId, {
    balanceAmount: 300,
    createdAt: at("2026-12-03T10:00:00Z"),
    receivedAmount: 200,
  });
  await f.invoice(jobCardId, {
    balanceAmount: 0,
    createdAt: at("2026-12-04T10:00:00Z"),
    receivedAmount: 500,
  });
  const args = { measure: "invoices", referenceDate: TODAY } as const;
  const trend = await director.actor.query(api.crm.dashboard.getHomeTrend, args);
  expect(trend?.points[5]).toEqual({ month: "2026-12", outstanding: 300, received: 700 });
  expect(await sales.actor.query(api.crm.dashboard.getHomeTrend, args)).toBeNull();
});

test("departures inside 30 days come in date order with what each group has done", async () => {
  const f = setup();
  const [operations, soon] = await Promise.all([
    f.staff("operations", ["Operations Head"]),
    f.job({ jobCode: "SOON", travelStartDate: "2026-12-24" }),
  ]);
  await f.job({ jobCode: "LAST-DAY", travelStartDate: "2027-01-20" });
  await f.job({ jobCode: "TOO-LATE", travelStartDate: "2027-01-21" });
  await f.job({ jobCode: "CLOSED", status: "Closed", travelStartDate: "2026-12-23" });
  await f.t.run(async (ctx) => {
    const base = {
      callingStatus: "Pending",
      createdAt: 1000,
      createdBy: "auth-someone",
      foodPreference: "Veg",
      guestType: "Employee",
      jobCardId: soon,
      paymentType: "Company Paid",
      roomType: "Twin",
      updatedAt: 1000,
      visaRequired: true,
    } as const;
    const one = await ctx.db.insert("travellers", {
      ...base,
      fullName: "Traveller One",
      hotelAllocation: "Room 1",
      ticketStatus: "Issued",
      visaStatus: "Not Required",
    });
    const two = await ctx.db.insert("travellers", {
      ...base,
      fullName: "Traveller Two",
      ticketStatus: "Pending Issue",
      visaStatus: "Approved",
    });
    // Nobody ever said anything about this one's visa: there is no record behind the words.
    await ctx.db.insert("travellers", {
      ...base,
      fullName: "Traveller Unknown",
      ticketStatus: "Pending Issue",
      visaStatus: "Not Required",
    });
    await Promise.all(
      (
        [
          [one, "Not Required"],
          [two, "Approved"],
        ] as const
      ).map(([travellerId, status]) =>
        ctx.db.insert("visaRecords", {
          createdAt: 1000,
          jobCardId: soon,
          status,
          travellerId,
          updatedAt: 1000,
          updatedBy: "auth-someone",
        })
      )
    );
  });
  const result = await operations.actor.query(api.crm.dashboard.getHomeDepartures, {
    referenceDate: TODAY,
  });
  expect(result.rows.map((row) => row.jobCode)).toEqual(["SOON", "LAST-DAY"]);
  expect(result.total).toBe(2);
  expect(result.rows[0].progress).toEqual({
    complete: true,
    rooming: 1,
    tickets: 1,
    travellers: 3,
    visas: 2,
  });
});

test("a trip of 608 travellers without a visa record has no visa ready, by either count", async () => {
  const f = setup();
  const [director, big] = await Promise.all([f.staff("director", ["Directors"]), f.job()]);
  await f.t.run(async (ctx) => {
    await Promise.all(
      Array.from({ length: 608 }, (_, index) =>
        ctx.db.insert("travellers", {
          callingStatus: "Pending",
          createdAt: 1000 + index,
          createdBy: "auth-someone",
          foodPreference: "Veg",
          fullName: `Guest ${index}`,
          guestType: "Client",
          jobCardId: big,
          paymentType: "Company Paid",
          roomType: "Twin",
          ticketStatus: "Pending Issue",
          updatedAt: 1000,
          visaRequired: false,
          visaStatus: "Not Required",
        })
      )
    );
  });
  // Before the totals are counted, only the newest are read, and the answer says so.
  const rows = await f.summary(director);
  expect(rows.partialTotals).toContain("travellers");
  expect(rows.progress.visas).toEqual({ done: 0, percent: 0, total: 240 });
});

test.each([
  [5, 5],
  [9, 6],
])("of %i departures the next %i are sent and all are counted", async (leaving, sent) => {
  const f = setup();
  const days = Array.from({ length: leaving }, (_, index) => index + 1);
  await Promise.all(
    days.map((day) => f.job({ jobCode: `DAY-${day}`, travelStartDate: `2026-12-2${day}` }))
  );
  const { actor } = await f.staff("director", ["Directors"]);
  const result = await actor.query(api.crm.dashboard.getHomeDepartures, {
    referenceDate: "2026-12-20",
  });
  expect(result.rows.map((row) => row.jobCode)).toEqual(
    days.slice(0, sent).map((day) => `DAY-${day}`)
  );
  expect(result).toMatchObject({ complete: true, total: leaving });
});

test("overdue invoices come oldest due date first, with the full amount owed", async () => {
  const f = setup();
  const [director, jobCardId] = await Promise.all([f.staff("director", ["Directors"]), f.job()]);
  await f.invoice(jobCardId, { balanceAmount: 100, dueDate: "2026-12-20", invoiceNumber: "NEWER" });
  await f.invoice(jobCardId, {
    balanceAmount: 250,
    dueDate: "2026-10-01",
    hasOutstandingBalance: undefined,
    invoiceNumber: "OLDER",
  });
  await f.invoice(jobCardId, { dueDate: TODAY, invoiceNumber: "TODAY" });
  await f.invoice(jobCardId, {
    balanceAmount: 0,
    dueDate: "2026-09-01",
    hasOutstandingBalance: false,
    invoiceNumber: "PAID",
  });
  const result = await director.actor.query(api.crm.dashboard.getHomeOverdue, {
    referenceDate: TODAY,
  });
  expect(result.rows.map((row) => row.invoiceNumber)).toEqual(["OLDER", "NEWER"]);
  expect(result).toMatchObject({ amount: 350, complete: true, total: 2 });
});

test("outstanding payments start with the oldest due date, across pages, undated last", async () => {
  const f = setup();
  const [director, jobCardId] = await Promise.all([f.staff("director", ["Directors"]), f.job()]);
  await f.t.run((ctx) =>
    ctx.db.insert("invoiceOutstandingProjectionReadiness", {
      cursor: null,
      generation: 1,
      key: INVOICE_OUTSTANDING_PROJECTION_KEY,
      processed: 0,
      ready: true,
      residuals: 0,
      stage: "complete",
      startedAt: 1000,
      status: "complete",
      updatedAt: 1000,
      version: INVOICE_OUTSTANDING_PROJECTION_VERSION,
    })
  );
  const invoices: Partial<Doc<"invoices">>[] = [
    { balanceAmount: 5, dueDate: "" },
    { balanceAmount: 4, dueDate: "2027-02-01" },
    { balanceAmount: 1, createdAt: 9000, dueDate: "2026-06-23" },
    { balanceAmount: 3, dueDate: TODAY },
    { balanceAmount: 6 },
    { balanceAmount: 2, dueDate: "2026-10-01" },
    { balanceAmount: 0, dueDate: "2026-01-01", hasOutstandingBalance: false },
  ];
  await Promise.all(invoices.map((fields) => f.invoice(jobCardId, fields)));
  const read = async (cursor: string | null): Promise<[number, string][]> => {
    const result = await director.actor.query(api.crm.finance.listFinanceOutstanding, {
      paginationOpts: { cursor, numItems: 2 },
      referenceDate: TODAY,
    });
    const rows = result.page.map((row): [number, string] => [row.dueAmount, row.status]);
    return result.isDone ? rows : [...rows, ...(await read(result.continueCursor))];
  };
  const rows = await read(null);
  expect(rows.slice(0, 4)).toEqual([
    [1, "Overdue"],
    [2, "Overdue"],
    [3, "Upcoming"],
    [4, "Future"],
  ]);
  expect(
    rows
      .slice(4)
      .map(([amount]) => amount)
      .sort()
  ).toEqual([5, 6]);
});

test("the confirmed trend on the count counts confirmed orders, not open queries", async () => {
  const f = setup();
  const director = await f.staff("director", ["Directors"]);
  const now = at("2026-12-21T06:00:00Z");
  const recent = at("2026-12-10T06:00:00Z");
  await f.t.run(async (ctx) => {
    await ctx.db.insert("crmMetricPublications", {
      generation: 1,
      key: "global",
      metricVersion: METRIC_VERSION,
      publishedAt: now,
    });
    await ctx.db.insert("crmMetricBuckets", {
      periodKey: "2026-12-10",
      periodType: "day",
      scope: "all",
      updatedAt: recent,
      values: { "queries.active": 9, "queries.confirmed": 2 },
    });
  });
  const summary = await director.actor.query(api.crm.dashboard.getPortalSummary, {
    referenceNow: now,
  });
  expect(summary.metricTrends.confirmedJobs).toEqual({ delta: 2, direction: "up" });
  expect(summary.metricTrends.activeQueries).toEqual({ delta: 9, direction: "up" });
});

test("a salesperson's own queries are counted however many newer ones there are", async () => {
  const f = setup();
  const [sales, other] = await Promise.all([
    f.staff("sales", ["Sales"]),
    f.staff("other", ["Sales"]),
  ]);
  await Promise.all([
    f.enquiry({ salesOwnerId: sales.authUserId }),
    f.enquiry({ createdBy: sales.authUserId, salesOwnerId: sales.authUserId }),
    f.enquiry({ contractingOwnerId: sales.id, salesStatus: "Order Confirmed" }),
    f.enquiry({ salesOwnerId: other.authUserId }),
  ]);
  const own = { metrics: { activeQueries: 2, confirmedJobs: 1 } };
  expect(await f.summary(sales)).toMatchObject({
    ...own,
    partialTotals: [],
    totalsFromNewest: null,
  });
  await bury(f.enquiry);
  expect(await f.summary(sales)).toMatchObject({
    ...own,
    partialTotals: [],
    totalsFromNewest: null,
  });
});

test("a total is named as short only when rows were reached by a route with no index", async () => {
  const f = setup();
  const sales = await f.staff("sales", ["Sales"]);
  await bury(f.enquiry);
  await f.enquiry({ salesOwnerId: undefined, ticketingOwnerName: "sales" });
  expect(await f.summary(sales)).toMatchObject({
    metrics: { activeQueries: 1 },
    partialTotals: ["activeQueries", "confirmedJobs", "proposalsSent"],
    totalsFromNewest: 240,
  });
});

test("a period keeps older queries out of a salesperson's total", async () => {
  const f = setup();
  const sales = await f.staff("sales", ["Sales"]);
  await Promise.all([
    f.enquiry({ createdAt: at("2026-12-10T06:00:00Z"), salesOwnerId: sales.authUserId }),
    f.enquiry({ createdAt: at("2026-10-10T06:00:00Z"), salesOwnerId: sales.authUserId }),
  ]);
  const dateRange = { from: "2026-12-01", to: TODAY };
  expect(await f.summary(sales, { dateRange })).toMatchObject({
    metrics: { activeQueries: 1 },
    partialTotals: [],
  });
});

test("a person's own and linked proposals are counted however many newer ones there are", async () => {
  const f = setup();
  const [sales, other] = await Promise.all([
    f.staff("sales", ["Sales"]),
    f.staff("other", ["Sales"]),
  ]);
  const [mine, theirs] = await Promise.all([
    f.enquiry({ salesOwnerId: sales.authUserId }),
    f.enquiry({ salesOwnerId: other.authUserId }),
  ]);
  await Promise.all([
    f.proposal({ createdBy: sales.authUserId }),
    f.proposal({}, [mine]),
    f.proposal({ queryId: mine }),
    f.proposal({ status: "Draft" }, [mine]),
    f.proposal({}, [theirs]),
  ]);
  await Promise.all([bury(() => f.proposal({}, [theirs, theirs])), bury(f.enquiry)]);
  expect(await f.summary(sales)).toMatchObject({
    metrics: { proposalsSent: 3 },
    partialTotals: [],
  });
  await f.proposal({ collaboratorStaffIds: [sales.id] });
  expect(await f.summary(sales)).toMatchObject({
    metrics: { proposalsSent: 4 },
    partialTotals: ["proposalsSent"],
  });
});

test("a Cement proposal counts for its author when the query belongs to someone else", async () => {
  const f = setup();
  const [cement, cementQuery, otherQuery] = await Promise.all([
    f.staff("cement", ["Sales Cement"]),
    f.enquiry({ queryType: "Cement" }),
    f.enquiry({ queryType: "MICE" }),
  ]);
  await bury(f.enquiry);
  await Promise.all([
    f.proposal({ createdBy: cement.authUserId }, [cementQuery]),
    f.proposal({ createdBy: cement.authUserId }, [otherQuery]),
  ]);
  expect(await f.summary(cement)).toMatchObject({
    metrics: { activeQueries: 0, proposalsSent: 1 },
    partialTotals: [],
  });
});

test("a person's own Job Cards are counted however many newer ones there are", async () => {
  const f = setup();
  const [contracting, other] = await Promise.all([
    f.staff("contracting", ["Contracting"]),
    f.staff("other", ["Contracting"]),
  ]);
  const [mine, theirs] = await Promise.all([
    f.enquiry({ contractingOwnerId: contracting.id }),
    f.enquiry({ contractingOwnerId: other.id }),
  ]);
  await Promise.all([
    f.job({ createdBy: contracting.authUserId }),
    f.job({ contractingOwnerId: contracting.id, travelStartDate: "2026-12-30" }),
    f.job({ operationsOwnerId: contracting.id }),
    f.job({ status: "Closed", ticketingOwnerId: contracting.id }),
    f.job({ queryId: mine }),
    f.job({ queryId: theirs }),
  ]);
  await Promise.all([bury(() => f.job({ queryId: theirs })), bury(f.enquiry)]);
  const args = { referenceNow: at("2026-12-21T06:00:00Z") };
  expect(await f.summary(contracting, args)).toMatchObject({
    metrics: { departures30d: 1, jobCardsOpen: 4 },
    partialTotals: [],
  });
  await f.job({ collaboratorStaffIds: [contracting.id] });
  expect(await f.summary(contracting, args)).toMatchObject({
    metrics: { jobCardsOpen: 5 },
    partialTotals: ["departures30d", "jobCardsOpen"],
  });
});

test("a Tour Manager's assigned Job Cards are counted however many newer ones there are", async () => {
  const f = setup();
  const guide = await f.staff("guide", ["Tour Manager"]);
  const [assigned, unassigned] = await Promise.all([
    f.job({ assignedTourManagerStaffIds: [guide.id] }),
    f.job(),
  ]);
  await f.t.run((ctx) =>
    Promise.all(
      (
        [
          [assigned, "Assigned"],
          [unassigned, "Inactive"],
        ] as const
      ).map(([jobCardId, status]) =>
        ctx.db.insert("tourManagerAssignments", {
          callingStatus: "Pending",
          createdAt: 1000,
          createdBy: "auth-someone",
          jobCardId,
          name: "guide",
          staffId: guide.id,
          status,
          updatedAt: 1000,
        })
      )
    )
  );
  await bury(f.job);
  expect(await f.summary(guide)).toMatchObject({
    metrics: { jobCardsOpen: 1 },
    partialTotals: [],
  });
});

test("a Job Card opened through its query counts for someone who cannot list queries", async () => {
  const f = setup();
  const operations = await f.staff("operations", ["Operations"]);
  const query = await f.enquiry({ ticketingOwnerId: operations.id });
  await Promise.all([f.job({ queryId: query }), bury(f.job)]);
  expect(await f.summary(operations)).toMatchObject({
    metrics: { activeQueries: 0, jobCardsOpen: 1 },
    partialTotals: [],
  });
});

const OWN_TICKETS = {
  "tickets.issued": 7,
  "tickets.pending": 3,
  "tickets.status.Cancelled": 1,
  "tickets.status.Pending Issue": 3,
  "tickets.status.Refund Pending": 4,
  "tickets.status.Reissue Required": 2,
  "travellers.roomingDone": 5,
  "travellers.total": 17,
};

test("tickets and travellers add up the stored totals of the Job Cards a person can open", async () => {
  const f = setup();
  const ticketing = await f.staff("ticketing", ["Ticketing"]);
  const [first, second, hidden] = await Promise.all([
    f.job({ ticketingOwnerId: ticketing.id }),
    f.job({ createdBy: ticketing.authUserId }),
    f.job(),
  ]);
  await f.ticket(first);
  expect(await f.summary(ticketing)).toMatchObject({
    metrics: { ticketsPending: 1 },
    partialTotals: [],
  });
  await bury(() => f.ticket(hidden));
  // Stored totals are not ready yet, so the newest tickets are all there is, and the home says so.
  expect(await f.summary(ticketing)).toMatchObject({
    metrics: { ticketsPending: 0 },
    partialTotals: ["ticketsPending"],
  });
  await f.storeJobTotals([
    [first, OWN_TICKETS],
    [second, { "tickets.pending": 10, "tickets.status.Pending Issue": 10 }],
    [hidden, { "tickets.pending": 240 }],
  ]);
  expect(await f.summary(ticketing)).toMatchObject({
    metrics: { ticketsIssued: 7, ticketsPending: 13 },
    partialTotals: [],
    progress: { rooming: { done: 5, total: 17 } },
    ticketingStats: { cancelReq: 5, onHold: 13, reissue: 2 },
  });
});

test("a Tour Manager's ticket total never uses a Job Card's whole count for one group", async () => {
  const f = setup();
  const guide = await f.staff("guide", ["Tour Manager"]);
  const assigned = { assignedTourManagerStaffIds: [guide.id] };
  const [whole, group, hidden] = await Promise.all([f.job(assigned), f.job(assigned), f.job()]);
  const assign = (jobCardId: Id<"jobCards">, travelBatchId?: Id<"travelBatches">) =>
    f.t.run((ctx) =>
      ctx.db.insert("tourManagerAssignments", {
        callingStatus: "Pending",
        createdAt: 1000,
        createdBy: "auth-someone",
        jobCardId,
        name: "guide",
        staffId: guide.id,
        status: "Assigned",
        travelBatchId,
        updatedAt: 1000,
      })
    );
  await assign(whole);
  const groupAssignment = await assign(group);
  await bury(() => f.ticket(hidden));
  await f.storeJobTotals([
    [whole, { "tickets.pending": 3 }],
    [group, { "tickets.pending": 50 }],
  ]);
  expect(await f.summary(guide)).toMatchObject({
    metrics: { ticketsPending: 53 },
    partialTotals: [],
  });
  await f.t.run(async (ctx) => {
    const travelBatchId = await ctx.db.insert("travelBatches", {
      batchCode: "A",
      batchReference: "JC-A",
      confirmedPax: 2,
      createdAt: 1000,
      createdBy: "auth-someone",
      jobCardId: group,
      status: "Open",
      updatedAt: 1000,
    });
    await ctx.db.patch(groupAssignment, { travelBatchId });
  });
  expect(await f.summary(guide)).toMatchObject({
    metrics: { ticketsPending: 0 },
    partialTotals: ["ticketsPending"],
  });
});

test("pending visas are counted on the Job Cards a person can open, however old", async () => {
  const f = setup();
  const operations = await f.staff("operations", ["Operations"]);
  const [mine, hidden] = await Promise.all([f.job({ operationsOwnerId: operations.id }), f.job()]);
  const visa = (jobCardId: Id<"jobCards">, status: Doc<"visaRecords">["status"]) =>
    f.t.run(async (ctx) => {
      const travellerId = await ctx.db.insert("travellers", {
        callingStatus: "Pending",
        createdAt: 1000,
        createdBy: "auth-someone",
        foodPreference: "Veg",
        fullName: "Guest",
        guestType: "Client",
        jobCardId,
        paymentType: "Company Paid",
        roomType: "Double",
        ticketStatus: "Issued",
        updatedAt: 1000,
        visaRequired: true,
        visaStatus: status,
      });
      return await ctx.db.insert("visaRecords", {
        createdAt: 1000,
        jobCardId,
        status,
        travellerId,
        updatedAt: 1000,
        updatedBy: "auth-someone",
      });
    });
  await Promise.all([
    visa(mine, "Not Started"),
    visa(mine, "Awaiting"),
    visa(mine, "Approved"),
    visa(hidden, "Not Started"),
  ]);
  await bury(() => visa(hidden, "Approved"));
  expect(await f.summary(operations)).toMatchObject({
    metrics: { visaPending: 2 },
    partialTotals: ["travellers"],
  });
});

test("departures and overdue invoices use the day in India, like the lists beside them", async () => {
  const f = setup();
  const [director, leftYesterday] = await Promise.all([
    f.staff("director", ["Directors"]),
    f.job({ travelStartDate: "2026-12-20" }),
    f.job({ travelStartDate: "2026-12-21" }),
    f.job({ travelStartDate: "2027-01-20" }),
  ]);
  await f.invoice(leftYesterday, { dueDate: "2026-12-20", invoiceNumber: "DUE-20" });
  // 01:30 on 21 December in India, still 20 December in UTC.
  const referenceNow = at("2026-12-20T20:00:00Z");
  const facts = (result: Awaited<ReturnType<typeof f.summary>>) => ({
    departures: result.metrics.departures30d,
    next: result.upcomingDepartures.map((row) => row.travelStartDate),
    overdue: result.overdueInvoices.length,
  });
  const inIndia = { departures: 2, next: ["2026-12-21", "2027-01-20"], overdue: 1 };
  expect(facts(await f.summary(director, { referenceNow }))).toEqual(inIndia);
  expect(facts(await f.summary(director, { referenceDate: TODAY, referenceNow }))).toEqual(inIndia);
  const [list, dayBefore] = await Promise.all([
    director.actor.query(api.crm.dashboard.getHomeDepartures, { referenceDate: TODAY }),
    f.summary(director, { referenceDate: "2026-12-20", referenceNow }),
  ]);
  expect(list.total).toBe(inIndia.departures);
  expect(facts(dayBefore)).toMatchObject({ departures: 2, overdue: 0 });
  await expect(f.summary(director, { referenceDate: "21-12-2026" })).rejects.toThrow(
    "A valid reference date is required"
  );
});

test("team workload counts a salesperson's open queries, whichever form of login id was stored", async () => {
  const f = setup();
  const [director, sales] = await Promise.all([
    f.staff("director", ["Directors"]),
    f.staff("sales", ["Sales"]),
  ]);
  await Promise.all([
    f.enquiry({ salesOwnerId: sales.authUserId }),
    f.enquiry({ salesOwnerId: "auth-sales" }),
    f.enquiry({ salesOwnerId: sales.authUserId, salesStatus: "Order Lost" }),
    f.enquiry({ contractingOwnerId: "auth-sales" }),
    f.enquiry({ salesOwnerId: "auth-someone" }),
    f.enquiry({ salesOwnerId: undefined }),
  ]);
  const { capacity } = await director.actor.query(api.crm.dashboard.getPortalDashboardCapacity, {});
  expect(capacity.find((row) => row.role === "Sales")).toMatchObject({ load: 2, staffCount: 1 });
});

const WEDNESDAY = "2026-12-23";

function leaveFixture(f: ReturnType<typeof setup>) {
  return (staffId: Id<"staffUsers">, fields: Partial<Doc<"staffLeaveRecords">> = {}) =>
    f.t.run((ctx) =>
      ctx.db.insert("staffLeaveRecords", {
        createdAt: 1000,
        createdBy: "auth-someone",
        endDate: "2026-12-30",
        headReviewStatus: "Pending",
        hrReviewStatus: "Pending",
        leaveType: "Casual",
        reason: "Family",
        staffId,
        startDate: "2026-12-29",
        status: "Pending",
        updatedAt: 1000,
        ...fields,
      })
    );
}

const homeLeave = (actor: ReturnType<ReturnType<typeof convexTest>["withIdentity"]>) =>
  actor.query(api.crm.dashboard.getHomeLeave, { referenceDate: WEDNESDAY });

test("HR sees every pending leave, the ones it can decide first, then the soonest start", async () => {
  const f = setup();
  const leave = leaveFixture(f);
  const [hr, asha, bala] = await Promise.all([
    f.staff("hr", ["HR"]),
    f.staff("asha", ["Sales"]),
    f.staff("bala", ["Operations"]),
  ]);
  const ready = { finalReviewStatus: "Approved", headReviewStatus: "Approved" } as const;
  await Promise.all([
    leave(asha.id, { startDate: "2026-12-24" }),
    leave(bala.id, { ...ready, startDate: "2026-12-30" }),
    leave(asha.id, { ...ready, startDate: "2026-12-28" }),
    leave(asha.id, { status: "Rejected" }),
  ]);
  const { pending } = await homeLeave(hr.actor);
  expect(pending).toMatchObject({ complete: true, decidable: 2, total: 3 });
  expect(pending.rows.map((row) => [row.startDate, row.canApproveHr, row.canReject])).toEqual([
    ["2026-12-28", true, true],
    ["2026-12-30", true, true],
    ["2026-12-24", false, false],
  ]);
});

test("the home shows the same leave rows and the same allowed decisions as the Leave page", async () => {
  const f = setup();
  const leave = leaveFixture(f);
  const [head, sales, other, hr, director] = await Promise.all([
    f.staff("head", ["Sales Head"]),
    f.staff("sales", ["Sales"]),
    f.staff("other", ["Operations"]),
    f.staff("hr", ["HR"]),
    f.staff("director", ["Directors"]),
  ]);
  await Promise.all([
    leave(sales.id, { headApproverStaffId: head.id }),
    leave(sales.id, { headReviewerRole: "Sales Head", headReviewStatus: "Approved" }),
    leave(other.id, { startDate: "2026-12-26" }),
    leave(hr.id, { finalAuthorityStaffId: director.id, headReviewStatus: "Approved" }),
  ]);
  const compared = await Promise.all(
    [head, sales, other, hr, director].map(async ({ actor }) => {
      const [home, page] = await Promise.all([
        homeLeave(actor),
        actor.query(api.crm.leave.list, {
          paginationOpts: { cursor: null, numItems: 50 },
          status: "Pending",
        }),
      ]);
      return { home: home.pending, page: page.page };
    })
  );
  for (const { home, page } of compared) {
    expect(home.total).toBe(page.length);
    expect(home.rows).toHaveLength(Math.min(page.length, 3));
    expect(home.rows).toEqual(home.rows.map(({ id }) => page.find((row) => row.id === id)));
  }
  expect(compared.map(({ home }) => home.total)).toEqual([2, 2, 1, 4, 4]);
});

test("away this week is approved leave that touches Monday to Sunday, for the people one may see", async () => {
  const f = setup();
  const leave = leaveFixture(f);
  const [hr, asha, bala, chetan, divya, esha] = await Promise.all([
    f.staff("hr", ["HR"]),
    f.staff("asha", ["Sales"]),
    f.staff("bala", ["Sales"]),
    f.staff("chetan", ["Sales"]),
    f.staff("divya", ["Sales"]),
    f.staff("esha", ["Sales"]),
  ]);
  const approved = { status: "Approved" } as const;
  await Promise.all([
    leave(asha.id, { ...approved, endDate: "2026-12-21", startDate: "2026-12-18" }),
    leave(bala.id, { ...approved, endDate: "2027-01-05", startDate: "2026-12-27" }),
    leave(chetan.id, { ...approved, endDate: "2026-12-31", startDate: "2026-09-01" }),
    leave(divya.id, { ...approved, endDate: "2026-12-20", startDate: "2026-12-14" }),
    leave(divya.id, { ...approved, endDate: "2026-12-29", startDate: "2026-12-28" }),
    leave(esha.id, { endDate: "2026-12-24", startDate: "2026-12-22" }),
  ]);
  const { away } = await homeLeave(hr.actor);
  expect(away).toMatchObject({
    complete: true,
    total: 3,
    weekEnd: "2026-12-27",
    weekStart: "2026-12-21",
  });
  expect(away.rows.map((row) => row.staffName)).toEqual(["chetan", "asha", "bala"]);
  expect((await homeLeave(asha.actor)).away.rows.map((row) => row.staffName)).toEqual(["asha"]);
});

test("pending leave that stops early says so", async () => {
  const f = setup();
  const leave = leaveFixture(f);
  const [hr, asha] = await Promise.all([f.staff("hr", ["HR"]), f.staff("asha", ["Sales"])]);
  await Promise.all(Array.from({ length: 121 }, () => leave(asha.id)));
  const { pending } = await homeLeave(hr.actor);
  expect(pending).toMatchObject({ complete: false, total: 120 });
  expect(pending.rows).toHaveLength(3);
});

test("one person with two leaves in a week is one person away", async () => {
  const f = setup();
  const leave = leaveFixture(f);
  const [hr, asha] = await Promise.all([f.staff("hr", ["HR"]), f.staff("asha", ["Sales"])]);
  await Promise.all([
    leave(asha.id, { endDate: "2026-12-21", startDate: "2026-12-21", status: "Approved" }),
    leave(asha.id, { endDate: "2026-12-24", startDate: "2026-12-24", status: "Approved" }),
  ]);
  const { away } = await homeLeave(hr.actor);
  expect(away.total).toBe(1);
  expect(away.rows).toHaveLength(2);
  expect(Object.keys(away.rows[0] ?? {}).sort()).toEqual([
    "endDate",
    "id",
    "leaveType",
    "staffId",
    "staffName",
    "startDate",
  ]);
});

/** Adds one row after another, each newer than the one before it. */
async function addInOrder(count: number, add: (index: number) => Promise<Id<TableNames>>) {
  for (let index = 0; index < count; index += 1) {
    await add(index);
  }
}

/** Stored totals are ready, as they are on every day but the first. */
const publishTotals = (f: ReturnType<typeof setup>) => f.storeJobTotals([]);

const HOME_DAY = { referenceDate: TODAY, referenceNow: at(`${TODAY}T06:00:00Z`) };

const CONFIRMED = {
  contractingStatus: "Order Confirmed",
  leadStage: "Confirmation",
  salesStatus: "Order Confirmed",
} as const;

/** Every order the Job Card queue page shows this person, over all its pages. */
async function jobCardQueue(
  person: Awaited<ReturnType<ReturnType<typeof setup>["staff"]>>,
  created: { createdAtFrom?: number; createdAtTo?: number } = {}
) {
  let count = 0;
  let cursor: string | null = null;
  for (;;) {
    const page: FunctionReturnType<typeof api.crm.queries.listPage> = await person.actor.query(
      api.crm.queries.listPage,
      { ...created, needsJobCard: true, paginationOpts: { cursor, numItems: 50 } }
    );
    count += page.page.length;
    if (page.isDone) {
      return count;
    }
    cursor = page.continueCursor;
  }
}

const QUEUE_READERS: Role[] = [
  "Accounts",
  "Accounts Head",
  "Admin",
  "Director Cement",
  "Directors",
  "Operations Head",
];

for (const role of QUEUE_READERS) {
  test(`${role}: Job Cards Pending is what the queue page lists, whatever else waits`, async () => {
    const f = setup();
    const person = await f.staff("person", [role]);
    const cement = { ...CONFIRMED, queryType: "Cement" } as const;
    const opened = await f.enquiry(cement);
    // The query of this Job Card does not name it yet, as on older rows.
    const jobCardId = await f.job({ queryId: opened });
    await Promise.all([
      publishTotals(f),
      ...Array.from({ length: 9 }, () => f.approval()),
      ...Array.from({ length: 9 }, () => f.invoice(jobCardId, { dueDate: "2026-12-01" })),
    ]);
    const counts: number[] = [];
    let added = 0;
    for (const waiting of [0, 1, 98, 99]) {
      await addInOrder(waiting - added, (index) =>
        f.enquiry({ ...cement, createdAt: 2000 + added + index })
      );
      added = waiting;
      const [home, queue] = await Promise.all([f.summary(person, HOME_DAY), jobCardQueue(person)]);
      expect(queue).toBe(waiting);
      expect(home.partialTotals).not.toContain("jobCardsPending");
      counts.push(home.metrics.jobCardsPending);
    }
    expect(counts).toEqual([0, 1, 98, 99]);
    // The walk now holds its limit of 100 orders and there is one more.
    await f.enquiry({ ...cement, createdAt: 9000 });
    const cut = await f.summary(person, HOME_DAY);
    expect(cut.metrics.jobCardsPending).toBe(100);
    expect(cut.partialTotals).toContain("jobCardsPending");
  });
}

test("Job Cards Pending is empty for those who may not open one", async () => {
  const f = setup();
  const [contracting, sales] = await Promise.all([
    f.staff("contracting", ["Contracting Head"]),
    f.staff("sales", ["Sales"]),
  ]);
  await f.enquiry({ ...CONFIRMED, createdBy: sales.authUserId });
  for (const person of [contracting, sales]) {
    expect(await f.summary(person, HOME_DAY)).toMatchObject({ metrics: { jobCardsPending: 0 } });
  }
});

test("Job Cards Pending in a period starts and ends on the day in India, like the queue page", async () => {
  const f = setup();
  const accounts = await f.staff("accounts", ["Accounts"]);
  const times = [
    "2026-11-30T18:29:59.999Z",
    "2026-11-30T18:30:00.000Z",
    "2026-12-01T18:29:59.999Z",
    "2026-12-01T18:30:00.000Z",
  ];
  await Promise.all(times.map((time) => f.enquiry({ ...CONFIRMED, createdAt: at(time) })));
  const day = { from: "2026-12-01", to: "2026-12-01" };
  const home = await f.summary(accounts, { ...HOME_DAY, dateRange: day });
  expect(home.metrics.jobCardsPending).toBe(2);
  expect(
    await jobCardQueue(accounts, { createdAtFrom: at(times[1]), createdAtTo: at(times[2]) })
  ).toBe(2);
});

test("an order whose Job Card is older than the newest ones is not named as waiting for one", async () => {
  const f = setup();
  const [director, opened, waiting] = await Promise.all([
    f.staff("director", ["Directors"]),
    f.enquiry(CONFIRMED),
    f.enquiry(CONFIRMED),
  ]);
  await Promise.all([f.job({ queryId: opened }), publishTotals(f)]);
  await bury(f.job);
  const { urgentActions } = await f.summary(director, HOME_DAY);
  expect(urgentActions.map((action) => action.entityId)).toEqual([waiting]);
});

const DEPARTURE_READERS: Role[] = [
  "Accounts Head",
  "Admin",
  "Director Cement",
  "Directors",
  "Head of Ticketing",
  "Operations Head",
];

for (const role of DEPARTURE_READERS) {
  test(`${role}: a departures total from the newest Job Cards agrees with the list or says it is short`, async () => {
    const f = setup();
    const [person, queryId] = await Promise.all([
      f.staff("person", [role]),
      f.enquiry({ ...CONFIRMED, queryType: "Cement" }),
    ]);
    await Promise.all([publishTotals(f), f.job({ queryId, travelStartDate: "2026-12-28" })]);
    const read = async () => {
      const [home, list] = await Promise.all([
        f.summary(person, HOME_DAY),
        person.actor.query(api.crm.dashboard.getHomeDepartures, { referenceDate: TODAY }),
      ]);
      return {
        list: list.total,
        short: home.partialTotals.includes("departures30d"),
        total: home.metrics.departures30d,
      };
    };
    expect(await read()).toEqual({ list: 1, short: false, total: 1 });
    await bury(() => f.job({ createdAt: 2000, queryId }));
    expect(await read()).toEqual({ list: 1, short: true, total: 0 });
  });
}

const CONTRACTING_READERS: Role[] = [
  "Admin",
  "Contracting Head",
  "Director Cement",
  "Directors",
  "Operations Head",
];

const withContracting = (summary: Awaited<ReturnType<ReturnType<typeof setup>["summary"]>>) => ({
  short: summary.partialTotals.includes("proposalsWithContracting"),
  value: summary.departmentWorkflow.find((row) => row.label.startsWith("Contracting"))?.value,
});

for (const role of CONTRACTING_READERS) {
  test(`${role}: Proposal with Contracting counts the older queries too, or says it is cut`, async () => {
    const f = setup();
    const person = await f.staff("person", [role]);
    await publishTotals(f);
    let added = 0;
    const addUpTo = async (total: number) => {
      const start = added;
      await Promise.all(
        Array.from({ length: total - start }, (_, index) =>
          f.enquiry({ createdAt: 100_000 - start - index, queryType: "Cement" })
        )
      );
      added = total;
      return withContracting(await f.summary(person, HOME_DAY));
    };
    expect(await addUpTo(0)).toEqual({ short: false, value: 0 });
    expect(await addUpTo(1)).toEqual({ short: false, value: 1 });
    expect(await addUpTo(240)).toEqual({ short: false, value: 240 });
    expect(await addUpTo(241)).toEqual({ short: false, value: 241 });
    // The walk behind the newest page starts on its oldest row and holds 100.
    expect(await addUpTo(339)).toEqual({ short: false, value: 339 });
    expect(await addUpTo(340)).toEqual({ short: true, value: 339 });
  });
}

test("Proposal with Contracting leaves out queries that are lost or confirmed", async () => {
  const f = setup();
  const [director] = await Promise.all([
    f.staff("director", ["Directors"]),
    f.enquiry(),
    f.enquiry({ contractingStatus: "Proposal in progress" }),
    f.enquiry({ contractingStatus: "Proposal sent" }),
    f.enquiry({ salesStatus: "Order Lost" }),
    f.enquiry({ salesStatus: "Order Confirmed" }),
  ]);
  expect(withContracting(await f.summary(director, HOME_DAY))).toEqual({ short: false, value: 2 });
});

test("team workload says when it counted only the newest records", async () => {
  const f = setup();
  const director = await f.staff("director", ["Directors"]);
  const workload = () => director.actor.query(api.crm.dashboard.getPortalDashboardCapacity, {});
  await bury(f.enquiry);
  expect((await workload()).fromNewest).toBeUndefined();
  await f.enquiry();
  expect((await workload()).fromNewest).toBe(240);
});

test("until stored totals are ready, the home says so and names every total that is cut", async () => {
  const f = setup();
  const director = await f.staff("director", ["Directors"]);
  await bury(f.enquiry);
  await f.enquiry();
  const { aggregateCoverage, metrics, partialTotals } = await f.summary(director, HOME_DAY);
  expect(aggregateCoverage.complete).toBe(false);
  expect(metrics.activeQueries).toBe(240);
  expect(partialTotals).toContain("activeQueries");
  const coverage = await director.actor.query(api.crm.dashboard.getPortalMetricCoverage, {});
  expect(coverage.complete).toBe(false);
  await publishTotals(f);
  expect((await f.summary(director, HOME_DAY)).aggregateCoverage.complete).toBe(true);
});
