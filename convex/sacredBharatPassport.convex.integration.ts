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
import { LEADERBOARD_POLICY } from "./lib/sacredBharatLeaderboardPolicy";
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
  LEADERBOARD_POLICY.listedWithoutAsking = false;
  vi.unstubAllEnvs();
});

function createHarness() {
  const t = convexTest({ modules, schema });
  aggregateTest.register(t, "sacredBharatLeaderboardRanks");
  return t;
}
type Harness = ReturnType<typeof createHarness>;

const holds = (whole: string | null | undefined, part: string) => whole?.includes(part) === true;
const byText = (left: string, right: string) => (left < right ? -1 : 1);

const canonicalId = (subject: string) => `${ISSUER}|${subject}`;

/** Someone signed in, whose account holds a real name and address that must never get out. */
async function signIn(t: Harness, subject: string, hasProfile = true) {
  if (hasProfile) {
    await t.run(async (ctx) => {
      await ctx.db.insert("userProfiles", {
        authUserId: canonicalId(subject),
        createdAt: NOW,
        email: `${subject}@example.test`,
        name: `Account Name ${subject}`,
        updatedAt: NOW,
      });
    });
  }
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
interface Seen {
  changes: string[];
  version: number;
}
const UNSEEN: Seen = { changes: [], version: 0 };
/** What a page of this person knows when they press a button now. */
const seenBy = async (pilgrim: Pilgrim): Promise<Seen> => ({
  changes: [],
  version: (await pilgrim.query(api.sacredBharat.getMyProgress, {}))?.version ?? 0,
});
const visitRows = (t: Harness) =>
  t.run(async (ctx) => await ctx.db.query("sacredBharatVisits").collect());

describe("A pilgrim's passport", () => {
  test("A guest's passport keeps the order in which its lamps were lit", async () => {
    const t = createHarness();
    const asha = await signIn(t, "asha");
    await asha.mutation(api.sacredBharat.markTempleVisited, { templeId: "udupi" });
    vi.setSystemTime(NOW + 60_000);
    const lit = ["somnath", "dwarka", "kedarnath", "badrinath", "konark"];
    const planned = ["tirupati", "meenakshi", "jagannath"];
    const merged = await asha.mutation(api.sacredBharat.mergeGuestProgress, {
      visits: lit.map((templeId) => ({ templeId })),
      wishlist: planned.map((itemId) => ({ itemId, itemType: "temple" as const })),
    });
    expect(merged.visits.map(({ templeId }) => templeId).reverse()).toEqual(["udupi", ...lit]);
    expect(merged.wishlist.map(({ itemId }) => itemId)).toEqual(planned);
  });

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

  const seedVisit = (
    t: Harness,
    visit: { note?: string; templeId: string; visitedAt: number; visitedOn?: string }
  ) =>
    t.run(
      async (ctx) =>
        await ctx.db.insert("sacredBharatVisits", { authUserId: canonicalId("asha"), ...visit })
    );

  test("Keeps every date and note of two old rows, dates in free text included", async () => {
    const t = createHarness();
    const asha = await signIn(t, "asha");
    await seedVisit(t, { note: "City", templeId: "ujjain", visitedAt: 1, visitedOn: "March 2019" });
    await seedVisit(t, { note: "Temple", templeId: "mahakaleshwar", visitedAt: 2 });
    await seedVisit(t, { templeId: "varanasi", visitedAt: 1, visitedOn: "last Diwali" });
    await seedVisit(t, { templeId: "kashi-vishwanath", visitedAt: 2, visitedOn: "2015-11" });
    await seedVisit(t, { templeId: "rameswaram", visitedAt: 1, visitedOn: "2001-05" });
    await seedVisit(t, { templeId: "ramanathaswamy", visitedAt: 2, visitedOn: "2001-05-09" });
    await asha.mutation(api.sacredBharat.mergeGuestProgress, {});
    await asha.mutation(api.sacredBharat.mergeGuestProgress, {});
    const saved = async () =>
      Object.fromEntries(
        (await visitRows(t)).map(({ note, templeId, visitedOn }) => [templeId, { note, visitedOn }])
      );
    expect(await saved()).toEqual({
      "kashi-vishwanath": { note: "Earlier date: last Diwali", visitedOn: "2015-11" },
      mahakaleshwar: { note: "City\nTemple", visitedOn: "March 2019" },
      // 2001-05 says nothing that 2001-05-09 does not.
      ramanathaswamy: { note: undefined, visitedOn: "2001-05-09" },
    });
    // A date from the guest's own draft takes the place of the text, which moves to the note.
    await asha.mutation(api.sacredBharat.mergeGuestProgress, {
      visits: [{ templeId: "mahakaleshwar", visitedOn: "2019-03-04" }],
    });
    expect((await saved()).mahakaleshwar).toEqual({
      note: "City\nTemple\nEarlier date: March 2019",
      visitedOn: "2019-03-04",
    });
  });

  test("Keeps a free-text date when the pilgrim picks a new one", async () => {
    const t = createHarness();
    const asha = await signIn(t, "asha");
    await seedVisit(t, { templeId: "somnath", visitedAt: 1, visitedOn: "summer 2012" });
    const progress = await asha.mutation(api.sacredBharat.markTempleVisited, {
      templeId: "somnath",
      visitedOn: "2012",
    });
    expect(progress.visits).toMatchObject([
      { note: "Earlier date: summer 2012", visitedOn: "2012" },
    ]);
  });

  test("Shows an old date saved as a full timestamp as its day", async () => {
    const t = createHarness();
    const asha = await signIn(t, "asha");
    await seedVisit(t, {
      templeId: "somnath",
      visitedAt: 1,
      visitedOn: "2019-03-04T00:00:00.000Z",
    });
    // Midnight in India, as a browser there would have saved it.
    await seedVisit(t, { templeId: "udupi", visitedAt: 1, visitedOn: "2019-03-03T18:30:00.000Z" });
    await seedVisit(t, { templeId: "palani", visitedAt: 1, visitedOn: "2019-03-04T25:00:00Z" });
    const expected = { palani: null, somnath: "2019-03-04", udupi: "2019-03-04" };
    expect(placesOf(await asha.query(api.sacredBharat.getMyProgress, {}))).toEqual(expected);
    expect(placesOf(await asha.mutation(api.sacredBharat.mergeGuestProgress, {}))).toEqual(
      expected
    );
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

  test("Follows a public passport and a group kept under an older sign-in", async () => {
    const t = createHarness();
    const asha = await signIn(t, "asha");
    const ravi = await signIn(t, "ravi");
    const groupId = await t.run(async (ctx) => {
      await ctx.db.insert("sacredBharatProfiles", {
        authUserId: "asha",
        createdAt: 1,
        displayName: "Account Name asha",
        isPublic: true,
        shareRecentVisits: true,
        shareWishlist: true,
        slug: "asha-old",
        updatedAt: 1,
      });
      const id = await ctx.db.insert("sacredBharatGroups", {
        createdAt: 1,
        inviteCode: "old",
        isArchived: false,
        name: "Family",
        ownerAuthUserId: "asha",
        updatedAt: 1,
      });
      for (const [authUserId, role] of [
        ["asha", "owner"],
        [canonicalId("ravi"), "member"],
      ] as const) {
        await ctx.db.insert("sacredBharatGroupMembers", {
          authUserId,
          groupId: id,
          joinedAt: 1,
          role,
        });
      }
      return id;
    });
    await asha.mutation(api.sacredBharat.markTempleVisited, { templeId: "somnath" });
    await asha.mutation(api.sacredBharat.joinLeaderboard, { name: "Walker" });
    const shown = { displayName: "Walker", score: 120, templeCount: 1 };
    expect(
      await t.query(api.sacredBharat.getPublicPassportBySlug, { slug: "asha-old" })
    ).toMatchObject({ ...shown, rank: 1 });
    const { entries } = await ravi.query(api.sacredBharat.getGroupLeaderboard, { groupId });
    expect(entries[0]).toMatchObject(shown);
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

  test("Could list people until they leave, by one setting, and stop again at once", async () => {
    const t = createHarness();
    const asha = await signIn(t, "asha");
    const ravi = await signIn(t, "ravi");
    LEADERBOARD_POLICY.listedWithoutAsking = true;
    await asha.mutation(api.sacredBharat.markTempleVisited, { templeId: "udupi" });
    await ravi.mutation(api.sacredBharat.joinLeaderboard, { name: "Walker" });
    await ravi.mutation(api.sacredBharat.markTempleVisited, { templeId: "somnath" });
    const names = async () =>
      (await t.query(api.sacredBharat.getLeaderboard, {})).map((entry) => [
        entry.rank,
        entry.displayName,
        entry.score,
      ]);
    expect(await names()).toEqual([
      [1, "Walker", 120],
      [2, "A sacred pilgrim", 70],
    ]);
    expect(await asha.query(api.sacredBharat.getMyLeaderboardRank, {})).toMatchObject({
      rank: 2,
      totalPlayers: 2,
    });

    // Back to asking first: whoever never chose is gone at once, before and after playing on.
    LEADERBOARD_POLICY.listedWithoutAsking = false;
    expect(await names()).toEqual([[1, "Walker", 120]]);
    expect(await asha.query(api.sacredBharat.getMyLeaderboardRank, {})).toBeNull();
    expect(await ravi.query(api.sacredBharat.getMyLeaderboardRank, {})).toMatchObject({
      rank: 1,
      totalPlayers: 1,
    });
    await asha.mutation(api.sacredBharat.markTempleVisited, { templeId: "kedarnath" });
    expect(await names()).toEqual([[1, "Walker", 120]]);
    // Choosing a name still works afterwards.
    await asha.mutation(api.sacredBharat.joinLeaderboard, { name: "Climber" });
    expect(await names()).toEqual([
      [1, "Climber", 190],
      [2, "Walker", 120],
    ]);
  });

  test.each([true, false])(
    "Remembers that a person left, with a profile row or without (%s)",
    async (hasProfile) => {
      const t = createHarness();
      const asha = await signIn(t, "asha", hasProfile);
      await asha.mutation(api.sacredBharat.markTempleVisited, { templeId: "udupi" });
      const refreshOpenBoard = () =>
        t.run(async (ctx) => {
          await refreshLeaderboardEntry(ctx, canonicalId("asha"), NOW, {
            listedWithoutAsking: true,
          });
        });
      LEADERBOARD_POLICY.listedWithoutAsking = true;
      await refreshOpenBoard();
      expect(await t.query(api.sacredBharat.getLeaderboard, {})).toHaveLength(1);
      await asha.mutation(api.sacredBharat.leaveLeaderboard, {});
      await refreshOpenBoard();
      await asha.mutation(api.sacredBharat.markTempleVisited, { templeId: "somnath" });
      expect(await t.query(api.sacredBharat.getLeaderboard, {})).toEqual([]);
      expect(await asha.query(api.sacredBharat.getMyLeaderboardRank, {})).toBeNull();
      await asha.mutation(api.sacredBharat.joinLeaderboard, { name: "Walker" });
      expect(await t.query(api.sacredBharat.getLeaderboard, {})).toMatchObject([
        { displayName: "Walker", score: 190 },
      ]);
    }
  );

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
        optedOut: false,
        passportSlug: null,
        score: 0,
        templeCount: 0,
      });
    });
    expect(await oldRanks()).toBe(0);
    expect(await t.query(api.sacredBharat.getLeaderboard, {})).toHaveLength(1);
    expect((await old.query(api.sacredBharat.getMyProgress, {}))?.templeCount).toBe(1);
  });
});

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

describe("Citius trip stamps", () => {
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

  test("Stay stamps when a note or a date is added, and keep what was written after a refund", async () => {
    const t = createHarness();
    const asha = await signIn(t, "asha");
    await asha.mutation(api.sacredBharat.joinLeaderboard, { name: "Walker" });
    const { bookingId } = await book(t, "asha", KEDAR);
    await sync(t, bookingId);
    const mark = (visit: { note?: string; templeId: string; visitedOn?: string }) =>
      asha.mutation(api.sacredBharat.markTempleVisited, visit);
    await mark({ note: "Snow on the last day", templeId: "kedarnath" });
    const dated = await mark({ templeId: "badrinath", visitedOn: "2026-06-08" });
    expect(dated.visits.map((visit) => visit.source)).toEqual(["citius_booking", "citius_booking"]);
    await sync(t, bookingId);
    expect(await passport(asha)).toEqual({ badrinath: "2026-06-08", kedarnath: "2026-06" });

    await setStatus(t, bookingId, "refunded");
    expect(await passport(asha)).toEqual({});
    await sync(t, bookingId);
    expect(await passport(asha)).toEqual({});
    expect(await t.query(api.sacredBharat.getLeaderboard, {})).toEqual([]);
    // Taking off a place that is not shown changes nothing.
    await asha.mutation(api.sacredBharat.unmarkTempleVisited, { templeId: "kedarnath" });

    // Marked again as their own visit, their words are back and the trip's date is not.
    await mark({ templeId: "kedarnath" });
    const own = await mark({ templeId: "badrinath" });
    await sync(t, bookingId);
    expect(await asha.query(api.sacredBharat.getMyProgress, {})).toEqual(own);
    expect(await passport(asha)).toEqual({ badrinath: "2026-06-08", kedarnath: null });
    expect(own.visits.find((visit) => visit.templeId === "kedarnath")).toMatchObject({
      note: "Snow on the last day",
      source: "self",
    });
  });

  test("Keep the pilgrim's date when another trip takes the stamp over", async () => {
    const t = createHarness();
    const asha = await signIn(t, "asha");
    const first = await book(t, "asha", KEDAR);
    await sync(t, first.bookingId);
    await asha.mutation(api.sacredBharat.markTempleVisited, {
      templeId: "kedarnath",
      visitedOn: "2026-06-07",
    });
    const second = await book(t, "asha", {
      ...KEDAR,
      endDate: "2026-09-10",
      startDate: "2026-09-01",
    });
    await setStatus(t, first.bookingId, "refunded");
    await sync(t, second.bookingId);
    expect(await passport(asha)).toEqual({ badrinath: "2026-09", kedarnath: "2026-06-07" });
  });

  test("A removal that arrives late spares everything saved after the press", async () => {
    const t = createHarness();
    const asha = await signIn(t, "asha");
    const plan = (itemId: string) =>
      asha.mutation(api.sacredBharat.toggleWishlistItem, {
        itemId,
        itemType: "temple",
        planned: true,
      });
    const mark = (templeId: string, visitedOn?: string) =>
      asha.mutation(api.sacredBharat.markTempleVisited, { templeId, visitedOn });
    await mark("konark");
    await mark("somnath", "2019");
    await mark("dwarka");
    await plan("udupi");
    const seen = await seenBy(asha);

    vi.setSystemTime(NOW + 60_000);
    // Another device: a new place, a new date, and one that was taken off and marked again.
    await mark("kedarnath");
    await mark("somnath", "2020");
    await asha.mutation(api.sacredBharat.unmarkTempleVisited, {
      seen: await seenBy(asha),
      templeId: "dwarka",
    });
    await mark("dwarka");
    await plan("tirupati");

    vi.setSystemTime(NOW + 120_000);
    await asha.mutation(api.sacredBharat.unmarkTempleVisited, { seen, templeId: "dwarka" });
    const expected = { dwarka: null, kedarnath: null, somnath: "2020" };
    for (const _press of [1, 2]) {
      const left = await asha.mutation(api.sacredBharat.clearMyPassport, { seen });
      expect(placesOf(left)).toEqual(expected);
      expect(plansOf(left)).toEqual(["temple:tirupati"]);
    }
    const kept = await asha.mutation(api.sacredBharat.toggleWishlistItem, {
      itemId: "tirupati",
      itemType: "temple",
      planned: false,
      seen,
    });
    expect(plansOf(kept)).toEqual(["temple:tirupati"]);
  });

  test("A late mark on top of a newer one does not let the undo after it take both", async () => {
    const t = createHarness();
    const asha = await signIn(t, "asha");
    const seen = await seenBy(asha);
    vi.setSystemTime(NOW + 60_000);
    await asha.mutation(api.sacredBharat.markTempleVisited, { templeId: "konark" });
    await asha.mutation(api.sacredBharat.markTempleVisited, { templeId: "somnath" });
    vi.setSystemTime(NOW + 120_000);
    await asha.mutation(api.sacredBharat.markTempleVisited, {
      change: "late",
      seen,
      templeId: "konark",
    });
    await asha.mutation(api.sacredBharat.mergeGuestProgress, {
      change: "joined",
      seen,
      visits: [{ templeId: "somnath" }, { templeId: "dwarka" }],
    });
    const left = await asha.mutation(api.sacredBharat.clearMyPassport, {
      seen: { ...seen, changes: ["late", "joined"] },
    });
    expect(placesOf(left)).toEqual({ konark: null, somnath: null });
  });

  test("A date chosen later on another device stands against an older one that arrives late", async () => {
    const t = createHarness();
    const asha = await signIn(t, "asha");
    const mark = (visit: {
      change?: string;
      seen?: Seen;
      templeId: string;
      visitedOn?: string | null;
    }) => asha.mutation(api.sacredBharat.markTempleVisited, visit);
    await mark({ templeId: "somnath", visitedOn: "2020" });
    await mark({ templeId: "dwarka", visitedOn: "2015" });
    await mark({ templeId: "udupi" });
    const seen = await seenBy(asha);
    vi.setSystemTime(NOW + 60_000);
    // Another device: a new date, a date taken off, and a mark that says nothing about a date.
    await mark({ templeId: "somnath", visitedOn: "2022" });
    await mark({ templeId: "dwarka", visitedOn: null });
    await mark({ templeId: "udupi" });
    await mark({ templeId: "konark" });

    vi.setSystemTime(NOW + 120_000);
    // The first device, whose choices are older.
    await mark({ change: "a", seen, templeId: "somnath", visitedOn: "2018" });
    await mark({ change: "b", seen, templeId: "dwarka", visitedOn: "2016" });
    await mark({ change: "c", seen, templeId: "udupi", visitedOn: "2011" });
    const late = await mark({ change: "d", seen, templeId: "konark", visitedOn: "2012" });
    expect(placesOf(late)).toEqual({
      dwarka: null,
      konark: "2012",
      somnath: "2022",
      udupi: "2011",
    });

    // Two choices of one page follow each other, although it had not seen the first one saved.
    const own = await mark({
      seen: { ...seen, changes: ["c"] },
      templeId: "udupi",
      visitedOn: "2013",
    });
    expect(placesOf(own)).toMatchObject({ udupi: "2013" });
  });

  test("A guest's passport sent twice does not bring back a date that was changed between", async () => {
    const t = createHarness();
    const asha = await signIn(t, "asha");
    const joined = {
      change: "joined",
      seen: await seenBy(asha),
      visits: [{ templeId: "somnath", visitedOn: "2018" }],
    };
    await asha.mutation(api.sacredBharat.mergeGuestProgress, joined);
    vi.setSystemTime(NOW + 60_000);
    await asha.mutation(api.sacredBharat.markTempleVisited, {
      seen: await seenBy(asha),
      templeId: "somnath",
      visitedOn: "2022",
    });
    vi.setSystemTime(NOW + 120_000);
    const again = await asha.mutation(api.sacredBharat.mergeGuestProgress, joined);
    expect(placesOf(again)).toEqual({ somnath: "2022" });
  });

  test("Starting again after its time is refused and removes nothing", async () => {
    const t = createHarness();
    await expect(t.mutation(api.sacredBharat.readServerTime, {})).rejects.toThrow("UNAUTHORIZED");
    const asha = await signIn(t, "asha");
    await asha.mutation(api.sacredBharat.markTempleVisited, { templeId: "somnath" });
    const seen = await seenBy(asha);
    const until = (await asha.mutation(api.sacredBharat.readServerTime, {})) + 5000;
    vi.setSystemTime(until + 1);
    await expect(asha.mutation(api.sacredBharat.clearMyPassport, { seen, until })).rejects.toThrow(
      "TOO_LATE"
    );
    expect(await passport(asha)).toEqual({ somnath: null });
    vi.setSystemTime(until);
    const left = await asha.mutation(api.sacredBharat.clearMyPassport, { seen, until });
    expect(placesOf(left)).toEqual({});
  });

  test("A change with a name longer than any page gives is refused", async () => {
    const t = createHarness();
    const asha = await signIn(t, "asha");
    const change = "x".repeat(65);
    const calls = [
      asha.mutation(api.sacredBharat.markTempleVisited, { change, templeId: "somnath" }),
      asha.mutation(api.sacredBharat.mergeGuestProgress, { change, visits: [] }),
      asha.mutation(api.sacredBharat.toggleWishlistItem, {
        change,
        itemId: "udupi",
        itemType: "temple",
        planned: true,
      }),
    ];
    for (const result of await Promise.allSettled(calls)) {
      expect(result).toMatchObject({ reason: { data: "INVALID_CHANGE" }, status: "rejected" });
    }
    const longest = { change: "x".repeat(64), templeId: "somnath" };
    expect(placesOf(await asha.mutation(api.sacredBharat.markTempleVisited, longest))).toEqual({
      somnath: null,
    });
  });

  test("A removal takes what the same page saved just before it, seen or not", async () => {
    const t = createHarness();
    const asha = await signIn(t, "asha");
    const seen = { changes: ["mark", "plan", "merge"], version: 0 };
    await asha.mutation(api.sacredBharat.markTempleVisited, { change: "mark", templeId: "konark" });
    await asha.mutation(api.sacredBharat.toggleWishlistItem, {
      change: "plan",
      itemId: "udupi",
      itemType: "temple",
      planned: true,
    });
    await asha.mutation(api.sacredBharat.mergeGuestProgress, {
      change: "merge",
      visits: [{ templeId: "somnath" }],
      wishlist: [{ itemId: "tirupati", itemType: "temple" }],
    });
    await asha.mutation(api.sacredBharat.markTempleVisited, { change: "x", templeId: "dwarka" });
    const left = await asha.mutation(api.sacredBharat.clearMyPassport, { seen });
    expect([placesOf(left), plansOf(left)]).toEqual([{ dwarka: null }, []]);
  });

  test("Starting again empties one passport, its stamps too, and leaves others alone", async () => {
    const t = createHarness();
    await expect(t.mutation(api.sacredBharat.clearMyPassport, { seen: UNSEEN })).rejects.toThrow(
      "UNAUTHORIZED"
    );
    const [asha, ravi, { bookingId }] = await Promise.all([
      signIn(t, "asha"),
      signIn(t, "ravi"),
      book(t, "asha", KEDAR),
    ]);
    await sync(t, bookingId);
    const draft = {
      visits: [{ templeId: "somnath", visitedOn: "2019" }],
      wishlist: [
        { itemId: "udupi", itemType: "temple" as const },
        { itemId: "twelve-jyotirlingas", itemType: "trail" as const },
      ],
    };
    await Promise.all(
      [asha, ravi].map((pilgrim) => pilgrim.mutation(api.sacredBharat.mergeGuestProgress, draft))
    );
    await asha.mutation(api.sacredBharat.joinLeaderboard, { name: "Walker" });

    const seen = await seenBy(asha);
    const cleared = await asha.mutation(api.sacredBharat.clearMyPassport, { seen });
    expect([placesOf(cleared), plansOf(cleared)]).toEqual([{}, []]);
    await asha.mutation(api.sacredBharat.clearMyPassport, { seen });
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

describe("Any mix of trips, notes, refunds and old rows", () => {
  const PLACES = ["kedarnath", "badrinath", "mahakaleshwar", "udupi"];
  const OLD_DATES = [
    undefined,
    "March 2019",
    "2018",
    "2019-03-04T00:00:00.000Z",
    "after the flood",
  ];
  type Random = (below: number) => number;
  const randomFrom = (seed: number): Random => {
    let state = seed;
    return (below) => {
      state = (state * 48_271) % 2_147_483_647;
      return state % below;
    };
  };

  /** The rules in their plainest form, kept beside the real functions. */
  class Model {
    readonly own = new Set<string>();
    readonly removed = new Set<string>();
    readonly trips: {
      bookingId: Id<"bookings">;
      isConfirmed: boolean;
      isSynced: boolean;
      places: string[];
    }[] = [];
    /** Every text the pilgrim wrote and has not written over. */
    readonly written = new Map<string, Set<string>>(PLACES.map((place) => [place, new Set()]));

    isStamped(place: string) {
      return this.trips.some(
        (trip) => trip.isSynced && trip.isConfirmed && trip.places.includes(place)
      );
    }
    isShown(place: string) {
      return this.own.has(place) || (this.isStamped(place) && !this.removed.has(place));
    }
    claim(place: string) {
      this.own.add(place);
      this.removed.delete(place);
    }
    write(place: string, text?: string | null) {
      if (text) {
        this.written.get(place)?.add(text);
      }
    }
    /** Only what could be read in the same field is written over. */
    writeOver(place: string, readable: string | null | undefined, text: string) {
      for (const old of [...(this.written.get(place) ?? [])]) {
        if (holds(readable, old)) {
          this.written.get(place)?.delete(old);
        }
      }
      this.write(place, text);
    }
    takeOff(place: string) {
      if (this.isShown(place)) {
        this.own.delete(place);
        this.written.get(place)?.clear();
        if (this.isStamped(place)) {
          this.removed.add(place);
        }
      }
    }
    forgetRemovedStamps() {
      for (const place of [...this.removed]) {
        if (!this.isStamped(place)) {
          this.removed.delete(place);
        }
      }
    }
  }

  /** What the first tracker may have left, two rows for one place included. */
  async function seedOldRows(t: Harness, model: Model, random: Random) {
    for (const templeId of ["ujjain", "mahakaleshwar", "udupi"].filter(() => random(3) > 0)) {
      const place = templeId === "ujjain" ? "mahakaleshwar" : templeId;
      const row = {
        note: random(2) ? `Old note ${templeId}` : undefined,
        visitedAt: random(9),
        visitedOn: OLD_DATES[random(OLD_DATES.length)],
      };
      await t.run(async (ctx) => {
        await ctx.db.insert("sacredBharatVisits", {
          authUserId: canonicalId("asha"),
          templeId,
          ...row,
        });
      });
      model.claim(place);
      model.write(place, row.note);
      model.write(place, row.visitedOn?.replace("T00:00:00.000Z", ""));
    }
  }

  async function edit(
    pilgrim: Pilgrim,
    model: Model,
    place: string,
    visit: { note: string } | { visitedOn: string }
  ) {
    const before = await pilgrim.query(api.sacredBharat.getMyProgress, {});
    const current = before?.visits.find((each) => each.templeId === place);
    await pilgrim.mutation(api.sacredBharat.markTempleVisited, { templeId: place, ...visit });
    if ("note" in visit) {
      model.writeOver(place, current?.note, visit.note);
    } else {
      model.writeOver(place, current?.visitedOn, visit.visitedOn);
    }
    if (!model.isShown(place)) {
      model.claim(place);
    }
  }

  async function changeTrip(t: Harness, model: Model, random: Random) {
    const trip = model.trips[random(model.trips.length)];
    trip.isConfirmed = !trip.isConfirmed;
    await setStatus(t, trip.bookingId, trip.isConfirmed ? "confirmed" : "refunded");
    await syncAll(t, model);
  }

  async function syncAll(t: Harness, model: Model) {
    for (const each of model.trips) {
      await sync(t, each.bookingId);
      each.isSynced = true;
    }
    model.forgetRemovedStamps();
  }

  async function takeStep(t: Harness, pilgrim: Pilgrim, model: Model, random: Random) {
    const place = PLACES[random(PLACES.length)];
    const steps = [
      () => edit(pilgrim, model, place, { note: `Note ${random(999)}` }),
      () => edit(pilgrim, model, place, { visitedOn: `20${10 + random(9)}-0${1 + random(9)}-11` }),
      async () => {
        await pilgrim.mutation(api.sacredBharat.markTempleVisited, { templeId: place });
        model.claim(place);
      },
      async () => {
        await pilgrim.mutation(api.sacredBharat.unmarkTempleVisited, { templeId: place });
        model.takeOff(place);
      },
      async () => {
        const draft = { visits: [{ templeId: place }] };
        await Promise.all([
          pilgrim.mutation(api.sacredBharat.mergeGuestProgress, draft),
          pilgrim.mutation(api.sacredBharat.mergeGuestProgress, draft),
        ]);
        model.claim(place);
      },
      () => changeTrip(t, model, random),
      () => changeTrip(t, model, random),
    ];
    await steps[random(steps.length)]();
  }

  async function expectSame(t: Harness, pilgrim: Pilgrim, model: Model) {
    const progress = await pilgrim.query(api.sacredBharat.getMyProgress, {});
    expect([...(progress?.visitedTempleIds ?? [])].sort(byText)).toEqual(
      PLACES.filter((place) => model.isShown(place)).sort(byText)
    );
    const board = await t.query(api.sacredBharat.getLeaderboard, {});
    expect(board.map((entry) => entry.score)).toEqual(progress?.score ? [progress.score] : []);
    const rows = await visitRows(t);
    for (const [place, texts] of model.written) {
      const saved = JSON.stringify(
        rows.filter((row) => (row.templeId === "ujjain" ? "mahakaleshwar" : row.templeId) === place)
      );
      expect([place, [...texts].filter((text) => !holds(saved, text))]).toEqual([place, []]);
    }
  }

  test.each(Array.from({ length: 16 }, (_, index) => index + 1))(
    "Shows own visits and standing trips only, and loses nothing written (seed %i)",
    async (seed) => {
      const t = createHarness();
      const random = randomFrom(seed * 15_485_863);
      const asha = await signIn(t, "asha");
      await asha.mutation(api.sacredBharat.joinLeaderboard, { name: "Walker" });
      const model = new Model();
      await seedOldRows(t, model, random);
      for (const [endDate, places] of [
        ["2026-06-10", ["kedarnath", "badrinath"]],
        ["2026-09-10", ["kedarnath", "udupi", "mahakaleshwar"]],
      ] as const) {
        const { bookingId } = await book(t, "asha", {
          endDate,
          sacredSiteIds: [...places],
          startDate: "2026-06-01",
        });
        model.trips.push({ bookingId, isConfirmed: true, isSynced: false, places: [...places] });
      }
      // Start with stamps on the passport, so that most seeds write on one before a refund.
      await syncAll(t, model);
      for (let step = 0; step < 30; step += 1) {
        await takeStep(t, asha, model, random);
        await expectSame(t, asha, model);
      }
    }
  );
});
