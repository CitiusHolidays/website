import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import betterAuthSchema from "./betterAuth/schema";
import { actor, addTraveller, harness, NOW, seed as seedTrip, tripAs } from "./crm/appTrip.fixture";
import { eraseCustomerAccount } from "./lib/accountErasure";
import { hashTripInviteToken } from "./lib/customerTripInvites";

// Staff take a customer's trip away and give it back (F044). Synthetic data only.

const ISSUER = "https://day-plans.test";
type Harness = ReturnType<typeof harness>;
type Seeded = Awaited<ReturnType<typeof seedTrip>>;
const betterAuthModules = import.meta.glob(["./betterAuth/**/*.ts", "!./betterAuth/**/*.test.ts"]);
const CONTROL = "crm.customer_trip_access" as const;

const TAKEN = "Left the company";
const GIVEN = "Back on the trip";
const TAKEN_AWAY = "access was taken away";
const ONE_PAGE = { cursor: null, numItems: 20 };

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

const customer = (t: Harness, key: string) =>
  t.withIdentity({
    email: `${key}@example.test`,
    issuer: ISSUER,
    subject: key,
    tokenIdentifier: `${ISSUER}|${key}`,
  });

const ops = (t: Harness) => actor(t, "ops-head");

const people = (t: Harness, jobCardId: Id<"jobCards">) =>
  ops(t).query(api.customerTripAccess.listForJobCard, { jobCardId });

const takeAway = (t: Harness, tripId: Id<"customerJourneyEntitlements">, wrongPerson = false) =>
  ops(t).mutation(api.customerTripAccess.takeAway, { reason: TAKEN, tripId, wrongPerson });

const giveBack = (t: Harness, holdId: Id<"customerTripAccessHolds">) =>
  ops(t).mutation(api.customerTripAccess.giveBack, { holdId, reason: GIVEN });

async function link(t: Harness, jobCardId: Id<"jobCards">, travellerId: Id<"travellers">, n = 1) {
  const token = `${String(n).padStart(3, "0")}${"A".repeat(40)}`;
  await ops(t).mutation(api.customerTripInvites.createInvites, {
    channel: "link",
    invites: [{ tokenHash: await hashTripInviteToken(token), travellerId }],
    jobCardId,
  });
  return token;
}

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

/** A Sales grant on the trip's Query, which also opens the website's Account page. */
async function salesGrant(t: Harness, { jobCardId }: Seeded, key: string, email: string) {
  const ids = await t.run(async (ctx) => {
    const queryId = await ctx.db.insert("queries", {
      clientName: "Synthetic Dealers Meet",
      contractingStatus: "Order Confirmed",
      createdAt: NOW,
      createdBy: "synthetic",
      paxCount: 2,
      queryCode: "Q-ACCESS-01",
      queryType: "MICE",
      salesStatus: "Order Confirmed",
      travelType: "Domestic Travel",
      updatedAt: NOW,
    });
    const job = await ctx.db.get("jobCards", jobCardId);
    if (!job?.proposalId) {
      throw new Error("The seeded trip has no Proposal");
    }
    const offerId = await ctx.db.insert("confirmedOffers", {
      airfarePerPax: 1,
      confirmedPax: 2,
      createdAt: NOW,
      createdBy: "synthetic",
      landCostPerPax: 1,
      profitPerPax: 1,
      proposalId: job.proposalId,
      queryId,
      sellingPricePerPax: 1000,
      travelStartDate: "2026-12-09",
      updatedAt: NOW,
      visaCostPerPax: 1,
    });
    await ctx.db.patch("queries", queryId, { confirmedOfferId: offerId });
    await ctx.db.patch("jobCards", jobCardId, { queryId });
    const profileId = await ctx.db.insert("userProfiles", {
      authUserId: `${ISSUER}|${key}`,
      createdAt: NOW,
      email,
      emailNormalized: email,
      name: "Synthetic Organiser",
      updatedAt: NOW,
    });
    return { profileId, queryId };
  });
  const grant = () =>
    actor(t, "sales").mutation(api.customerConfirmedTrips.grantConfirmedTripEntitlement, {
      accountHolderProfileId: ids.profileId,
      queryId: ids.queryId,
      role: "organizer",
    });
  const website = async () => {
    const { page } = await customer(t, key).query(
      api.customerConfirmedTrips.getMyConfirmedTripPackets,
      { paginationOpts: ONE_PAGE }
    );
    return page.length;
  };
  return { grant, website };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("taking a trip away", () => {
  test("the person is out at the next request, and only that person", async () => {
    const t = harness();
    const { jobCardId, tripOf } = await seed(t);
    expect(await tripAs(t, "asha", tripOf.asha)).not.toBeNull();
    await takeAway(t, tripOf.asha);
    expect(await tripAs(t, "asha", tripOf.asha)).toBeNull();
    expect(
      await actor(t, "asha").query(api.customerApp.listMyTrips, { referenceNow: NOW })
    ).toEqual([]);
    expect(await tripAs(t, "ravi", tripOf.ravi)).not.toBeNull();
    expect(await people(t, jobCardId)).toMatchObject({
      canChange: true,
      open: [{ name: "ravi" }],
      taken: [{ by: "Synthetic Ops Head", name: "asha", reason: TAKEN, takenAt: NOW }],
    });
  });

  test("a second grant does not leave them in, whichever one is taken away", async () => {
    const t = harness();
    const { jobCardId, tripOf } = await seed(t);
    const older = await anotherGrant(t, tripOf.asha, { createdAt: NOW - 1 });
    const names = (await people(t, jobCardId)).open.map(({ name }) => name);
    expect(names).toEqual(["asha", "asha", "ravi"]);
    await takeAway(t, older);
    expect(await tripAs(t, "asha", older)).toBeNull();
    expect(await tripAs(t, "asha", tripOf.asha)).toBeNull();
  });

  test("a grant that turns up later opens nothing", async () => {
    const t = harness();
    const { tripOf } = await seed(t);
    await takeAway(t, tripOf.asha);
    const [late, other] = await Promise.all([
      anotherGrant(t, tripOf.asha),
      anotherGrant(t, tripOf.asha, { authUserId: `${ISSUER}|asha-home` }),
    ]);
    expect(await tripAs(t, "asha", late)).toBeNull();
    const second = await customer(t, "asha-home").query(api.customerApp.getMyTrip, {
      referenceNow: NOW,
      tripId: other,
    });
    expect(second).toBeNull();
  });

  test("every sign-in address that holds the traveller is out", async () => {
    const t = harness();
    const { tripOf } = await seed(t);
    const home = await anotherGrant(t, tripOf.asha, { authUserId: `${ISSUER}|asha-home` });
    await takeAway(t, tripOf.asha);
    const read = await customer(t, "asha-home").query(api.customerApp.getMyTrip, {
      referenceNow: NOW,
      tripId: home,
    });
    expect(read).toBeNull();
  });

  test("an unused invite ends, and no new one is made or accepted", async () => {
    const t = harness();
    const { jobCardId, travellerOf, tripOf } = await seed(t);
    const token = await link(t, jobCardId, travellerOf.asha);
    await takeAway(t, tripOf.asha);
    await expect(
      customer(t, "asha-home").mutation(api.customerApp.claimInvite, { token })
    ).rejects.toThrow("TRIP_INVITE_INVALID");
    await expect(link(t, jobCardId, travellerOf.asha, 2)).rejects.toThrow(TAKEN_AWAY);
    const { skipped } = await ops(t).query(api.customerTripInviteEmails.preview, {
      jobCardId,
      travellerIds: [travellerOf.asha],
    });
    expect(skipped).toMatchObject([{ reason: "access_taken_away" }]);
  });

  test("their account cannot come back in as another traveller of the trip", async () => {
    const t = harness();
    const { jobCardId, tripOf } = await seed(t);
    const meera = await addTraveller(t, jobCardId, { fullName: "Meera" });
    await takeAway(t, tripOf.asha);
    const token = await link(t, jobCardId, meera);
    await expect(actor(t, "asha").mutation(api.customerApp.claimInvite, { token })).rejects.toThrow(
      "TRIP_INVITE_INVALID"
    );
  });

  test("it also closes the website page, and Sales cannot reopen it", async () => {
    const t = harness();
    const seeded = await seed(t);
    const { grant, website } = await salesGrant(t, seeded, "organiser", "organiser@example.test");
    const { entitlementId } = await grant();
    expect(await website()).toBe(1);
    await takeAway(t, entitlementId);
    expect(await website()).toBe(0);
    await expect(grant()).rejects.toThrow(TAKEN_AWAY);
    expect(await website()).toBe(0);
  });

  test("the same person's Sales grant under the traveller's email goes too", async () => {
    const t = harness();
    const seeded = await seed(t);
    await t.run((ctx) =>
      ctx.db.patch("travellers", seeded.travellerOf.asha, { email: "Asha.Home@example.test" })
    );
    const { grant, website } = await salesGrant(t, seeded, "asha-home", "asha.home@example.test");
    await grant();
    await takeAway(t, seeded.tripOf.asha);
    expect(await website()).toBe(0);
    await expect(grant()).rejects.toThrow(TAKEN_AWAY);
  });

  test("the wrong person is shut out and the traveller can still be invited", async () => {
    const t = harness();
    const { jobCardId, travellerOf, tripOf } = await seed(t);
    await takeAway(t, tripOf.asha, true);
    const token = await link(t, jobCardId, travellerOf.asha);
    await expect(actor(t, "asha").mutation(api.customerApp.claimInvite, { token })).rejects.toThrow(
      "TRIP_INVITE_INVALID"
    );
    const { tripId } = await customer(t, "right").mutation(api.customerApp.claimInvite, { token });
    expect(tripId).toBeTruthy();
    const { taken } = await people(t, jobCardId);
    // The right person holds the traveller now: giving it back would let two people in as one.
    await expect(giveBack(t, taken[0].holdId)).rejects.toThrow("Someone else");
  });
});

describe("giving it back", () => {
  test("the same trip opens again, with who did it and why on record", async () => {
    const t = harness();
    const { jobCardId, tripOf } = await seed(t);
    await takeAway(t, tripOf.asha);
    const [held] = (await people(t, jobCardId)).taken;
    vi.setSystemTime(NOW + 1000);
    await giveBack(t, held.holdId);
    expect(await tripAs(t, "asha", tripOf.asha)).not.toBeNull();
    expect((await people(t, jobCardId)).taken).toEqual([]);
    const kept = await t.run((ctx) => ctx.db.query("customerTripAccessHolds").collect());
    expect(kept).toMatchObject([
      { givenBackAt: NOW + 1000, givenBackReason: GIVEN, takenReason: TAKEN },
    ]);
    const log = await t.run((ctx) => ctx.db.query("activityLogs").collect());
    // The history of a Job Card is read by more people than this list.
    expect(log.map(({ message }) => message).join(" ")).not.toContain(TAKEN);
  });

  test("a second press changes nothing", async () => {
    const t = harness();
    const { jobCardId, tripOf } = await seed(t);
    await takeAway(t, tripOf.asha);
    await takeAway(t, tripOf.asha);
    const { taken } = await people(t, jobCardId);
    expect(taken).toHaveLength(1);
    await giveBack(t, taken[0].holdId);
    await giveBack(t, taken[0].holdId);
    expect(await tripAs(t, "asha", tripOf.asha)).not.toBeNull();
  });

  test("a grant that had ended before stays ended", async () => {
    const t = harness();
    const { jobCardId, tripOf } = await seed(t);
    const ended = await anotherGrant(t, tripOf.asha, { revokedAt: NOW - 5000 });
    await takeAway(t, tripOf.asha);
    await giveBack(t, (await people(t, jobCardId)).taken[0].holdId);
    const row = await t.run((ctx) => ctx.db.get("customerJourneyEntitlements", ended));
    expect(row?.revokedAt).toBe(NOW - 5000);
  });
});

describe("who may", () => {
  test.each(["tm", "ops-other", "sales"] as const)("%s cannot take it away", async (who) => {
    const t = harness();
    const { tripOf } = await seed(t);
    await expect(
      actor(t, who).mutation(api.customerTripAccess.takeAway, {
        reason: TAKEN,
        tripId: tripOf.ravi,
        wrongPerson: false,
      })
    ).rejects.toThrow(/FORBIDDEN|no longer has the trip|Job Card not found/);
    expect(await tripAs(t, "ravi", tripOf.ravi)).not.toBeNull();
  });

  test("a reason is needed", async () => {
    const t = harness();
    const { tripOf } = await seed(t);
    await expect(
      ops(t).mutation(api.customerTripAccess.takeAway, {
        reason: "  ",
        tripId: tripOf.asha,
        wrongPerson: false,
      })
    ).rejects.toThrow("reason");
  });

  test("a customer reads nothing here", async () => {
    const t = harness();
    const { jobCardId } = await seed(t);
    await expect(
      actor(t, "asha").query(api.customerTripAccess.listForJobCard, { jobCardId })
    ).rejects.toThrow(/FORBIDDEN|UNAUTHORIZED|Unauthorized|staff/i);
  });
});

describe("what stays when the person or trip is deleted", () => {
  test("a deleted traveller's account is still shut out", async () => {
    const t = harness();
    const { jobCardId, travellerOf, tripOf } = await seed(t);
    await takeAway(t, tripOf.asha);
    await ops(t).mutation(api.crm.travellers.remove, { travellerId: travellerOf.asha });
    await t.finishAllScheduledFunctions(() => vi.runAllTimers());
    const again = await addTraveller(t, jobCardId, { fullName: "Asha" });
    const token = await link(t, jobCardId, again);
    await expect(actor(t, "asha").mutation(api.customerApp.claimInvite, { token })).rejects.toThrow(
      "TRIP_INVITE_INVALID"
    );
  });

  test("deleting the traveller leaves the account shut out and forgets who the traveller was", async () => {
    const t = harness();
    const { travellerOf, tripOf } = await seed(t);
    const [grant] = await t.run(async (ctx) => [
      await ctx.db.get("customerJourneyEntitlements", tripOf.asha),
    ]);
    await takeAway(t, tripOf.asha);
    await ops(t).mutation(api.crm.travellers.remove, { travellerId: travellerOf.asha });
    const [hold] = await t.run((ctx) => ctx.db.query("customerTripAccessHolds").collect());
    // What staff wrote can name the person, so it goes with them.
    expect(hold.takenReason).toBe("");
    expect(hold.travellerId).toBeUndefined();
    expect(hold.authUserIds).toContain(grant?.authUserId);
  });

  test("deleting the account takes its sign-in, its trip and the reason off the record, which stays", async () => {
    const t = harness();
    t.registerComponent("betterAuth", betterAuthSchema, betterAuthModules);
    const { tripOf } = await seed(t);
    const account = await t.run(
      async (ctx) => (await ctx.db.get("customerJourneyEntitlements", tripOf.asha))?.authUserId
    );
    await takeAway(t, tripOf.asha);
    await t.run((ctx) =>
      eraseCustomerAccount(ctx, {
        betterAuthUserIds: [],
        entitlements: "revoke",
        identityIds: [account ?? "", "asha"],
        loginEmails: ["asha@example.test"],
        now: NOW,
        tombstone: "deleted-account",
      })
    );
    const [hold] = await t.run((ctx) => ctx.db.query("customerTripAccessHolds").collect());
    expect(hold).toMatchObject({
      authUserIds: [],
      emails: [],
      endedTripIds: [],
      takenByName: "Synthetic Ops Head",
      takenReason: "",
    });
  });

  test("deleting the Job Card deletes the record", async () => {
    const t = harness();
    const { jobCardId, tripOf } = await seed(t);
    await takeAway(t, tripOf.asha);
    await ops(t).mutation(api.crm.jobCards.remove, { jobCardId });
    await t.finishAllScheduledFunctions(() => vi.runAllTimers());
    expect(await t.run((ctx) => ctx.db.query("customerTripAccessHolds").collect())).toEqual([]);
  });
});

describe("the switch", () => {
  test("is off until an Admin switches it on: nobody's trip changes", async () => {
    const t = harness();
    const { jobCardId, tripOf } = await seedTrip(t);
    expect(await people(t, jobCardId)).toEqual({ canChange: false, open: [], taken: [] });
    await expect(takeAway(t, tripOf.asha)).rejects.toThrow("switched off");
    expect(await tripAs(t, "asha", tripOf.asha)).not.toBeNull();
  });

  test("switched off again, a trip taken away stays away", async () => {
    const t = harness();
    const { jobCardId, tripOf } = await seed(t);
    expect((await people(t, jobCardId)).canChange).toBe(true);
    await takeAway(t, tripOf.asha);
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query("operationalControlStates")
        .withIndex("by_key", (q) => q.eq("key", CONTROL))
        .first();
      if (row) {
        await ctx.db.patch("operationalControlStates", row._id, { state: "disabled" });
      }
    });
    expect(await people(t, jobCardId)).toEqual({ canChange: false, open: [], taken: [] });
    const [hold] = await t.run((ctx) => ctx.db.query("customerTripAccessHolds").collect());
    await expect(giveBack(t, hold._id)).rejects.toThrow("switched off");
    expect(await tripAs(t, "asha", tripOf.asha)).toBeNull();
  });
});
