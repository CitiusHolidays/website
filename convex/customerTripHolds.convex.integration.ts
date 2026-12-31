import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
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

const holdsOf = (t: Harness) => t.run((ctx) => ctx.db.query("customerTripAccessHolds").collect());
const invitesOf = (t: Harness) => t.run((ctx) => ctx.db.query("customerTripInvites").collect());

describe("a trip taken away, at its edges", () => {
  test("with the switch off, nobody reads a customer that Sales let in and live hides", async () => {
    const t = harness();
    const seeded = await seedTrip(t);
    const { grant } = await salesGrant(t, seeded, "organiser", "organiser@example.test");
    await grant();
    const { canChange, open } = await people(t, seeded.jobCardId);
    expect(canChange).toBe(false);
    expect(open.map(({ name }) => name)).not.toContain("Synthetic Organiser");
  });

  test("given back after the login was deleted, the traveller can join again on a new invite", async () => {
    const t = harness();
    t.registerComponent("betterAuth", betterAuthSchema, betterAuthModules);
    const { jobCardId, travellerOf, tripOf } = await seed(t);
    await takeAway(t, tripOf.asha);
    const [hold] = await holdsOf(t);
    vi.setSystemTime(NOW + 1000);
    await t.run((ctx) =>
      eraseCustomerAccount(ctx, {
        betterAuthUserIds: [],
        entitlements: "revoke",
        identityIds: [...hold.authUserIds, "asha"],
        loginEmails: ["asha@example.test"],
        now: Date.now(),
        tombstone: "deleted-account",
      })
    );
    await giveBack(t, hold._id);
    const token = await link(t, jobCardId, travellerOf.asha, 5);
    const { tripId } = await customer(t, "asha-new").mutation(api.customerApp.claimInvite, {
      token,
    });
    expect(tripId).toBeTruthy();
  });

  test("taken from the Sales grant, the same person is not invited as a traveller", async () => {
    const t = harness();
    const seeded = await seed(t);
    const meera = await addTraveller(t, seeded.jobCardId, {
      email: "meera@example.test",
      fullName: "Meera",
    });
    const [waiting, { grant }] = await Promise.all([
      link(t, seeded.jobCardId, meera, 7),
      salesGrant(t, seeded, "meera", "meera@example.test"),
    ]);
    const { entitlementId } = await grant();
    await takeAway(t, entitlementId);
    const { recipientCount } = await ops(t).query(api.customerTripInviteEmails.preview, {
      jobCardId: seeded.jobCardId,
      travellerIds: [meera],
    });
    const second = await customer(t, "meera-phone")
      .mutation(api.customerApp.claimInvite, { token: waiting })
      .then(
        () => "opened",
        () => "refused"
      );
    expect({ recipientCount, second }).toEqual({ recipientCount: 0, second: "refused" });
  });

  test("Sales cannot let in a second login with the same email", async () => {
    const t = harness();
    const seeded = await seed(t);
    const { grant } = await salesGrant(t, seeded, "organiser", "organiser@example.test");
    const { entitlementId } = await grant();
    await takeAway(t, entitlementId);
    const { profileId, queryId } = await t.run(async (ctx) => ({
      profileId: await ctx.db.insert("userProfiles", {
        authUserId: `${ISSUER}|organiser-google`,
        createdAt: NOW,
        email: "organiser@example.test",
        emailNormalized: "organiser@example.test",
        name: "Synthetic Organiser",
        updatedAt: NOW,
      }),
      queryId: (await ctx.db.get("jobCards", seeded.jobCardId))?.queryId,
    }));
    if (!queryId) {
      throw new Error("No Query");
    }
    await expect(
      actor(t, "sales").mutation(api.customerConfirmedTrips.grantConfirmedTripEntitlement, {
        accountHolderProfileId: profileId,
        queryId,
        role: "organizer",
      })
    ).rejects.toThrow(TAKEN_AWAY);
  });

  test("taken, marked a minor while away, then given back: they stay out", async () => {
    const t = harness();
    const { travellerOf, tripOf } = await seed(t);
    await takeAway(t, tripOf.asha);
    await t.run((ctx) => ctx.db.patch("travellers", travellerOf.asha, { isMinor: true }));
    await giveBack(t, (await holdsOf(t))[0]._id);
    expect(await tripAs(t, "asha", tripOf.asha)).toBeNull();
  });

  test("two staff take the same trip at once: one record, and one give back opens it", async () => {
    const t = harness();
    const { tripOf } = await seed(t);
    await Promise.all([takeAway(t, tripOf.asha), takeAway(t, tripOf.asha)]);
    const holds = await holdsOf(t);
    expect(holds).toHaveLength(1);
    await giveBack(t, holds[0]._id);
    expect(await tripAs(t, "asha", tripOf.asha)).not.toBeNull();
  });

  test("the wrong person first, then the traveller: giving one back does not open the other", async () => {
    const t = harness();
    const { jobCardId, travellerOf, tripOf } = await seed(t);
    await takeAway(t, tripOf.asha, true);
    const token = await link(t, jobCardId, travellerOf.asha, 9);
    const { tripId } = await customer(t, "right").mutation(api.customerApp.claimInvite, { token });
    await takeAway(t, tripId);
    const wrong = (await holdsOf(t)).find(({ wrongAccountOf }) => wrongAccountOf);
    if (!wrong) {
      throw new Error("No hold");
    }
    await giveBack(t, wrong._id);
    // The traveller is still held, so neither account may be in.
    expect(await tripAs(t, "asha", tripOf.asha)).toBeNull();
    const right = await customer(t, "right").query(api.customerApp.getMyTrip, {
      referenceNow: NOW,
      tripId,
    });
    expect(right).toBeNull();
  });

  test("every write and read of the app is refused once the trip is away", async () => {
    const t = harness();
    const { travellerOf, tripOf } = await seed(t);
    await takeAway(t, tripOf.asha);
    await expect(
      actor(t, "asha").mutation(api.customerApp.setMyChecklistItem, {
        done: true,
        itemId: "any",
        travellerId: travellerOf.asha,
        tripId: tripOf.asha,
      })
    ).rejects.toThrow();
    expect((await invitesOf(t)).filter(({ status }) => status === "pending")).toEqual([]);
  });
});

/** Asha has two logins and an address on file, and Sales can let her in. */
async function everyWayIn(t: Harness) {
  const seeded = await seed(t);
  const { jobCardId, travellerOf, tripOf } = seeded;
  const file = "asha.home@example.test";
  await t.run((ctx) => ctx.db.patch("travellers", travellerOf.asha, { email: file }));
  const other = await addTraveller(t, jobCardId, {
    email: "meera@example.test",
    fullName: "Meera",
  });
  const [forOther, sales] = await Promise.all([
    link(t, jobCardId, other, 3),
    // Her second login signs in with the address on her file.
    salesGrant(t, seeded, "asha-home", file),
  ]);
  const open = (key: string, tripId: Id<"customerJourneyEntitlements">) =>
    customer(t, key).query(api.customerApp.getMyTrip, { referenceNow: NOW, tripId }).then(Boolean);
  const claim = (key: string, email: string) =>
    t
      .withIdentity({
        email,
        issuer: ISSUER,
        subject: key,
        tokenIdentifier: `${ISSUER}|${key}`,
      })
      .mutation(api.customerApp.claimInvite, { token: forOther });
  return { claim, file, forOther, open, other, sales, seeded, tripOf };
}

describe("one rule for every way in", () => {
  test("a traveller who was chosen is out by every way", async () => {
    const t = harness();
    const { claim, file, open, other, sales, seeded, tripOf } = await everyWayIn(t);
    const { jobCardId, travellerOf } = seeded;
    await sales.grant();
    expect(await sales.website()).toBe(1);
    await takeAway(t, tripOf.asha);
    // Reading: the app, by the login of the invite, and the website, by the one Sales let in.
    const [byInvite, website] = await Promise.all([open("asha", tripOf.asha), sales.website()]);
    expect({ byInvite, website }).toEqual({ byInvite: false, website: 0 });
    // Inviting, by link and by email.
    await expect(link(t, jobCardId, travellerOf.asha, 4)).rejects.toThrow(TAKEN_AWAY);
    const { recipientCount } = await ops(t).query(api.customerTripInviteEmails.preview, {
      jobCardId,
      travellerIds: [travellerOf.asha],
    });
    expect(recipientCount).toBe(0);
    // Sales, and claiming someone else's invite with any login that has her address.
    await expect(sales.grant()).rejects.toThrow(TAKEN_AWAY);
    await expect(claim("asha-home", "asha-home@example.test")).rejects.toThrow("INVITE_INVALID");
    await expect(claim("asha-third", file)).rejects.toThrow("INVITE_INVALID");
    // Meera is somebody else.
    expect((await claim("meera", "meera@example.test")).tripId).toBeTruthy();
    expect(other).toBeTruthy();
    // Giving back opens it again, for her.
    const [hold] = await holdsOf(t);
    await giveBack(t, hold._id);
    expect(await open("asha", tripOf.asha)).toBe(true);
    expect(await sales.website()).toBe(1);
  });

  test("a login Sales let in is out by every way, and the relative with a login of their own stays", async () => {
    const t = harness();
    const { claim, file, open, sales, tripOf } = await everyWayIn(t);
    const { entitlementId } = await sales.grant();
    await takeAway(t, entitlementId);
    const [byInvite, website] = await Promise.all([open("asha", tripOf.asha), sales.website()]);
    expect({ byInvite, website }).toEqual({ byInvite: true, website: 0 });
    await expect(sales.grant()).rejects.toThrow(TAKEN_AWAY);
    await expect(claim("asha-home", "asha-home@example.test")).rejects.toThrow("INVITE_INVALID");
    await expect(claim("asha-third", file)).rejects.toThrow("INVITE_INVALID");
    await giveBack(t, (await holdsOf(t))[0]._id);
    expect(await sales.website()).toBe(1);
  });

  test("a couple with one address on file: the other one keeps the trip and can be invited", async () => {
    const t = harness();
    const { jobCardId, travellerOf, tripOf } = await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.patch("travellers", travellerOf.asha, { email: "home@example.test" });
      await ctx.db.patch("travellers", travellerOf.ravi, { email: "home@example.test" });
    });
    const child = await addTraveller(t, jobCardId, {
      email: "home@example.test",
      fullName: "Grown child",
    });
    // Ravi signs in with the address they share.
    await t.run(async (ctx) => {
      const row = await ctx.db.get("customerJourneyEntitlements", tripOf.ravi);
      await ctx.db.insert("userProfiles", {
        authUserId: row?.authUserId,
        createdAt: NOW,
        email: "home@example.test",
        emailNormalized: "home@example.test",
        name: "Ravi",
        updatedAt: NOW,
      });
    });
    await takeAway(t, tripOf.asha);
    expect(await tripAs(t, "ravi", tripOf.ravi)).not.toBeNull();
    const token = await link(t, jobCardId, child, 6);
    const { tripId } = await customer(t, "child").mutation(api.customerApp.claimInvite, { token });
    expect(tripId).toBeTruthy();
  });

  test("a traveller added later with the address Sales let in is not invited", async () => {
    const t = harness();
    const seeded = await seed(t);
    const { grant } = await salesGrant(t, seeded, "organiser", "organiser@example.test");
    const { entitlementId } = await grant();
    await takeAway(t, entitlementId);
    const later = await addTraveller(t, seeded.jobCardId, {
      email: "Organiser@example.test",
      fullName: "Organiser",
    });
    await expect(link(t, seeded.jobCardId, later, 8)).rejects.toThrow(TAKEN_AWAY);
  });

  test("the preview of an invite says nothing to a login that is held", async () => {
    const t = harness();
    const { forOther, tripOf } = await everyWayIn(t);
    await takeAway(t, tripOf.asha);
    const preview = (key: string) =>
      customer(t, key).query(api.customerApp.previewInvite, { referenceNow: NOW, token: forOther });
    expect((await preview("asha")).status).toBe("expired");
    expect((await preview("meera")).status).toBe("valid");
  });

  test("a record another one still covers gives back a grant that stays closed", async () => {
    const t = harness();
    const { tripOf } = await seed(t);
    await takeAway(t, tripOf.asha);
    const [first] = await holdsOf(t);
    await t.run(async (ctx) => {
      const { _creationTime, _id, ...rest } = first;
      await ctx.db.insert("customerTripAccessHolds", { ...rest, endedTripIds: [] });
    });
    expect(await giveBack(t, first._id)).toEqual({ opened: 0 });
    expect(await tripAs(t, "asha", tripOf.asha)).toBeNull();
  });

  test("with it on, only people who may take the trip away read the names", async () => {
    const t = harness();
    const seeded = await seed(t);
    const { grant } = await salesGrant(t, seeded, "organiser", "organiser@example.test");
    await grant();
    const names = async (who: "ops-head" | "tm") =>
      (
        await actor(t, who).query(api.customerTripAccess.listForJobCard, {
          jobCardId: seeded.jobCardId,
        })
      ).open.map(({ name }) => name);
    expect(await names("ops-head")).toContain("Synthetic Organiser");
    expect(await names("tm")).toEqual([]);
  });
});
