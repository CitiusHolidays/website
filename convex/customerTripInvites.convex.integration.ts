import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { actor, addTraveller, harness, NOW, seed } from "./crm/appTrip.fixture";
import { hashTripInviteToken } from "./lib/customerTripInvites";

// Who holds a traveller's trip in the customer app, and what staff read about it. Synthetic data only.

const ISSUER = "https://day-plans.test";
type Harness = ReturnType<typeof harness>;

const customer = (t: Harness, key: string) =>
  t.withIdentity({
    email: `${key}@example.test`,
    issuer: ISSUER,
    subject: key,
    tokenIdentifier: `${ISSUER}|${key}`,
  });

/** Makes the traveller's nth invite as staff do and returns its token. */
async function link(
  t: Harness,
  jobCardId: Id<"jobCards">,
  travellerId: Id<"travellers">,
  n: number
) {
  const token = `${String(n).padStart(3, "0")}${"A".repeat(40)}`;
  await actor(t, "ops-head").mutation(api.customerTripInvites.createInvites, {
    channel: "link",
    invites: [{ tokenHash: await hashTripInviteToken(token), travellerId }],
    jobCardId,
  });
  return token;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("a traveller with earlier access", () => {
  /** Several ended rows and one open one. */
  async function givenAgain() {
    const t = harness();
    const { jobCardId } = await seed(t);
    const meera = await addTraveller(t, jobCardId, { fullName: "Meera" });
    const ops = actor(t, "ops-head");
    for (let n = 1; n <= 5; n += 1) {
      const token = await link(t, jobCardId, meera, n);
      await customer(t, "one").mutation(api.customerApp.claimInvite, { token });
      await ops.mutation(api.customerTripInvites.revokeTravellerAccess, { travellerId: meera });
      vi.setSystemTime(Date.now() + 1000);
    }
    const token = await link(t, jobCardId, meera, 6);
    const { tripId } = await customer(t, "one").mutation(api.customerApp.claimInvite, { token });
    return { jobCardId, meera, ops, t, tripId };
  }

  test("ending it again closes the trip", async () => {
    const { jobCardId, meera, ops, t, tripId } = await givenAgain();
    const trip = () =>
      customer(t, "one").query(api.customerApp.getMyTrip, { referenceNow: NOW, tripId });
    const appAccess = async () => {
      const { rows } = await ops.query(api.customerTripInvites.listForJobCard, {
        jobCardId,
        referenceNow: Date.now(),
      });
      return rows.find((row) => row.travellerId === meera)?.appAccess;
    };
    expect(await trip()).not.toBeNull();
    expect(await appAccess()).toBe("joined");
    await ops.mutation(api.customerTripInvites.revokeTravellerAccess, { travellerId: meera });
    expect(await trip()).toBeNull();
    expect(await appAccess()).toBe("none");
  });

  test("a second account cannot claim the same traveller", async () => {
    const { jobCardId, meera, t } = await givenAgain();
    const token = await link(t, jobCardId, meera, 7);
    await expect(
      customer(t, "two").mutation(api.customerApp.claimInvite, { token })
    ).rejects.toThrow("TRIP_INVITE_INVALID");
  });

  test("the invite email still skips someone who is in the app", async () => {
    const { jobCardId, meera, ops } = await givenAgain();
    const { skipped } = await ops.query(api.customerTripInviteEmails.preview, {
      jobCardId,
      travellerIds: [meera],
    });
    expect(skipped).toMatchObject([{ reason: "already_in_app", travellerId: meera }]);
  });

  test("ending it closes the trip for every account that holds the traveller", async () => {
    const t = harness();
    const { jobCardId, travellerOf, tripOf } = await seed(t);
    const second = await t.run((ctx) =>
      ctx.db.insert("customerJourneyEntitlements", {
        authUserId: `${ISSUER}|two`,
        capabilities: ["view_confirmed_trip"],
        createdAt: NOW,
        jobCardId,
        role: "traveller",
        source: "trip_invite",
        travellerId: travellerOf.asha,
        updatedAt: NOW,
      })
    );
    await actor(t, "ops-head").mutation(api.customerTripInvites.revokeTravellerAccess, {
      travellerId: travellerOf.asha,
    });
    const rows = await t.run((ctx) =>
      Promise.all([tripOf.asha, second].map((id) => ctx.db.get("customerJourneyEntitlements", id)))
    );
    expect(rows.map((row) => row?.revokedAt)).toEqual([NOW, NOW]);
  });

  test("an account with a hundred ended trips keeps its open one, and one traveller per trip", async () => {
    const t = harness();
    const { jobCardId, tripOf } = await seed(t);
    const endedTrips = () =>
      t.run(async (ctx) => {
        const open = await ctx.db.get("customerJourneyEntitlements", tripOf.asha);
        if (!open) {
          throw new Error("No open trip");
        }
        const { _creationTime, _id, ...row } = open;
        await Promise.all(
          Array.from({ length: 100 }, () =>
            ctx.db.insert("customerJourneyEntitlements", { ...row, revokedAt: NOW })
          )
        );
        return row;
      });
    const row = await endedTrips();
    const listed = () => actor(t, "asha").query(api.customerApp.listMyTrips, { referenceNow: NOW });
    expect(await listed()).toMatchObject([{ tripId: tripOf.asha }]);

    // The same trip, opened again after all of those.
    const reopened = await t.run(async (ctx) => {
      await ctx.db.delete("customerJourneyEntitlements", tripOf.asha);
      return await ctx.db.insert("customerJourneyEntitlements", row);
    });
    expect(await listed()).toMatchObject([{ tripId: reopened }]);
    const meera = await addTraveller(t, jobCardId, { fullName: "Meera" });
    const token = await link(t, jobCardId, meera, 1);
    await expect(actor(t, "asha").mutation(api.customerApp.claimInvite, { token })).rejects.toThrow(
      "TRIP_INVITE_ALREADY_ON_TRIP"
    );
  });
});

test("the invite panel opens for 2,000 travellers who were emailed and are in the app", async () => {
  const t = harness();
  const { jobCardId, tripOf, travellerOf } = await seed(t);
  await t.run(async (ctx) => {
    const [staff, traveller, access] = await Promise.all([
      ctx.db.query("staffUsers").first(),
      ctx.db.get("travellers", travellerOf.asha),
      ctx.db.get("customerJourneyEntitlements", tripOf.asha),
    ]);
    if (!(staff && traveller && access)) {
      throw new Error("The seeded trip is incomplete");
    }
    const { _creationTime: _made, _id: _travellerId, ...travellerRow } = traveller;
    const { _creationTime: _given, _id: _accessId, ...accessRow } = access;
    // The trip has two travellers already.
    await Promise.all(
      Array.from({ length: 1998 }, async () => {
        const travellerId = await ctx.db.insert("travellers", travellerRow);
        await ctx.db.insert("customerTripInvites", {
          channel: "email",
          createdAt: NOW,
          createdByName: staff.name,
          createdByStaffId: staff._id,
          expiresAt: NOW + 1,
          jobCardId,
          status: "claimed",
          tokenHash: `hash-${travellerId}`,
          travellerId,
          updatedAt: NOW,
        });
        await ctx.db.insert("customerJourneyEntitlements", { ...accessRow, travellerId });
      })
    );
  });
  const { rows } = await actor(t, "ops-head").query(api.customerTripInvites.listForJobCard, {
    jobCardId,
    referenceNow: NOW,
  });
  expect(rows).toHaveLength(2000);
  expect(rows.every((row) => row.appAccess === "joined")).toBe(true);
}, 60_000);

test.each(["traveller", "Job Card"])(
  "deleting the %s deletes its consents and invites, and nobody else's",
  async (what) => {
    const t = harness();
    const { jobCardId, travellerOf } = await seed(t);
    const meera = await addTraveller(t, jobCardId, { fullName: "Meera" });
    const child = await addTraveller(t, jobCardId, {
      firstGuardianTravellerId: meera,
      fullName: "Child",
      isMinor: true,
    });
    const ops = actor(t, "ops-head");
    const { tripId } = await customer(t, "one").mutation(api.customerApp.claimInvite, {
      consent: { minorTravellerIds: [child], textVersion: "2026-11-07" },
      token: await link(t, jobCardId, meera, 1),
    });
    // More rows than one stage deletes in one call.
    await t.run(async (ctx) => {
      const [invite, consent] = await Promise.all([
        ctx.db.query("customerTripInvites").first(),
        ctx.db.query("customerParentalConsents").first(),
      ]);
      if (!(invite && consent)) {
        throw new Error("Claiming left no invite or consent");
      }
      const { _creationTime: _made, _id: _inviteId, ...inviteRow } = invite;
      const { _creationTime: _given, _id: _consentId, ...consentRow } = consent;
      await Promise.all(
        Array.from({ length: 40 }, async () => {
          await ctx.db.insert("customerTripInvites", { ...inviteRow, status: "revoked" });
          await ctx.db.insert("customerParentalConsents", consentRow);
        })
      );
    });
    await link(t, jobCardId, travellerOf.ravi, 2);
    const left = async () => {
      await t.finishAllScheduledFunctions(() => vi.runAllTimers());
      return await t.run(async (ctx) => ({
        consents: (await ctx.db.query("customerParentalConsents").collect()).length,
        invites: (await ctx.db.query("customerTripInvites").collect()).length,
      }));
    };
    if (what === "traveller") {
      await ops.mutation(api.crm.travellers.remove, { travellerId: meera });
      // The guardian is gone; the consent covers the child, who is still on the trip.
      expect(await left()).toEqual({ consents: 41, invites: 1 });
      await ops.mutation(api.crm.travellers.remove, { travellerId: child });
      expect(await left()).toEqual({ consents: 0, invites: 1 });
    } else {
      await ops.mutation(api.crm.jobCards.remove, { jobCardId });
      expect(await left()).toEqual({ consents: 0, invites: 0 });
      const [operation] = await t.run((ctx) => ctx.db.query("jobCardDeletionOperations").collect());
      expect(operation?.status).toBe("complete");
    }
    const trip = await customer(t, "one").query(api.customerApp.getMyTrip, {
      referenceNow: NOW,
      tripId,
    });
    expect(trip).toBeNull();
  }
);
