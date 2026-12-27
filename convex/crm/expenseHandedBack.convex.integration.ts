import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";

// Synthetic data only.
const NOW = Date.parse("2026-12-01T06:00:00Z");
const ISSUER = "https://expense-handed-back.test";
const PAGE = { cursor: null, numItems: 10 };
type StaffKey = "claimant" | "finance" | "manager";

async function setup() {
  const t = convexTest({ modules, schema, transactionLimits: true });
  const person = (
    name: StaffKey,
    roles: Doc<"staffUsers">["roles"],
    reportsTo?: Id<"staffUsers">
  ) =>
    t.run(async (ctx) => {
      const email = `${name}@expense-handed-back.test`;
      await ctx.db.insert("authIdentityLinks", {
        canonicalAuthUserId: `${ISSUER}|${name}`,
        createdAt: NOW,
        legacyAuthUserId: name,
        status: "linked",
        updatedAt: NOW,
      });
      return await ctx.db.insert("staffUsers", {
        active: true,
        authUserId: name,
        createdAt: NOW,
        email,
        emailNormalized: email,
        name: `Synthetic ${name}`,
        reportingManagerStaffId: reportsTo,
        roles,
        updatedAt: NOW,
      });
    });
  await person("finance", ["Finance"]);
  await person("claimant", ["Sales"], await person("manager", ["Sales Head"]));
  const as = (name: StaffKey) => t.withIdentity({ issuer: ISSUER, subject: name });
  const { id: expenseId } = await as("claimant").mutation(api.crm.finance.createExpense, {
    amount: 1250,
    category: "Hotel",
    currency: "INR",
    expenseDate: "2026-11-30",
    notes: "Synthetic hotel",
    paidBy: "Employee",
  });
  const submit = () =>
    as("claimant").mutation(api.crm.finance.submitExpenseForApproval, { expenseId });
  const manager = (status: "Approved" | "Rejected") =>
    as("manager").mutation(api.crm.finance.decideExpenseManager, {
      decisionNote: "Synthetic reason",
      expenseId,
      status,
    });
  const finance = (status: "Approved" | "Rejected") =>
    as("finance").mutation(api.crm.finance.decideExpenseFinance, {
      decisionNote: "Synthetic reason",
      expenseId,
      reimbursementStatus: status === "Approved" ? "Pending" : "Not Submitted",
      status,
    });
  await submit();
  return {
    edit: (change: { expenseDate?: string; notes?: string }) =>
      as("claimant").mutation(api.crm.finance.updateExpense, { expenseId, ...change }),
    expenseId,
    finance,
    /** The whole way again: the claimant submits, the manager and Finance approve. */
    goThrough: async () => {
      await submit();
      await manager("Approved");
      await finance("Approved");
    },
    manager,
    requestDetails: async () => {
      const { page } = await as("finance").query(api.crm.approvals.list, { paginationOpts: PAGE });
      const [open] = page.filter((approval) => approval.status === "Pending");
      await as("finance").mutation(api.crm.approvals.decide, {
        approvalId: open?.id ?? "",
        decisionNote: "Which hotel?",
        status: "Needs Info",
      });
    },
    row: (name: StaffKey) => as(name).query(api.crm.finance.getExpenseListRow, { expenseId }),
    t,
  };
}

describe("An expense that comes back to the claimant can be submitted again", () => {
  test("Request Details hands it back, and an answer in the notes is enough", async () => {
    const lab = await setup();
    await lab.manager("Approved");
    await lab.requestDetails();
    expect((await lab.row("claimant"))?.submittedForApprovalAt).toBeFalsy();
    expect((await lab.row("finance"))?.canApproveFinance).toBe(false);
    await lab.edit({ notes: "Synthetic hotel in Bali" });
    await lab.goThrough();
    expect(await lab.row("finance")).toMatchObject({ approvalStatus: "Approved" });
  });

  test("a rejection is cleared by correcting only the date", async () => {
    const lab = await setup();
    await lab.manager("Approved");
    await lab.finance("Rejected");
    expect(await lab.row("claimant")).toMatchObject({
      approvalStatus: "Rejected",
      rejectionReason: "Synthetic reason",
    });
    await lab.edit({ expenseDate: "2026-11-29" });
    const row = await lab.row("claimant");
    expect(row).toMatchObject({ approvalStatus: "Pending", rejectionReason: "" });
    expect(row?.submittedForApprovalAt).toBeFalsy();
    await lab.goThrough();
    expect(await lab.row("finance")).toMatchObject({ approvalStatus: "Approved" });
  });

  test("a manager's rejection too, and saving with nothing changed clears nothing", async () => {
    const lab = await setup();
    await lab.manager("Rejected");
    await lab.edit({ notes: "Synthetic hotel" });
    expect(await lab.row("claimant")).toMatchObject({ approvalStatus: "Rejected" });
    await lab.edit({ notes: "Synthetic hotel, corrected" });
    expect(await lab.row("claimant")).toMatchObject({ approvalStatus: "Pending" });
    await lab.goThrough();
  });

  test("an expense stuck before this rule is freed by any edit", async () => {
    const lab = await setup();
    await lab.manager("Approved");
    await lab.t.run(async (ctx) => {
      const [request] = await ctx.db.query("approvalRequests").collect();
      if (request) {
        await ctx.db.patch("approvalRequests", request._id, { status: "Needs Info" });
      }
    });
    await expect(lab.finance("Approved")).rejects.toThrow("stale");
    await lab.edit({ notes: "Synthetic answer" });
    await lab.goThrough();
    expect(await lab.row("finance")).toMatchObject({ approvalStatus: "Approved" });
  });

  test("a note on an expense that is still with the manager or Finance keeps its place", async () => {
    const lab = await setup();
    await lab.edit({ notes: "Synthetic note one" });
    await lab.manager("Approved");
    await lab.edit({ notes: "Synthetic note two" });
    await lab.finance("Approved");
    expect(await lab.row("finance")).toMatchObject({ approvalStatus: "Approved" });
  });
});
