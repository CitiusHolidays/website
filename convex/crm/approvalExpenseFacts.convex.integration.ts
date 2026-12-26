import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";

// Synthetic data only.
const NOW = Date.parse("2026-12-01T06:00:00Z");
const ISSUER = "https://approval-expense.test";
const PAGE = { cursor: null, numItems: 10 };
const STAFF = { finance: ["Finance"], hr: ["HR"], operations: ["HR", "Operations"] } as const;
type StaffKey = keyof typeof STAFF;

async function setup() {
  const t = convexTest({ modules, schema, transactionLimits: true });
  await t.run(async (ctx) => {
    const staff = new Map<StaffKey, Id<"staffUsers">>();
    for (const key of ["finance", "hr", "operations"] as const) {
      const email = `${key}@approval-expense.test`;
      staff.set(
        key,
        await ctx.db.insert("staffUsers", {
          active: true,
          authUserId: key,
          createdAt: NOW,
          email,
          emailNormalized: email,
          name: `Synthetic ${key}`,
          roles: [...STAFF[key]],
          updatedAt: NOW,
        })
      );
      await ctx.db.insert("authIdentityLinks", {
        canonicalAuthUserId: `${ISSUER}|${key}`,
        createdAt: NOW,
        legacyAuthUserId: key,
        status: "linked",
        updatedAt: NOW,
      });
    }
    const proofAttachmentId = await ctx.db.insert("attachments", {
      createdAt: NOW,
      createdBy: "submitter",
      entityId: "synthetic",
      entityType: "expense",
      fileName: "bill.pdf",
      mimeType: "application/pdf",
    });
    const jobCard = (jobCode: string, owner: StaffKey) =>
      ctx.db.insert("jobCards", {
        clientName: "Synthetic group",
        confirmedPax: 4,
        createdAt: NOW,
        createdBy: "submitter",
        jobCode,
        operationsOwnerId: staff.get(owner),
        queryType: "MICE",
        status: "Open",
        updatedAt: NOW,
      });
    const [jobCardId, hrJobCardId] = await Promise.all([
      jobCard("JC-SYNTHETIC-01", "operations"),
      // HR is named on this trip, but the HR role opens no Job Cards.
      jobCard("JC-SYNTHETIC-02", "hr"),
    ]);
    const request = async (code: string, fields: Partial<Doc<"expenseEntries">>) => {
      const expenseId = await ctx.db.insert("expenseEntries", {
        amount: 500,
        approvalStatus: "Pending",
        category: "Transport",
        createdAt: NOW,
        createdBy: "submitter",
        paidBy: "Employee",
        reimbursementStatus: "Not Submitted",
        updatedAt: NOW,
        ...fields,
      });
      await ctx.db.insert("approvalRequests", {
        createdAt: NOW,
        entityId: expenseId,
        entityType: "expense",
        requestCode: code,
        requestedBy: "submitter",
        status: "Pending",
        summary: "Transport expense",
        type: "Expense",
        updatedAt: NOW,
      });
      return expenseId;
    };
    await request("TOUR", { jobCardId, particulars: "Synthetic coach", proofAttachmentId });
    // No approver is named, so only its author and those who manage all expenses may read it.
    await request("OFFICE", { particulars: "Synthetic stationery" });
    await request("HR-TRIP", { jobCardId: hrJobCardId });
    await request("OWN-HR", {
      createdBy: `${ISSUER}|hr`,
      particulars: "Synthetic interview travel",
    });
    await request("MANAGED-BY-HR", { managerApproverStaffId: staff.get("hr") });
    await ctx.db.delete("expenseEntries", await request("GONE", {}));
  });
  const actor = (key: StaffKey) =>
    t.withIdentity({
      email: `${key}@approval-expense.test`,
      issuer: ISSUER,
      subject: key,
      tokenIdentifier: `${ISSUER}|${key}`,
    });
  return { actor };
}

type Actor = Awaited<ReturnType<typeof setup>>["actor"];

/** The facts each approval row carries, by request code. */
async function approvalFacts(actor: Actor, key: StaffKey) {
  const { page } = await actor(key).query(api.crm.approvals.list, { paginationOpts: PAGE });
  const single = await Promise.all(
    page.map(({ id }) => actor(key).query(api.crm.approvals.getListRow, { approvalId: id }))
  );
  expect(single).toEqual(page);
  expect(page).toHaveLength(6);
  return {
    byCode: new Map(page.map((row) => [row.requestCode, row.expense])),
    readable: page.filter((row) => row.expense).map((row) => row.entityId),
  };
}

async function listedExpenseIds(actor: Actor, key: StaffKey) {
  const { page } = await actor(key).query(api.crm.finance.listExpenses, { paginationOpts: PAGE });
  return page.map((row) => String(row.id));
}

describe("an approval's expense facts follow the expenses read", () => {
  test("Finance gets the Job Card, particulars and proof of every expense that exists", async () => {
    const { actor } = await setup();
    const { byCode } = await approvalFacts(actor, "finance");
    expect(byCode.get("TOUR")).toMatchObject({
      jobCode: "JC-SYNTHETIC-01",
      particulars: "Synthetic coach",
      proofAttachment: { fileName: "bill.pdf" },
    });
    expect(byCode.get("OFFICE")).toEqual({
      jobCode: "Office",
      particulars: "Synthetic stationery",
      proofAttachment: null,
    });
    expect(byCode.get("GONE")).toBeUndefined();
  });

  test("HR sees every request, and the facts of the expenses HR filed or manages only", async () => {
    const { actor } = await setup();
    const { byCode } = await approvalFacts(actor, "hr");
    expect(byCode.get("TOUR")).toBeUndefined();
    expect(byCode.get("OFFICE")).toBeUndefined();
    expect(byCode.get("OWN-HR")?.particulars).toBe("Synthetic interview travel");
    expect(byCode.get("MANAGED-BY-HR")?.jobCode).toBe("Office");
  });

  test("someone in HR who also runs the trip gets the facts of that trip's expense", async () => {
    const { actor } = await setup();
    const { byCode } = await approvalFacts(actor, "operations");
    expect(byCode.get("TOUR")?.jobCode).toBe("JC-SYNTHETIC-01");
    expect(byCode.get("OFFICE")).toBeUndefined();
  });

  test.each(["finance", "hr", "operations"] as const)(
    "%s gets the same Job Card numbers on the home, and none where the page has no access",
    async (key) => {
      const { actor } = await setup();
      const [{ byCode }, home] = await Promise.all([
        approvalFacts(actor, key),
        actor(key).query(api.crm.dashboard.getHomeDecisions, {}),
      ]);
      expect(home).toMatchObject({ complete: true, total: 6 });
      expect(home.rows).toHaveLength(3);
      expect(home.rows.map((row) => [row.requestCode, row.jobCard?.code])).toEqual(
        home.rows.map((row) => [row.requestCode, byCode.get(row.requestCode)?.jobCode])
      );
    }
  );

  test("the home gives the Job Card's id only to those who may open it", async () => {
    const { actor } = await setup();
    const jobCards = async (key: StaffKey) => {
      const { rows } = await actor(key).query(api.crm.dashboard.getHomeDecisions, {});
      return new Map(rows.map((row) => [row.requestCode, row.jobCard]));
    };
    const [finance, hr, operations] = await Promise.all([
      jobCards("finance"),
      jobCards("hr"),
      jobCards("operations"),
    ]);
    expect(finance.get("TOUR")).toEqual({ code: "JC-SYNTHETIC-01", id: expect.any(String) });
    expect(finance.get("OFFICE")).toEqual({ code: "Office" });
    expect(operations.get("TOUR")).toEqual({ code: "JC-SYNTHETIC-01", id: expect.any(String) });
    expect(hr.get("HR-TRIP")).toEqual({ code: "JC-SYNTHETIC-02" });
    // HR may see these requests, but not the expenses behind them.
    expect(hr.has("TOUR")).toBe(true);
    expect(hr.get("TOUR")).toBeUndefined();
    expect(hr.get("OFFICE")).toBeUndefined();
  });

  test.each(["finance", "hr", "operations"] as const)(
    "%s gets facts for exactly the expenses the expenses read lists",
    async (key) => {
      const { actor } = await setup();
      const [{ readable }, listed] = await Promise.all([
        approvalFacts(actor, key),
        listedExpenseIds(actor, key),
      ]);
      expect(readable.sort()).toEqual(listed.sort());
    }
  );
});
