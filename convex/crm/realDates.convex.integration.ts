import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "../_generated/api";
import schema from "../schema";
import { modules } from "../test.setup";
import { endOfPortalDateOnly, parsePortalDateOnly } from "./lib";

// Synthetic data only.
const ISSUER = "https://real-dates.test";
const NO_SUCH_DAY = "2027-02-31";
const REFUSED = "31/02/2027 is not a real date";

async function setup() {
  const t = convexTest({ modules, schema });
  const authUserId = `${ISSUER}|admin`;
  await t.run((ctx) =>
    ctx.db.insert("staffUsers", {
      active: true,
      authUserId,
      createdAt: 1,
      email: "admin@real-dates.test",
      emailNormalized: "admin@real-dates.test",
      name: "Synthetic admin",
      roles: ["Admin"],
      updatedAt: 1,
    })
  );
  const jobCardId = await t.run((ctx) =>
    ctx.db.insert("jobCards", {
      clientName: "Synthetic group",
      confirmedPax: 4,
      createdAt: 1,
      createdBy: "someone",
      jobCode: "JC-1",
      queryType: "MICE",
      status: "Open",
      travelEndDate: "2027-03-08",
      // Saved before such a day was refused.
      travelStartDate: NO_SUCH_DAY,
      updatedAt: 1,
    })
  );
  const actor = t.withIdentity({ issuer: ISSUER, subject: "admin", tokenIdentifier: authUserId });
  return { actor, jobCardId, t };
}
type Setup = Awaited<ReturnType<typeof setup>>;

const ENTRIES: [string, (s: Setup) => Promise<object>][] = [
  [
    "a new query",
    ({ actor }) =>
      actor.mutation(api.crm.queries.create, {
        clientName: "Synthetic",
        destination: "Baku",
        paxCount: 4,
        queryType: "MICE",
        travelStartDate: NO_SUCH_DAY,
        travelType: "International Travel",
      }),
  ],
  [
    "a Job Card's end date",
    ({ actor, jobCardId }) =>
      actor.mutation(api.crm.jobCards.update, { jobCardId, travelEndDate: NO_SUCH_DAY }),
  ],
  [
    "a new invoice",
    ({ actor, jobCardId }) =>
      actor.mutation(api.crm.finance.createInvoice, {
        dueDate: NO_SUCH_DAY,
        expectedAmount: 5,
        invoiceNumber: "I-1",
        jobCardId,
      }),
  ],
  [
    "a new expense",
    ({ actor }) =>
      actor.mutation(api.crm.finance.createExpense, {
        amount: 5,
        category: "Meals",
        expenseDate: NO_SUCH_DAY,
        paidBy: "Employee",
      }),
  ],
  [
    "a new traveller",
    ({ actor, jobCardId }) =>
      actor.mutation(api.crm.travellers.create, {
        foodPreference: "Veg",
        fullName: "Synthetic Guest",
        guestType: "Client",
        jobCardId,
        paymentType: "Company Paid",
        roomType: "Twin",
        travelDate: NO_SUCH_DAY,
        visaRequired: false,
      }),
  ],
  [
    "a new checklist task",
    ({ actor, jobCardId }) =>
      actor.mutation(api.crm.jobCards.createChecklistTask, {
        category: "Operations",
        dueDate: NO_SUCH_DAY,
        jobCardId,
        title: "Call",
      }),
  ],
  [
    "a new hotel",
    ({ actor, jobCardId }) =>
      actor.mutation(api.crm.ops.createHotel, { checkInDate: NO_SUCH_DAY, jobCardId, name: "Inn" }),
  ],
  [
    "a new Tour Manager",
    ({ actor }) =>
      actor.mutation(api.crm.ops.createTourManager, {
        availabilityDate: NO_SUCH_DAY,
        name: "Synthetic guide",
      }),
  ],
  [
    "a new staff member",
    ({ actor }) =>
      actor.mutation(api.crm.staff.upsertStaff, {
        active: true,
        email: "new@real-dates.test",
        joiningDate: NO_SUCH_DAY,
        name: "Synthetic new",
        roles: ["Sales"],
      }),
  ],
];

test.each(ENTRIES)(
  "%s with a day that does not exist is refused in plain words",
  async (_, enter) => {
    await expect(enter(await setup())).rejects.toThrow(REFUSED);
  }
);

test("a record saved with such a day still opens, and its other fields can be changed", async () => {
  const { actor, jobCardId, t } = await setup();
  const row = await actor.query(api.crm.jobCards.getListRow, { jobCardId });
  expect(row?.travelStartDate).toBe(NO_SUCH_DAY);
  await actor.mutation(api.crm.jobCards.update, {
    destination: "Bali",
    jobCardId,
    travelStartDate: NO_SUCH_DAY,
  });
  await actor.mutation(api.crm.jobCards.update, { jobCardId, travelStartDate: "2027-02-28" });
  const job = await t.run((ctx) => ctx.db.get("jobCards", jobCardId));
  expect([job?.destination, job?.travelStartDate]).toEqual(["Bali", "2027-02-28"]);
});

test("a period with such a day has no start and no end, not those of 3 March", () => {
  expect(parsePortalDateOnly(NO_SUCH_DAY)).toBeNull();
  expect(endOfPortalDateOnly(NO_SUCH_DAY)).toBeNull();
  expect(parsePortalDateOnly("2028-02-29")).toBe(Date.parse("2028-02-29T00:00:00+05:30"));
});
