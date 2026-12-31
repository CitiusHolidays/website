/// <reference types="vite/client" />
import aggregateTest from "@convex-dev/aggregate/test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { actor, harness, NOW, seed as seedTrip } from "./crm/appTrip.fixture";

// A trip that staff took away, in the passport and on the profile page. Synthetic data only.

const ISSUER = "https://day-plans.test";
type Harness = ReturnType<typeof harness>;
const CONTROL = "crm.customer_trip_access" as const;

const TAKEN = "Left the company";
const GIVEN = "Back on the trip";

/** The company with the switch for taking trips away on. */
async function seed(t: Harness) {
  const seeded = await seedTrip(t);
  await t.run(async (ctx) => {
    const by = { updatedAt: NOW, updatedBy: "synthetic", updatedByName: "Synthetic Admin" };
    await ctx.db.insert("operationalControlPlaneState", {
      activatedAt: NOW,
      activatedBy: by.updatedBy,
      activatedByName: by.updatedByName,
      key: "global",
      reason: "Synthetic activation.",
      revision: 1,
    });
    await ctx.db.insert("operationalControlStates", {
      ...by,
      key: CONTROL,
      reason: "Synthetic decision.",
      revision: 1,
      state: "enabled",
    });
  });
  return seeded;
}

const ops = (t: Harness) => actor(t, "ops-head");

const people = (t: Harness, jobCardId: Id<"jobCards">) =>
  ops(t).query(api.customerTripAccess.listForJobCard, { jobCardId });

const takeAway = (t: Harness, tripId: Id<"customerJourneyEntitlements">, wrongPerson = false) =>
  ops(t).mutation(api.customerTripAccess.takeAway, { reason: TAKEN, tripId, wrongPerson });

const giveBack = (t: Harness, holdId: Id<"customerTripAccessHolds">) =>
  ops(t).mutation(api.customerTripAccess.giveBack, { holdId, reason: GIVEN });

/** The same trip a second time, as an older or a double grant leaves it. */
async function anotherGrant(
  t: Harness,
  tripId: Id<"customerJourneyEntitlements">,
  change: Partial<Doc<"customerJourneyEntitlements">> = {}
) {
  return await t.run(async (ctx) => {
    const row = await ctx.db.get("customerJourneyEntitlements", tripId);
    if (!row) {
      throw new Error("No such grant");
    }
    const { _creationTime, _id, revokedAt: _ended, ...rest } = row;
    return await ctx.db.insert("customerJourneyEntitlements", { ...rest, ...change });
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

const DAY = 24 * 60 * 60 * 1000;
const DAY_AFTER = Date.parse("2026-12-12T19:15:00Z");

async function stamped() {
  const t = harness();
  aggregateTest.register(t, "sacredBharatLeaderboardRanks");
  const trip = await seed(t);
  await t.run((ctx) =>
    ctx.db.insert("userProfiles", {
      authUserId: `${ISSUER}|asha`,
      createdAt: NOW,
      email: "asha@day-plans.test",
      name: "asha",
      updatedAt: NOW,
    })
  );
  const settle = () => t.finishAllScheduledFunctions(vi.runAllTimers);
  await ops(t).mutation(api.crm.tripSacredPlaces.setForTrip, {
    jobCardId: trip.jobCardId,
    seen: [],
    siteIds: ["kedarnath"],
  });
  await settle();
  const nightly = async (at: number) => {
    vi.setSystemTime(at);
    await t.mutation(internal.sacredBharatTripStamps.stampFinishedTrips, {});
    await settle();
  };
  const passport = async () =>
    ((await actor(t, "asha").query(api.sacredBharat.getMyProgress, {}))?.visits ?? []).length;
  await nightly(DAY_AFTER);
  expect(await passport()).toBe(1);
  return { nightly, passport, settle, t, trip };
}

describe("trip access and the places in the Sacred Bharat passport", () => {
  test("deleting the traveller takes the trip's places off the passport at once", async () => {
    const { settle, t, trip } = await stamped();
    await ops(t).mutation(api.crm.travellers.remove, { travellerId: trip.travellerOf.asha });
    await settle();
    expect(
      await t.run(async (ctx) =>
        (await ctx.db.query("sacredBharatVisits").collect()).filter((r) =>
          r.authUserId.endsWith("asha")
        )
      )
    ).toEqual([]);
  });

  test("taking the trip away takes its link off the passport row at once", async () => {
    const { settle, t, trip } = await stamped();
    await takeAway(t, trip.tripOf.asha);
    await settle();
    const rows = await t.run((ctx) => ctx.db.query("sacredBharatVisits").collect());
    expect(rows.filter((r) => r.authUserId.endsWith("asha"))).toEqual([]);
  });

  test("a grant that turns up later earns no stamp while the trip is away", async () => {
    const { nightly, passport, settle, t, trip } = await stamped();
    vi.setSystemTime(DAY_AFTER + DAY);
    await takeAway(t, trip.tripOf.asha);
    await anotherGrant(t, trip.tripOf.asha);
    await settle();
    await nightly(DAY_AFTER + 2 * DAY);
    expect(await passport()).toBe(0);
  });

  test("given back more than a week after the trip, the stamp is back", async () => {
    const { nightly, passport, settle, t, trip } = await stamped();
    vi.setSystemTime(DAY_AFTER + DAY);
    await takeAway(t, trip.tripOf.asha);
    await settle();
    await nightly(DAY_AFTER + 2 * DAY);
    expect(await passport()).toBe(0);
    vi.setSystemTime(DAY_AFTER + 10 * DAY);
    await giveBack(t, (await people(t, trip.jobCardId)).taken[0].holdId);
    await settle();
    await nightly(DAY_AFTER + 11 * DAY);
    await nightly(DAY_AFTER + 12 * DAY);
    expect(await passport()).toBe(1);
  });
});

describe("a trip taken away and the phone agreements", () => {
  test("a grant that turns up later names no trip on the profile page", async () => {
    const t = harness();
    const { travellerOf, tripOf } = await seed(t);
    const phone = "+919999900001";
    await t.run(async (ctx) => {
      await ctx.db.patch("travellers", travellerOf.asha, { contactNo: phone });
      await ctx.db.insert("operationalControlStates", {
        key: "messages.customer_phone",
        reason: "Synthetic",
        revision: 1,
        state: "enabled",
        updatedAt: NOW,
        updatedBy: "synthetic",
        updatedByName: "Synthetic",
      });
    });
    await takeAway(t, tripOf.asha);
    expect(await actor(t, "asha").query(api.customerPhoneAgreements.getMine, { phone })).toBeNull();
    await anotherGrant(t, tripOf.asha);
    expect(
      await actor(t, "asha").query(api.customerApp.listMyTrips, { referenceNow: NOW })
    ).toEqual([]);
    expect(await actor(t, "asha").query(api.customerPhoneAgreements.getMine, { phone })).toBeNull();
  });
});
