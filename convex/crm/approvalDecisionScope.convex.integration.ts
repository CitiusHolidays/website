import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";

// Synthetic data only.
const NOW = Date.parse("2026-12-01T06:00:00Z");
const ISSUER = "https://approval-scope.test";
type Role = Doc<"staffUsers">["roles"][number];

/** A claim its manager has approved, with the request Finance decides on. */
function office() {
  const t = convexTest({ modules, schema });
  const staff = async (key: string, role: Role) => {
    const authUserId = `${ISSUER}|${key}`;
    const id = await t.run((ctx) =>
      ctx.db.insert("staffUsers", {
        active: true,
        authUserId,
        createdAt: NOW,
        email: `${key}@approval-scope.test`,
        emailNormalized: `${key}@approval-scope.test`,
        name: `Synthetic ${key}`,
        roles: [role],
        updatedAt: NOW,
      })
    );
    return {
      actor: t.withIdentity({ issuer: ISSUER, subject: key, tokenIdentifier: authUserId }),
      id,
    };
  };
  const request = (fields: Partial<Doc<"expenseEntries">> = {}) =>
    t.run(async (ctx) => {
      const expenseId = await ctx.db.insert("expenseEntries", {
        amount: 100,
        approvalStatus: "Pending",
        approvalVersion: 1,
        category: "Office",
        createdAt: NOW,
        createdBy: "claimant",
        managerApprovedProofDigest: "",
        managerApprovedVersion: 1,
        managerReviewStatus: "Approved",
        paidBy: "Employee",
        reimbursementStatus: "Pending",
        submittedForApprovalAt: NOW,
        updatedAt: NOW,
        ...fields,
      });
      const approvalId = await ctx.db.insert("approvalRequests", {
        amount: 100,
        createdAt: NOW,
        entityId: expenseId,
        entityType: "expense",
        expenseVersion: 1,
        proofDigest: "",
        requestCode: "APR-1",
        requestedBy: "claimant",
        status: "Pending",
        summary: "Office expense",
        type: "Expense",
        updatedAt: NOW,
      });
      return { approvalId, expenseId };
    });
  /** A trip opened from a query, as most are; without one, an Accounts Head does not see it. */
  const trip = (from: "query" | "nothing" = "query") =>
    t.run(async (ctx) => {
      const queryId =
        from === "query"
          ? await ctx.db.insert("queries", {
              clientName: "Synthetic group",
              contractingStatus: "Order Confirmed",
              createdAt: NOW,
              createdBy: "claimant",
              destination: "Baku",
              leadStage: "Confirmation",
              paxCount: 4,
              queryCode: "Q-SYNTHETIC",
              queryType: "MICE",
              salesStatus: "Order Confirmed",
              travelType: "International Travel",
              updatedAt: NOW,
            })
          : undefined;
      return await ctx.db.insert("jobCards", {
        clientName: "Synthetic group",
        confirmedPax: 4,
        createdAt: NOW,
        createdBy: "claimant",
        jobCode: "JC-SYNTHETIC-01",
        queryId,
        queryType: "MICE",
        status: "Open",
        updatedAt: NOW,
      });
    });
  const stored = (ids: { approvalId: Id<"approvalRequests">; expenseId: Id<"expenseEntries"> }) =>
    t.run((ctx) =>
      Promise.all([
        ctx.db.get("approvalRequests", ids.approvalId),
        ctx.db.get("expenseEntries", ids.expenseId),
      ])
    );
  return { request, staff, stored, t, trip };
}

const ACCOUNTS = ["Accounts", "Accounts Head"] as const;
const paginationOpts = { cursor: null, numItems: 10 };

test.each(ACCOUNTS)("%s decides no office expense they may not see, on any path", async (role) => {
  const { request, staff, stored } = office();
  const [{ actor }, ids] = await Promise.all([staff("accounts", role), request()]);
  const { approvalId, expenseId } = ids;
  const before = await stored(ids);
  const decisionNote = "Synthetic";
  expect(await actor.query(api.crm.finance.getExpenseListRow, { expenseId })).toBeNull();
  for (const status of ["Approved", "Rejected", "Needs Info"] as const) {
    await expect(
      actor.mutation(api.crm.approvals.decide, { approvalId, decisionNote, status })
    ).rejects.toThrow("FORBIDDEN");
  }
  for (const status of ["Approved", "Rejected"] as const) {
    await expect(
      actor.mutation(api.crm.finance.decideExpenseFinance, { decisionNote, expenseId, status })
    ).rejects.toThrow("FORBIDDEN");
  }
  await expect(
    actor.mutation(api.crm.finance.updateExpenseStatus, {
      approvalStatus: "Approved",
      expenseId,
      reimbursementStatus: "Reimbursed",
    })
  ).rejects.toThrow("FORBIDDEN");
  expect(await stored(ids)).toEqual(before);
});

test.each(ACCOUNTS)(
  "%s still decides the expenses they see: a trip's, and one they manage",
  async (role) => {
    const { request, staff, stored, trip } = office();
    const { actor, id } = await staff("accounts", role);
    const seen = [
      await request({ jobCardId: await trip() }),
      await request({ managerApproverStaffId: id }),
    ];
    for (const ids of seen) {
      await actor.mutation(api.crm.approvals.decide, {
        approvalId: ids.approvalId,
        status: "Approved",
      });
      const [approval, expense] = await stored(ids);
      expect([approval?.status, expense?.approvalStatus]).toEqual(["Approved", "Approved"]);
    }
  }
);

test("Accounts Head decides no expense of a trip they may not see", async () => {
  const { request, staff, stored, trip } = office();
  const jobCardId = await trip("nothing");
  const [{ actor }, ids] = await Promise.all([
    staff("accounts", "Accounts Head"),
    request({ jobCardId }),
  ]);
  const before = await stored(ids);
  await expect(
    actor.mutation(api.crm.approvals.decide, { approvalId: ids.approvalId, status: "Approved" })
  ).rejects.toThrow("FORBIDDEN");
  expect(await stored(ids)).toEqual(before);
});

test.each(["Finance", "Admin", "Directors", "Director Cement"] as const)(
  "%s still decides an office expense",
  async (role) => {
    const { request, staff, stored } = office();
    const [{ actor }, ids] = await Promise.all([staff("decider", role), request()]);
    await actor.mutation(api.crm.approvals.decide, {
      approvalId: ids.approvalId,
      status: "Approved",
    });
    const [approval, expense] = await stored(ids);
    expect([approval?.status, expense?.approvalStatus]).toEqual(["Approved", "Approved"]);
  }
);

test.each(ACCOUNTS)("%s is listed only the requests whose expense they see", async (role) => {
  const { request, staff, trip } = office();
  const jobCardId = await trip();
  const [{ actor }, hidden, { approvalId }] = await Promise.all([
    staff("accounts", role),
    request(),
    request({ jobCardId }),
  ]);
  const { page } = await actor.query(api.crm.approvals.list, { paginationOpts });
  expect(page.map((row) => row.id)).toEqual([approvalId]);
  const one = (id: string) => actor.query(api.crm.approvals.getListRow, { approvalId: id });
  expect(await one(hidden.approvalId)).toBeNull();
  expect((await one(approvalId))?.id).toBe(approvalId);
});

// Their Approvals page shows these rows today, HR's without the expense.
test.each(["Finance", "HR", "Admin"] as const)("%s is still listed every request", async (role) => {
  const { request, staff, trip } = office();
  const { actor } = await staff("reader", role);
  await request();
  await request({ jobCardId: await trip() });
  const { page } = await actor.query(api.crm.approvals.list, { paginationOpts });
  expect(page).toHaveLength(2);
});
