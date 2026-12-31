import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import schema from "../schema";
import { modules } from "../test.setup";

// Synthetic data only.
const NOW = Date.parse("2026-12-01T06:00:00Z");
const TODAY = "2026-12-01";
const ISSUER = "https://operations-list-rows.test";
const paginationOpts = { cursor: null, numItems: 10 };
const STAFF_KEYS = ["admin", "external", "head", "hr", "operations", "sales"] as const;
type StaffKey = (typeof STAFF_KEYS)[number];
const ROLES = {
  admin: "Admin",
  // An external tour manager's login, on both trips.
  external: "Tour Manager",
  head: "Operations Head",
  hr: "HR",
  // Runs the first trip only.
  operations: "Operations",
  sales: "Sales",
} as const satisfies Record<StaffKey, string>;

async function addStaff(ctx: MutationCtx, key: StaffKey) {
  const email = `${key}@operations-list-rows.test`;
  const externalTourManagerProfileId =
    key === "external"
      ? await ctx.db.insert("externalTourManagerProfiles", {
          active: true,
          createdAt: NOW,
          createdBy: "head",
          destinations: [],
          email,
          emailNormalized: email,
          experienceSummary: "",
          experienceYears: null,
          name: "Synthetic external",
          phone: "",
          phoneNormalized: "",
          reportedPastTours: null,
          reportedPastToursNote: "",
          reportedPastToursSource: "staff_recorded",
          updatedAt: NOW,
          updatedBy: "head",
        })
      : undefined;
  await ctx.db.insert("authIdentityLinks", {
    canonicalAuthUserId: `${ISSUER}|${key}`,
    createdAt: NOW,
    legacyAuthUserId: key,
    status: "linked",
    updatedAt: NOW,
  });
  return await ctx.db.insert("staffUsers", {
    active: true,
    authUserId: key,
    createdAt: NOW,
    email,
    emailNormalized: email,
    externalTourManagerProfileId,
    name: `Synthetic ${key}`,
    roles: [ROLES[key]],
    updatedAt: NOW,
  });
}

async function addTrip(
  ctx: MutationCtx,
  jobCode: string,
  external: Id<"staffUsers">,
  operationsOwnerId?: string
) {
  const jobCardId = await ctx.db.insert("jobCards", {
    clientName: `Synthetic ${jobCode}`,
    confirmedPax: 2,
    createdAt: NOW,
    createdBy: "accounts",
    jobCode,
    operationsOwnerId,
    queryType: "MICE",
    status: "Open",
    updatedAt: NOW,
  });
  const travellerId = await ctx.db.insert("travellers", {
    callingStatus: "Pending",
    createdAt: NOW,
    createdBy: "head",
    foodPreference: "Veg",
    fullName: `Synthetic traveller ${jobCode}`,
    guestType: "Employee",
    jobCardId,
    paymentType: "Company Paid",
    roomType: "Twin",
    ticketStatus: "Pending Issue",
    travelHub: "Mumbai",
    updatedAt: NOW,
    visaRequired: true,
    visaStatus: "Not Started",
  });
  const [hotel, manager, visa] = await Promise.all([
    ctx.db.insert("hotels", {
      city: "Denpasar",
      createdAt: NOW,
      createdBy: "head",
      jobCardId,
      name: `Hotel ${jobCode}`,
      updatedAt: NOW,
    }),
    ctx.db.insert("tourManagerAssignments", {
      callingStatus: "Pending",
      createdAt: NOW,
      createdBy: "head",
      jobCardId,
      name: `Manager ${jobCode}`,
      staffId: external,
      status: "Assigned",
      updatedAt: NOW,
    }),
    ctx.db.insert("visaRecords", {
      createdAt: NOW,
      jobCardId,
      notes: "Bank letter to come",
      status: "Not Started",
      travellerId,
      updatedAt: NOW,
      updatedBy: "head",
    }),
  ]);
  return { hotel, jobCardId, manager, travellerId, visa };
}

async function setup() {
  const t = convexTest({ modules, schema, transactionLimits: true });
  const ids = await t.run(async (ctx) => {
    const [, external, , hr, operations, sales] = await Promise.all(
      STAFF_KEYS.map((key) => addStaff(ctx, key))
    );
    const [own, other, pool] = await Promise.all([
      addTrip(ctx, "JC-OWN", external, operations),
      addTrip(ctx, "JC-OTHER", external),
      ctx.db.insert("tourManagerAssignments", {
        callingStatus: "Pending",
        createdAt: NOW,
        createdBy: "head",
        name: "Free manager",
        status: "Available",
        updatedAt: NOW,
      }),
    ]);
    const travel = (
      staffId: Id<"staffUsers">,
      endDate: string,
      status: "cancelled" | "planned" = "planned"
    ) =>
      ctx.db.insert("staffTravelPlans", {
        createdAt: NOW,
        createdBy: "hr",
        destination: "Jaipur",
        endDate,
        jobCardId: other.jobCardId,
        staffId,
        startDate: "2026-11-20",
        status,
        updatedAt: NOW,
        updatedBy: "hr",
      });
    const [cancelled, coming, past] = await Promise.all([
      travel(sales, "2026-12-08", "cancelled"),
      travel(sales, "2026-12-08"),
      travel(sales, "2026-11-25"),
    ]);
    return { hr, operations, other, own, pool, travel: { cancelled, coming, past } };
  });
  const actor = (key: StaffKey) =>
    t.withIdentity({
      email: `${key}@operations-list-rows.test`,
      issuer: ISSUER,
      subject: key,
      tokenIdentifier: `${ISSUER}|${key}`,
    });
  return { actor, ids, t };
}

const { ops, staffTravel, visa } = api.crm;
type Actor = ReturnType<Awaited<ReturnType<typeof setup>>["actor"]>;
type Trip = Awaited<ReturnType<typeof addTrip>>;

const rowsOf = (person: Actor, trip: Pick<Trip, "hotel" | "manager" | "visa">) =>
  Promise.all([
    person.query(ops.getHotelListRow, { hotelId: trip.hotel }),
    person.query(ops.getTourManagerListRow, { tourManagerId: trip.manager }),
    person.query(visa.getListRow, { visaRecordId: trip.visa }),
  ]);
const tripRow = (person: Actor, travelId: string) =>
  person.query(staffTravel.getListRow, { referenceDate: TODAY, travelId });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("a hotel, visa record or tour manager read by itself", () => {
  test("is the row its list gives", async () => {
    const { actor, ids } = await setup();
    const head = actor("head");
    const [hotels, managers, visas, [hotel, manager, visaRow], free] = await Promise.all([
      head.query(ops.listHotels, { paginationOpts }),
      head.query(ops.listTourManagers, { paginationOpts }),
      head.query(visa.list, { paginationOpts }),
      rowsOf(head, ids.other),
      head.query(ops.getTourManagerListRow, { tourManagerId: ids.pool }),
    ]);
    expect([hotel?.jobCode, manager?.jobCode, visaRow?.jobCode]).toEqual(
      Array.from({ length: 3 }, () => "JC-OTHER")
    );
    expect(hotel).toEqual(hotels.page.find((row) => row.id === ids.other.hotel));
    expect(manager).toEqual(managers.page.find((row) => row.id === ids.other.manager));
    expect(visaRow).toEqual(visas.page.find((row) => row.id === ids.other.visa));
    expect(free).toMatchObject({ jobCardId: null, name: "Free manager" });
    expect(free).toEqual(managers.page.find((row) => row.id === ids.pool));
  });

  test("gives the owner of one trip nothing of another trip", async () => {
    const { actor, ids } = await setup();
    const operations = actor("operations");
    const [own, other] = await Promise.all([
      rowsOf(operations, ids.own),
      rowsOf(operations, ids.other),
    ]);
    expect(own.map((row) => row?.id)).toEqual([ids.own.hotel, ids.own.manager, ids.own.visa]);
    expect(other).toEqual([null, null, null]);
  });

  test("is nothing when it is gone or the address names something else", async () => {
    const { actor, ids, t } = await setup();
    await t.run(async (ctx) => {
      await ctx.db.delete("hotels", ids.own.hotel);
      await ctx.db.delete("tourManagerAssignments", ids.own.manager);
      await ctx.db.delete("visaRecords", ids.own.visa);
    });
    const head = actor("head");
    const { hotel, manager, visa: visaId } = ids.other;
    const [gone, swapped] = await Promise.all([
      rowsOf(head, ids.own),
      // SAFETY: a hand-written address can hold any id; the reads take plain text for that reason.
      rowsOf(head, { hotel: manager, manager: visaId, visa: hotel } as never),
    ]);
    expect([...gone, ...swapped]).toEqual(Array.from({ length: 6 }, () => null));
  });

  test("a visa record is also found by its person, for the same people", async () => {
    const { actor, ids, t } = await setup();
    const of = (key: StaffKey, { travellerId }: { travellerId: string }) =>
      actor(key).query(visa.getForTraveller, { travellerId });
    expect(await of("head", ids.own)).toEqual(
      await actor("head").query(visa.getListRow, { visaRecordId: ids.own.visa })
    );
    expect(await of("operations", ids.own)).toMatchObject({ notes: "Bank letter to come" });
    // Another trip than their own, an address that names something else, and somebody without a record.
    expect(await of("operations", ids.other)).toBeNull();
    expect(await of("head", { travellerId: ids.own.hotel })).toBeNull();
    await t.run((ctx) => ctx.db.delete("visaRecords", ids.own.visa));
    expect(await of("head", ids.own)).toBeNull();
    await expect(of("sales", ids.other)).rejects.toThrow("FORBIDDEN");
  });

  test("is refused to staff who may not open the list", async () => {
    const { actor, ids } = await setup();
    const sales = actor("sales");
    await Promise.all(
      [
        sales.query(ops.getHotelListRow, { hotelId: ids.own.hotel }),
        sales.query(ops.getTourManagerListRow, { tourManagerId: ids.own.manager }),
        sales.query(visa.getListRow, { visaRecordId: ids.own.visa }),
      ].map((read) => expect(read).rejects.toThrow("FORBIDDEN"))
    );
  });

  test("refuses an external tour manager's login wherever the list does", async () => {
    const { actor, ids } = await setup();
    const external = actor("external");
    await Promise.all(
      [
        external.query(ops.listHotels, { paginationOpts }),
        external.query(ops.getHotelListRow, { hotelId: ids.own.hotel }),
        external.query(ops.listTourManagers, { paginationOpts }),
        external.query(ops.getTourManagerListRow, { tourManagerId: ids.own.manager }),
        external.query(staffTravel.list, { paginationOpts, referenceDate: TODAY }),
        tripRow(external, ids.travel.coming),
      ].map((read) => expect(read).rejects.toThrow("FORBIDDEN"))
    );
  });
});

describe("a trip read by itself", () => {
  test("is the row that Team travel or My trips gives", async () => {
    const { actor, ids } = await setup();
    const [hr, sales] = [actor("hr"), actor("sales")];
    const page = { paginationOpts, referenceDate: TODAY };
    const [team, mine, forHr, own] = await Promise.all([
      hr.query(staffTravel.list, page),
      sales.query(staffTravel.listMine, page),
      tripRow(hr, ids.travel.coming),
      Promise.all(
        [ids.travel.cancelled, ids.travel.coming, ids.travel.past].map((id) => tripRow(sales, id))
      ),
    ]);
    expect(team.page).toHaveLength(1);
    expect(forHr).toEqual(team.page[0]);
    expect(mine.page).toHaveLength(3);
    for (const row of own) {
      expect(row).toEqual(mine.page.find(({ id }) => id === row?.id));
    }
  });

  test("gives nothing of another person's past or cancelled trip, also to HR", async () => {
    const { actor, ids } = await setup();
    const hr = actor("hr");
    expect(
      await Promise.all([
        tripRow(hr, ids.travel.past),
        tripRow(hr, ids.travel.cancelled),
        tripRow(hr, ids.hr),
      ])
    ).toEqual([null, null, null]);
  });

  test("names no Job Card to someone who may not see it", async () => {
    const { actor, ids } = await setup();
    const [head, sales] = await Promise.all([
      tripRow(actor("head"), ids.travel.coming),
      tripRow(actor("sales"), ids.travel.coming),
    ]);
    expect([head?.jobCode, sales?.jobCode]).toEqual(["JC-OTHER", ""]);
  });

  test("says a Job Card is hidden, and nothing else about it", async () => {
    const { actor, ids, t } = await setup();
    const { coming, past } = ids.travel;
    await t.run((ctx) => ctx.db.patch("staffTravelPlans", past, { jobCardId: undefined }));
    const [admin, sales] = [actor("admin"), actor("sales")];
    const [hidden, none, forAdmin, mine] = await Promise.all([
      tripRow(sales, coming),
      tripRow(sales, past),
      tripRow(admin, coming),
      sales.query(staffTravel.listMine, { paginationOpts, referenceDate: TODAY }),
    ]);
    expect(hidden).toMatchObject({ jobCardHidden: true, jobCardId: null, jobCode: "" });
    expect(mine.page.find(({ id }) => id === coming)).toEqual(hidden ?? undefined);
    expect(JSON.stringify(hidden)).not.toContain(ids.other.jobCardId);
    expect(JSON.stringify(hidden)).not.toContain("JC-OTHER");
    expect(none).toMatchObject({ jobCardId: null, jobCode: "" });
    expect(none).not.toHaveProperty("jobCardHidden");
    expect(forAdmin).toMatchObject({ jobCardId: ids.other.jobCardId, jobCode: "JC-OTHER" });
    expect(forAdmin).not.toHaveProperty("jobCardHidden");
    // A Job Card that is gone is not hidden.
    await t.run((ctx) => ctx.db.delete("jobCards", ids.other.jobCardId));
    expect(await tripRow(sales, coming)).not.toHaveProperty("jobCardHidden");
  });

  test("saving keeps a hidden Job Card and changes only one its owner may open", async () => {
    const { actor, ids, t } = await setup();
    const { coming } = ids.travel;
    const fields = {
      destination: "Udaipur",
      endDate: "2026-12-08",
      startDate: "2026-11-20",
      travelId: coming,
    };
    const save = async (person: Actor, jobCardId?: string) => {
      const answer = await person.mutation(staffTravel.update, { ...fields, jobCardId });
      expect(answer).toEqual({ id: coming });
      return await t.run(
        async (ctx) => (await ctx.db.get("staffTravelPlans", coming))?.jobCardId ?? null
      );
    };
    const link = (jobCardId: Id<"jobCards">) =>
      t.run((ctx) => ctx.db.patch("staffTravelPlans", coming, { jobCardId }));
    const [head, sales] = [actor("head"), actor("sales")];
    // Left out, and "" as a page opened before this rule sends it.
    expect(await save(sales)).toBe(ids.other.jobCardId);
    expect(await save(sales, "")).toBe(ids.other.jobCardId);
    const activities = await t.run((ctx) => ctx.db.query("activityLogs").collect());
    expect(activities).toHaveLength(2);
    expect(JSON.stringify(activities)).not.toContain(ids.other.jobCardId);
    expect(JSON.stringify(activities)).not.toContain("JC-OTHER");
    // Someone who may open it takes it off; a trip without one stays without one.
    expect(await save(head, "")).toBeNull();
    expect(await save(sales, "")).toBeNull();
    // Another Job Card the person may open replaces a hidden one.
    await t.run((ctx) => ctx.db.patch("staffTravelPlans", coming, { staffId: ids.operations }));
    await link(ids.other.jobCardId);
    const operations = actor("operations");
    expect((await tripRow(operations, coming))?.jobCardHidden).toBe(true);
    expect(await save(operations, ids.own.jobCardId)).toBe(ids.own.jobCardId);
    expect(await save(operations, "")).toBeNull();
  });
});
