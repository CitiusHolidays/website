import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";
import { metricHarness, NOW } from "./metric.fixture";

// Synthetic data only.
const ISSUER = "https://paid-back.test";
const LATER = NOW + 60_000;
const { finance } = api.crm;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

const answer = (command: Promise<unknown>) =>
  command.then(
    () => "saved",
    (error: { data?: string }) => String(error.data ?? error)
  );

/** An approved claim of Sales; `fields` make it something else. */
async function claim(fields: Partial<Doc<"expenseEntries">> = {}) {
  const t = convexTest({ modules, schema });
  const person = (name: string, roles: Doc<"staffUsers">["roles"]) =>
    t.run((ctx) =>
      ctx.db.insert("staffUsers", {
        active: true,
        authUserId: `${ISSUER}|${name}`,
        createdAt: NOW,
        email: `${name}@paid-back.test`,
        emailAlertRoles: roles,
        emailNormalized: `${name}@paid-back.test`,
        name: `Synthetic ${name}`,
        roles,
        updatedAt: NOW,
      })
    );
  await person("claimant", ["Operations"]);
  await person("finance", ["Finance"]);
  await person("colleague", ["Finance"]);
  const expenseId = await t.run((ctx) =>
    ctx.db.insert("expenseEntries", {
      amount: 900,
      approvalStatus: "Approved",
      approvalVersion: 1,
      cashAmount: 900,
      category: "Hotel",
      createdAt: NOW,
      createdBy: `${ISSUER}|claimant`,
      financeReviewedAt: NOW,
      financeReviewedBy: `${ISSUER}|finance`,
      financeReviewedByName: "Synthetic finance",
      financeReviewStatus: "Approved",
      managerApprovedProofDigest: "",
      managerApprovedVersion: 1,
      managerReviewStatus: "Approved",
      paidBy: "Employee",
      reimbursementStatus: "Pending",
      submittedForApprovalAt: NOW,
      updatedAt: NOW,
      ...fields,
    })
  );
  const as = (name: string) =>
    t.withIdentity({ issuer: ISSUER, subject: name, tokenIdentifier: `${ISSUER}|${name}` });
  return {
    as,
    expenseId,
    history: () =>
      t.run(async (ctx) =>
        (await ctx.db.query("activityLogs").collect()).map(
          ({ action, actorName, createdAt, entityId }) => ({
            action,
            actorName,
            isOnExpense: entityId === expenseId,
            minute: Math.floor((createdAt - NOW) / 60_000),
          })
        )
      ),
    row: (name: string) => as(name).query(finance.getExpenseListRow, { expenseId }),
    set: (name: string, paidBack: boolean) =>
      answer(as(name).mutation(finance.setExpensePaidBack, { expenseId, paidBack })),
    stored: () => t.run((ctx) => ctx.db.get("expenseEntries", expenseId)),
    t,
  };
}

describe("Finance says that an approved expense was paid back", () => {
  test("and takes it back: the state, the history and everything else of the expense", async () => {
    const c = await claim();
    const before = await c.stored();
    expect(await c.set("finance", true)).toBe("saved");
    const marked = await c.stored();
    expect(marked).toEqual({
      ...before,
      reimbursementStatus: "Reimbursed",
      updatedAt: marked?.updatedAt,
    });
    vi.setSystemTime(LATER);
    expect(await c.set("colleague", false)).toBe("saved");
    expect(await c.stored()).toEqual({ ...before, updatedAt: LATER });
    expect(await c.history()).toEqual([
      {
        action: "paid_back",
        actorName: "Synthetic finance",
        isOnExpense: true,
        minute: 0,
      },
      {
        action: "not_paid_back",
        actorName: "Synthetic colleague",
        isOnExpense: true,
        minute: 1,
      },
    ]);
  });

  test("the claimant reads who and when, and is offered nothing", async () => {
    const c = await claim();
    await c.set("finance", true);
    expect(await c.row("claimant")).toMatchObject({
      canSetPaidBack: false,
      paidBackAt: expect.stringContaining(new Date(NOW).toISOString().slice(0, 19)),
      paidBackByName: "Synthetic finance",
      reimbursementStatus: "Reimbursed",
    });
    expect(await c.set("claimant", false)).toBe("FORBIDDEN");
    await c.set("finance", false);
    expect(await c.row("claimant")).toMatchObject({
      paidBackAt: null,
      paidBackByName: "",
      reimbursementStatus: "Pending",
    });
  });

  test("nobody is sent a bell, an email or a message", async () => {
    const c = await claim();
    await c.set("finance", true);
    await c.set("finance", false);
    const sent = await c.t.run(async (ctx) => [
      await ctx.db.query("notifications").collect(),
      await ctx.db.query("notificationEmailOutbox").collect(),
      (await ctx.db.system.query("_scheduled_functions").collect()).map(({ name }) => name),
    ]);
    const counted = "crm/metricAggregates:enqueueDirtySources";
    expect(sent).toEqual([[], [], [counted, counted]]);
  });

  test("pressed twice, or by two people at once, it is done once and told once", async () => {
    const c = await claim();
    const both = await Promise.all([c.set("finance", true), c.set("colleague", true)]);
    const late = "This expense is already marked as paid back.";
    expect(both.sort()).toEqual([late, "saved"]);
    expect(await c.set("finance", true)).toBe(late);
    expect(await c.history()).toHaveLength(1);
    const back = await Promise.all([c.set("finance", false), c.set("colleague", false)]);
    expect(back.sort()).toEqual(["This expense is not marked as paid back.", "saved"]);
    expect(await c.history()).toHaveLength(2);
  });

  const NOT_YET = "This expense is not approved yet, so it cannot be paid back.";
  const REJECTED = "This expense was rejected, so it cannot be paid back.";
  const ROWS: [string, Partial<Doc<"expenseEntries">>, string][] = [
    [
      "a draft",
      {
        approvalStatus: "Pending",
        financeReviewStatus: undefined,
        managerReviewStatus: undefined,
        reimbursementStatus: "Not Submitted",
        submittedForApprovalAt: undefined,
      },
      NOT_YET,
    ],
    [
      "one with the manager",
      {
        approvalStatus: "Pending",
        financeReviewStatus: "Pending",
        managerReviewStatus: "Pending",
      },
      NOT_YET,
    ],
    ["one with Finance", { approvalStatus: "Pending", financeReviewStatus: "Pending" }, NOT_YET],
    [
      "one Finance asked about",
      {
        approvalStatus: "Needs Info",
        managerReviewStatus: "Pending",
        reimbursementStatus: "Not Submitted",
      },
      NOT_YET,
    ],
    [
      "one the manager rejected",
      {
        approvalStatus: "Rejected",
        financeReviewStatus: "Pending",
        managerReviewStatus: "Rejected",
        reimbursementStatus: "Not Submitted",
      },
      REJECTED,
    ],
    [
      "one Finance rejected",
      {
        approvalStatus: "Rejected",
        financeReviewStatus: "Rejected",
        reimbursementStatus: "Not Submitted",
      },
      REJECTED,
    ],
    [
      "an old one that no manager approved",
      { financeReviewStatus: undefined, managerReviewStatus: undefined },
      "This expense was never approved by a manager, so it cannot be paid back.",
    ],
  ];
  test.each(ROWS)("%s is refused both ways, and not offered", async (_name, fields, words) => {
    const c = await claim(fields);
    const before = await c.stored();
    expect([await c.set("finance", true), await c.set("finance", false)]).toEqual([words, words]);
    expect((await c.row("finance"))?.canSetPaidBack).toBe(false);
    expect(await c.stored()).toEqual(before);
    expect(await c.history()).toEqual([]);
  });

  test("an old approved one that says Not Submitted can be marked", async () => {
    const c = await claim({ reimbursementStatus: "Not Submitted" });
    expect((await c.row("finance"))?.canSetPaidBack).toBe(true);
    expect(await c.set("finance", true)).toBe("saved");
    expect(await c.set("finance", false)).toBe("saved");
    expect((await c.stored())?.reimbursementStatus).toBe("Pending");
  });

  test("paid back, it can no more be changed, sent, decided or deleted than approved", async () => {
    const c = await claim();
    const storageId = await c.t.run((ctx) => ctx.storage.store(new Blob(["receipt"])));
    const tries = async () => {
      const { expenseId } = c;
      const results: string[] = [];
      for (const name of ["claimant", "finance"]) {
        const by = c.as(name);
        results.push(
          await answer(by.mutation(finance.updateExpense, { expenseId, notes: "x" })),
          await answer(by.mutation(finance.updateExpense, { cashAmount: 1, expenseId })),
          await answer(by.mutation(finance.submitExpenseForApproval, { expenseId })),
          await answer(by.mutation(finance.removeExpense, { expenseId })),
          await answer(
            by.mutation(finance.decideExpenseManager, { expenseId, status: "Approved" })
          ),
          await answer(
            by.mutation(finance.decideExpenseFinance, { expenseId, status: "Approved" })
          ),
          await answer(
            by.mutation(internal.crm.expenseAttachments.saveExpenseProof, {
              contentDigest: "d",
              createdBy: name,
              expenseId,
              fileName: "receipt.pdf",
              mimeType: "application/pdf",
              storageId,
            })
          )
        );
      }
      return results;
    };
    const approved = await tries();
    expect(approved).not.toContain("saved");
    await c.set("finance", true);
    expect(await tries()).toEqual(approved);
  });

  test("the amount still to be paid back falls, and comes again; what was spent stays", async () => {
    const h = metricHarness();
    const admin = await h.admin();
    const expenseId: Id<"expenseEntries"> = await h.expense({
      amount: 900,
      approvalStatus: "Approved",
      managerReviewStatus: "Approved",
      reimbursementStatus: "Pending",
    });
    await h.expense({ amount: 50, approvalStatus: "Approved", reimbursementStatus: "Pending" });
    await h.recount();
    const figures = async () => {
      await h.settle();
      const all = await admin.query(finance.getFinanceOverview, {});
      return [all.summary.approvedExpenses, all.fundProjections.pendingReimbursements];
    };
    expect(await figures()).toEqual([950, 950]);
    await admin.mutation(finance.setExpensePaidBack, { expenseId, paidBack: true });
    expect(await figures()).toEqual([950, 50]);
    const listed = await admin.query(finance.listExpenses, {
      paginationOpts: { cursor: null, numItems: 10 },
      reimbursementStatus: "Reimbursed",
    });
    expect(listed.page.map(({ id }) => id)).toEqual([expenseId]);
    await admin.mutation(finance.setExpensePaidBack, { expenseId, paidBack: false });
    expect(await figures()).toEqual([950, 950]);
  });
});
