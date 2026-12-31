/// <reference types="vite/client" />
import aggregateTest from "@convex-dev/aggregate/test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { pickVisitDate } from "../src/lib/sacredBharat/passportDraft";
import { forRandomCases } from "../test-helpers/randomCases";
import { api, internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { actor, addTraveller, harness, NOW, seed } from "./crm/appTrip.fixture";
import { scheduleCrmMetricSync } from "./crm/financeMetricSync";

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

test("A year a pilgrim gave as a guest stands over the month a trip gave", async () => {
  const { choose, nightlyRun, passportOf, t } = await open();
  await choose(PLACES);
  await nightlyRun();
  await actor(t, "asha").mutation(api.sacredBharat.mergeGuestProgress, {
    visits: [{ templeId: "kedarnath", visitedOn: "2019" }],
  });
  expect(await passportOf("asha")).toMatchObject({ kedarnath: "2019" });
});

test("Somebody who dropped out at the last minute gets no stamp", async () => {
  const { choose, nightlyRun, passportOf, t, trip } = await open();
  await t.run((ctx) => ctx.db.patch("travellers", trip.travellerOf.ravi, { lastMinuteDrop: true }));
  await choose(PLACES);
  await nightlyRun();
  expect(await passportOf("ravi")).toEqual({});
});

describe("A stamp the pilgrim took off", () => {
  async function undone() {
    const trip = await open();
    await trip.choose(PLACES);
    await trip.nightlyRun();
    await actor(trip.t, "asha").mutation(api.sacredBharat.unmarkTempleVisited, {
      templeId: "kedarnath",
    });
    const left = { badrinath: "2026-12" };
    expect(await trip.passportOf("asha")).toEqual(left);
    /** The rows of the place she took off, with whatever still ties them to a trip. */
    const links = async () =>
      (await trip.rows())
        .filter(
          ({ authUserId, templeId }) => authUserId.endsWith("asha") && templeId === "kedarnath"
        )
        .map(({ tripAccessId }) => tripAccessId);
    return { ...trip, left, links };
  }

  test("Stays off when staff move the end date", async () => {
    const { left, nightlyRun, passportOf, settle, t, trip } = await undone();
    const endOn = async (travelEndDate: string) => {
      await actor(t, "ops-head").mutation(api.crm.jobCards.update, {
        jobCardId: trip.jobCardId,
        travelEndDate,
      });
      await settle();
    };
    await endOn("2026-12-28");
    expect(await passportOf("asha")).toEqual({});
    await endOn("2026-12-11");
    await nightlyRun();
    expect(await passportOf("asha")).toEqual(left);
  });

  test("Stays off when access ends and is given back, without a link in between", async () => {
    const { left, links, passportOf, settle, t, trip } = await undone();
    await actor(t, "ops-head").mutation(api.customerTripInvites.revokeTravellerAccess, {
      travellerId: trip.travellerOf.asha,
    });
    await settle();
    expect([await passportOf("asha"), await links()]).toEqual([{}, [undefined]]);
    await t.run(async (ctx) => {
      const old = await ctx.db.get("customerJourneyEntitlements", trip.tripOf.asha);
      if (old) {
        const { _creationTime, _id, revokedAt, ...access } = old;
        await ctx.db.insert("customerJourneyEntitlements", access);
      }
    });
    await t.mutation(internal.sacredBharatTripStamps.syncPersonStamps, {
      authUserId: `${ISSUER}|asha`,
    });
    expect(await passportOf("asha")).toEqual(left);
  });

  test("Stays off when staff take the place off the trip and put it back", async () => {
    const { choose, left, passportOf } = await undone();
    await choose(["badrinath"], PLACES);
    await choose(PLACES, ["badrinath"]);
    expect(await passportOf("asha")).toEqual(left);
  });

  test("Is lit again when the pilgrim marks the place", async () => {
    const { passportOf, t } = await undone();
    await actor(t, "asha").mutation(api.sacredBharat.markTempleVisited, {
      templeId: "kedarnath",
      visitedOn: "2020",
    });
    expect(await passportOf("asha")).toMatchObject({ kedarnath: "2020" });
  });
});

describe("A traveller who no longer goes", () => {
  test("Loses the link and the points at once, long after the trip too", async () => {
    const { choose, nightlyRun, passportOf, rows, settle, t, trip } = await open();
    await actor(t, "asha").mutation(api.sacredBharat.joinLeaderboard, { name: "Walker" });
    await choose(PLACES);
    await nightlyRun();
    expect(await t.query(api.sacredBharat.getLeaderboard, {})).toHaveLength(1);
    vi.setSystemTime(DAY_AFTER + 60 * 24 * 60 * 60 * 1000);
    // As staff take somebody off a trip, or put them back, on any page that does.
    const setTravelling = (isTravelling: boolean) =>
      t.run(async (ctx) => {
        await ctx.db.patch("travellers", trip.travellerOf.asha, { cancellation: !isTravelling });
        await scheduleCrmMetricSync(ctx, "travellers", trip.travellerOf.asha);
      });
    await setTravelling(false);
    await settle();
    expect(await passportOf("asha")).toEqual({});
    expect((await rows()).filter(({ authUserId }) => authUserId.endsWith("asha"))).toEqual([]);
    expect(await t.query(api.sacredBharat.getLeaderboard, {})).toEqual([]);

    await setTravelling(true);
    await settle();
    expect(await passportOf("asha")).toEqual(STAMPED);
  });

  test("Is found by the nightly run when nothing told the passport", async () => {
    const { choose, nightlyRun, rows, t, trip } = await open();
    await choose(PLACES);
    await nightlyRun();
    await t.run((ctx) =>
      ctx.db.patch("travellers", trip.travellerOf.asha, { lastMinuteDrop: true })
    );
    await nightlyRun(DAY_AFTER + 60 * 24 * 60 * 60 * 1000);
    expect((await rows()).map(({ authUserId }) => authUserId)).toEqual([
      `${ISSUER}|ravi`,
      `${ISSUER}|ravi`,
    ]);
  });
});

const NO_PLACES: string[] = [];

/** What one pilgrim chose for one place, and what the trip adds, in the plainest form. */
interface Truth {
  date?: string;
  /** The step in which they last chose the date, or chose to have none. */
  datedIn: number;
  isOwn: boolean;
  isUndone: boolean;
  note?: string;
}
const blank = (): Truth => ({ datedIn: 0, isOwn: false, isUndone: false });

test("No order of the pilgrim's changes and the trip's loses what they wrote", {
  timeout: 600_000,
}, async () => {
  await forRandomCases(25, async ({ chance, int, note, pick }) => {
    vi.setSystemTime(NOW);
    const { rows, settle, t, trip } = await open();
    const asha = actor(t, "asha");
    const ops = actor(t, "ops-head");
    const authUserId = `${ISSUER}|asha`;
    const truths = new Map(PLACES.map((place) => [place, blank()]));
    const truthOf = (place: string) => truths.get(place) ?? blank();
    const tripNow = { ends: "2026-12-12", hasAccess: true, isGoing: true, places: NO_PLACES };
    let step = 1;
    let old = { step: 0, version: 0 };
    vi.setSystemTime(Date.parse("2026-12-20T06:00:00Z"));

    const stands = (place: string) =>
      tripNow.hasAccess &&
      tripNow.isGoing &&
      tripNow.ends < "2026-12-20" &&
      tripNow.places.includes(place);
    const isShown = (place: string) => {
      const { isOwn, isUndone } = truthOf(place);
      return isOwn || (stands(place) && !isUndone);
    };
    const choose = (place: string, date: string | undefined) =>
      Object.assign(truthOf(place), { date, datedIn: step });
    const light = (place: string) =>
      Object.assign(truthOf(place), { isOwn: true, isUndone: false });
    const takeOff = (place: string) => {
      if (isShown(place)) {
        truths.set(place, { ...blank(), isUndone: stands(place) });
      }
    };

    const moves = {
      access: async () => {
        note(tripNow.hasAccess ? "access ends" : "access is given back");
        if (tripNow.hasAccess) {
          await ops.mutation(api.customerTripInvites.revokeTravellerAccess, {
            travellerId: trip.travellerOf.asha,
          });
        } else {
          await t.run((ctx) =>
            ctx.db.insert("customerJourneyEntitlements", {
              authUserId,
              capabilities: ["view_confirmed_trip"],
              createdAt: Date.now(),
              jobCardId: trip.jobCardId,
              role: "traveller",
              source: "trip_invite",
              travellerId: trip.travellerOf.asha,
              updatedAt: Date.now(),
            })
          );
          await t.mutation(internal.sacredBharatTripStamps.syncPersonStamps, { authUserId });
        }
        tripNow.hasAccess = !tripNow.hasAccess;
      },
      date: async () => {
        const [templeId, date] = [pick(PLACES), pick(["2019", "2021-03", "2026-12-11", null])];
        const isLate = chance(3);
        const loses = isLate && !truthOf(templeId).isUndone && truthOf(templeId).datedIn > old.step;
        note(`${templeId} dated ${date}${isLate ? `, late from step ${old.step}` : ""}`);
        await asha.mutation(api.sacredBharat.markTempleVisited, {
          templeId,
          visitedOn: date,
          ...(isLate && { seen: { changes: [], version: old.version } }),
        });
        if (!isShown(templeId)) {
          light(templeId);
        }
        if (!loses) {
          choose(templeId, date ?? undefined);
        }
      },
      end: async () => {
        tripNow.ends = pick(["2026-12-12", "2026-11-20", "2027-03-01"]);
        note(`the trip ends on ${tripNow.ends}`);
        await ops.mutation(api.crm.jobCards.update, {
          jobCardId: trip.jobCardId,
          travelEndDate: tripNow.ends,
          travelStartDate: "2026-11-10",
        });
      },
      going: async () => {
        tripNow.isGoing = !tripNow.isGoing;
        note(tripNow.isGoing ? "goes after all" : "does not go");
        const flag = pick(["cancellation", "lastMinuteDrop"] as const);
        await t.run(async (ctx) => {
          await ctx.db.patch("travellers", trip.travellerOf.asha, {
            cancellation: false,
            lastMinuteDrop: false,
            [flag]: !tripNow.isGoing,
          });
          await scheduleCrmMetricSync(ctx, "travellers", trip.travellerOf.asha);
        });
      },
      guest: async () => {
        const [templeId, visitedOn] = [pick(PLACES), pick([undefined, "2019", "2024-05"])];
        note(`a guest's ${templeId} ${visitedOn} joins`);
        await asha.mutation(api.sacredBharat.mergeGuestProgress, {
          visits: [{ templeId, visitedOn }],
        });
        const best = pickVisitDate(truthOf(templeId).date, visitedOn);
        if (best !== truthOf(templeId).date) {
          choose(templeId, best);
        }
        light(templeId);
      },
      look: async () => {
        const passport = await asha.query(api.sacredBharat.getMyProgress, {});
        old = { step, version: passport?.version ?? 0 };
        note("the second device looks");
      },
      mark: async () => {
        const templeId = pick(PLACES);
        note(`mark ${templeId}`);
        await asha.mutation(api.sacredBharat.markTempleVisited, { templeId });
        light(templeId);
      },
      night: async () => {
        note("the nightly run");
        await t.mutation(internal.sacredBharatTripStamps.stampFinishedTrips, {});
      },
      places: async () => {
        const places = PLACES.filter(() => !chance(3));
        note(`the trip visits ${places.join(" and ") || "nothing"}`);
        await ops.mutation(api.crm.tripSacredPlaces.setForTrip, {
          jobCardId: trip.jobCardId,
          seen: tripNow.places,
          siteIds: places,
        });
        tripNow.places = places;
      },
      startAgain: async () => {
        note("start again");
        const version = (await asha.query(api.sacredBharat.getMyProgress, {}))?.version ?? 0;
        await asha.mutation(api.sacredBharat.clearMyPassport, { seen: { changes: [], version } });
        for (const place of PLACES) {
          takeOff(place);
        }
      },
      undo: async () => {
        const templeId = pick(PLACES);
        note(`undo ${templeId}`);
        await asha.mutation(api.sacredBharat.unmarkTempleVisited, { templeId });
        takeOff(templeId);
      },
      write: async () => {
        const [templeId, words] = [pick(PLACES), `Words of step ${step}`];
        note(`${templeId} noted`);
        await asha.mutation(api.sacredBharat.markTempleVisited, { note: words, templeId });
        if (!isShown(templeId)) {
          light(templeId);
        }
        truthOf(templeId).note = words;
      },
    };

    const check = async () => {
      const passport = await asha.query(api.sacredBharat.getMyProgress, {});
      const found = new Map((passport?.visits ?? []).map((visit) => [visit.templeId, visit]));
      const wanted = PLACES.filter(isShown);
      expect([...found.keys()].sort()).toEqual([...wanted].sort());
      for (const place of wanted) {
        const { date, datedIn, note: words } = truthOf(place);
        const month = stands(place) && datedIn === 0 ? tripNow.ends.slice(0, 7) : null;
        expect([place, found.get(place)?.visitedOn]).toEqual([place, date ?? month]);
        expect(found.get(place)?.note ?? "").toContain(words ?? "");
      }
      const tied = (await rows()).filter(
        (row) => row.authUserId === authUserId && row.tripAccessId !== undefined
      );
      expect(tied.filter(({ templeId }) => !stands(templeId))).toEqual([]);
    };

    // SAFETY: the keys of an object literal are the names it was written with.
    const names = Object.keys(moves) as (keyof typeof moves)[];
    for (const last = int(8, 30); step < last; step += 1) {
      await moves[pick(names)]();
      await settle();
      vi.setSystemTime(Date.now() + 1000);
      await check();
    }
  });
});
