/// <reference types="vite/client" />
import aggregateTest from "@convex-dev/aggregate/test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { actor, addTraveller, harness, NOW, seed } from "./crm/appTrip.fixture";

/** Stamps in the sacred places passport from the trips staff run. The trip ends on 12 December. */

const ISSUER = "https://day-plans.test";
/** 00:45 in India on the 13th, when the daily run starts. */
const DAY_AFTER = Date.parse("2026-12-12T19:15:00Z");
const PLACES = ["kedarnath", "badrinath"];

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});

async function open() {
  const t = harness();
  aggregateTest.register(t, "sacredBharatLeaderboardRanks");
  const trip = await seed(t);
  await t.run(async (ctx) => {
    for (const key of ["asha", "ravi"]) {
      await ctx.db.insert("userProfiles", {
        authUserId: `${ISSUER}|${key}`,
        createdAt: NOW,
        email: `${key}@day-plans.test`,
        name: key,
        updatedAt: NOW,
      });
    }
  });
  const passportOf = async (key: "asha" | "ravi") =>
    Object.fromEntries(
      ((await actor(t, key).query(api.sacredBharat.getMyProgress, {}))?.visits ?? []).map(
        ({ templeId, visitedOn }) => [templeId, visitedOn]
      )
    );
  const rows = () => t.run((ctx) => ctx.db.query("sacredBharatVisits").collect());
  const settle = () => t.finishAllScheduledFunctions(vi.runAllTimers);
  const choose = async (siteIds: string[], seen: string[] = []) => {
    await actor(t, "ops-head").mutation(api.crm.tripSacredPlaces.setForTrip, {
      jobCardId: trip.jobCardId,
      seen,
      siteIds,
    });
    await settle();
  };
  const nightlyRun = async (at = DAY_AFTER) => {
    vi.setSystemTime(at);
    await t.mutation(internal.sacredBharatTripStamps.stampFinishedTrips, {});
    await settle();
  };
  const change = async (patch: Partial<Doc<"jobCards">>) =>
    await t.run((ctx) => ctx.db.patch("jobCards", trip.jobCardId, patch));
  return { change, choose, nightlyRun, passportOf, rows, settle, t, trip };
}

const STAMPED = { badrinath: "2026-12", kedarnath: "2026-12" };

describe("A trip staff run", () => {
  test("Stamps everybody who joined it, once, on the day after it ends", async () => {
    const { choose, nightlyRun, passportOf, rows } = await open();
    await choose(PLACES);
    await nightlyRun(Date.parse("2026-12-12T18:00:00Z"));
    expect(await rows()).toEqual([]);

    await nightlyRun();
    await nightlyRun();
    expect(await passportOf("asha")).toEqual(STAMPED);
    expect(await passportOf("ravi")).toEqual(STAMPED);
    expect(await rows()).toHaveLength(4);
  });

  test.each([
    { days: 4, stamps: 4 },
    { days: 30, stamps: 0 },
  ])("Gives $stamps stamps when the first run comes $days days late", async ({ days, stamps }) => {
    const { choose, nightlyRun, rows } = await open();
    await choose(PLACES);
    await nightlyRun(DAY_AFTER + days * 24 * 60 * 60 * 1000);
    expect(await rows()).toHaveLength(stamps);
  });

  test("Goes by the dates of a traveller's own group", async () => {
    const { choose, nightlyRun, passportOf, t, trip } = await open();
    await choose(PLACES);
    await t.run((ctx) =>
      ctx.db.patch("travelBatches", trip.batchB, { travelEndDate: "2026-12-20" })
    );
    await nightlyRun();
    expect([await passportOf("asha"), await passportOf("ravi")]).toEqual([STAMPED, {}]);
    await nightlyRun(Date.parse("2026-12-20T19:15:00Z"));
    expect(await passportOf("ravi")).toEqual(STAMPED);
  });

  test("Stamps nobody without an end date, or without places", async () => {
    const { change, choose, nightlyRun, rows } = await open();
    await nightlyRun();
    await change({ travelEndDate: undefined });
    await choose(PLACES);
    await nightlyRun();
    expect(await rows()).toEqual([]);
  });

  test("Stamps nobody who did not join, and nobody whose place on it was cancelled", async () => {
    const { choose, nightlyRun, passportOf, rows, t, trip } = await open();
    await addTraveller(t, trip.jobCardId, { fullName: "A child", isMinor: true });
    await t.run((ctx) => ctx.db.patch("travellers", trip.travellerOf.ravi, { cancellation: true }));
    await choose(PLACES);
    await nightlyRun();
    expect([await passportOf("asha"), await passportOf("ravi")]).toEqual([STAMPED, {}]);
    expect(await rows()).toHaveLength(2);
  });

  test("Puts nobody on the leaderboard, sends nothing, and adds to someone who joined it", async () => {
    const { choose, nightlyRun, t } = await open();
    await actor(t, "ravi").mutation(api.sacredBharat.joinLeaderboard, { name: "Walker" });
    await choose(PLACES);
    await nightlyRun();
    const board = await t.query(api.sacredBharat.getLeaderboard, {});
    expect(board).toMatchObject([{ displayName: "Walker", templeCount: 2 }]);
    const sent = await t.run(async (ctx) =>
      (
        await Promise.all([
          ctx.db.query("notifications").collect(),
          ctx.db.query("notificationEmailOutbox").collect(),
        ])
      ).flat()
    );
    expect(sent).toEqual([]);
  });
});

describe("The places of a trip", () => {
  test("Are set by whoever may choose its destination page, and nobody else", async () => {
    const { t, trip } = await open();
    const set = (key: Parameters<typeof actor>[1]) =>
      actor(t, key).mutation(api.crm.tripSacredPlaces.setForTrip, {
        jobCardId: trip.jobCardId,
        seen: [],
        siteIds: PLACES,
      });
    const setPage = (key: Parameters<typeof actor>[1]) =>
      actor(t, key).mutation(api.crm.destinationGuides.setForTrip, {
        guideId: null,
        jobCardId: trip.jobCardId,
        note: "",
      });
    for (const key of ["ops-other", "sales", "tm", "asha"] as const) {
      const [places, page] = await Promise.allSettled([set(key), setPage(key)]);
      expect([key, places.status]).toEqual([key, page.status]);
      expect(places.status).toBe("rejected");
    }
    await set("ops-head");
    expect(
      await actor(t, "ops-head").query(api.crm.tripSacredPlaces.forTrip, {
        jobCardId: trip.jobCardId,
      })
    ).toEqual({ hasEndDate: true, siteIds: PLACES });
  });

  test("Refuse an unknown place and a list somebody else has changed", async () => {
    const { choose } = await open();
    await expect(choose(["atlantis"])).rejects.toThrow("not in the passport");
    await choose(PLACES);
    await expect(choose(["konark"])).rejects.toThrow("Someone else changed");
  });

  test("Changed after the trip, change the stamps, and a pilgrim's own words stay", async () => {
    const { choose, nightlyRun, passportOf, t } = await open();
    await choose(PLACES);
    await nightlyRun();
    await actor(t, "asha").mutation(api.sacredBharat.markTempleVisited, {
      templeId: "badrinath",
      visitedOn: "2026-12-11",
    });
    await choose(["konark"], PLACES);
    expect(await passportOf("asha")).toEqual({ konark: "2026-12" });
    await choose(PLACES, ["konark"]);
    expect(await passportOf("asha")).toEqual({ ...STAMPED, badrinath: "2026-12-11" });
  });
});

describe("A trip that no longer stands", () => {
  const links = (rows: Doc<"sacredBharatVisits">[]) =>
    rows.filter(({ tripAccessId }) => tripAccessId !== undefined);

  async function stamped() {
    const trip = await open();
    await trip.choose(PLACES);
    await trip.nightlyRun();
    // One stamp with a note of her own, and one place that was hers before the trip.
    await actor(trip.t, "asha").mutation(api.sacredBharat.markTempleVisited, {
      note: "Snow",
      templeId: "kedarnath",
    });
    return trip;
  }

  test("Takes its stamps and its links when staff end somebody's access", async () => {
    const { passportOf, rows, settle, t, trip } = await stamped();
    await actor(t, "ops-head").mutation(api.customerTripInvites.revokeTravellerAccess, {
      travellerId: trip.travellerOf.asha,
    });
    expect(await passportOf("asha")).toEqual({});
    await settle();
    expect(links(await rows()).map(({ authUserId }) => authUserId)).toEqual([
      `${ISSUER}|ravi`,
      `${ISSUER}|ravi`,
    ]);
    // Her note is kept unseen, without the trip's date, and comes back if she marks the place.
    const own = await actor(t, "asha").mutation(api.sacredBharat.markTempleVisited, {
      templeId: "kedarnath",
    });
    expect(own.visits).toMatchObject([{ note: "Snow", source: "self", visitedOn: null }]);
  });

  test("Takes them when the traveller is deleted", async () => {
    const { passportOf, rows, settle, t, trip } = await stamped();
    await actor(t, "ops-head").mutation(api.crm.travellers.remove, {
      travellerId: trip.travellerOf.asha,
    });
    expect(await passportOf("asha")).toEqual({});
    await settle();
    expect(links(await rows())).toHaveLength(2);
  });

  test("Takes them when the whole trip is deleted", async () => {
    const { passportOf, rows, settle, t, trip } = await stamped();
    await t.run((ctx) => ctx.db.delete("jobCards", trip.jobCardId));
    expect(await passportOf("ravi")).toEqual({});
    await t.mutation(internal.sacredBharatTripStamps.syncJobCardStamps, {
      jobCardId: trip.jobCardId,
    });
    await settle();
    expect(links(await rows())).toEqual([]);
  });
});
