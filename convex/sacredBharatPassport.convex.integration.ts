/// <reference types="vite/client" />
import aggregateTest from "@convex-dev/aggregate/test";
import { fromAny } from "@total-typescript/shoehorn";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { COLLECTIONS } from "../src/data/sacredBharat/collections";
import { SITES } from "../src/data/sacredBharat/sites";
import { api, components, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { linkedIdentityIds, refreshLeaderboardEntry } from "./lib/sacredBharatLeaderboard";
import { sacredBharatLeaderboardRanks } from "./lib/sacredBharatLeaderboardRank";
import schema from "./schema";
import { modules } from "./test.setup";

const ISSUER = "https://passport.test";
const NOW = Date.parse("2026-12-31T05:00:00Z");
const PRIVATE_DETAILS = /Account Name|passport\.test|@example|canonical|kedarnath|mahakaleshwar/i;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

function createHarness() {
  const t = convexTest({ modules, schema });
  aggregateTest.register(t, "sacredBharatLeaderboardRanks");
  return t;
}
type Harness = ReturnType<typeof createHarness>;

const canonicalId = (subject: string) => `${ISSUER}|${subject}`;

/** Someone signed in, whose account holds a real name and address that must never get out. */
async function signIn(t: Harness, subject: string) {
  await t.run(async (ctx) => {
    await ctx.db.insert("userProfiles", {
      authUserId: canonicalId(subject),
      createdAt: NOW,
      email: `${subject}@example.test`,
      name: `Account Name ${subject}`,
      updatedAt: NOW,
    });
  });
  return t.withIdentity({
    email: `${subject}@example.test`,
    issuer: ISSUER,
    name: `Account Name ${subject}`,
    subject,
    tokenIdentifier: canonicalId(subject),
  });
}
type Pilgrim = Awaited<ReturnType<typeof signIn>>;

const placesOf = (progress: { visits: { templeId: string; visitedOn: string | null }[] } | null) =>
  Object.fromEntries(
    (progress?.visits ?? []).map(({ templeId, visitedOn }) => [templeId, visitedOn])
  );
const plansOf = (progress: { wishlist: { itemId: string; itemType: string }[] } | null) =>
  (progress?.wishlist ?? []).map(({ itemId, itemType }) => `${itemType}:${itemId}`).sort();
const visitRows = (t: Harness) =>
  t.run(async (ctx) => await ctx.db.query("sacredBharatVisits").collect());

describe("A pilgrim's passport", () => {
  test("Goes from a guest's draft to the leaderboard and out again", async () => {
    const t = createHarness();
    expect(await t.query(api.sacredBharat.getMyProgress, {})).toBeNull();
    await expect(
      t.mutation(api.sacredBharat.markTempleVisited, { templeId: "kedarnath" })
    ).rejects.toThrow("UNAUTHORIZED");

    const asha = await signIn(t, "asha");
    const merged = await asha.mutation(api.sacredBharat.mergeGuestProgress, {
      visits: [
        { templeId: "ujjain", visitedOn: "2018-02" },
        { templeId: "kedarnath", visitedOn: "2024" },
      ],
      wishlist: [
        { itemId: "udupi", itemType: "temple" },
        { itemId: "twelve-jyotirlingas", itemType: "trail" },
      ],
    });
    expect(placesOf(merged)).toEqual({ kedarnath: "2024", mahakaleshwar: "2018-02" });
    expect(plansOf(merged)).toEqual(["temple:udupi", "trail:twelve-jyotirlingas"]);
    expect(merged).toMatchObject({ levelSlug: "first-step", score: 240, templeCount: 2 });

    // Playing puts nobody on the board.
    expect(await t.query(api.sacredBharat.getLeaderboard, {})).toEqual([]);
    expect(await asha.query(api.sacredBharat.getMyLeaderboardRank, {})).toBeNull();

    expect(
      await asha.mutation(api.sacredBharat.joinLeaderboard, { name: "  Himalaya   Walker " })
    ).toEqual({
      displayName: "Himalaya Walker",
      rank: 1,
      score: 240,
      templeCount: 2,
      totalPlayers: 1,
    });
    const board = await t.query(api.sacredBharat.getLeaderboard, {});
    expect(board).toEqual([
      { displayName: "Himalaya Walker", isCurrentUser: false, rank: 1, score: 240, templeCount: 2 },
    ]);

    // The board follows the passport.
    await asha.mutation(api.sacredBharat.markTempleVisited, { templeId: "udupi" });
    await asha.mutation(api.sacredBharat.unmarkTempleVisited, { templeId: "kedarnath" });
    expect(await asha.query(api.sacredBharat.getLeaderboardWithMe, {})).toMatchObject({
      entries: [{ isCurrentUser: true, score: 190, templeCount: 2 }],
      myRank: { rank: 1, score: 190 },
    });

    await asha.mutation(api.sacredBharat.leaveLeaderboard, {});
    expect(await asha.query(api.sacredBharat.getLeaderboardWithMe, {})).toEqual({
      entries: [],
      myRank: null,
    });
    // The passport itself is untouched, and more visits do not bring the entry back.
    const after = await asha.mutation(api.sacredBharat.markTempleVisited, { templeId: "somnath" });
    expect(after.templeCount).toBe(3);
    expect(await t.query(api.sacredBharat.getLeaderboard, {})).toEqual([]);
  });

  test("Keeps a place both visited and planned, and edits a date without a second visit", async () => {
    const t = createHarness();
    const asha = await signIn(t, "asha");
    const plan = { itemId: "ujjain", itemType: "temple" as const, planned: true };
    await asha.mutation(api.sacredBharat.toggleWishlistItem, plan);
    await asha.mutation(api.sacredBharat.toggleWishlistItem, plan);
    const mark = (visitedOn?: string | null, note?: string) =>
      asha.mutation(api.sacredBharat.markTempleVisited, {
        note,
        templeId: "mahakaleshwar",
        visitedOn,
      });
    await mark("2020", "With my mother");
    await mark();
    const progress = await mark("2021-03-04");
    expect(progress.visits).toEqual([
      {
        note: "With my mother",
        source: "self",
        templeId: "mahakaleshwar",
        visitedAt: expect.any(Number),
        visitedOn: "2021-03-04",
      },
    ]);
    expect(plansOf(progress)).toEqual(["temple:mahakaleshwar"]);
    expect(placesOf(await mark(null))).toEqual({ mahakaleshwar: null });
    await expect(mark("2099")).rejects.toThrow("INVALID_VISIT_DATE");
    await expect(mark("soon")).rejects.toThrow("INVALID_VISIT_DATE");
    await expect(mark(undefined, "a".repeat(501))).rejects.toThrow("NOTE_TOO_LONG");
    await expect(
      asha.mutation(api.sacredBharat.markTempleVisited, { templeId: "nowhere" })
    ).rejects.toThrow("INVALID_TEMPLE");
    await expect(
      asha.mutation(api.sacredBharat.toggleWishlistItem, { itemId: "nowhere", itemType: "trail" })
    ).rejects.toThrow("INVALID_PLANNED_ITEM");
    const unplanned = await asha.mutation(api.sacredBharat.toggleWishlistItem, {
      ...plan,
      planned: false,
    });
    expect(plansOf(unplanned)).toEqual([]);
  });

  test("Reads old visits to Ujjain and Mahakaleshwar as one place and loses nothing", async () => {
    const t = createHarness();
    const asha = await signIn(t, "asha");
    const authUserId = canonicalId("asha");
    await t.run(async (ctx) => {
      await ctx.db.insert("sacredBharatVisits", {
        authUserId,
        note: "The city",
        templeId: "ujjain",
        visitedAt: 1,
        visitedOn: "2016-04-22",
      });
      await ctx.db.insert("sacredBharatVisits", {
        authUserId,
        note: "The temple",
        templeId: "mahakaleshwar",
        visitedAt: 2,
      });
      // A place we never had stays where it is.
      await ctx.db.insert("sacredBharatVisits", { authUserId, templeId: "lost", visitedAt: 3 });
      for (const itemId of ["ujjain", "mahakaleshwar"]) {
        await ctx.db.insert("sacredBharatWishlist", {
          authUserId,
          createdAt: 1,
          itemId,
          itemType: "temple",
        });
      }
      await ctx.db.insert("sacredBharatWishlist", {
        authUserId,
        createdAt: 1,
        itemId: "krishna-trail",
        itemType: "trail",
      });
    });
    const expected = {
      score: 120,
      templeCount: 1,
      visits: [
        {
          note: "The city\nThe temple",
          source: "self",
          templeId: "mahakaleshwar",
          visitedAt: 1,
          visitedOn: "2016-04-22",
        },
      ],
    };
    const read = await asha.query(api.sacredBharat.getMyProgress, {});
    expect(read).toMatchObject(expected);
    expect(plansOf(read)).toEqual(["temple:mahakaleshwar", "trail:krishna-trail"]);
    // Saving anything tidies the rows into one, with the same meaning.
    expect(await asha.mutation(api.sacredBharat.mergeGuestProgress, {})).toMatchObject(expected);
    const rows = await visitRows(t);
    expect(rows.map(({ templeId }) => templeId).sort()).toEqual(["lost", "mahakaleshwar"]);
  });

  test("Reads and tidies visits saved under an older linked sign-in", async () => {
    const t = createHarness();
    await t.run(async (ctx) => {
      await ctx.db.insert("sacredBharatVisits", {
        authUserId: "asha",
        templeId: "kedarnath",
        visitedAt: 1,
        visitedOn: "2015",
      });
    });
    const asha = await signIn(t, "asha");
    const progress = await asha.mutation(api.sacredBharat.mergeGuestProgress, {
      visits: [{ templeId: "kedarnath", visitedOn: "2015-06" }],
    });
    expect(placesOf(progress)).toEqual({ kedarnath: "2015-06" });
    expect(await visitRows(t)).toHaveLength(1);
    await asha.mutation(api.sacredBharat.joinLeaderboard, { name: "Walker" });
    expect(await t.query(api.sacredBharat.getLeaderboard, {})).toMatchObject([{ score: 120 }]);
  });
});

describe("Joining a guest's draft to an account", () => {
  const phone = {
    visits: [
      { templeId: "kedarnath", visitedOn: "2024-05" },
      { templeId: "udupi" },
      { templeId: "varanasi", visitedOn: "2010" },
    ],
    wishlist: [{ itemId: "char-dham-trail", itemType: "trail" as const }],
  };
  const laptop = {
    templeIds: ["somnath"],
    visits: [
      { templeId: "kedarnath", visitedOn: "2019" },
      { templeId: "udupi", visitedOn: "2020" },
      { templeId: "kashi-vishwanath", visitedOn: "1999-13" },
      { templeId: "elsewhere" },
    ],
    wishlist: [
      { itemId: "char-dham", itemType: "trail" as const },
      { itemId: "udupi", itemType: "temple" as const },
    ],
  };
  const expected = {
    places: { "kashi-vishwanath": "2010", kedarnath: "2024-05", somnath: null, udupi: "2020" },
    plans: ["temple:udupi", "trail:char-dham"],
  };

  test.each([
    ["phone first", [phone, laptop]],
    ["laptop first", [laptop, phone]],
    ["each twice", [phone, phone, laptop, laptop, phone]],
  ])("Gives the same passport: %s", async (_name, drafts) => {
    const t = createHarness();
    const asha = await signIn(t, "asha");
    for (const draft of drafts) {
      await asha.mutation(api.sacredBharat.mergeGuestProgress, draft);
    }
    const progress = await asha.query(api.sacredBharat.getMyProgress, {});
    expect({ places: placesOf(progress), plans: plansOf(progress) }).toEqual(expected);
    expect(await visitRows(t)).toHaveLength(4);
  });

  test("Gives the same passport from two tabs at once", async () => {
    const t = createHarness();
    const asha = await signIn(t, "asha");
    await Promise.all(
      [phone, laptop, phone, laptop].map((draft) =>
        asha.mutation(api.sacredBharat.mergeGuestProgress, draft)
      )
    );
    const progress = await asha.query(api.sacredBharat.getMyProgress, {});
    expect({ places: placesOf(progress), plans: plansOf(progress) }).toEqual(expected);
    expect(await visitRows(t)).toHaveLength(4);
  });

  test("Refuses points sent by a browser, and drafts no browser of ours makes", async () => {
    const t = createHarness();
    const asha = await signIn(t, "asha");
    await expect(
      asha.mutation(
        api.sacredBharat.mergeGuestProgress,
        fromAny({ score: 16_360, templeIds: ["udupi"] })
      )
    ).rejects.toThrow();
    await expect(
      asha.mutation(api.sacredBharat.joinLeaderboard, fromAny({ name: "Walker", score: 9 }))
    ).rejects.toThrow();
    await expect(
      asha.mutation(api.sacredBharat.mergeGuestProgress, {
        templeIds: Array.from({ length: 1001 }, () => "udupi"),
      })
    ).rejects.toThrow("DRAFT_TOO_LARGE");
    expect(await visitRows(t)).toEqual([]);
  });
});

describe("The leaderboard", () => {
  /** What the first tracker left behind: a listed row under the account's own name. */
  const seedOldEntry = (t: Harness, subject: string) =>
    t.run(async (ctx) => {
      const authUserId = canonicalId(subject);
      await ctx.db.insert("sacredBharatVisits", {
        authUserId,
        templeId: "kedarnath",
        visitedAt: 1,
      });
      const id = await ctx.db.insert("sacredBharatLeaderboardSummaries", {
        authUserId,
        completedTrailCount: 0,
        displayName: `Account Name ${subject}`,
        levelSlug: "seeker",
        levelTitle: "Seeker",
        optedOut: false,
        passportSlug: `${subject}-passport`,
        score: 5000,
        templeCount: 1,
        updatedAt: 1,
      });
      await ctx.db.insert("sacredBharatProfiles", {
        authUserId,
        bio: `Account Name ${subject}`,
        createdAt: 1,
        displayName: `Account Name ${subject}`,
        homeCity: "Pune",
        isPublic: true,
        shareRecentVisits: true,
        shareWishlist: true,
        slug: `${subject}-passport`,
        updatedAt: 1,
      });
      // An account move ranks the row again under today's rules, and the first tracker's own
      // ranking still holds it.
      const row = await ctx.db.get("sacredBharatLeaderboardSummaries", id);
      if (row) {
        await sacredBharatLeaderboardRanks.insertIfDoesNotExist(ctx, row);
      }
      await ctx.runMutation(components.sacredBharatLeaderboardRanks.public.insert, {
        key: [-5000, row?.displayName],
        namespace: "eligible",
        value: id,
      });
      return id;
    });

  test("Lists nobody who never chose to join, whatever the first tracker saved", async () => {
    const t = createHarness();
    const old = await signIn(t, "old");
    await seedOldEntry(t, "old");
    expect(await t.query(api.sacredBharat.getLeaderboard, {})).toEqual([]);
    // Playing on, or changing the account's name, does not list them either.
    await old.mutation(api.sacredBharat.markTempleVisited, { templeId: "mahakaleshwar" });
    await old.mutation(api.userProfiles.updateMyProfile, { name: "Account Name again" });
    expect(await old.query(api.sacredBharat.getLeaderboardWithMe, {})).toEqual({
      entries: [],
      myRank: null,
    });
    const shared = await t.query(api.sacredBharat.getPublicPassportBySlug, {
      slug: "old-passport",
    });
    expect(shared).toEqual({
      displayName: "A sacred pilgrim",
      levelTitle: "First Step",
      rank: null,
      score: 240,
      slug: "old-passport",
      templeCount: 2,
    });
    // Joining replaces the old row, name and score included.
    await old.mutation(api.sacredBharat.joinLeaderboard, { name: "Quiet Walker" });
    const board = await t.query(api.sacredBharat.getLeaderboard, {});
    expect(board).toEqual([
      { displayName: "Quiet Walker", isCurrentUser: false, rank: 1, score: 240, templeCount: 2 },
    ]);
  });

  test("Shows others only the chosen name, points and number of places, everywhere", async () => {
    const t = createHarness();
    const asha = await signIn(t, "asha");
    const ravi = await signIn(t, "ravi");
    await seedOldEntry(t, "asha");
    await asha.mutation(api.sacredBharat.joinLeaderboard, { name: "Walker" });
    const group = await asha.mutation(api.sacredBharat.createGroup, { name: "Family" });
    await ravi.mutation(api.sacredBharat.joinGroupByInviteCode, { inviteCode: group.inviteCode });
    const seen = await Promise.all([
      t.query(api.sacredBharat.getLeaderboard, {}),
      ravi.query(api.sacredBharat.getLeaderboardWithMe, {}),
      ravi.query(api.sacredBharat.getGroupLeaderboard, { groupId: group.id }),
      t.query(api.sacredBharat.getPublicPassportBySlug, { slug: "asha-passport" }),
    ]);
    for (const answer of seen) {
      expect(JSON.stringify(answer)).toContain("Walker");
      expect(JSON.stringify(answer)).not.toMatch(PRIVATE_DETAILS);
      expect(JSON.stringify(answer)).not.toContain("Pune");
    }
  });

  test("Refuses a name that says how to reach someone, and changes a name in place", async () => {
    const t = createHarness();
    const asha = await signIn(t, "asha");
    const join = (name: string) => asha.mutation(api.sacredBharat.joinLeaderboard, { name });
    for (const name of ["asha@example.test", "www.asha.com", "98765 43210", " ", "a".repeat(31)]) {
      await expect(join(name)).rejects.toThrow("INVALID_NAME");
    }
    expect(await join("Walker")).toMatchObject({ rank: null, templeCount: 0, totalPlayers: 0 });
    await asha.mutation(api.sacredBharat.markTempleVisited, { templeId: "udupi" });
    expect(await join("Climber")).toMatchObject({ displayName: "Climber", rank: 1 });
    expect(await t.query(api.sacredBharat.getLeaderboard, {})).toMatchObject([
      { displayName: "Climber" },
    ]);
    // A strange limit is still a bounded page.
    for (const limit of [0, -5, 1.5, 1e9, Number.NaN]) {
      expect(await t.query(api.sacredBharat.getLeaderboard, { limit })).toHaveLength(1);
    }
  });

  test("Could list people until they leave, by one setting, still without an account name", async () => {
    const t = createHarness();
    const asha = await signIn(t, "asha");
    await asha.mutation(api.sacredBharat.markTempleVisited, { templeId: "udupi" });
    const refreshOpenBoard = () =>
      t.run(
        async (ctx) =>
          await refreshLeaderboardEntry(ctx, canonicalId("asha"), NOW, {
            listedWithoutAsking: true,
          })
      );
    await refreshOpenBoard();
    expect(await t.query(api.sacredBharat.getLeaderboard, {})).toMatchObject([
      { displayName: "A sacred pilgrim", score: 70 },
    ]);
    await asha.mutation(api.sacredBharat.leaveLeaderboard, {});
    await refreshOpenBoard();
    expect(await t.query(api.sacredBharat.getLeaderboard, {})).toEqual([]);
  });

  test("Retires the first tracker's names and ranking, and can be repeated", async () => {
    vi.stubEnv("MIGRATION_SECRET", "passport-secret");
    const t = createHarness();
    const [old, asha, id] = await Promise.all([
      signIn(t, "old"),
      signIn(t, "asha"),
      seedOldEntry(t, "old"),
    ]);
    await asha.mutation(api.sacredBharat.markTempleVisited, { templeId: "udupi" });
    await asha.mutation(api.sacredBharat.joinLeaderboard, { name: "Walker" });
    const run = (secret: string) =>
      t.mutation(internal.sacredBharatLeaderboardRetirement.retireOldLeaderboard, {
        cursor: null,
        secret,
      });
    await expect(run("wrong")).rejects.toThrow();
    const oldRanks = () =>
      t.run(
        async (ctx) => await sacredBharatLeaderboardRanks.count(ctx, { namespace: "eligible" })
      );
    expect(await oldRanks()).toBe(1);
    expect(await run("passport-secret")).toMatchObject({ isDone: true, namesRemoved: 1 });
    expect(await run("passport-secret")).toMatchObject({ isDone: true, namesRemoved: 0 });
    await t.run(async (ctx) => {
      expect(await ctx.db.get("sacredBharatLeaderboardSummaries", id)).toMatchObject({
        displayName: "A sacred pilgrim",
        optedOut: true,
        passportSlug: null,
      });
    });
    expect(await oldRanks()).toBe(0);
    expect(await t.query(api.sacredBharat.getLeaderboard, {})).toHaveLength(1);
    expect((await old.query(api.sacredBharat.getMyProgress, {}))?.templeCount).toBe(1);
  });
});

describe("Citius trip stamps", () => {
  async function book(
    t: Harness,
    subject: string,
    trip: { endDate: string; sacredSiteIds?: string[]; startDate: string }
  ) {
    return await t.run(async (ctx) => {
      const tripId = await ctx.db.insert("trips", {
        availableSeats: 5,
        createdAt: 1,
        isActive: true,
        name: "Yatra",
        priceInr: 100,
        priceUsd: 1,
        slug: `trip-${trip.endDate}`,
        totalSeats: 10,
        updatedAt: 1,
        ...trip,
      });
      const bookingId = await ctx.db.insert("bookings", {
        createdAt: 1,
        currency: "INR",
        razorpayOrderId: `order-${tripId}`,
        razorpayPaymentId: `payment-${tripId}`,
        status: "confirmed",
        totalAmount: 100,
        travelers: 1,
        tripId,
        updatedAt: 1,
        userId: canonicalId(subject),
      });
      return { bookingId, tripId };
    });
  }
  const sync = (t: Harness, bookingId: Id<"bookings">) =>
    t.mutation(internal.sacredBharatTripStamps.syncTripStamps, { bookingId });
  const setStatus = (
    t: Harness,
    bookingId: Id<"bookings">,
    status: "cancelled" | "confirmed" | "pending" | "refunded"
  ) => t.run(async (ctx) => await ctx.db.patch("bookings", bookingId, { status }));
  const passport = async (pilgrim: Pilgrim) =>
    placesOf(await pilgrim.query(api.sacredBharat.getMyProgress, {}));
  const KEDAR = {
    endDate: "2026-06-10",
    sacredSiteIds: ["kedarnath", "badrinath", "kedarnath", "nowhere"],
    startDate: "2026-06-01",
  };

  test("Stamp each place once after a finished trip, and go when it is refunded", async () => {
    const t = createHarness();
    const asha = await signIn(t, "asha");
    await asha.mutation(api.sacredBharat.joinLeaderboard, { name: "Walker" });
    const { bookingId } = await book(t, "asha", KEDAR);
    await sync(t, bookingId);
    await sync(t, bookingId);
    expect(await passport(asha)).toEqual({ badrinath: "2026-06", kedarnath: "2026-06" });
    expect(await visitRows(t)).toHaveLength(2);
    expect(await t.query(api.sacredBharat.getLeaderboard, {})).toMatchObject([{ score: 270 }]);

    await setStatus(t, bookingId, "refunded");
    // Gone from the passport even before anything clears it.
    expect(await passport(asha)).toEqual({});
    await sync(t, bookingId);
    expect(await visitRows(t)).toEqual([]);
    expect(await t.query(api.sacredBharat.getLeaderboard, {})).toEqual([]);
  });

  test.each(["pending", "cancelled", "refunded"] as const)(
    "Do not come from a %s booking",
    async (status) => {
      const t = createHarness();
      await signIn(t, "asha");
      const { bookingId } = await book(t, "asha", KEDAR);
      await setStatus(t, bookingId, status);
      await sync(t, bookingId);
      expect(await visitRows(t)).toEqual([]);
    }
  );

  test("Wait until the trip has ended in India, and need places on the trip", async () => {
    const t = createHarness();
    const asha = await signIn(t, "asha");
    const today = await book(t, "asha", { ...KEDAR, endDate: "2026-12-31" });
    await sync(t, today.bookingId);
    const unlisted = await book(t, "asha", { endDate: "2026-05-01", startDate: "2026-04-01" });
    await sync(t, unlisted.bookingId);
    const unclear = await book(t, "asha", { ...KEDAR, endDate: "June 2026" });
    await sync(t, unclear.bookingId);
    expect(await passport(asha)).toEqual({});
    vi.setSystemTime(Date.parse("2026-12-31T18:31:00Z"));
    await sync(t, today.bookingId);
    expect(await passport(asha)).toEqual({ badrinath: "2026-12", kedarnath: "2026-12" });
  });

  test("Leave a visit the pilgrim recorded, and one another trip also earned", async () => {
    const t = createHarness();
    const asha = await signIn(t, "asha");
    await asha.mutation(api.sacredBharat.markTempleVisited, {
      templeId: "kedarnath",
      visitedOn: "2011",
    });
    const [first, second] = await Promise.all([
      book(t, "asha", KEDAR),
      book(t, "asha", {
        endDate: "2026-09-10",
        sacredSiteIds: ["badrinath"],
        startDate: "2026-09-01",
      }),
    ]);
    await sync(t, first.bookingId);
    await sync(t, second.bookingId);
    expect(await passport(asha)).toEqual({ badrinath: "2026-06", kedarnath: "2011" });
    await setStatus(t, first.bookingId, "refunded");
    await sync(t, first.bookingId);
    expect(await passport(asha)).toEqual({ badrinath: "2026-09", kedarnath: "2011" });
    await setStatus(t, second.bookingId, "cancelled");
    await sync(t, second.bookingId);
    expect(await passport(asha)).toEqual({ kedarnath: "2011" });
    expect((await visitRows(t))[0].citiusBookingId).toBeUndefined();
  });

  test("Do not come back once taken off, unless the pilgrim marks the place", async () => {
    const t = createHarness();
    const asha = await signIn(t, "asha");
    const { bookingId } = await book(t, "asha", KEDAR);
    await sync(t, bookingId);
    await asha.mutation(api.sacredBharat.unmarkTempleVisited, { templeId: "kedarnath" });
    await sync(t, bookingId);
    expect(await passport(asha)).toEqual({ badrinath: "2026-06" });
    await asha.mutation(api.sacredBharat.markTempleVisited, { templeId: "kedarnath" });
    await setStatus(t, bookingId, "refunded");
    await sync(t, bookingId);
    expect(Object.keys(await passport(asha))).toEqual(["kedarnath"]);
  });

  test("Starting again empties one passport, its stamps too, and leaves others alone", async () => {
    const t = createHarness();
    await expect(t.mutation(api.sacredBharat.clearMyPassport, {})).rejects.toThrow("UNAUTHORIZED");
    const [asha, ravi] = await Promise.all([signIn(t, "asha"), signIn(t, "ravi")]);
    const { bookingId } = await book(t, "asha", KEDAR);
    await sync(t, bookingId);
    const draft = {
      visits: [{ templeId: "somnath", visitedOn: "2019" }],
      wishlist: [
        { itemId: "udupi", itemType: "temple" as const },
        { itemId: "twelve-jyotirlingas", itemType: "trail" as const },
      ],
    };
    await asha.mutation(api.sacredBharat.mergeGuestProgress, draft);
    await ravi.mutation(api.sacredBharat.mergeGuestProgress, draft);
    await asha.mutation(api.sacredBharat.joinLeaderboard, { name: "Walker" });

    const cleared = await asha.mutation(api.sacredBharat.clearMyPassport, {});
    expect([placesOf(cleared), plansOf(cleared)]).toEqual([{}, []]);
    await asha.mutation(api.sacredBharat.clearMyPassport, {});
    await sync(t, bookingId);
    expect(await passport(asha)).toEqual({});
    expect(await passport(ravi)).toEqual({ somnath: "2019" });
    // She stays joined under her name, with no place on the board until she marks one.
    expect(await t.query(api.sacredBharat.getLeaderboard, {})).toEqual([]);
    expect(await asha.query(api.sacredBharat.getMyLeaderboardRank, {})).toMatchObject({
      displayName: "Walker",
      rank: null,
      score: 0,
    });
  });

  test("Start no passport for a deleted account", async () => {
    const t = createHarness();
    const { bookingId } = await book(t, "deleted", KEDAR);
    await sync(t, bookingId);
    expect(await visitRows(t)).toEqual([]);
  });
});

describe("Any mix of visits, plans, merges, joins and leaves", () => {
  const worth = new Map<string, number>(COLLECTIONS.map(({ id, points }) => [id, points]));
  const recount = (ids: Iterable<string>) => {
    let points = 0;
    for (const id of ids) {
      const site = SITES.find((candidate) => candidate.id === id);
      points += Math.max(...(site?.collections ?? []).map((name) => worth.get(name) ?? 0));
    }
    return points;
  };
  const randomFrom = (seed: number) => {
    let state = seed;
    return (below: number) => {
      state = (state * 48_271) % 2_147_483_647;
      return state % below;
    };
  };
  const POOL = "kedarnath badrinath udupi somnath palani mahakaleshwar ujjain rameswaram".split(
    " "
  );
  const today = (id: string) =>
    ({ rameswaram: "ramanathaswamy", ujjain: "mahakaleshwar" })[id] ?? id;

  test.each(Array.from({ length: 12 }, (_, index) => index + 1))(
    "Scores like a plain recount, and leaving always removes (seed %i)",
    async (seed) => {
      const t = createHarness();
      const random = randomFrom(seed * 104_729);
      const people = await Promise.all(
        ["asha", "ravi", "noor"].map(async (subject) => ({
          joined: false,
          pilgrim: await signIn(t, subject),
          planned: new Set<string>(),
          subject,
          visited: new Set<string>(),
        }))
      );
      for (let step = 0; step < 40; step += 1) {
        const person = people[random(people.length)];
        const { pilgrim, planned, visited } = person;
        const templeId = POOL[random(POOL.length)];
        const place = today(templeId);
        switch (random(6)) {
          case 0: {
            await pilgrim.mutation(api.sacredBharat.markTempleVisited, { templeId });
            visited.add(place);
            break;
          }
          case 1: {
            await pilgrim.mutation(api.sacredBharat.unmarkTempleVisited, { templeId });
            visited.delete(place);
            break;
          }
          case 2: {
            const ids = Array.from({ length: random(5) }, () => POOL[random(POOL.length)]);
            const draft = {
              visits: ids.map((id) => ({ templeId: id })),
              wishlist: [{ itemId: templeId, itemType: "temple" as const }],
            };
            await Promise.all([
              pilgrim.mutation(api.sacredBharat.mergeGuestProgress, draft),
              pilgrim.mutation(api.sacredBharat.mergeGuestProgress, draft),
            ]);
            for (const id of ids) {
              visited.add(today(id));
            }
            planned.add(place);
            break;
          }
          case 3: {
            await pilgrim.mutation(api.sacredBharat.toggleWishlistItem, {
              itemId: templeId,
              itemType: "temple",
            });
            if (!planned.delete(place)) {
              planned.add(place);
            }
            break;
          }
          case 4: {
            await pilgrim.mutation(api.sacredBharat.joinLeaderboard, {
              name: `Walker ${person.subject}`,
            });
            person.joined = true;
            break;
          }
          default: {
            await pilgrim.mutation(api.sacredBharat.leaveLeaderboard, {});
            person.joined = false;
          }
        }
        const progress = await pilgrim.query(api.sacredBharat.getMyProgress, {});
        expect(new Set(progress?.visitedTempleIds)).toEqual(visited);
        expect(progress?.score).toBe(recount(visited));
        expect(plansOf(progress)).toEqual(
          Array.from(planned, (id) => `temple:${id}`).sort((left, right) => (left < right ? -1 : 1))
        );

        const board = await t.query(api.sacredBharat.getLeaderboard, {});
        const listed = people.filter((entry) => entry.joined && entry.visited.size > 0);
        expect(
          board.map(({ displayName, score, templeCount }) => [displayName, score, templeCount])
        ).toEqual(
          listed
            .map((entry) => ({ ...entry, score: recount(entry.visited) }))
            .sort(
              (left, right) =>
                right.score - left.score ||
                right.visited.size - left.visited.size ||
                (left.subject < right.subject ? -1 : 1)
            )
            .map((entry) => [`Walker ${entry.subject}`, entry.score, entry.visited.size])
        );
      }
    }
  );
});

test("Finds the older sign-ins linked to an account", async () => {
  const t = createHarness();
  const asha = await signIn(t, "asha");
  await asha.mutation(api.sacredBharat.mergeGuestProgress, {});
  expect(await t.run(async (ctx) => await linkedIdentityIds(ctx, canonicalId("asha")))).toEqual([
    canonicalId("asha"),
    "asha",
  ]);
});
