import { ConvexError } from "convex/values";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { isRuntimeString } from "../lib/runtimeValues";
import schema from "../schema";
import { modules } from "../test.setup";
import type { SeenValues } from "./seenValues";

// Synthetic data only. Two people have the same record open; each sends what they changed.
const NOW = Date.parse("2026-12-22T06:00:00Z");
const ISSUER = "https://seen-values.test";
type Role = Doc<"staffUsers">["roles"][number];
const testDb = () => convexTest({ modules, schema, transactionLimits: true });
type TestDb = ReturnType<typeof testDb>;

async function person(t: TestDb, name: string, roles: Role[]) {
  const email = `${name}@example.invalid`;
  const tokenIdentifier = `${ISSUER}|${name}`;
  const id = await t.run(async (ctx) => {
    await ctx.db.insert("authIdentityLinks", {
      canonicalAuthUserId: tokenIdentifier,
      createdAt: NOW,
      legacyAuthUserId: name,
      status: "linked",
      updatedAt: NOW,
    });
    return await ctx.db.insert("staffUsers", {
      active: true,
      authUserId: tokenIdentifier,
      createdAt: NOW,
      email,
      emailNormalized: email,
      name,
      roles,
      updatedAt: NOW,
    });
  });
  return { actor: t.withIdentity({ email, issuer: ISSUER, subject: name, tokenIdentifier }), id };
}

async function office() {
  const t = testDb();
  const addJobCard = t.run((ctx) =>
    ctx.db.insert("jobCards", {
      clientName: "Acme",
      confirmedPax: 2,
      createdAt: NOW,
      createdBy: "someone",
      jobCode: "JC-1",
      status: "Open",
      updatedAt: NOW,
    })
  );
  const [asha, bina, jobCardId] = await Promise.all([
    person(t, "asha", ["Admin"]),
    person(t, "bina", ["Admin"]),
    addJobCard,
  ]);
  return { asha: asha.actor, bina: bina.actor, binaId: bina.id, jobCardId, t };
}

const addInvoice = (t: TestDb, jobCardId: Id<"jobCards">) =>
  t.run((ctx) =>
    ctx.db.insert("invoices", {
      balanceAmount: 100_000,
      createdAt: NOW,
      createdBy: "someone",
      dueDate: "2027-01-15",
      expectedAmount: 100_000,
      hasOutstandingBalance: true,
      invoiceNumber: "INV-1",
      jobCardId,
      receivedAmount: 0,
      status: "Generated",
      updatedAt: NOW,
    })
  );

const addExpense = (t: TestDb) =>
  t.run((ctx) =>
    ctx.db.insert("expenseEntries", {
      amount: 700,
      approvalStatus: "Pending",
      cardAmount: 500,
      cashAmount: 200,
      category: "Hotel",
      createdAt: NOW,
      createdBy: "someone",
      currency: "INR",
      epayAmount: 0,
      expenseDate: "2026-12-20",
      paidBy: "Asha",
      reimbursementStatus: "Not Submitted",
      updatedAt: NOW,
    })
  );

const addQuery = (t: TestDb, fields: Partial<Doc<"queries">> = {}) =>
  t.run((ctx) =>
    ctx.db.insert("queries", {
      clientName: "Acme",
      contractingStatus: "Query Received",
      createdAt: NOW,
      createdBy: "someone",
      destination: "Bali",
      paxCount: 2,
      queryCode: "Q-1",
      queryType: "MICE",
      salesStatus: "Proposal in discussion",
      submittedToContractingAt: NOW,
      travelStartDate: "2027-02-01",
      travelType: "Domestic Travel",
      updatedAt: NOW,
      ...fields,
    })
  );

/** What the second person is told: the words, and the values the form goes on from. */
async function refusal(
  save: Promise<{ id: string }>
): Promise<{ message: string; now: SeenValues }> {
  const error = await save.then(
    () => null,
    (cause) => cause
  );
  if (!(error instanceof ConvexError)) {
    throw new Error(`Expected a refusal, got ${String(error)}`);
  }
  // convex-test hands the error's data over as JSON text.
  return isRuntimeString(error.data) ? JSON.parse(error.data) : error.data;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("One invoice, two people", () => {
  test("A new due date keeps the payment a colleague recorded, and the balance is right", async () => {
    const { asha, bina, jobCardId, t } = await office();
    const invoiceId = await addInvoice(t, jobCardId);
    await bina.mutation(api.crm.finance.updateInvoice, {
      invoiceId,
      receivedAmount: 50_000,
      seen: { receivedAmount: 0 },
    });
    await asha.mutation(api.crm.finance.updateInvoice, {
      dueDate: "2027-01-31",
      invoiceId,
      seen: { dueDate: "2027-01-15" },
    });
    expect(await t.run((ctx) => ctx.db.get("invoices", invoiceId))).toMatchObject({
      balanceAmount: 50_000,
      dueDate: "2027-01-31",
      hasOutstandingBalance: true,
      receivedAmount: 50_000,
      status: "Part Paid",
    });
  });

  test("The same amount: the second is told, nothing is written, and can then save on purpose", async () => {
    const { asha, bina, jobCardId, t } = await office();
    const invoiceId = await addInvoice(t, jobCardId);
    await bina.mutation(api.crm.finance.updateInvoice, {
      invoiceId,
      receivedAmount: 50_000,
      seen: { receivedAmount: 0 },
    });
    const mine = { dueDate: "2027-01-31", invoiceId, receivedAmount: 20_000 };
    const told = await refusal(
      asha.mutation(api.crm.finance.updateInvoice, {
        ...mine,
        seen: { dueDate: "2027-01-15", receivedAmount: 0 },
      })
    );
    expect(told.message).toContain("“Received Amount” is now INR 50,000.");
    expect(told.now).toEqual({ receivedAmount: 50_000 });
    expect(await t.run((ctx) => ctx.db.get("invoices", invoiceId))).toMatchObject({
      dueDate: "2027-01-15",
      receivedAmount: 50_000,
    });

    await asha.mutation(api.crm.finance.updateInvoice, {
      ...mine,
      seen: { dueDate: "2027-01-15", ...told.now },
    });
    expect(await t.run((ctx) => ctx.db.get("invoices", invoiceId))).toMatchObject({
      balanceAmount: 80_000,
      dueDate: "2027-01-31",
      receivedAmount: 20_000,
    });
  });

  test("Both recording the same payment is no conflict", async () => {
    const { asha, bina, jobCardId, t } = await office();
    const invoiceId = await addInvoice(t, jobCardId);
    const paid = { invoiceId, receivedAmount: 100_000, seen: { receivedAmount: 0 } };
    await bina.mutation(api.crm.finance.updateInvoice, paid);
    await asha.mutation(api.crm.finance.updateInvoice, paid);
    expect((await t.run((ctx) => ctx.db.get("invoices", invoiceId)))?.status).toBe("Paid");
  });

  test("A page opened before the release still saves its whole form", async () => {
    const { asha, jobCardId, t } = await office();
    const invoiceId = await addInvoice(t, jobCardId);
    await asha.mutation(api.crm.finance.updateInvoice, {
      dueDate: "2027-01-31",
      expectedAmount: 90_000,
      invoiceId,
      invoiceNumber: "INV-1",
      receivedAmount: 10_000,
    });
    expect((await t.run((ctx) => ctx.db.get("invoices", invoiceId)))?.balanceAmount).toBe(80_000);
  });
});

describe("One expense, two people", () => {
  const amounts = { cardAmount: 500, cashAmount: 200, currency: "INR" as const, epayAmount: 0 };

  test("Different fields: both are kept and the total is right", async () => {
    const { asha, bina, t } = await office();
    const expenseId = await addExpense(t);
    await bina.mutation(api.crm.finance.updateExpense, {
      ...amounts,
      cardAmount: 900,
      expenseId,
      seen: amounts,
    });
    await asha.mutation(api.crm.finance.updateExpense, {
      expenseId,
      particulars: "Two rooms",
      seen: { particulars: "" },
    });
    expect(await t.run((ctx) => ctx.db.get("expenseEntries", expenseId))).toMatchObject({
      amount: 1100,
      cardAmount: 900,
      cashAmount: 200,
      particulars: "Two rooms",
    });
  });

  test("A currency is not put on an amount this person never saw", async () => {
    const { asha, bina, t } = await office();
    const expenseId = await addExpense(t);
    await bina.mutation(api.crm.finance.updateExpense, {
      ...amounts,
      cardAmount: 900,
      expenseId,
      seen: amounts,
    });
    const told = await refusal(
      asha.mutation(api.crm.finance.updateExpense, {
        ...amounts,
        currency: "USD",
        expenseId,
        seen: amounts,
      })
    );
    expect(told.message).toContain("“Card Amount” is now INR 900.");
    expect(await t.run((ctx) => ctx.db.get("expenseEntries", expenseId))).toMatchObject({
      amount: 1100,
      currency: "INR",
    });
  });
});

describe("Other records", () => {
  test("A Query without a source can be saved, and gets one only from someone who chose it", async () => {
    const { asha, bina, t } = await office();
    const queryId = await addQuery(t);
    await asha.mutation(api.crm.queries.update, {
      queryId,
      seen: { travelEndDate: "", travelStartDate: "2027-02-01" },
      travelEndDate: "",
      travelStartDate: "2027-02-05",
    });
    const saved = await t.run((ctx) => ctx.db.get("queries", queryId));
    expect(saved?.travelStartDate).toBe("2027-02-05");
    expect(saved?.source).toBeUndefined();
    await bina.mutation(api.crm.queries.update, {
      queryId,
      seen: { source: "" },
      source: "Email",
    });
    const told = await refusal(
      asha.mutation(api.crm.queries.update, { queryId, seen: { source: "" }, source: "Client" })
    );
    expect(told.message).toContain("“Source” is now Email.");
  });

  test("New costs do not take back the status a colleague set", async () => {
    const { asha, bina, t } = await office();
    const queryId = await addQuery(t);
    await bina.mutation(api.crm.queries.updateContractingProgress, {
      contractingStatus: "Proposal in progress",
      queryId,
      seen: { contractingStatus: "Query Received" },
    });
    await asha.mutation(api.crm.queries.updateContractingProgress, {
      contractingLandCost: 4000,
      queryId,
      seen: { contractingLandCost: null },
    });
    expect(await t.run((ctx) => ctx.db.get("queries", queryId))).toMatchObject({
      contractingLandCost: 4000,
      contractingStatus: "Proposal in progress",
    });
  });

  test("A decision made on an older trip is refused", async () => {
    const { asha, bina, t } = await office();
    const queryId = await addQuery(t);
    await bina.mutation(api.crm.queries.update, {
      destination: "Goa",
      queryId,
      seen: { destination: "Bali" },
    });
    const told = await refusal(
      asha.mutation(api.crm.queries.applySalesDecision, {
        queryId,
        salesStatus: "Date/Destination Change Required",
        seen: {
          destination: "Bali",
          salesStatus: "Proposal in discussion",
          travelEndDate: "",
          travelStartDate: "2027-02-01",
        },
        travelEndDate: "",
        travelStartDate: "2027-02-10",
      })
    );
    expect(told.message).toContain("“Destination” is now Goa.");
    expect((await t.run((ctx) => ctx.db.get("queries", queryId)))?.salesStatus).toBe(
      "Proposal in discussion"
    );
  });

  test("Staff: a new phone number keeps the role a colleague gave", async () => {
    const { asha, binaId, t } = await office();
    // The whole record as the form was opened, before the role changed.
    const form = {
      active: true,
      email: "bina@example.invalid",
      mobile: "900",
      name: "bina",
      roles: ["Admin"],
      staffId: String(binaId),
    };
    await t.run((ctx) => ctx.db.patch("staffUsers", binaId, { roles: ["Finance"] }));
    await asha.mutation(api.crm.staff.upsertStaff, { ...form, seen: { mobile: "" } });
    expect(await t.run((ctx) => ctx.db.get("staffUsers", binaId))).toMatchObject({
      mobile: "900",
      roles: ["Finance"],
    });
    const told = await refusal(
      asha.mutation(api.crm.staff.upsertStaff, {
        ...form,
        roles: ["HR"],
        seen: { roles: ["Admin"] },
      })
    );
    expect(told.message).toContain("“Roles” is now Finance.");
  });

  test("A travel plan keeps the destination a colleague corrected", async () => {
    const { asha, t } = await office();
    const travelId = await t.run(async (ctx) => {
      const staff = await ctx.db.query("staffUsers").first();
      if (!staff) {
        throw new Error("No staff");
      }
      return await ctx.db.insert("staffTravelPlans", {
        createdAt: NOW,
        createdBy: "someone",
        destination: "Goa",
        endDate: "2027-01-09",
        staffId: staff._id,
        startDate: "2027-01-03",
        status: "planned",
        updatedAt: NOW,
        updatedBy: "someone",
      });
    });
    await asha.mutation(api.crm.staffTravel.update, {
      destination: "Gao",
      endDate: "2027-01-10",
      seen: { endDate: "2027-01-09", startDate: "2027-01-03" },
      startDate: "2027-01-03",
      travelId,
    });
    expect(await t.run((ctx) => ctx.db.get("staffTravelPlans", travelId))).toMatchObject({
      destination: "Goa",
      endDate: "2027-01-10",
    });
  });
});
