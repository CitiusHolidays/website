// biome-ignore-all lint/performance/noAwaitInLoops: each case acts on the database the last one left.
import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "../../../convex/_generated/api";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import { ALL_ROLES, getRolePermissions, type StaffRole } from "../../../convex/crm/lib/rolePolicy";
import schema from "../../../convex/schema";
import { modules } from "../../../convex/test.setup";
import { buildContractingSurfaceStatusAction } from "./contractingQueryActions";

// What a row offers, each role tries. The server may refuse nothing that was offered. Synthetic data only.
const NOW = Date.parse("2026-12-01T06:00:00Z");
const ISSUER = "https://offered-actions.test";

async function office(role: StaffRole) {
  const t = convexTest({ modules, schema });
  const meId = `${ISSUER}|me`;
  const managerId = await t.run((ctx) =>
    ctx.db.insert("staffUsers", {
      active: true,
      authUserId: `${ISSUER}|admin`,
      createdAt: NOW,
      email: "admin@offered-actions.test",
      emailNormalized: "admin@offered-actions.test",
      name: "Synthetic admin",
      roles: ["Admin"],
      updatedAt: NOW,
    })
  );
  const admin = t.withIdentity({
    issuer: ISSUER,
    subject: "admin",
    tokenIdentifier: `${ISSUER}|admin`,
  });
  const staffId = await t.run((ctx) =>
    ctx.db.insert("staffUsers", {
      active: true,
      authUserId: meId,
      createdAt: NOW,
      email: "me@offered-actions.test",
      emailNormalized: "me@offered-actions.test",
      name: "Synthetic me",
      reportingManagerStaffId: managerId,
      roles: [role],
      updatedAt: NOW,
    })
  );
  const me = t.withIdentity({ issuer: ISSUER, subject: "me", tokenIdentifier: meId });
  const query = (fields: Partial<Doc<"queries">> = {}) =>
    t.run((ctx) =>
      ctx.db.insert("queries", {
        clientName: "Synthetic group",
        contractingStatus: "Proposal in progress",
        createdAt: NOW,
        createdBy: meId,
        paxCount: 10,
        queryCode: "Q-1",
        queryType: "Cement",
        salesOwnerId: meId,
        salesStatus: "Proposal in discussion",
        travelType: "Domestic Travel",
        updatedAt: NOW,
        ...fields,
      })
    );
  return { admin, me, meId, query, staffId, t };
}

const accepted = async (command: Promise<unknown>) =>
  await command.then(
    () => true,
    () => false
  );

test.each(ALL_ROLES)("%s is offered no expense action that is refused", async (role) => {
  const { me, meId, query, staffId, t } = await office(role);
  if (!getRolePermissions([role]).includes("view:expenses")) {
    return;
  }
  const queryId = await query();
  const expense = (fields: Partial<Doc<"expenseEntries">>) =>
    t.run(async (ctx) => {
      const jobCardId = await ctx.db.insert("jobCards", {
        clientName: "Synthetic group",
        collaboratorStaffIds: [staffId],
        confirmedPax: 2,
        createdAt: NOW,
        createdBy: meId,
        jobCode: "JC-1",
        operationsOwnerId: staffId,
        queryId,
        queryType: "Cement",
        status: "Open",
        updatedAt: NOW,
      });
      return await ctx.db.insert("expenseEntries", {
        amount: 100,
        approvalStatus: "Pending",
        category: "Hotel",
        createdAt: NOW,
        createdBy: "somebody else",
        jobCardId,
        paidBy: "Employee",
        reimbursementStatus: "Not Submitted",
        updatedAt: NOW,
        ...fields,
      });
    });
  const cases = [
    {},
    { createdBy: meId },
    { managerApproverStaffId: staffId },
    { approvalStatus: "Approved" as const, createdBy: meId },
    { createdBy: meId, reimbursementStatus: "Reimbursed" as const },
    { approvalStatus: "Rejected" as const, createdBy: meId, submittedForApprovalAt: NOW },
  ];
  for (const [index, fields] of cases.entries()) {
    const expenseId = await expense(fields);
    const row = await me.query(api.crm.finance.getExpenseListRow, { expenseId });
    if (row) {
      const edits = await accepted(
        me.mutation(api.crm.finance.updateExpense, { expenseId, notes: "Synthetic" })
      );
      expect([index, "edit", row.canEdit]).toEqual([index, "edit", edits]);
      if (row.canSubmit) {
        expect([
          index,
          "submit",
          await accepted(me.mutation(api.crm.finance.submitExpenseForApproval, { expenseId })),
        ]).toEqual([index, "submit", true]);
      }
    }
  }
});

interface Whose {
  managed?: boolean;
  own?: boolean;
  trip?: "mine" | "other";
}

/** Everything `assertMayDecideExpense` looks at: whose claim it is, whose turn it was, and the trip. */
const WHOSE: [string, Whose][] = [
  ["a colleague's, on a trip they are on", { trip: "mine" }],
  ["a colleague's, on another trip", { trip: "other" }],
  ["a colleague's, for the office", {}],
  ["a colleague's, whose manager they are", { managed: true }],
  ["their own, for the office", { own: true }],
  ["their own, on a trip", { own: true, trip: "mine" }],
];

/** A claim its manager approved, with the request Finance decides on. */
async function claimWithFinance(
  { meId, query, staffId, t }: Awaited<ReturnType<typeof office>>,
  { managed, own, trip }: Whose,
  fields: Partial<Doc<"expenseEntries">> = {}
) {
  const mine = trip === "mine" ? { operationsOwnerId: staffId, queryId: await query() } : null;
  return await t.run(async (ctx) => {
    const jobCardId =
      trip &&
      (await ctx.db.insert("jobCards", {
        ...mine,
        clientName: "Synthetic group",
        confirmedPax: 2,
        createdAt: NOW,
        createdBy: "somebody else",
        jobCode: "JC-1",
        queryType: "MICE",
        status: "Open",
        updatedAt: NOW,
      }));
    const expenseId = await ctx.db.insert("expenseEntries", {
      amount: 100,
      approvalStatus: "Pending",
      approvalVersion: 1,
      category: "Hotel",
      createdAt: NOW,
      createdBy: own ? meId : "somebody else",
      financeReviewStatus: "Pending",
      jobCardId,
      managerApprovedProofDigest: "",
      managerApprovedVersion: 1,
      managerApproverStaffId: managed ? staffId : undefined,
      managerReviewStatus: "Approved",
      paidBy: "Employee",
      reimbursementStatus: "Pending",
      submittedForApprovalAt: NOW,
      updatedAt: NOW,
      ...fields,
    });
    await ctx.db.insert("approvalRequests", {
      createdAt: NOW,
      entityId: expenseId,
      entityType: "expense",
      expenseVersion: 1,
      proofDigest: "",
      requestCode: "APR-1",
      requestedBy: "somebody else",
      status: "Pending",
      summary: "Hotel expense",
      type: "Expense",
      updatedAt: NOW,
    });
    return expenseId;
  });
}

/** Who may approve an expense of their own today, and so may say that it was paid back. */
const DECIDES_OWN = new Set<StaffRole>([
  "Accounts",
  "Accounts Head",
  "Admin",
  "Director Cement",
  "Directors",
  "Finance",
]);

test.each(ALL_ROLES)(
  "%s may say an expense was paid back exactly where they may approve it, their own too",
  async (role) => {
    const works = await office(role);
    const { me, t } = works;
    const { finance } = api.crm;
    const sees = getRolePermissions([role]).includes("view:expenses");
    for (const [whose, kind] of WHOSE) {
      const waiting = await claimWithFinance(works, kind);
      const approves = await accepted(
        me.mutation(finance.decideExpenseFinance, { expenseId: waiting, status: "Approved" })
      );
      if (kind.own) {
        expect([whose, approves]).toEqual([whose, DECIDES_OWN.has(role)]);
      }
      const expenseId = await claimWithFinance(works, kind, {
        approvalStatus: "Approved",
        financeReviewStatus: "Approved",
      });
      const isOffered = async () =>
        sees && Boolean((await me.query(finance.getExpenseListRow, { expenseId }))?.canSetPaidBack);
      const offersMark = await isOffered();
      const marks = await accepted(
        me.mutation(finance.setExpensePaidBack, { expenseId, paidBack: true })
      );
      await t.run((ctx) =>
        ctx.db.patch("expenseEntries", expenseId, { reimbursementStatus: "Reimbursed" })
      );
      const offersBack = await isOffered();
      const takesBack = await accepted(
        me.mutation(finance.setExpensePaidBack, { expenseId, paidBack: false })
      );
      expect([whose, { marks, offersBack, offersMark, takesBack }]).toEqual([
        whose,
        { marks: approves, offersBack: approves, offersMark: approves, takesBack: approves },
      ]);
    }
  }
);

test("an old expense that is already approved or paid back is not offered Submit", async () => {
  const { me, meId, t } = await office("Sales");
  const settled = [
    { approvalStatus: "Approved", reimbursementStatus: "Not Submitted" },
    { approvalStatus: "Pending", reimbursementStatus: "Reimbursed" },
  ] as const;
  const offered = await Promise.all(
    settled.map(async (fields) => {
      const expenseId = await t.run((ctx) =>
        ctx.db.insert("expenseEntries", {
          amount: 100,
          category: "Office",
          createdAt: NOW,
          createdBy: meId,
          paidBy: "Employee",
          updatedAt: NOW,
          ...fields,
        })
      );
      return (await me.query(api.crm.finance.getExpenseListRow, { expenseId }))?.canSubmit;
    })
  );
  expect(offered).toEqual([false, false]);
});

test.each(ALL_ROLES)("%s is offered what the server lets them do to a proposal", async (role) => {
  const { admin, me, query, staffId, t } = await office(role);
  const permissions = getRolePermissions([role]);
  if (!permissions.includes("view:proposals")) {
    return;
  }
  const hands: Partial<Doc<"queries">>[] = [
    {},
    { contractingOwnerId: staffId },
    { ticketingOwnerId: staffId },
  ];
  for (const uses of ["nothing", "job card", "offer"] as const) {
    for (const hand of hands) {
      const queryId = await query(hand);
      const proposalId = await proposalFor(queryId, uses);
      const label = `${uses}, ${Object.keys(hand)[0] ?? "no hand in it"}`;
      const row = await me.query(api.crm.proposals.getListRow, { proposalId });
      const page = await me.query(api.crm.proposals.listPage, {
        paginationOpts: { cursor: null, numItems: 50 },
      });
      const listed = page.page.find(({ id }) => id === proposalId);
      expect(listed?.canDelete).toBe(row?.canDelete);
      expect(listed?.canEdit).toBe(row?.canEdit);
      const edits = await accepted(
        me.mutation(api.crm.proposals.update, { itinerarySummary: "Synthetic", proposalId })
      );
      expect([label, "edit", Boolean(row?.canEdit)]).toEqual([label, "edit", edits]);
      const deletes = await accepted(me.mutation(api.crm.proposals.remove, { proposalId }));
      expect([label, "delete", Boolean(row?.canDelete)]).toEqual([label, "delete", deletes]);
    }
  }

  async function proposalFor(queryId: Id<"queries">, uses: "job card" | "nothing" | "offer") {
    const { id } = await admin.mutation(api.crm.proposals.create, { queryId });
    return await t.run(async (ctx) => {
      const proposalId = ctx.db.normalizeId("proposals", id);
      if (!proposalId) {
        throw new Error("No proposal was made");
      }
      if (uses === "job card") {
        await ctx.db.insert("jobCards", {
          clientName: "Synthetic group",
          confirmedPax: 2,
          createdAt: NOW,
          createdBy: "somebody else",
          jobCode: "JC-1",
          proposalId,
          queryId,
          status: "Open",
          updatedAt: NOW,
        });
      }
      if (uses === "offer") {
        await ctx.db.insert("confirmedOffers", {
          airfarePerPax: 1,
          confirmedPax: 2,
          createdAt: NOW,
          createdBy: "somebody else",
          landCostPerPax: 1,
          profitPerPax: 1,
          proposalId,
          queryId,
          sellingPricePerPax: 3,
          travelStartDate: "2027-01-10",
          updatedAt: NOW,
          visaCostPerPax: 1,
        });
      }
      return proposalId;
    });
  }
});

test.each(ALL_ROLES)("%s is offered no Status that is refused", async (role) => {
  const { me, query, staffId } = await office(role);
  const permissions = new Set<string>(getRolePermissions([role]));
  for (const status of ["Open", "Order Confirmed", "Order Lost"] as const) {
    const decided = status === "Open" ? {} : { contractingStatus: status, salesStatus: status };
    const queryId = await query({ contractingOwnerId: staffId, ...decided });
    const offered = buildContractingSurfaceStatusAction(
      { contractingStatus: "Proposal in progress", id: queryId, ...decided },
      (permission) => permissions.has(permission)
    );
    const works = await accepted(
      me.mutation(api.crm.queries.updateContractingProgress, {
        contractingStatus: "Proposal in progress",
        queryId,
      })
    );
    expect([status, offered !== null]).toEqual([status, works]);
  }
});
