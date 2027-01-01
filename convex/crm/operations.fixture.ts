import { convexTest } from "convex-test";
import { vi } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";
import { AUTOMATIC_ROOMS_CONTROL } from "./roomFillStart";

// Synthetic people only.
export const NOW = Date.parse("2026-12-31T06:00:00Z");
export const TODAY = "2026-12-31";
const ISSUER = "https://operations.test";

export function testDb(transactionLimits: Record<string, number> | true = true) {
  return convexTest({ modules, schema, transactionLimits });
}
export type TestDb = ReturnType<typeof testDb>;

/** A signed-in member of staff with these roles. */
export async function staff(t: TestDb, name: string, roles: Doc<"staffUsers">["roles"]) {
  const email = `${name.toLowerCase().replaceAll(" ", "-")}@operations.test`;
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
  return { as: t.withIdentity({ email, issuer: ISSUER, subject: name, tokenIdentifier }), id };
}
export type Staff = Awaited<ReturnType<typeof staff>>;

const stamps = { createdAt: NOW, createdBy: "accounts", updatedAt: NOW };

export const trip = (t: TestDb, jobCode: string, fields: Partial<Doc<"jobCards">> = {}) =>
  t.run((ctx) =>
    ctx.db.insert("jobCards", {
      ...stamps,
      clientName: `Client ${jobCode}`,
      confirmedPax: 1,
      jobCode,
      legacyTourManagerNames: [],
      queryType: "MICE",
      status: "Open",
      travelBatchCount: 0,
      travelEndDate: "2027-01-12",
      travelStartDate: "2027-01-05",
      ...fields,
    })
  );

export async function batch(
  t: TestDb,
  jobCardId: Id<"jobCards">,
  batchCode: string,
  fields: Partial<Doc<"travelBatches">> = {}
) {
  return await t.run(async (ctx) => {
    await ctx.db.patch("jobCards", jobCardId, { travelBatchCount: 9 });
    return await ctx.db.insert("travelBatches", {
      ...stamps,
      batchCode,
      batchReference: `JC / ${batchCode}`,
      confirmedPax: 1,
      jobCardId,
      status: "Open",
      ...fields,
    });
  });
}

type NewTraveller = Partial<Parameters<typeof createArgs>[2]>;
const createArgs = (
  jobCardId: Id<"jobCards">,
  fullName: string,
  fields: {
    gender?: string;
    guardianTravellerIds?: string[];
    guestCompanions?: string;
    hotelAllocation?: string;
    isMinor?: boolean | null;
    roomType?: Doc<"travellers">["roomType"];
    travelBatchId?: string;
    visaRequired?: boolean;
  }
) => ({
  foodPreference: "Veg" as const,
  fullName,
  gender: "Male",
  guestType: "Client" as const,
  isMinor: false,
  jobCardId,
  paymentType: "Company Paid" as const,
  roomType: "Twin" as const,
  visaRequired: false,
  ...fields,
});

/** Adds a traveller through the CRM's own form function. */
export async function addPerson(
  { as }: Staff,
  jobCardId: Id<"jobCards">,
  fullName: string,
  fields: NewTraveller = {}
) {
  const { id } = await as.mutation(
    api.crm.travellers.create,
    createArgs(jobCardId, fullName, fields)
  );
  return id;
}

/** What a passport upload or a check leaves on the traveller, written the way those writers do. */
export const setPassport = (
  t: TestDb,
  travellerId: Id<"travellers">,
  passportCheckStatus: Doc<"travellers">["passportCheckStatus"]
) =>
  t.run(async (ctx) => {
    const { patchWithE2eOwnership } = await import("./lib/e2eOwnership");
    await patchWithE2eOwnership(ctx, "travellers", travellerId, { passportCheckStatus });
  });

/** Runs what was scheduled, also what a run schedules, and moves the clock past its delay. */
export async function settle(t: TestDb) {
  await t.finishAllScheduledFunctions(vi.runAllTimers);
}

/** The Live Feature Control as an Admin leaves it, with the control plane in use. */
export const switchAutomaticRooms = (t: TestDb, state: "disabled" | "enabled", at = NOW) =>
  t.run(async (ctx) => {
    const plane = await ctx.db.query("operationalControlPlaneState").first();
    if (!plane) {
      await ctx.db.insert("operationalControlPlaneState", {
        activatedAt: NOW,
        activatedBy: "test",
        activatedByName: "Test",
        key: "global",
        reason: "Test",
        revision: 1,
      });
    }
    const current = await ctx.db
      .query("operationalControlStates")
      .withIndex("by_key", (q) => q.eq("key", AUTOMATIC_ROOMS_CONTROL))
      .unique();
    const row = {
      key: AUTOMATIC_ROOMS_CONTROL,
      reason: "Test",
      revision: 1,
      state,
      updatedAt: at,
      updatedBy: "test",
      updatedByName: "Test",
    };
    await (current
      ? ctx.db.patch("operationalControlStates", current._id, row)
      : ctx.db.insert("operationalControlStates", row));
  });

/** The ids a screen shows in a room now, as `moveToRoom` and `confirmRoom` want to be told them. */
export async function peopleIn({ as }: Pick<Staff, "as">, jobCardId: Id<"jobCards">, room: string) {
  const found = await as.query(api.crm.rooms.getTripRooms, { jobCardId });
  return (found?.groups ?? [])
    .flatMap(({ rooms }) => rooms)
    .filter((one) => one.room === room)
    .flatMap(({ people }) => people.map(({ id }) => id));
}

/** Whom the rooms screen shows with a guessed kind, as `confirmRoomTypes` wants to be told. */
export async function guessedKinds({ as }: Pick<Staff, "as">, jobCardId: Id<"jobCards">) {
  const found = await as.query(api.crm.rooms.getTripRooms, { jobCardId });
  return (found?.groups ?? [])
    .flatMap(({ rooms, waiting }) => [...waiting, ...rooms.flatMap(({ people }) => people)])
    .filter(({ roomTypeConfirmed }) => !roomTypeConfirmed)
    .map(({ id, roomType }) => ({ id, roomType }));
}
