import type { FunctionArgs } from "convex/server";
import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";
import { handleHomeDepartures } from "./dashboardHomeReads";
import { countReads } from "./dashboardRows.fixture";
import {
  INVOICE_OUTSTANDING_PROJECTION_KEY,
  INVOICE_OUTSTANDING_PROJECTION_VERSION,
} from "./invoiceOutstandingPolicy";
import { METRIC_VERSION } from "./metricAggregates";

/**
 * Each read here takes a shorter way for some roles. The answer has to stay the one the rows give, for
 * someone who sees everything, someone who sees a part, someone without the permission, and past the
 * 240 rows a snapshot holds. Synthetic data only.
 */
const ISSUER = "https://crm-reads.test";
const TODAY = "2026-12-21";
/** More rows than one snapshot page holds. */
const MANY = 250;

type Role = Doc<"staffUsers">["roles"][number];

function setup() {
  const t = convexTest({ modules, schema, transactionLimits: true });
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
  const enquiry = (queryCode: string, fields: Partial<Doc<"queries">> = {}) =>
    t.run((ctx) =>
      ctx.db.insert("queries", {
        clientName: "Acme",
        contractingStatus: "Query Received",
        createdAt: 1000,
        createdBy: "auth-someone",
        paxCount: 2,
        queryCode,
        queryType: "MICE",
        salesStatus: "Proposal in discussion",
        travelType: "Domestic Travel",
        updatedAt: 1000,
        ...fields,
      })
    );
  const job = (jobCode: string, fields: Partial<Doc<"jobCards">> = {}) =>
    t.run((ctx) =>
      ctx.db.insert("jobCards", {
        clientName: `Client of ${jobCode}`,
        confirmedPax: 2,
        createdAt: 1000,
        createdBy: "auth-someone",
        jobCode,
        status: "Open",
        updatedAt: 1000,
        ...fields,
      })
    );
  const invoice = (
    invoiceNumber: string,
    jobCardId: Id<"jobCards">,
    fields: Partial<Doc<"invoices">> = {}
  ) =>
    t.run((ctx) =>
      ctx.db.insert("invoices", {
        balanceAmount: 500,
        createdAt: 1000,
        createdBy: "auth-someone",
        expectedAmount: 500,
        hasOutstandingBalance: true,
        invoiceNumber,
        jobCardId,
        receivedAmount: 0,
        status: "Generated",
        updatedAt: 1000,
        ...fields,
      })
    );
  const approval = (requestCode: string, fields: Partial<Doc<"approvalRequests">> = {}) =>
    t.run((ctx) =>
      ctx.db.insert("approvalRequests", {
        createdAt: 1000,
        entityId: "none",
        entityType: "proposal",
        requestCode,
        requestedBy: "auth-someone",
        status: "Pending",
        summary: "Needs a decision",
        type: "Discount",
        updatedAt: 1000,
        ...fields,
      })
    );
  const proposal = (proposalCode: string, queryId?: Id<"queries">) =>
    t.run(async (ctx) => {
      const id = await ctx.db.insert("proposals", {
        clientName: "Acme",
        createdAt: 1000,
        createdBy: "auth-someone",
        preparedBy: "Someone",
        proposalCode,
        status: "Draft",
        updatedAt: 1000,
      });
      if (queryId) {
        await ctx.db.insert("proposalQueryLinks", {
          createdAt: 1000,
          createdBy: "auth-someone",
          proposalId: id,
          queryId,
        });
      }
    });
  const ticket = (
    ticketNumber: string,
    jobCardId: Id<"jobCards">,
    travellerId?: Id<"travellers">
  ) =>
    t.run((ctx) =>
      ctx.db.insert("tickets", {
        createdAt: 1000,
        createdBy: "auth-someone",
        jobCardId,
        paymentType: "Company Paid",
        ticketNumber,
        ticketStatus: "Pending Issue",
        travellerId,
        updatedAt: 1000,
      })
    );
  /** Adds the travellers of one group, in batches that fit a mutation. */
  const travellers = async (
    jobCardId: Id<"jobCards">,
    count: number,
    fields: (index: number) => Partial<Doc<"travellers">>
  ) => {
    const indexes = Array.from({ length: count }, (_, index) => index);
    const batches = Array.from({ length: Math.ceil(count / 50) }, (_, batch) =>
      indexes.slice(batch * 50, (batch + 1) * 50)
    );
    const ids = await Promise.all(
      batches.map((batch) =>
        t.run((ctx) =>
          Promise.all(
            batch.map(async (index) => {
              const facts = { visaStatus: "Not Started" as const, ...fields(index) };
              const travellerId = await ctx.db.insert("travellers", {
                callingStatus: "Pending",
                createdAt: 1000,
                createdBy: "auth-someone",
                foodPreference: "Veg",
                fullName: numbered("Traveller", index),
                guestType: "Employee",
                jobCardId,
                paymentType: "Company Paid",
                roomType: "Twin",
                ticketStatus: "Pending Issue",
                updatedAt: 1000,
                visaRequired: true,
                ...facts,
              });
              // The app adds every traveller with a visa record.
              await ctx.db.insert("visaRecords", {
                createdAt: 1000,
                jobCardId,
                status: facts.visaStatus,
                travellerId,
                updatedAt: 1000,
                updatedBy: "auth-someone",
              });
              return travellerId;
            })
          )
        )
      )
    );
    return ids.flat();
  };
  /** Adds the given records to the stored totals the way the scheduled job does. */
  const syncTotals = async (sourceType: "travellers", sourceIds: string[]) => {
    for (const sourceId of sourceIds) {
      await t.mutation(internal.crm.metricAggregates.syncEntity, { sourceId, sourceType });
    }
  };
  /** Publishes stored totals, with one month of values for each scope. */
  const storeTotals = (totals: [string, Record<string, number>][]) =>
    t.run(async (ctx) => {
      await ctx.db.insert("crmMetricPublications", {
        generation: 1,
        key: "global",
        metricVersion: METRIC_VERSION,
        publishedAt: 1000,
      });
      await Promise.all(
        totals.map(([scope, values]) =>
          ctx.db.insert("crmMetricBuckets", {
            periodKey: "1970-01",
            periodType: "month",
            scope,
            updatedAt: 1000,
            values,
          })
        )
      );
    });
  return {
    approval,
    enquiry,
    invoice,
    job,
    proposal,
    staff,
    storeTotals,
    syncTotals,
    t,
    ticket,
    travellers,
  };
}

function numbered(prefix: string, index: number) {
  return `${prefix}-${String(index).padStart(3, "0")}`;
}

type Person = Awaited<ReturnType<ReturnType<typeof setup>["staff"]>>;

/** Every row of a finance list, page by page, so nothing past the first page is left out. */
async function everyPage<Row>(
  read: (paginationOpts: { cursor: string | null; numItems: number }) => Promise<{
    continueCursor: string;
    isDone: boolean;
    page: Row[];
  }>
) {
  const rows: Row[] = [];
  let cursor: string | null = null;
  for (let pages = 0; pages < 20; pages += 1) {
    const result = await read({ cursor, numItems: 50 });
    rows.push(...result.page);
    if (result.isDone) {
      return rows;
    }
    cursor = result.continueCursor;
  }
  throw new Error("The list did not end");
}

const financeLists = (person: Person) =>
  Promise.all([
    everyPage((paginationOpts) =>
      person.actor.query(api.crm.finance.listFinancePnl, { paginationOpts })
    ),
    everyPage((paginationOpts) =>
      person.actor.query(api.crm.finance.listInvoices, { paginationOpts })
    ),
    everyPage((paginationOpts) =>
      person.actor.query(api.crm.finance.listFinanceOutstanding, {
        paginationOpts,
        referenceDate: TODAY,
      })
    ),
  ]);

test("finance lists show each role the Job Cards it may see, past one page of them", async () => {
  const f = setup();
  const [finance, accountsHead, cement, sales, event, cementEvent] = await Promise.all([
    f.staff("finance", ["Finance"]),
    f.staff("accounts-head", ["Accounts Head"]),
    f.staff("cement", ["Accounts", "Sales Cement"]),
    f.staff("sales", ["Sales"]),
    f.enquiry("Q-EVENT"),
    f.enquiry("Q-CEMENT", { queryType: "Cement", salesOwnerName: "cement" }),
  ]);
  // Of every five Job Cards, one has an ordinary query, one a Cement query, and three have none.
  const linked = [event, cementEvent];
  const jobs = await Promise.all(
    Array.from({ length: MANY }, (_, index) =>
      f.job(numbered("JC", index), { queryId: linked[index % 5] })
    )
  );
  await Promise.all(jobs.map((id, index) => f.invoice(numbered("INV", index), id)));
  await f.t.run((ctx) =>
    ctx.db.insert("invoiceOutstandingProjectionReadiness", {
      cursor: null,
      generation: 1,
      key: INVOICE_OUTSTANDING_PROJECTION_KEY,
      processed: MANY,
      ready: true,
      residuals: 0,
      stage: "complete",
      startedAt: 1000,
      status: "complete",
      updatedAt: 1000,
      version: INVOICE_OUTSTANDING_PROJECTION_VERSION,
    })
  );
  await f.storeTotals(
    jobs.map((id) => [`job:${id}`, { "expenseEntries.approved": 125, "invoices.expected": 500 }])
  );

  const codes = Array.from({ length: MANY }, (_, index) => numbered("JC", index));
  const [profit, invoices, outstanding] = await financeLists(finance);
  for (const rows of [profit, invoices, outstanding]) {
    expect(rows.map((row) => row.jobCode).sort()).toEqual(codes);
  }
  expect(profit[0]).toMatchObject({ expense: 125, marginPercent: 75, profit: 375, revenue: 500 });

  // An Accounts Head sees every query, so also every Job Card that has one.
  const withQuery = codes.filter((_, index) => index % 5 < 2);
  for (const rows of await financeLists(accountsHead)) {
    expect(rows.map((row) => row.jobCode).sort()).toEqual(withQuery);
  }
  // A Cement role narrows an accountant to the Cement queries they own.
  const withCementQuery = codes.filter((_, index) => index % 5 === 1);
  for (const rows of await financeLists(cement)) {
    expect(rows.map((row) => row.jobCode).sort()).toEqual(withCementQuery);
  }

  await expect(financeLists(sales)).rejects.toThrow("FORBIDDEN");
});

const departures = (person: Person) =>
  person.actor.query(api.crm.dashboard.getHomeDepartures, { referenceDate: TODAY });

/** One in two has a ticket, one in three a room, and one in five each kind of finished visa. */
const mixedProgress = (index: number): Partial<Doc<"travellers">> => ({
  hotelAllocation: index % 3 === 0 ? "Room 1" : undefined,
  ticketStatus: index % 2 === 0 ? "Issued" : "Pending Issue",
  visaStatus: (["Approved", "Not Required"] as const)[index % 5] ?? "Not Started",
});

test("departures say the same from the stored totals as from the travellers", async () => {
  const f = setup();
  const [head, owner, accounts, sales, group, theirs] = await Promise.all([
    f.staff("operations-head", ["Operations Head"]),
    f.staff("operations", ["Operations"]),
    f.staff("accounts", ["Accounts"]),
    f.staff("sales", ["Sales"]),
    f.job("GROUP", { travelStartDate: "2026-12-24" }),
    f.job("OWNED", { operationsOwnerName: "operations", travelStartDate: "2026-12-26" }),
    f.job("NOBODY-YET", { travelStartDate: "2026-12-25" }),
  ]);
  const ids = await Promise.all([
    f.travellers(group, 60, mixedProgress),
    f.travellers(theirs, 7, mixedProgress),
  ]);
  const read = () => Promise.all([head, owner, accounts, sales].map(departures));

  const fromTravellers = await read();
  await f.syncTotals("travellers", ids.flat());
  await f.storeTotals([]);
  const fromTotals = await read();

  expect(fromTotals).toEqual(fromTravellers);
  const [all, own, noTravellers, none] = fromTotals;
  expect(all.rows.map((row) => row.progress)).toEqual([
    { complete: true, rooming: 20, tickets: 30, travellers: 60, visas: 24 },
    { complete: true, rooming: 0, tickets: 0, travellers: 0, visas: 0 },
    { complete: true, rooming: 3, tickets: 4, travellers: 7, visas: 4 },
  ]);
  expect(own.rows.map((row) => row.jobCode)).toEqual(["OWNED"]);
  expect(noTravellers.rows.map((row) => row.progress)).toEqual([null, null, null]);
  expect(none).toEqual({ complete: true, rows: [], total: 0 });
});

test("a departure counts all of a large group, and counts travellers itself while totals wait", async () => {
  const f = setup();
  const [head, group] = await Promise.all([
    f.staff("operations-head", ["Operations Head"]),
    f.job("LARGE", { travelStartDate: "2026-12-24" }),
  ]);
  const ids = await f.travellers(group, MANY, mixedProgress);
  await f.syncTotals("travellers", ids);
  await f.storeTotals([]);
  const whole = { complete: true, rooming: 84, tickets: 125, travellers: MANY, visas: 100 };
  expect((await departures(head)).rows[0].progress).toEqual(whole);

  // A traveller changed and its totals have not caught up: the travellers are read, 200 at most.
  await f.t.run(async (ctx) => {
    await ctx.db.patch("travellers", ids[1], { ticketStatus: "Issued" });
    await ctx.db.insert("crmMetricDirty", {
      createdAt: 1000,
      key: `source:travellers:${ids[1]}`,
      kind: "source",
      sourceId: ids[1],
      sourceType: "travellers",
      updatedAt: 1000,
    });
  });
  expect((await departures(head)).rows[0].progress).toMatchObject({
    complete: false,
    tickets: 101,
    travellers: 200,
  });
});

/** One departure with two groups of 60 and 7, where `guide` leads the smaller one. */
async function departureOfTwoGroups(f: ReturnType<typeof setup>, guide: Person) {
  const jobCardId = await f.job("TWO-GROUPS", {
    assignedTourManagerStaffIds: [guide.id],
    confirmedPax: 70,
    travelStartDate: "2026-12-24",
  });
  const batch = (batchCode: string, confirmedPax: number) =>
    f.t.run((ctx) =>
      ctx.db.insert("travelBatches", {
        batchCode,
        batchReference: `TWO-GROUPS-${batchCode}`,
        confirmedPax,
        createdAt: 1000,
        createdBy: "auth-someone",
        jobCardId,
        status: "Open",
        updatedAt: 1000,
      })
    );
  const [large, small] = await Promise.all([batch("B01", 62), batch("B02", 8)]);
  const [assignmentId, ...travellerIds] = await Promise.all([
    f.t.run((ctx) =>
      ctx.db.insert("tourManagerAssignments", {
        callingStatus: "Pending",
        createdAt: 1000,
        createdBy: "auth-someone",
        jobCardId,
        name: "guide",
        staffId: guide.id,
        status: "Assigned",
        travelBatchId: small,
        updatedAt: 1000,
      })
    ),
    f.travellers(jobCardId, 60, (index) => ({ ...mixedProgress(index), travelBatchId: large })),
    f.travellers(jobCardId, 7, (index) => ({ ...mixedProgress(index), travelBatchId: small })),
  ]);
  return { assignmentId, large, travellerIds: travellerIds.flat() };
}

test("a departure shows a tour manager their own groups, from the travellers and from the totals", async () => {
  const f = setup();
  const [guide, head] = await Promise.all([
    f.staff("guide", ["Tour Manager"]),
    f.staff("operations-head", ["Operations Head"]),
  ]);
  const { assignmentId, large, travellerIds } = await departureOfTwoGroups(f, guide);
  const read = async (person: Person) => {
    const { complete, rows, total } = await departures(person);
    return { complete, shown: rows.map(({ pax, progress }) => ({ pax, progress })), total };
  };
  const ownGroup = {
    complete: true,
    shown: [
      { pax: 8, progress: { complete: true, rooming: 3, tickets: 4, travellers: 7, visas: 4 } },
    ],
    total: 1,
  };
  const wholeTrip = {
    complete: true,
    shown: [
      {
        pax: 70,
        progress: { complete: true, rooming: 23, tickets: 34, travellers: 67, visas: 28 },
      },
    ],
    total: 1,
  };
  expect([await read(guide), await read(head)]).toEqual([ownGroup, wholeTrip]);

  await f.syncTotals("travellers", travellerIds);
  await f.storeTotals([]);
  expect([await read(guide), await read(head)]).toEqual([ownGroup, wholeTrip]);

  // Leading both groups, or the trip as a whole, adds up to the same numbers.
  await f.t.run(async (ctx) => {
    const own = await ctx.db.get("tourManagerAssignments", assignmentId);
    if (own) {
      const { _creationTime, _id, ...fields } = own;
      await ctx.db.insert("tourManagerAssignments", { ...fields, travelBatchId: large });
    }
  });
  expect(await read(guide)).toEqual(wholeTrip);
  await f.t.run((ctx) =>
    ctx.db.patch("tourManagerAssignments", assignmentId, { travelBatchId: undefined })
  );
  expect(await read(guide)).toEqual(wholeTrip);
});

/** Trips a day apart, each in two groups of 1 and 2 travellers. `guide` leads the smaller one. */
async function tripsOfTwoGroups(f: ReturnType<typeof setup>, guide: Person, count: number) {
  await Promise.all(
    Array.from({ length: count }, async (_, index) => {
      const jobCardId = await f.job(`TRIP-${index + 1}`, {
        assignedTourManagerStaffIds: [guide.id],
        confirmedPax: 3,
        travelStartDate: `2026-12-2${index + 1}`,
      });
      const [mine, other] = await Promise.all(
        (["B01", "B02"] as const).map((batchCode, group) =>
          f.t.run((ctx) =>
            ctx.db.insert("travelBatches", {
              batchCode,
              batchReference: `TRIP-${index + 1}-${batchCode}`,
              confirmedPax: group + 1,
              createdAt: 1000,
              createdBy: "auth-someone",
              jobCardId,
              status: "Open",
              updatedAt: 1000,
            })
          )
        )
      );
      await Promise.all([
        f.t.run((ctx) =>
          ctx.db.insert("tourManagerAssignments", {
            callingStatus: "Pending",
            createdAt: 1000,
            createdBy: "auth-someone",
            jobCardId,
            name: "guide",
            staffId: guide.id,
            status: "Assigned",
            travelBatchId: mine,
            updatedAt: 1000,
          })
        ),
        f.travellers(jobCardId, 1, () => ({ travelBatchId: mine })),
        f.travellers(jobCardId, 2, () => ({ travelBatchId: other })),
      ]);
    })
  );
}

test.each([
  [5, 5],
  [9, 6],
])(
  "a tour manager of one group gets the next departures, %i leaving and %i sent, each with that group only",
  async (leaving, sent) => {
    const f = setup();
    const [guide, stranger] = await Promise.all([
      f.staff("guide", ["Tour Manager"]),
      f.staff("stranger", ["Tour Manager"]),
    ]);
    await tripsOfTwoGroups(f, guide, leaving);
    const { rows, total } = await departures(guide);
    expect(rows.map(({ jobCode, pax, progress }) => [jobCode, pax, progress?.travellers])).toEqual(
      Array.from({ length: sent }, (_, index) => [`TRIP-${index + 1}`, 1, 1])
    );
    expect(total).toBe(leaving);
    expect(await departures(stranger)).toEqual({ complete: true, rows: [], total: 0 });
  }
);

test("five departures read their Job Cards once and the stored totals of each", async () => {
  const f = setup();
  const [head, ...jobs] = await Promise.all([
    f.staff("operations-head", ["Operations Head"]),
    ...[1, 2, 3, 4, 5].map((day) => f.job(`DAY-${day}`, { travelStartDate: `2026-12-2${day}` })),
  ]);
  const ids = await Promise.all(jobs.map((job) => f.travellers(job, 10, mixedProgress)));
  await f.syncTotals("travellers", ids.flat());
  await f.storeTotals([]);
  const { rows } = await head.actor.run(async (ctx) => {
    const { ctx: counted, reads } = countReads(ctx);
    const sent = await handleHomeDepartures(counted, { referenceDate: TODAY });
    expect(sent.rows).toHaveLength(5);
    return reads;
  });
  // Each departure costs one stored total. No traveller is read while the totals are whole.
  expect(rows).toEqual({
    authIdentityLinks: 1,
    crmMetricBuckets: 5,
    crmMetricPublications: 1,
    jobCards: 5,
    staffUsers: 1,
  });
});

/** The parts of the home summary that come from approvals and invoices. */
async function moneyAndDecisions(person: Person) {
  const { metrics, overdueInvoices, partialTotals, urgentActions } = await person.actor.query(
    api.crm.dashboard.getPortalSummary,
    { referenceDate: TODAY, referenceNow: Date.parse(`${TODAY}T06:00:00Z`) }
  );
  return {
    actions: urgentActions.map((action) => action.label),
    outstanding: metrics.outstandingAmount,
    overdue: overdueInvoices.map((invoice) => [invoice.invoiceNumber, invoice.clientName]),
    partialTotals,
    pendingApprovals: metrics.pendingApprovals,
  };
}

test("the home summary lists waiting approvals and overdue invoices for each role", async () => {
  const f = setup();
  const [director, finance, accountsHead, hr, sales, linked] = await Promise.all([
    f.staff("director", ["Directors"]),
    f.staff("finance", ["Finance"]),
    f.staff("accounts-head", ["Accounts Head"]),
    f.staff("hr", ["HR"]),
    f.staff("sales", ["Sales"]),
    f.enquiry("Q-LINKED"),
  ]);
  const [open, unlinked] = await Promise.all([f.job("JC-1", { queryId: linked }), f.job("JC-2")]);
  await Promise.all([
    f.approval("OLD", { createdAt: 2000 }),
    f.approval("NEW", { createdAt: 3000 }),
    f.approval("DECIDED", { createdAt: 4000, status: "Approved" }),
    f.invoice("LATE", open, { createdAt: 2000, dueDate: "2026-12-01" }),
    f.invoice("LATER", open, { createdAt: 3000, dueDate: "2026-12-10" }),
    f.invoice("NO-FLAG", unlinked, {
      createdAt: 4000,
      dueDate: "2026-11-01",
      hasOutstandingBalance: undefined,
    }),
    f.invoice("DUE-TODAY", open, { dueDate: TODAY }),
    f.invoice("NO-DATE", open, { dueDate: "" }),
    f.invoice("PAID", open, {
      balanceAmount: 0,
      dueDate: "2026-10-01",
      hasOutstandingBalance: false,
      receivedAmount: 500,
    }),
  ]);
  const people = [director, finance, accountsHead, hr, sales];
  const read = () => Promise.all(people.map(moneyAndDecisions));
  const whole = {
    actions: [
      "NEW approval pending: Needs a decision",
      "OLD approval pending: Needs a decision",
      "NO-FLAG has overdue balance",
      "LATER has overdue balance",
      "LATE has overdue balance",
    ],
    outstanding: 2500,
    overdue: [
      ["NO-FLAG", "Client of JC-2"],
      ["LATE", "Client of JC-1"],
      ["LATER", "Client of JC-1"],
    ],
    partialTotals: [],
    pendingApprovals: 2,
  };
  const [all, money, some, decisions, none] = await read();
  expect(all).toEqual(whole);
  expect(money).toEqual(whole);
  expect(some).toEqual({
    actions: ["LATER has overdue balance", "LATE has overdue balance"],
    outstanding: 2000,
    overdue: [
      ["LATE", "Client of JC-1"],
      ["LATER", "Client of JC-1"],
    ],
    partialTotals: [],
    pendingApprovals: 0,
  });
  expect(decisions).toMatchObject({ outstanding: 0, overdue: [], pendingApprovals: 2 });
  expect(none).toMatchObject({ actions: [], outstanding: 0, overdue: [], pendingApprovals: 0 });

  // With stored totals a director's summary no longer reads the newest invoices.
  await f.storeTotals([["all", { "approvals.pending": 2, "invoices.outstanding": 2500 }]]);
  expect((await read())[0]).toEqual(whole);
});

test("the home summary finds approvals and overdue invoices behind many newer rows", async () => {
  const f = setup();
  const [director, finance, hr, old] = await Promise.all([
    f.staff("director", ["Directors"]),
    f.staff("finance", ["Finance"]),
    f.staff("hr", ["HR"]),
    f.job("JC-OLD"),
  ]);
  await Promise.all([f.approval("OLD"), f.invoice("OLD-LATE", old, { dueDate: "2026-12-01" })]);
  await Promise.all(
    Array.from({ length: MANY }, async (_, index) => {
      const later = { createdAt: 5000 + index };
      const [newer] = await Promise.all([
        f.job(numbered("JC", index), later),
        f.approval(numbered("DONE", index), { ...later, status: "Approved" }),
      ]);
      await f.invoice(numbered("PAID", index), newer, {
        ...later,
        balanceAmount: 0,
        hasOutstandingBalance: false,
      });
    })
  );
  const overdue = [["OLD-LATE", "Client of JC-OLD"]];
  const actions = ["OLD approval pending: Needs a decision", "OLD-LATE has overdue balance"];
  const read = () => Promise.all([director, finance, hr].map(moneyAndDecisions));
  const [all, money, decisions] = await read();
  expect(all).toMatchObject({ actions, overdue, pendingApprovals: 1 });
  expect(money).toMatchObject({ actions, overdue, pendingApprovals: 1 });
  expect(decisions).toMatchObject({ actions: actions.slice(0, 1), pendingApprovals: 1 });
  // The approvals are all counted; the invoice and Job Card totals still say they may be short.
  expect(money.partialTotals).not.toContain("pendingApprovals");
  expect(money.partialTotals).toContain("outstandingAmount");

  await f.storeTotals([["all", { "approvals.pending": 1, "invoices.outstanding": 500 }]]);
  expect((await read())[0]).toMatchObject({ actions, outstanding: 500, overdue });
});

/** The codes a menu lists, newest first, without the dates. */
async function menuCodes(
  person: Person,
  args: FunctionArgs<typeof api.crm.navShortcuts.list> = {}
) {
  const lists = await person.actor.query(api.crm.navShortcuts.list, args);
  const codes = (rows: { label: string }[]) => rows.map((row) => row.label.split(" · ")[0]);
  return {
    jobCards: codes(lists.jobCards),
    proposals: codes(lists.proposals),
    queries: codes(lists.queries),
    tickets: codes(lists.tickets),
  };
}

/** 250 records of each kind, all made at the same moment, of which every tenth is the seller's. */
async function fillMenus(f: ReturnType<typeof setup>) {
  for (let index = 0; index < MANY; index += 1) {
    const own = index % 10 === 0;
    const queryId = await f.enquiry(
      numbered("Q", index),
      own ? { contractingOwnerName: "contracting", salesOwnerName: "sales" } : {}
    );
    const [jobCardId] = await Promise.all([
      f.job(numbered("JC", index), { queryId }),
      f.proposal(numbered("P", index), queryId),
    ]);
    await f.ticket(numbered("T", index), jobCardId);
  }
}

/** The codes of a kind counting down from the newest. */
const newest = (prefix: string, count: number, step = 1, from = MANY - step) =>
  Array.from({ length: count }, (_, index) => numbered(prefix, from - index * step));

test("menus list the newest records each role may open", async () => {
  const f = setup();
  const [director, sales, contracting, finance, hr] = await Promise.all([
    f.staff("director", ["Directors"]),
    f.staff("sales", ["Sales"]),
    f.staff("contracting", ["Contracting"]),
    f.staff("finance", ["Finance"]),
    f.staff("hr", ["HR"]),
  ]);
  await fillMenus(f);
  const none = { jobCards: [], proposals: [], queries: [], tickets: [] };

  expect(await menuCodes(director)).toEqual({
    jobCards: newest("JC", 12),
    proposals: newest("P", 12),
    queries: newest("Q", 12),
    tickets: newest("T", 12),
  });
  // The lists look through the newest 36 records, of which these people have every tenth.
  expect(await menuCodes(sales)).toEqual({
    ...none,
    proposals: newest("P", 3, 10),
    queries: newest("Q", 3, 10),
  });
  expect(await menuCodes(contracting)).toEqual({
    jobCards: newest("JC", 3, 10),
    proposals: newest("P", 3, 10),
    queries: newest("Q", 3, 10),
    tickets: [],
  });
  expect(await menuCodes(finance)).toEqual({ ...none, jobCards: newest("JC", 12) });
  expect(await menuCodes(hr)).toEqual(none);
});

test("a Tour Manager's ticket menu keeps to the travellers of their own group", async () => {
  const f = setup();
  const [guide, jobCardId] = await Promise.all([
    f.staff("guide", ["Tour Manager"]),
    f.job("JC-GROUPS", { legacyTourManagerNames: ["guide"], tourManagerName: "guide" }),
  ]);
  const [mine, other] = await f.t.run((ctx) =>
    Promise.all(
      ["guide", "Someone Else"].map((tourManagerName, index) =>
        ctx.db.insert("travelBatches", {
          batchCode: `B-${index}`,
          batchReference: `Group ${index}`,
          confirmedPax: 1,
          createdAt: 1000,
          createdBy: "auth-someone",
          jobCardId,
          status: "Open",
          tourManagerName,
          updatedAt: 1000,
        })
      )
    )
  );
  const [inGroup, outside] = await f.travellers(jobCardId, 2, (index) => ({
    travelBatchId: [mine, other][index],
  }));
  await Promise.all([
    f.ticket("T-MINE", jobCardId, inGroup),
    f.ticket("T-OTHER", jobCardId, outside),
    f.ticket("T-NOBODY", jobCardId),
  ]);
  expect((await menuCodes(guide)).tickets).toEqual(["T-MINE"]);
});

test("a menu can ask for only its own kind, and for fewer rows", async () => {
  const f = setup();
  const [director, sales] = await Promise.all([
    f.staff("director", ["Directors"]),
    f.staff("sales", ["Sales"]),
  ]);
  await fillMenus(f);
  const none = { jobCards: [], proposals: [], queries: [], tickets: [] };

  expect(await menuCodes(director, { kinds: ["tickets"], limit: 3 })).toEqual({
    ...none,
    tickets: newest("T", 3),
  });
  expect(await menuCodes(sales, { kinds: ["jobCards", "queries"], limit: 2 })).toEqual({
    ...none,
    queries: newest("Q", 2, 10),
  });
  // One row of each kind tells which menus have anything to open.
  expect(await menuCodes(sales, { limit: 1 })).toEqual({
    ...none,
    proposals: newest("P", 1, 10),
    queries: newest("Q", 1, 10),
  });
  await expect(menuCodes(sales, { limit: 0 })).rejects.toThrow("Ask for 1 to 12 shortcuts");
  await expect(menuCodes(sales, { limit: 500 })).rejects.toThrow("Ask for 1 to 12 shortcuts");
});

const roomTotals = (rooms: number) => ({
  "travellers.roomingAssignments": rooms,
  "travellers.roomType.Twin.assignments": rooms,
});

test("the room count of a picked Job Card is its own, whatever else is loaded", async () => {
  const f = setup();
  const [director, operations, picked, other] = await Promise.all([
    f.staff("director", ["Directors"]),
    f.staff("operations", ["Operations"]),
    f.job("JC-PICKED", { operationsOwnerName: "operations" }),
    f.job("JC-OTHER", { operationsOwnerName: "operations" }),
  ]);
  await f.storeTotals([
    ["all", roomTotals(9)],
    [`job:${picked}`, roomTotals(2)],
    [`job:${other}`, roomTotals(5)],
  ]);
  const visibleJobCardIds = [picked, other];
  const roomCount = (person: Person, jobCardId?: Id<"jobCards">) =>
    person.actor.query(api.crm.travellers.getRoomCountSummary, {
      jobCardId,
      jobCardPageComplete: true,
      visibleJobCardIds,
    });
  for (const person of [director, operations]) {
    const own = await roomCount(person, picked);
    expect(own).toMatchObject({
      roomTypes: [{ assignments: 2, roomType: "Twin" }],
      scope: "selected-job",
      totalAssignments: 2,
    });
    expect(own.jobBreakdown.map((row) => row.jobCode)).toEqual(["JC-PICKED"]);
  }
  expect(await roomCount(director)).toMatchObject({ scope: "all-visible", totalAssignments: 9 });
  expect(await roomCount(operations)).toMatchObject({
    scope: "visible-job-page",
    totalAssignments: 7,
  });
});

test("a Job Card names its Query's code only to someone who can see that Query", async () => {
  const f = setup();
  const [accountsHead, accounts, operations, queryId, unconfirmedId] = await Promise.all([
    f.staff("accounts-head", ["Accounts Head"]),
    f.staff("accounts", ["Accounts"]),
    f.staff("operations", ["Operations"]),
    f.enquiry("Q-0381", { salesStatus: "Order Confirmed" }),
    f.enquiry("Q-0382"),
  ]);
  const [jobCardId, openJobId] = await Promise.all([
    f.job("JC-CODE", { operationsOwnerName: "operations", queryId }),
    f.job("JC-OPEN", { queryId: unconfirmedId }),
  ]);
  const detail = (person: Person, id: Id<"jobCards">) =>
    person.actor.query(api.crm.jobCards.getDetail, { jobCardId: id });
  expect(await detail(accountsHead, jobCardId)).toMatchObject({ queryCode: "Q-0381" });
  expect(await detail(accounts, jobCardId)).toMatchObject({ queryCode: "Q-0381" });
  // These two open the Job Card without being able to see its Query.
  for (const hidden of [await detail(operations, jobCardId), await detail(accounts, openJobId)]) {
    expect(hidden).not.toBeNull();
    expect(hidden).not.toHaveProperty("queryCode");
  }
});
