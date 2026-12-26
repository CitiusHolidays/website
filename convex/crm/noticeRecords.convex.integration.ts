import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";

// Synthetic data only.
const NOW = Date.parse("2026-12-21T06:00:00Z");
const ISSUER = "https://notice-records.test";

function setup() {
  const t = convexTest({ modules, schema, transactionLimits: true });
  const staff = async (key: string, roles: Doc<"staffUsers">["roles"]) => {
    const email = `${key}@notice-records.test`;
    const authUserId = `${ISSUER}|${key}`;
    const id = await t.run((ctx) =>
      ctx.db.insert("staffUsers", {
        active: true,
        authUserId,
        createdAt: NOW,
        email,
        emailNormalized: email,
        name: `Synthetic ${key}`,
        roles,
        updatedAt: NOW,
      })
    );
    return {
      actor: t.withIdentity({
        email,
        issuer: ISSUER,
        subject: key,
        tokenIdentifier: authUserId,
      }),
      authUserId,
      email,
      id,
    };
  };
  const expense = (createdBy: string) =>
    t.run((ctx) =>
      ctx.db.insert("expenseEntries", {
        amount: 900,
        approvalStatus: "Rejected",
        category: "Meals",
        createdAt: NOW,
        createdBy,
        paidBy: "Employee",
        reimbursementStatus: "Not Submitted",
        updatedAt: NOW,
      })
    );
  const approval = (entityId: string, requestedBy: string) =>
    t.run((ctx) =>
      ctx.db.insert("approvalRequests", {
        createdAt: NOW,
        entityId,
        entityType: "expense",
        requestCode: "APR-0188",
        requestedBy,
        status: "Rejected",
        summary: "Meals expense",
        type: "Expense",
        updatedAt: NOW,
      })
    );
  return { approval, expense, staff, t };
}

test("A decided approval leads the person who asked, and nobody else without access, to its expense", async () => {
  const f = setup();
  const [asker, stranger, finance] = await Promise.all([
    f.staff("asker", ["Sales"]),
    f.staff("stranger", ["Sales"]),
    f.staff("finance", ["Finance"]),
  ]);
  const expenseId = await f.expense(asker.authUserId);
  const approvalId = await f.approval(expenseId, asker.authUserId);
  const open = ({ actor }: typeof asker, id: string = approvalId) =>
    actor.query(api.crm.approvals.getExpenseIdForApproval, { approvalId: id });

  expect(await open(asker)).toBe(expenseId);
  expect(await open(finance)).toBe(expenseId);
  expect(await open(stranger)).toBeNull();
  expect(await open(asker, "not-an-id")).toBeNull();
  await expect(
    f.t.query(api.crm.approvals.getExpenseIdForApproval, { approvalId })
  ).rejects.toThrow();
  await f.t.run((ctx) => ctx.db.delete("expenseEntries", expenseId));
  expect(await open(asker)).toBeNull();
});

test("One leave request is read as in the list, with its decision only for who may take it", async () => {
  const f = setup();
  const [asker, stranger, admin] = await Promise.all([
    f.staff("asker", ["Sales"]),
    f.staff("stranger", ["Sales"]),
    f.staff("admin", ["Admin"]),
  ]);
  const leaveId = await f.t.run((ctx) =>
    ctx.db.insert("staffLeaveRecords", {
      createdAt: NOW,
      createdBy: asker.authUserId,
      endDate: "2026-12-29",
      leaveType: "Casual",
      reason: "Family",
      staffId: asker.id,
      startDate: "2026-12-28",
      status: "Pending",
      updatedAt: NOW,
    })
  );
  const read = ({ actor }: typeof asker, id: string = leaveId) =>
    actor.query(api.crm.leave.getListRow, { leaveId: id });
  const listed = await admin.actor.query(api.crm.leave.list, {
    paginationOpts: { cursor: null, numItems: 10 },
  });
  expect(listed.page).toHaveLength(1);
  expect(await read(admin)).toEqual(listed.page[0]);
  expect(await read(admin)).toMatchObject({ canApproveHead: true, canReject: true });
  expect(await read(asker)).toMatchObject({
    canApproveFinal: false,
    canApproveHead: false,
    canApproveHr: false,
    canReject: false,
  });
  expect(await read(stranger)).toBeNull();
  expect(await read(admin, "not-an-id")).toBeNull();
});

test("One invoice is read as in the list, only by who may read Finance", async () => {
  const f = setup();
  const [accounts, sales, jobCardId] = await Promise.all([
    f.staff("accounts", ["Accounts"]),
    f.staff("sales", ["Sales"]),
    f.t.run((ctx) =>
      ctx.db.insert("jobCards", {
        clientName: "Acme",
        confirmedPax: 2,
        createdAt: NOW,
        createdBy: "someone",
        jobCode: "JC-1",
        status: "Open",
        updatedAt: NOW,
      })
    ),
  ]);
  const invoiceId: Id<"invoices"> = await f.t.run((ctx) =>
    ctx.db.insert("invoices", {
      balanceAmount: 750,
      createdAt: NOW,
      createdBy: "someone",
      dueDate: "2026-12-20",
      expectedAmount: 750,
      hasOutstandingBalance: true,
      invoiceNumber: "INV-late",
      jobCardId,
      receivedAmount: 0,
      status: "Generated",
      updatedAt: NOW,
    })
  );
  const listed = await accounts.actor.query(api.crm.finance.listInvoices, {
    paginationOpts: { cursor: null, numItems: 10 },
  });
  const read = (id: string) =>
    accounts.actor.query(api.crm.finance.getInvoiceListRow, { invoiceId: id });
  expect(await read(invoiceId)).toEqual(listed.page[0]);
  expect(await read(invoiceId)).toMatchObject({ balanceAmount: 750, invoiceNumber: "INV-late" });
  expect(await read("not-an-id")).toBeNull();
  await expect(sales.actor.query(api.crm.finance.getInvoiceListRow, { invoiceId })).rejects.toThrow(
    "FORBIDDEN"
  );
});

test("An email's button leads its reader to the record, or to Notifications without its page", async () => {
  const f = setup();
  const [sales, operations] = await Promise.all([
    f.staff("sales", ["Sales"]),
    f.staff("operations", ["Operations"]),
  ]);
  const href = async (recipient: { email: string; id?: Id<"staffUsers"> }) => {
    const jobId = await f.t.run((ctx) =>
      ctx.db.insert("notificationEmailOutbox", {
        attempts: 0,
        body: "JC-1 has been created",
        createdAt: NOW,
        entityId: "job-1",
        entityType: "jobCard",
        eventId: "event-1",
        idempotencyKey: `event-1:${recipient.email}`,
        nextAttemptAt: NOW,
        recipient: recipient.email,
        recipientStaffId: recipient.id,
        status: "pending",
        title: "Job Card opened",
        updatedAt: NOW,
      })
    );
    return await f.t.query(internal.crm.notificationEmailDetails.getNotificationEmailHref, {
      jobId,
    });
  };
  expect(await href(operations)).toBe("/portal/job-cards/job-1");
  expect(await href(sales)).toBe("/portal/activity");
  expect(await href({ email: "shared@notice-records.test" })).toBe("/portal/job-cards/job-1");
});
