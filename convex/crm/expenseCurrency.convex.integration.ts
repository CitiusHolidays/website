import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";

// Synthetic data only.
const NOW = Date.parse("2026-12-01T06:00:00Z");
const ISSUER = "https://expense-currency.test";
const PAGE = { cursor: null, numItems: 10 };

const STAFF = [
  { key: "finance", name: "Synthetic Finance", roles: ["Finance"] },
  { key: "manager", name: "Synthetic Manager", roles: ["Sales Head"] },
  { key: "submitter", name: "Synthetic Submitter", roles: ["Sales"] },
] as const;
type StaffKey = (typeof STAFF)[number]["key"];

function harness() {
  return convexTest({ modules, schema, transactionLimits: true });
}

function identity(key: StaffKey) {
  return {
    email: `${key}@expense-currency.test`,
    issuer: ISSUER,
    subject: key,
    tokenIdentifier: `${ISSUER}|${key}`,
  };
}

async function seed(t: ReturnType<typeof harness>) {
  await t.run(async (ctx) => {
    const ids = new Map<StaffKey, Id<"staffUsers">>();
    for (const { key, name, roles } of STAFF) {
      const email = `${key}@expense-currency.test`;
      ids.set(
        key,
        await ctx.db.insert("staffUsers", {
          active: true,
          // Signing in moves a staff record on to this id, the one an expense's creator is kept by.
          authUserId: identity(key).tokenIdentifier,
          createdAt: NOW,
          email,
          emailNormalized: email,
          name,
          reportingManagerStaffId: key === "submitter" ? ids.get("manager") : undefined,
          roles: [...roles],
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
  });
  const actor = (key: StaffKey) => t.withIdentity(identity(key));
  return { actor };
}

async function submitToFinance(
  t: ReturnType<typeof harness>,
  actor: Awaited<ReturnType<typeof seed>>["actor"],
  currency?: Doc<"expenseEntries">["currency"]
) {
  const { id } = await actor("submitter").mutation(api.crm.finance.createExpense, {
    amount: 125_000,
    category: "Hotel",
    currency,
    expenseDate: "2026-12-01",
    paidBy: "Employee",
  });
  if (!currency) {
    // Expenses recorded before the currency field existed carry none.
    await t.run((ctx) => ctx.db.patch("expenseEntries", id, { currency: undefined }));
  }
  await actor("submitter").mutation(api.crm.finance.submitExpenseForApproval, { expenseId: id });
  await actor("manager").mutation(api.crm.finance.decideExpenseManager, {
    expenseId: id,
    status: "Approved",
  });
  return id;
}

async function approvalEmailAmount(t: ReturnType<typeof harness>, approvalId: string) {
  const details = await t.query(internal.crm.notificationEmailDetails.getNotificationEmailDetails, {
    entityId: approvalId,
    entityType: "approval",
  });
  return details?.rows.find((row) => row.label === "Amount")?.value;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe("an expense keeps its currency through approval", () => {
  test("a USD expense reaches the manager, Finance and the approval email as USD", async () => {
    const t = harness();
    const { actor } = await seed(t);
    const expenseId = await submitToFinance(t, actor, "USD");

    const page = await actor("finance").query(api.crm.approvals.list, { paginationOpts: PAGE });
    expect(page.page).toHaveLength(1);
    const [approval] = page.page;
    expect(approval).toMatchObject({
      amount: 125_000,
      currency: "USD",
      entityId: expenseId,
      summary: "Hotel expense for USD 1,25,000",
    });
    expect(
      await actor("finance").query(api.crm.approvals.getListRow, { approvalId: approval.id })
    ).toEqual(approval);
    expect(await approvalEmailAmount(t, approval.id)).toBe("USD 1,25,000");

    const notifications = await t.run((ctx) => ctx.db.query("notifications").collect());
    expect(notifications.map((notification) => notification.body)).toContain(
      "Hotel expense for USD 1,25,000 needs your approval."
    );
  });

  test("an expense without a stored currency still reads as INR", async () => {
    const t = harness();
    const { actor } = await seed(t);
    await submitToFinance(t, actor);
    const page = await actor("finance").query(api.crm.approvals.list, { paginationOpts: PAGE });
    expect(page.page[0]).toMatchObject({
      currency: "INR",
      summary: "Hotel expense for INR 1,25,000",
    });
    expect(await approvalEmailAmount(t, page.page[0].id)).toBe("INR 1,25,000");
  });

  test("an approval whose expense is gone is returned without a currency", async () => {
    const t = harness();
    const { actor } = await seed(t);
    const expenseId = await submitToFinance(t, actor, "USD");
    await t.run((ctx) => ctx.db.delete("expenseEntries", expenseId));
    const page = await actor("finance").query(api.crm.approvals.list, { paginationOpts: PAGE });
    expect(page.page).toHaveLength(1);
    expect(page.page[0]).not.toHaveProperty("currency");
  });
});

describe("a rejected expense says why", () => {
  async function claim(t: ReturnType<typeof harness>, expenseId: string) {
    const [row, notifications] = await Promise.all([
      t.withIdentity(identity("submitter")).query(api.crm.finance.getExpenseListRow, { expenseId }),
      t.run((ctx) => ctx.db.query("notifications").collect()),
    ]);
    return {
      bodies: notifications.map((notification) => notification.body),
      rejections: notifications.flatMap(({ body, title }) =>
        body.includes("was rejected by") ? [{ body, title }] : []
      ),
      row,
    };
  }

  test("the manager and Finance both have to give a reason, and the claimant reads it", async () => {
    const t = harness();
    const { actor } = await seed(t);
    const expenseId = await submitToFinance(t, actor, "INR");
    const reject = { expenseId, status: "Rejected" as const };
    await expect(
      actor("finance").mutation(api.crm.finance.decideExpenseFinance, {
        ...reject,
        decisionNote: "  ",
      })
    ).rejects.toThrow("Say why this expense is rejected");
    await actor("finance").mutation(api.crm.finance.decideExpenseFinance, {
      ...reject,
      decisionNote: " The bill is for another trip. ",
    });
    const rejected = await claim(t, expenseId);
    expect(rejected.row).toMatchObject({
      approvalStatus: "Rejected",
      rejectionReason: "The bill is for another trip.",
    });
    expect(rejected.bodies).toContain(
      "Hotel expense was rejected by Finance. Reason: The bill is for another trip."
    );

    // Sent again, it carries no old reason; the manager can then reject it for another.
    await actor("submitter").mutation(api.crm.finance.submitExpenseForApproval, { expenseId });
    expect((await claim(t, expenseId)).row?.rejectionReason).toBe("");
    await expect(
      actor("manager").mutation(api.crm.finance.decideExpenseManager, reject)
    ).rejects.toThrow("Say why this expense is rejected");
    await actor("manager").mutation(api.crm.finance.decideExpenseManager, {
      ...reject,
      decisionNote: "Not a work trip.",
    });
    const { rejections, row } = await claim(t, expenseId);
    expect(row?.rejectionReason).toBe("Not a work trip.");
    // One title for both; the text says who rejected it.
    expect(rejections).toEqual([
      {
        body: "Hotel expense was rejected by Finance. Reason: The bill is for another trip.",
        title: "Expense rejected",
      },
      {
        body: "Hotel expense was rejected by your reporting manager. Reason: Not a work trip.",
        title: "Expense rejected",
      },
    ]);
  });

  test("others who see the expense on its Job Card do not read the reason", async () => {
    const t = harness();
    const { actor } = await seed(t);
    const expenseId = await submitToFinance(t, actor, "INR");
    await actor("finance").mutation(api.crm.finance.decideExpenseFinance, {
      decisionNote: "Private words to the claimant",
      expenseId,
      status: "Rejected",
    });
    await t.run(async (ctx) => {
      const others = [
        ["accounts", "Accounts"],
        ["director", "Directors"],
        ["operations", "Operations"],
        ["ticketing", "Ticketing"],
      ] as const;
      await Promise.all(
        others.map(([key, role]) =>
          ctx.db.insert("staffUsers", {
            active: true,
            authUserId: `${ISSUER}|${key}`,
            createdAt: NOW,
            email: `${key}@expense-currency.test`,
            emailNormalized: `${key}@expense-currency.test`,
            name: `Synthetic ${key}`,
            roles: [role],
            updatedAt: NOW,
          })
        )
      );
      const team = await ctx.db.query("staffUsers").collect();
      const idOf = (name: string) => team.find((staff) => staff.name === name)?._id;
      const jobCardId = await ctx.db.insert("jobCards", {
        clientName: "Synthetic group",
        // The claimant and their manager are on the trip as well.
        collaboratorStaffIds: [idOf("Synthetic Submitter"), idOf("Synthetic Manager")].flatMap(
          (id) => id ?? []
        ),
        confirmedPax: 2,
        createdAt: NOW,
        createdBy: "synthetic",
        jobCode: "JC-SYNTHETIC-02",
        operationsOwnerId: idOf("Synthetic operations"),
        status: "Open",
        ticketingOwnerId: idOf("Synthetic ticketing"),
        updatedAt: NOW,
      });
      await ctx.db.patch("expenseEntries", expenseId, { jobCardId });
    });
    const reads = async (key: string) => {
      const reader = t.withIdentity({
        email: `${key}@expense-currency.test`,
        issuer: ISSUER,
        subject: key,
        tokenIdentifier: `${ISSUER}|${key}`,
      });
      const list = await reader.query(api.crm.finance.listExpenses, { paginationOpts: PAGE });
      const row = await reader.query(api.crm.finance.getExpenseListRow, { expenseId });
      expect(list.page).toEqual([row]);
      expect(row?.approvalStatus).toBe("Rejected");
      return row?.rejectionReason;
    };
    const readers = [
      "submitter",
      "manager",
      "finance",
      "accounts",
      "director",
      "operations",
      "ticketing",
    ];
    expect(
      Object.fromEntries(await Promise.all(readers.map(async (key) => [key, await reads(key)])))
    ).toEqual({
      accounts: "Private words to the claimant",
      director: "Private words to the claimant",
      finance: "Private words to the claimant",
      manager: "Private words to the claimant",
      operations: "",
      submitter: "Private words to the claimant",
      ticketing: "",
    });
  });

  test("a rejection on the Approvals page tells the claimant the same way", async () => {
    const t = harness();
    const { actor } = await seed(t);
    const expenseId = await submitToFinance(t, actor, "INR");
    const { page } = await actor("finance").query(api.crm.approvals.list, { paginationOpts: PAGE });
    await actor("finance").mutation(api.crm.approvals.decide, {
      approvalId: page[0].id,
      decisionNote: "No bill attached.",
      status: "Rejected",
    });
    const { bodies, row } = await claim(t, expenseId);
    expect(row?.rejectionReason).toBe("No bill attached.");
    expect(bodies.some((body) => body.endsWith(". Reason: No bill attached."))).toBe(true);
  });
});
