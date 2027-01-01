import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { forRandomCases, type RandomCase } from "../../test-helpers/randomCases";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";
import { outcome } from "./groupWrites.fixture";
import type { StaffOpenWork } from "./staffOpenWork";

// Synthetic data only. Meera leaves the company; whatever she still owns goes to Kabir first.

const NOW = Date.parse("2026-12-21T06:00:00Z");
const ISSUER = "https://open-work.test";
const TEAM: Doc<"staffUsers">["roles"] = [
  "Sales",
  "Contracting",
  "Operations",
  "Ticketing",
  "Tour Manager",
];
const REFUSED = "This person was not deleted, because they still have open work.";
const STAMPS = { createdAt: NOW, createdBy: "someone", updatedAt: NOW };

/** What is open, the record it is, and how to hand it over. */
const WORDS = /^(.+?): (.+?)\. (.+)$/;

type Kind = StaffOpenWork["groups"][number]["kind"];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

async function company() {
  const t = convexTest({ modules, schema, transactionLimits: true });
  const hire = async (
    name: string,
    roles: Doc<"staffUsers">["roles"],
    fields: Partial<Doc<"staffUsers">> = {}
  ) => {
    const key = name.split(" ")[0]?.toLowerCase() ?? name;
    const email = `${key}@example.invalid`;
    return await t.run((ctx) =>
      ctx.db.insert("staffUsers", {
        active: true,
        authUserId: `${ISSUER}|${key}`,
        createdAt: NOW,
        email,
        emailNormalized: email,
        name,
        roles,
        updatedAt: NOW,
        ...fields,
      })
    );
  };
  const as = (key: string) =>
    t.withIdentity({
      email: `${key}@example.invalid`,
      issuer: ISSUER,
      subject: key,
      tokenIdentifier: `${ISSUER}|${key}`,
    });
  const [leaver, heir, colleague] = await Promise.all([
    hire("Meera Joshi", TEAM),
    hire("Kabir Rao", TEAM),
    hire("Nila Sen", ["Accounts"]),
    hire("Asha Admin", ["Admin"]),
  ]);
  const admin = as("asha");
  let made = 0;
  const query = (fields: Partial<Doc<"queries">> = {}) => {
    made += 1;
    return t.run((ctx) =>
      ctx.db.insert("queries", {
        ...STAMPS,
        clientName: "Acme",
        contractingStatus: "Query Received",
        destination: "Bali",
        paxCount: 10,
        queryCode: `Q-${made}`,
        queryType: "MICE",
        salesStatus: "Proposal in discussion",
        ticketingScope: "Both",
        travelType: "International Travel",
        ...fields,
      })
    );
  };
  const job = (fields: Partial<Doc<"jobCards">> = {}) => {
    made += 1;
    return t.run((ctx) =>
      ctx.db.insert("jobCards", {
        ...STAMPS,
        clientName: "Acme",
        confirmedPax: 10,
        destination: "Bali",
        jobCode: `JC-${made}`,
        status: "Open",
        ticketingRequired: true,
        ...fields,
      })
    );
  };
  const series = (jobCardId: Id<"jobCards">, fields: Partial<Doc<"travelBatches">> = {}) => {
    made += 1;
    return t.run((ctx) =>
      ctx.db.insert("travelBatches", {
        ...STAMPS,
        batchCode: `S${made}`,
        batchReference: `JC-S${made}`,
        confirmedPax: 5,
        jobCardId,
        status: "Open",
        ...fields,
      })
    );
  };
  const place = (fields: Partial<Doc<"tourManagerAssignments">>) =>
    t.run((ctx) =>
      ctx.db.insert("tourManagerAssignments", {
        ...STAMPS,
        callingStatus: "Pending",
        name: "Meera Joshi",
        status: "Assigned",
        ...fields,
      })
    );
  const expense = (fields: Partial<Doc<"expenseEntries">> = {}) =>
    t.run((ctx) =>
      ctx.db.insert("expenseEntries", {
        ...STAMPS,
        amount: 500,
        approvalStatus: "Pending",
        category: "Meals",
        createdBy: `${ISSUER}|nila`,
        managerApproverStaffId: leaver,
        managerReviewStatus: "Pending",
        paidBy: "Cash",
        reimbursementStatus: "Pending",
        submittedForApprovalAt: NOW,
        ...fields,
      })
    );
  const leave = (fields: Partial<Doc<"staffLeaveRecords">> = {}) =>
    t.run((ctx) =>
      ctx.db.insert("staffLeaveRecords", {
        ...STAMPS,
        endDate: "2027-01-06",
        headApproverStaffId: leaver,
        headReviewStatus: "Pending",
        reason: "Synthetic private reason",
        staffId: colleague,
        startDate: "2027-01-05",
        status: "Pending",
        ...fields,
      })
    );
  const change = (id: Id<"staffUsers">, fields: Partial<Doc<"staffUsers">>) =>
    t.run((ctx) => ctx.db.patch("staffUsers", id, fields));
  /** The Edit staff form, saved with one field changed. */
  const editColleague = (fields: {
    leaveHeadApproverId?: string;
    reportingManagerStaffId?: string;
  }) =>
    admin.mutation(api.crm.staff.upsertStaff, {
      active: true,
      email: "nila@example.invalid",
      name: "Nila Sen",
      roles: ["Accounts"],
      seen: Object.fromEntries(Object.keys(fields).map((field) => [field, leaver])),
      staffId: colleague,
      ...fields,
    });
  return {
    admin,
    as,
    change,
    colleague,
    editColleague,
    expense,
    heir,
    hire,
    job,
    kinds: async () => {
      const work = await admin.query(api.crm.staff.getOpenWork, { staffId: leaver });
      return work?.groups.map((group) => group.kind);
    },
    labels: async () => {
      const work = await admin.query(api.crm.staff.getOpenWork, { staffId: leaver });
      return work?.groups.flatMap((group) => group.items.map((item) => item.label));
    },
    leave,
    leaver,
    place,
    query,
    remove: () => outcome(admin.mutation(api.crm.staff.removeStaff, { staffId: leaver })),
    series,
    t,
    work: async () => await admin.query(api.crm.staff.getOpenWork, { staffId: leaver }),
  };
}
type Company = Awaited<ReturnType<typeof company>>;

const SOLD = { salesOwnerId: `${ISSUER}|meera`, salesOwnerName: "Meera Joshi" };
const CONFIRMED = { contractingStatus: "Order Confirmed", salesStatus: "Order Confirmed" } as const;
const LOST = { contractingStatus: "Order Lost", salesStatus: "Order Lost" } as const;

type Written = null | string | object | ReturnType<() => void>;
type HandOver = () => Promise<Written>;

interface Case {
  /** The same ownership on a record nobody has to finish any more. */
  finished: (c: Company) => Promise<Written>;
  kind: Kind;
  /** Makes the open work, and answers how it is handed over: the command behind the named form. */
  open: (c: Company) => Promise<HandOver>;
  /** What the refusal says about it, up to the way to hand it over. */
  words: string;
}

const CASES: Case[] = [
  {
    finished: (c) => c.query({ ...SOLD, ...LOST }),
    kind: "salesQueries",
    open: async (c) => {
      const queryId = await c.query(SOLD);
      return () => c.admin.mutation(api.crm.queries.update, { queryId, salesOwnerStaffId: c.heir });
    },
    words: "Sales Rep of 1 open query: Q-1 Acme, Bali. Open the query, choose Edit query",
  },
  {
    finished: (c) => c.query({ ...LOST, contractingOwnerId: c.leaver }),
    kind: "contractingQueries",
    open: async (c) => {
      const queryId = await c.query({ contractingOwnerId: c.leaver });
      return () =>
        c.admin.mutation(api.crm.queries.assignQueryTeams, { contractingStaffId: c.heir, queryId });
    },
    words: "Contracting SPOC of 1 open query: Q-1 Acme, Bali. Assign another Contracting SPOC",
  },
  {
    finished: async (c) => {
      await c.query({ ...LOST, ticketingOwnerId: c.leaver });
      await c.query({ ticketingOwnerId: c.leaver, ticketingScope: "Not required" });
    },
    kind: "ticketingQueries",
    open: async (c) => {
      const queryId = await c.query({ ticketingOwnerId: c.leaver });
      return () =>
        c.admin.mutation(api.crm.queries.assignQueryTeams, { queryId, ticketingStaffId: c.heir });
    },
    words: "Ticketing SPOC of 1 open query: Q-1 Acme, Bali. Assign another Ticketing SPOC",
  },
  {
    finished: async (c) => {
      const queryId = await c.query({ ...SOLD, ...CONFIRMED });
      await c.job({ queryId, status: "Closed" });
    },
    kind: "salesJobCards",
    open: async (c) => {
      const queryId = await c.query({ ...SOLD, ...CONFIRMED });
      await c.job({ queryId });
      return () => c.admin.mutation(api.crm.queries.update, { queryId, salesOwnerStaffId: c.heir });
    },
    words: "Sales Rep of 1 open Job Card: JC-2 Acme, Bali. The Sales Rep is on the trip's query.",
  },
  {
    finished: (c) => c.job({ contractingOwnerId: c.leaver, status: "Closed" }),
    kind: "contractingJobCards",
    open: async (c) => {
      const jobCardId = await c.job({ contractingOwnerId: c.leaver, status: "In Operations" });
      return () =>
        c.admin.mutation(api.crm.jobCards.assignContractingOwner, { jobCardId, staffId: c.heir });
    },
    words: "Contracting SPOC of 1 open Job Card: JC-1 Acme, Bali. Assign another Contracting SPOC",
  },
  {
    finished: (c) => c.job({ operationsOwnerId: c.leaver, status: "Closed" }),
    kind: "operationsJobCards",
    open: async (c) => {
      const jobCardId = await c.job({ operationsOwnerId: c.leaver, status: "On Tour" });
      return () =>
        c.admin.mutation(api.crm.jobCards.assignOperationsOwner, { jobCardId, staffId: c.heir });
    },
    words: "Operations SPOC of 1 open Job Card: JC-1 Acme, Bali. Assign another Operations SPOC",
  },
  {
    finished: async (c) => {
      await c.job({ status: "Closed", ticketingOwnerId: c.leaver });
      await c.job({ ticketingOwnerId: c.leaver, ticketingRequired: false });
    },
    kind: "ticketingJobCards",
    open: async (c) => {
      const jobCardId = await c.job({
        status: "Ready for Departure",
        ticketingOwnerId: c.leaver,
      });
      return () =>
        c.admin.mutation(api.crm.ticketing.assignTicketingOwner, { jobCardId, staffId: c.heir });
    },
    words: "Ticketing SPOC of 1 open Job Card: JC-1 Acme, Bali. Assign another Ticketing SPOC",
  },
  {
    finished: async (c) => {
      await c.series(await c.job(), { operationsOwnerId: c.leaver, status: "Closed" });
      await c.series(await c.job({ status: "Closed" }), { operationsOwnerId: c.leaver });
    },
    kind: "travelSeries",
    open: async (c) => {
      const travelBatchId = await c.series(await c.job(), {
        contractingOwnerId: c.leaver,
        operationsOwnerId: c.leaver,
      });
      return () =>
        c.admin.mutation(api.crm.jobCards.updateTravelBatch, {
          contractingOwnerId: c.heir,
          contractingOwnerName: "Kabir Rao",
          operationsOwnerId: c.heir,
          operationsOwnerName: "Kabir Rao",
          travelBatchId,
        });
    },
    words:
      "SPOC of 1 open travel series: JC-S2 Acme (Contracting, Operations). In the Job Cards list",
  },
  {
    finished: async (c) => {
      await c.place({ jobCardId: await c.job({ status: "Closed" }), staffId: c.leaver });
      await c.place({ jobCardId: await c.job(), staffId: c.leaver, status: "Inactive" });
      await c.place({ staffId: c.leaver, status: "Available" });
    },
    kind: "tourManager",
    open: async (c) => {
      const tourManagerId = await c.place({ jobCardId: await c.job(), staffId: c.leaver });
      return () =>
        c.admin.mutation(api.crm.ops.updateTourManager, { staffId: c.heir, tourManagerId });
    },
    words: "Tour Manager in 1 place on an open Job Card: JC-1 Acme, Bali. Open the trip",
  },
  {
    finished: async (c) => {
      await c.expense({ managerReviewStatus: "Approved" });
      await c.expense({ approvalStatus: "Rejected", managerReviewStatus: "Rejected" });
      await c.expense({ submittedForApprovalAt: undefined });
    },
    kind: "expenses",
    open: async (c) => {
      const expenseId = await c.expense();
      return () =>
        c.admin.mutation(api.crm.finance.decideExpenseManager, { expenseId, status: "Approved" });
    },
    words: "1 expense waits for their approval: Meals. Approve or reject them in Expenses.",
  },
  {
    finished: async (c) => {
      await c.leave({ headReviewStatus: "Approved", status: "Approved" });
      await c.leave({ headReviewStatus: "Approved" });
      await c.leave({ headReviewStatus: "Rejected", status: "Rejected" });
      await c.leave({ headApproverStaffId: c.heir, staffId: c.leaver });
    },
    kind: "leaveRequests",
    open: async (c) => {
      const leaveId = await c.leave();
      return () => c.admin.mutation(api.crm.leave.decide, { leaveId, status: "Approved" });
    },
    words:
      "1 leave request waits for their approval: Nila Sen, 05/01/2027 to 06/01/2027. Approve or reject",
  },
  {
    finished: (c) => c.change(c.colleague, { active: false, reportingManagerStaffId: c.leaver }),
    kind: "reportingManager",
    open: async (c) => {
      await c.change(c.colleague, { reportingManagerStaffId: c.leaver });
      return () => c.editColleague({ reportingManagerStaffId: c.heir });
    },
    words: "Reporting manager of 1 person: Nila Sen. Edit the person in Settings",
  },
  {
    finished: (c) => c.change(c.colleague, { active: false, leaveHeadApproverId: c.leaver }),
    kind: "leaveHeadApprover",
    open: async (c) => {
      await c.change(c.colleague, { leaveHeadApproverId: c.leaver });
      return () => c.editColleague({ leaveHeadApproverId: c.heir });
    },
    words: "Leave head approver of 1 person: Nila Sen. Edit the person in Settings",
  },
  {
    finished: (c) => c.change(c.colleague, { active: false, leaveFinalAuthorityStaffId: c.leaver }),
    kind: "leaveFinalAuthority",
    open: async (c) => {
      await c.change(c.colleague, { leaveFinalAuthorityStaffId: c.leaver });
      return () =>
        c.admin.mutation(api.crm.staffWorkbookUpdates.applyStaffWorkbookUpdates, {
          rows: [
            {
              email: "nila@example.invalid",
              finalAuthorityName: "Kabir Rao",
              jobRole: "Accounts",
              name: "Nila Sen",
            },
          ],
        });
    },
    words: "Final authority for the leave of 1 person: Nila Sen. Name another Final Authority",
  },
];

/** These are one field of the one colleague, so there is at most one of each. */
const ONCE = new Set<Kind>(["leaveFinalAuthority", "leaveHeadApprover", "reportingManager"]);

/** Up to eight records in the leaver's name, some open and some finished. Answers the open ones. */
async function randomWork(c: Company, random: RandomCase) {
  const left: { handOver: HandOver; kind: Kind }[] = [];
  const count = random.int(0, 8);
  for (let made = 0; made < count; made += 1) {
    const { finished, kind, open } = random.pick(CASES);
    const isOpen = ONCE.has(kind) ? !left.some((work) => work.kind === kind) : random.chance(2);
    if (isOpen) {
      random.note(`open ${kind}`);
      left.push({ handOver: await open(c), kind });
    } else if (!ONCE.has(kind)) {
      random.note(`finished ${kind}`);
      await finished(c);
    }
  }
  return left;
}

describe("deleting a staff member who still owns open work", () => {
  test.each(CASES)("$kind: refused, handed over, deleted", async ({ kind, open, words }) => {
    const c = await company();
    const handOver = await open(c);
    const refusal = await c.remove();
    expect(refusal.startsWith(REFUSED)).toBe(true);
    const [, what, named, how] = WORDS.exec(words) ?? [];
    expect(refusal).toContain(`${what}. ${how}`);
    // An error is logged, so it names nobody. The dialog reads the names from the query.
    expect(refusal).not.toContain("Meera");
    expect(refusal).not.toContain(named);
    expect(await c.labels()).toEqual([named]);
    expect(await c.kinds()).toEqual([kind]);
    expect(await c.t.run((ctx) => ctx.db.get("staffUsers", c.leaver))).not.toBeNull();
    await handOver();
    expect(await c.kinds()).toEqual([]);
    expect(await c.remove()).toBe("saved");
    expect(await c.t.run((ctx) => ctx.db.get("staffUsers", c.leaver))).toBeNull();
  });

  test.each(CASES)("$kind: finished work never blocks", async ({ finished }) => {
    const c = await company();
    await finished(c);
    expect(await c.kinds()).toEqual([]);
    expect(await c.remove()).toBe("saved");
  });

  test("an order without a Job Card still counts for its team, because the Job Card copies it", async () => {
    const c = await company();
    const queryId = await c.query({
      ...CONFIRMED,
      ...SOLD,
      contractingOwnerId: c.leaver,
      ticketingOwnerId: c.leaver,
    });
    expect(await c.kinds()).toEqual(["salesQueries", "contractingQueries", "ticketingQueries"]);
    // A Job Card that the query's own preview does not know of.
    await c.job({ queryId, status: "Closed" });
    expect(await c.remove()).toBe("saved");
  });

  test("an owner written down by name only is found, however it was typed", async () => {
    const c = await company();
    await c.query({ salesOwnerName: " meera  JOSHI" });
    await c.job({ operationsOwnerName: "Meera Joshi" });
    await c.place({ jobCardId: await c.job() });
    expect(await c.kinds()).toEqual(["salesQueries", "operationsJobCards", "tourManager"]);
  });

  test("a query given to a Sales Rep before they had a login is theirs, and a namesake's is not", async () => {
    const c = await company();
    await c.change(c.leaver, { authUserId: undefined });
    await c.hire("Other Person", ["Sales"], { name: "Meera Joshi" });
    await c.query({ salesOwnerId: `${ISSUER}|other`, salesOwnerName: "Meera Joshi" });
    expect(await c.kinds()).toEqual([]);
    const { id: queryId } = await c.admin.mutation(api.crm.queries.create, {
      clientName: "Harbour Mills",
      paxCount: 4,
      queryType: "MICE",
      salesOwnerStaffId: c.leaver,
      travelType: "Domestic Travel",
    });
    expect(await c.work()).toMatchObject({ groups: [{ count: 1, kind: "salesQueries" }] });
    await c.admin.mutation(api.crm.queries.update, { queryId, salesOwnerStaffId: c.heir });
    expect(await c.remove()).toBe("saved");
  });

  test("a query made for a Sales Rep without a login is the rep's, not its maker's", async () => {
    const c = await company();
    const rep = await c.hire("Isha Nair", ["Sales"], { authUserId: undefined });
    await c.as("meera").mutation(api.crm.queries.create, {
      clientName: "Harbour Mills",
      paxCount: 4,
      queryType: "MICE",
      salesOwnerStaffId: rep,
      travelType: "Domestic Travel",
    });
    const repsWork = await c.admin.query(api.crm.staff.getOpenWork, { staffId: rep });
    expect(repsWork?.groups.map(({ kind }) => kind)).toEqual(["salesQueries"]);
    expect(await c.kinds()).toEqual([]);
    expect(await c.remove()).toBe("saved");
  });

  test("a changed name does not lose somebody their queries, nor does a namesake", async () => {
    const c = await company();
    await c.query({ salesOwnerId: `${ISSUER}|meera`, salesOwnerName: "Meera Kulkarni" });
    await c.hire("Other Person", ["Sales"], { name: "Meera Joshi" });
    await c.query(SOLD);
    expect(await c.work()).toMatchObject({ groups: [{ count: 2, kind: "salesQueries" }] });
  });

  test("the Sales Rep of an old open trip is found behind hundreds of newer ones", async () => {
    const c = await company();
    const queryId = await c.query({ ...SOLD, ...CONFIRMED });
    const jobCardId = await c.job({ queryId });
    await c.t.run(async (ctx) => {
      for (let trip = 0; trip < 250; trip += 1) {
        await ctx.db.insert("jobCards", {
          ...STAMPS,
          clientName: "Newer",
          confirmedPax: 2,
          jobCode: `JN-${trip}`,
          status: "Open",
        });
      }
    });
    expect(await c.kinds()).toEqual(["salesJobCards"]);
    await c.admin.mutation(api.crm.jobCards.assignOperationsOwner, {
      jobCardId,
      staffId: c.heir,
    });
    await c.admin.mutation(api.crm.queries.update, { queryId, salesOwnerStaffId: c.heir });
    expect(await c.remove()).toBe("saved");
  });

  test("more records than can be looked through are said out loud, and nothing is deleted", async () => {
    const c = await company();
    const oldJob = await c.job({ status: "Closed" });
    await c.t.run(async (ctx) => {
      for (let trip = 0; trip < 801; trip += 1) {
        await ctx.db.insert("queries", {
          ...STAMPS,
          ...CONFIRMED,
          clientName: "Old",
          contractingOwnerId: c.leaver,
          jobCardPreview: { jobCardCode: "JC-0", jobCardId: oldJob },
          paxCount: 2,
          queryCode: `QO-${trip}`,
          queryType: "MICE",
          travelType: "Domestic Travel",
        });
      }
    });
    expect(await c.work()).toMatchObject({ complete: false, groups: [] });
    expect(await c.remove()).toContain(
      "Not every record that may name this person could be looked at"
    );
    expect(await c.t.run((ctx) => ctx.db.get("staffUsers", c.leaver))).not.toBeNull();
  }, 60_000);

  test("rows that name other owners without an id stop nobody, and one of them is still found", async () => {
    const c = await company();
    const others = ["Mohan Das", "Meera Zutshi", "asha old", "Zubin Old", "  Tara  Old"];
    const team = (name: string) => ({
      contractingOwnerName: name,
      operationsOwnerName: name,
      ticketingOwnerName: name,
    });
    const named = async (count: number, nameOf: (row: number) => string) =>
      await c.t.run(async (ctx) => {
        for (let row = 0; row < count; row += 1) {
          const { operationsOwnerName, ...owners } = team(nameOf(row));
          const order = {
            ...STAMPS,
            ...owners,
            clientName: "Imported",
            paxCount: 2,
            queryType: "MICE" as const,
            salesOwnerName: operationsOwnerName,
            ticketingScope: "Both" as const,
            travelType: "Domestic Travel" as const,
          };
          for (let part = 0; part < 3; part += 1) {
            await ctx.db.insert("queries", { ...order, ...CONFIRMED, queryCode: `QC-${row}` });
          }
          await ctx.db.insert("queries", {
            ...order,
            contractingStatus: "Query Received",
            queryCode: `QU-${row}`,
            salesStatus: "Proposal in discussion",
          });
          const jobCardId = await ctx.db.insert("jobCards", {
            ...STAMPS,
            ...team(nameOf(row)),
            clientName: "Imported",
            confirmedPax: 2,
            jobCode: `JI-${row}`,
            status: "Open",
            ticketingRequired: true,
          });
          await ctx.db.insert("travelBatches", {
            ...STAMPS,
            ...team(nameOf(row)),
            batchCode: "S1",
            batchReference: `JI-${row}-S1`,
            confirmedPax: 2,
            jobCardId,
            status: "Open",
          });
          await ctx.db.insert("tourManagerAssignments", {
            ...STAMPS,
            callingStatus: "Pending",
            jobCardId,
            name: nameOf(row),
            status: "Assigned",
          });
        }
      });
    await named(300, (row) => others[row % others.length] ?? "");
    const nobody = await c.work();
    expect(nobody).toMatchObject({ complete: true, groups: [] });
    await named(1, () => "  mEERA   joshi ");
    const work = await c.work();
    expect(work?.groups.map(({ count, kind }) => `${kind} ${count}`)).toEqual([
      "salesQueries 4",
      "contractingQueries 4",
      "ticketingQueries 4",
      "contractingJobCards 1",
      "operationsJobCards 1",
      "ticketingJobCards 1",
      "travelSeries 1",
      "tourManager 1",
    ]);
    expect(await c.remove()).toContain(REFUSED);
    expect(await outcome(c.admin.mutation(api.crm.staff.removeStaff, { staffId: c.heir }))).toBe(
      "saved"
    );
  }, 60_000);

  test("leave and places that wait for other people do not count against anybody", async () => {
    const c = await company();
    await c.t.run(async (ctx) => {
      const rows = Array.from({ length: 1100 }, async () => {
        await ctx.db.insert("staffLeaveRecords", {
          ...STAMPS,
          endDate: "2027-01-06",
          headApproverStaffId: c.heir,
          headReviewStatus: "Pending",
          reason: "Synthetic",
          staffId: c.colleague,
          startDate: "2027-01-05",
          status: "Pending",
        });
        await ctx.db.insert("tourManagerAssignments", {
          ...STAMPS,
          callingStatus: "Pending",
          name: "Mohan Das",
          status: "Assigned",
        });
      });
      await Promise.all(rows);
    });
    expect(await c.remove()).toBe("saved");
  }, 60_000);

  test("a sales owner stored under an older form of the login id is found", async () => {
    const c = await company();
    await c.query({ salesOwnerId: "meera" });
    await c.query({ salesOwnerId: c.leaver });
    expect(await c.work()).toMatchObject({ groups: [{ count: 2, kind: "salesQueries" }] });
  });

  test("names the first few and the total, and says when there are more than it counts", async () => {
    const c = await company();
    for (let trip = 0; trip < 7; trip += 1) {
      await c.job({ operationsOwnerId: c.leaver });
    }
    const [group] = (await c.work())?.groups ?? [];
    expect(group).toMatchObject({ count: 7, heading: "Operations SPOC of 7 open Job Cards" });
    expect(group?.items).toHaveLength(3);
    expect(await c.remove()).toContain("Operations SPOC of 7 open Job Cards. Assign another");
    for (let trip = 0; trip < 60; trip += 1) {
      await c.job({ operationsOwnerId: c.leaver });
    }
    expect(await c.work()).toMatchObject({
      groups: [{ heading: "Operations SPOC of more than 50 open Job Cards", more: true }],
    });
  });

  test("hundreds of finished trips and a full trip list are read within bounds", async () => {
    const c = await company();
    await c.t.run(async (ctx) => {
      for (let trip = 0; trip < 400; trip += 1) {
        const queryId = await ctx.db.insert("queries", {
          ...STAMPS,
          ...CONFIRMED,
          ...SOLD,
          clientName: "Acme",
          contractingOwnerId: c.leaver,
          paxCount: 10,
          queryCode: `QD-${trip}`,
          queryType: "MICE",
          travelType: "Domestic Travel",
        });
        const jobCardId = await ctx.db.insert("jobCards", {
          ...STAMPS,
          clientName: "Acme",
          confirmedPax: 10,
          contractingOwnerId: c.leaver,
          jobCode: `JD-${trip}`,
          operationsOwnerId: c.leaver,
          queryId,
          status: "Closed",
        });
        await ctx.db.patch("queries", queryId, {
          jobCardPreview: { jobCardCode: `JD-${trip}`, jobCardId },
        });
      }
    });
    for (let trip = 0; trip < 200; trip += 1) {
      await c.job({ operationsOwnerId: c.heir, status: "On Tour" });
    }
    expect(await c.remove()).toBe("saved");
  }, 60_000);

  test("work given after the question was opened is still caught", async () => {
    const c = await company();
    expect(await c.kinds()).toEqual([]);
    await c.job({ operationsOwnerId: c.leaver });
    expect(await c.remove()).toContain("Operations SPOC of 1 open Job Card.");
  });

  test("somebody switched off first keeps what they owned, so it still has to be handed over", async () => {
    const c = await company();
    await c.change(c.leaver, { active: false });
    await c.job({ operationsOwnerId: c.leaver });
    await c.change(c.colleague, {
      leaveHeadApproverId: c.leaver,
      reportingManagerStaffId: c.leaver,
    });
    expect(await c.kinds()).toEqual([
      "operationsJobCards",
      "reportingManager",
      "leaveHeadApprover",
    ]);
  });

  test("switching somebody off is not refused and moves nothing", async () => {
    const c = await company();
    const jobCardId = await c.job({ operationsOwnerId: c.leaver });
    await c.admin.mutation(api.crm.staff.upsertStaff, {
      active: false,
      email: "meera@example.invalid",
      name: "Meera Joshi",
      roles: TEAM,
      staffId: c.leaver,
    });
    expect(await c.t.run((ctx) => ctx.db.get("jobCards", jobCardId))).toMatchObject({
      operationsOwnerId: c.leaver,
    });
  });

  test("a Director in the leave matrix is a role: the next one takes over", async () => {
    const c = await company();
    const director = await c.hire("Tara Director", ["Directors"]);
    await c.hire("Rosy Bose", ["Operations"], {
      email: "rosy@citius.in",
      emailNormalized: "rosy@citius.in",
    });
    const work = await c.admin.query(api.crm.staff.getOpenWork, { staffId: director });
    expect(work?.groups).toEqual([]);
  });

  test("the list is for those who may delete staff, and says nothing private about a leave", async () => {
    const c = await company();
    await c.leave();
    expect(
      await outcome(c.as("nila").query(api.crm.staff.getOpenWork, { staffId: c.leaver }))
    ).toBe("FORBIDDEN");
    expect(JSON.stringify(await c.work())).not.toContain("private reason");
  });

  test("an external tour manager's login keeps its own rule", async () => {
    const c = await company();
    const profileId = await c.t.run((ctx) =>
      ctx.db.insert("externalTourManagerProfiles", {
        ...STAMPS,
        active: true,
        destinations: [],
        email: "guide@example.invalid",
        emailNormalized: "guide@example.invalid",
        experienceSummary: "",
        experienceYears: null,
        name: "Guide",
        phone: "",
        phoneNormalized: "",
        reportedPastTours: null,
        reportedPastToursNote: "",
        reportedPastToursSource: "staff_recorded",
        updatedBy: "someone",
      })
    );
    const guide = await c.hire("Guide Person", ["Tour Manager"], {
      externalTourManagerProfileId: profileId,
    });
    await c.place({ externalProfileId: profileId, jobCardId: await c.job(), staffId: guide });
    expect(await c.admin.query(api.crm.staff.getOpenWork, { staffId: guide })).toBeNull();
    expect(
      await outcome(c.admin.mutation(api.crm.staff.removeStaff, { staffId: guide }))
    ).toContain("belongs to an external tour manager");
  });

  test("whatever somebody owned, deleting works exactly when nothing open is left", async () => {
    await forRandomCases(40, async (random) => {
      const c = await company();
      const left = await randomWork(c, random);
      while (left.length > 0) {
        const refusal = await c.remove();
        expect(refusal.startsWith(REFUSED)).toBe(true);
        expect(new Set(await c.kinds())).toEqual(new Set(left.map(({ kind }) => kind)));
        const [next] = left.splice(random.int(0, left.length - 1), 1);
        random.note(`hand over ${next?.kind}`);
        await next?.handOver();
      }
      expect(await c.kinds()).toEqual([]);
      expect(await c.remove()).toBe("saved");
    });
  }, 120_000);
});
