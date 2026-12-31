import aggregateTest from "@convex-dev/aggregate/test";
import type { WithoutSystemFields } from "convex/server";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import schema from "./schema";
import { modules } from "./test.setup";

// Synthetic test-domain staff only.
const ISSUER = "https://auth.citius.test";
const NOW = new Date("2026-03-30T06:00:00.000Z");

function identity(subject: string, email = `${subject}@citius.test`) {
  return { email, issuer: ISSUER, name: subject, subject, tokenIdentifier: `${ISSUER}|${subject}` };
}

type StaffSeed = "linked" | "unlinked" | "none" | "inactive";

async function seededHarness(seed: StaffSeed) {
  const t = convexTest({ modules, schema, transactionLimits: true });
  if (seed !== "none") {
    const member: WithoutSystemFields<Doc<"staffUsers">> = {
      active: seed !== "inactive",
      createdAt: NOW.getTime(),
      email: "asha@citius.test",
      emailNormalized: "asha@citius.test",
      name: "Asha",
      roles: ["Sales"],
      updatedAt: NOW.getTime(),
    };
    if (seed === "linked" || seed === "inactive") {
      member.authUserId = `${ISSUER}|asha`;
    }
    await t.run(async (ctx) => {
      await ctx.db.insert("staffUsers", member);
    });
  }
  return t;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("Portal sign-in bootstrap in one call", () => {
  test.each(["linked", "unlinked", "none", "inactive"] satisfies StaffSeed[])(
    "matches sync-then-read access for a %s staff record",
    async (seed) => {
      const before = await seededHarness(seed);
      const asBefore = before.withIdentity(identity("asha"));
      await asBefore.mutation(api.authSync.syncMyAuthIdentity, {});
      const expected = await asBefore.query(api.crm.staff.getMyPortalAccess, {});

      const after = await seededHarness(seed);
      const asAfter = after.withIdentity(identity("asha"));
      const combined = await asAfter.mutation(api.authSync.syncMyPortalAccess, {});

      expect(combined).toEqual(expected);
      // The sync's writes landed too: a later read agrees.
      expect(await asAfter.query(api.crm.staff.getMyPortalAccess, {})).toEqual(expected);
    }
  );

  test("Lets linked active staff into the portal and refuses a signed-out call", async () => {
    const t = await seededHarness("linked");
    const access = await t
      .withIdentity(identity("asha"))
      .mutation(api.authSync.syncMyPortalAccess, {});
    expect(access.allowed).toBe(true);
    await expect(t.mutation(api.authSync.syncMyPortalAccess, {})).rejects.toThrow("UNAUTHORIZED");
  });
});

describe("Pages opened by somebody already known", () => {
  const HOUR = 60 * 60 * 1000;
  const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

  async function visitor() {
    const t = convexTest({ modules, schema, transactionLimits: true });
    aggregateTest.register(t, "sacredBharatLeaderboardRanks");
    const asAsha = t.withIdentity(identity("asha"));
    await asAsha.mutation(api.userProfiles.ensureMyProfile, {});
    const rows = () =>
      t.run(async (ctx) => ({
        entries: await ctx.db.query("sacredBharatLeaderboardSummaries").collect(),
        profiles: await ctx.db.query("userProfiles").collect(),
      }));
    const openPages = () =>
      Promise.all([
        ...Array.from({ length: 4 }, () => asAsha.mutation(api.authSync.syncMyPortalAccess, {})),
        ...Array.from({ length: 4 }, () => asAsha.mutation(api.userProfiles.ensureMyProfile, {})),
      ]);
    return { asAsha, openPages, rows, t };
  }

  test("Change neither the profile nor the leaderboard entry within a day", async () => {
    const { asAsha, openPages, rows } = await visitor();
    await asAsha.mutation(api.sacredBharat.markTempleVisited, { templeId: "kedarnath" });
    await asAsha.mutation(api.sacredBharat.joinLeaderboard, { name: "Walker" });
    const before = await rows();
    expect(before.entries).toHaveLength(1);
    later(23 * HOUR);
    await openPages();
    expect(await rows()).toEqual(before);
  });

  test("Bring an outdated leaderboard entry up to date without touching the profile", async () => {
    const { asAsha, openPages, rows, t } = await visitor();
    await asAsha.mutation(api.sacredBharat.joinLeaderboard, { name: "Walker" });
    const before = await rows();
    await t.run(async (ctx) => {
      await ctx.db.insert("sacredBharatVisits", {
        authUserId: "asha",
        templeId: "kedarnath",
        visitedAt: 1,
      });
    });
    later(HOUR);
    await openPages();
    const after = await rows();
    expect(after.entries).toMatchObject([{ displayName: "Walker", templeCount: 1 }]);
    expect(after.profiles).toEqual(before.profiles);
  });

  test("Carry a changed name and email to the profile at once", async () => {
    const { rows, t } = await visitor();
    later(HOUR);
    await t
      .withIdentity({ ...identity("asha", "asha.new@citius.test"), name: "Asha New" })
      .mutation(api.authSync.syncMyPortalAccess, {});
    expect((await rows()).profiles).toMatchObject([
      {
        email: "asha.new@citius.test",
        emailNormalized: "asha.new@citius.test",
        name: "Asha New",
        updatedAt: Date.now(),
      },
    ]);
  });

  test("Keep the account active for the deletion of inactive accounts", async () => {
    vi.stubEnv("MIGRATION_SECRET", "synthetic-secret");
    const { openPages, rows, t } = await visitor();
    const outcomes = async () =>
      (
        await t.query(internal.crm.retention.customerAccounts.dryRun, {
          asOf: Date.now(),
          cursor: null,
          secret: "synthetic-secret",
        })
      ).counts;
    // Four years later the person has never signed in again, only opened pages.
    later(4 * 365 * 24 * HOUR);
    for (let visit = 0; visit < 5; visit += 1) {
      await openPages();
      expect(await outcomes()).toEqual({ kept_active: 1 });
      const [profile] = (await rows()).profiles;
      expect(Date.now() - profile.updatedAt).toBeLessThanOrEqual(24 * HOUR);
      later(13 * HOUR);
    }
  });
});
