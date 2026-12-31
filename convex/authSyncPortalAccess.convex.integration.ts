import aggregateTest from "@convex-dev/aggregate/test";
import type { WithoutSystemFields } from "convex/server";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import betterAuthSchema from "./betterAuth/schema";
import { eraseCustomerAccount } from "./lib/accountErasure";
import schema from "./schema";
import { modules } from "./test.setup";

const betterAuthModules = import.meta.glob(["./betterAuth/**/*.ts", "!./betterAuth/**/*.test.ts"]);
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

  test("Leave a name the person typed, and still stamp the profile once after a day", async () => {
    const { asAsha, openPages, rows } = await visitor();
    await asAsha.mutation(api.userProfiles.updateMyProfile, { name: "Asha Typed" });
    const before = await rows();
    expect(before.profiles).toMatchObject([{ name: "Asha Typed", nameTypedAt: Date.now() }]);
    later(23 * HOUR);
    await openPages();
    expect(await rows()).toEqual(before);
    later(2 * HOUR);
    await openPages();
    expect((await rows()).profiles).toEqual([{ ...before.profiles[0], updatedAt: Date.now() }]);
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
    const stamps = new Set<number>();
    for (let visit = 0; visit < 12; visit += 1) {
      await openPages();
      expect(await outcomes()).toEqual({ kept_active: 1 });
      const [profile] = (await rows()).profiles;
      expect(Date.now() - profile.updatedAt).toBeLessThanOrEqual(24 * HOUR);
      stamps.add(profile.updatedAt);
      later(13 * HOUR);
    }
    // Six days with a visit every 13 hours: only every second visit is over a day after the stamp.
    expect(stamps.size).toBe(6);
  });
});

describe("A sign-in reported by Better Auth, which knows only the bare user id", () => {
  const canonicalOf = (subject: string) => `${ISSUER}|${subject}`;
  const hookFor = (subject: string, changes: { email?: string; name?: string } = {}) => ({
    authUserId: subject,
    email: `${subject}@citius.test`,
    name: subject,
    ...changes,
  });
  const harness = () => convexTest({ modules, schema, transactionLimits: true });
  type Harness = ReturnType<typeof harness>;
  const profilesOf = (t: Harness) =>
    t.run(async (ctx) => await ctx.db.query("userProfiles").collect());
  const openPage = (t: Harness, subject: string) =>
    t.withIdentity(identity(subject)).mutation(api.authSync.syncMyPortalAccess, {});

  test("Stamps the stored profile, with a changed name and email, and adds no second one", async () => {
    const t = harness();
    await openPage(t, "asha");
    const [{ _id }] = await profilesOf(t);
    vi.setSystemTime(Date.now() + 60_000);
    await t.mutation(internal.authSync.syncFromIdentity, hookFor("asha"));
    expect(await profilesOf(t)).toMatchObject([
      { _id, authUserId: canonicalOf("asha"), updatedAt: Date.now() },
    ]);
    const changed = { email: "asha.new@citius.test", name: "Asha New" };
    await t.mutation(internal.authSync.syncFromIdentity, hookFor("asha", changed));
    expect(await profilesOf(t)).toMatchObject([
      { _id, ...changed, authUserId: canonicalOf("asha"), emailNormalized: changed.email },
    ]);
  });

  test("Joins a second profile that an earlier sign-in left", async () => {
    const t = harness();
    await openPage(t, "asha");
    await t.run(async (ctx) => {
      await ctx.db.insert("userProfiles", {
        authUserId: "asha",
        createdAt: NOW.getTime() + 1,
        email: "asha@citius.test",
        emailNormalized: "asha@citius.test",
        name: "asha",
        phoneNumber: "+910000000000",
        updatedAt: NOW.getTime() + 1,
      });
    });
    await t.mutation(internal.authSync.syncFromIdentity, hookFor("asha"));
    expect(await profilesOf(t)).toMatchObject([
      { authUserId: canonicalOf("asha"), phoneNumber: "+910000000000" },
    ]);
  });

  test("Never puts two people on one profile, even with the same email", async () => {
    const t = harness();
    await openPage(t, "asha");
    await openPage(t, "bela");
    await t.mutation(
      internal.authSync.syncFromIdentity,
      hookFor("bela", { email: "asha@citius.test" })
    );
    const owners = (await profilesOf(t)).map(({ authUserId, name }) => ({ authUserId, name }));
    expect(owners).toEqual([
      { authUserId: canonicalOf("asha"), name: "asha" },
      { authUserId: canonicalOf("bela"), name: "bela" },
    ]);
  });

  test.each(["quarantined", "several", "none", "no profile"] as const)(
    "Stays with the bare id when the link is not usable: %s",
    async (state) => {
      const t = harness();
      await openPage(t, "asha");
      await t.run(async (ctx) => {
        const [[link], [profile]] = await Promise.all([
          ctx.db.query("authIdentityLinks").collect(),
          ctx.db.query("userProfiles").collect(),
        ]);
        if (state === "quarantined") {
          await ctx.db.patch("authIdentityLinks", link._id, { status: "quarantined" });
        } else if (state === "several") {
          await ctx.db.insert("authIdentityLinks", {
            canonicalAuthUserId: canonicalOf("other"),
            createdAt: 1,
            legacyAuthUserId: "asha",
            status: "linked",
            updatedAt: 1,
          });
        } else if (state === "none") {
          await ctx.db.delete("authIdentityLinks", link._id);
        } else {
          await ctx.db.delete("userProfiles", profile._id);
        }
      });
      const before = await profilesOf(t);
      await t.mutation(internal.authSync.syncFromIdentity, hookFor("asha"));
      const after = await profilesOf(t);
      expect(after.slice(0, before.length)).toEqual(before);
      expect(after.slice(before.length)).toMatchObject([{ authUserId: "asha" }]);
    }
  );

  test("Brings nothing back for somebody whose account was deleted", async () => {
    const t = harness();
    t.registerComponent("betterAuth", betterAuthSchema, betterAuthModules);
    await openPage(t, "asha");
    const [old] = await profilesOf(t);
    await t.run(async (ctx) => {
      await eraseCustomerAccount(ctx, {
        betterAuthUserIds: [],
        entitlements: "revoke",
        identityIds: [canonicalOf("asha"), "asha"],
        loginEmails: ["asha@citius.test"],
        now: Date.now(),
        tombstone: "deleted-account:test",
      });
    });
    expect(await profilesOf(t)).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query("authIdentityLinks").collect())).toEqual([]);
    // The same email signs up again and gets a new user id.
    await t.mutation(
      internal.authSync.syncFromIdentity,
      hookFor("asha-again", { email: "asha@citius.test" })
    );
    const [profile, ...others] = await profilesOf(t);
    expect(others).toEqual([]);
    expect(profile).toMatchObject({ authUserId: "asha-again", phoneNumber: "" });
    expect(profile._id).not.toBe(old._id);
  });
});
