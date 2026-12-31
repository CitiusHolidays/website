import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { actor, addTraveller, harness, NOW, seed } from "./crm/appTrip.fixture";
import { hashTripInviteToken } from "./lib/customerTripInvites";

/** Staff delete a guest who already joined in the app and add the same person again. */

type Harness = ReturnType<typeof harness>;
const ISSUER = "https://rejoin.test";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

const guest = (t: Harness) =>
  t.withIdentity({
    email: "guest@example.test",
    issuer: ISSUER,
    subject: "guest",
    tokenIdentifier: `${ISSUER}|guest`,
  });

async function join(
  t: Harness,
  jobCardId: Id<"jobCards">,
  travellerId: Id<"travellers">,
  linkNumber: number
) {
  const token = `${String(linkNumber).padStart(3, "0")}${"A".repeat(40)}`;
  await actor(t, "ops-head").mutation(api.customerTripInvites.createInvites, {
    channel: "link",
    invites: [{ tokenHash: await hashTripInviteToken(token), travellerId }],
    jobCardId,
  });
  return await guest(t).mutation(api.customerApp.claimInvite, { token });
}

/** What opens the trip for this guest's account now. */
const openAccess = async (t: Harness) =>
  await t.run(async (ctx) =>
    (await ctx.db.query("customerJourneyEntitlements").collect())
      .filter((row) => row.authUserId === `${ISSUER}|guest` && row.revokedAt === undefined)
      .map(({ source, travellerId }) => ({ source, travellerId }))
  );

describe("a guest deleted after joining in the app", () => {
  test("loses the app access with the row, and can join again on a new one", async () => {
    const t = harness();
    const { jobCardId } = await seed(t);
    const first = await addTraveller(t, jobCardId, { fullName: "Meera" });
    await join(t, jobCardId, first, 1);

    await actor(t, "ops-head").mutation(api.crm.travellers.remove, { travellerId: first });
    expect(await openAccess(t)).toEqual([]);

    const second = await addTraveller(t, jobCardId, { fullName: "Meera" });
    await join(t, jobCardId, second, 2);
    expect(await openAccess(t)).toEqual([{ source: "trip_invite", travellerId: second }]);
  });

  test("can join again when they were deleted before their access ended with the row", async () => {
    const t = harness();
    const { jobCardId } = await seed(t);
    const first = await addTraveller(t, jobCardId, { fullName: "Meera" });
    await join(t, jobCardId, first, 1);
    await t.run(async (ctx) => await ctx.db.delete("travellers", first));

    const second = await addTraveller(t, jobCardId, { fullName: "Meera" });
    await join(t, jobCardId, second, 2);
    expect(await openAccess(t)).toEqual([{ source: "trip_invite", travellerId: second }]);
  });

  test("an account still holds one guest of the trip at a time", async () => {
    const t = harness();
    const { jobCardId } = await seed(t);
    await join(t, jobCardId, await addTraveller(t, jobCardId, { fullName: "Meera" }), 1);
    const other = await addTraveller(t, jobCardId, { fullName: "Kabir" });
    await expect(join(t, jobCardId, other, 2)).rejects.toThrow("ALREADY_ON_TRIP");
  });
});

describe("a guest cancelled after joining in the app", () => {
  const cancel = async (t: Harness, travellerId: Id<"travellers">) =>
    await t.run(
      async (ctx) => await ctx.db.patch("travellers", travellerId, { cancellation: true })
    );

  test("joins again on a new row with the same account, which then names only that row", async () => {
    const t = harness();
    const { jobCardId } = await seed(t);
    const first = await addTraveller(t, jobCardId, { fullName: "Meera" });
    const before = await join(t, jobCardId, first, 1);
    await cancel(t, first);

    const second = await addTraveller(t, jobCardId, { fullName: "Meera" });
    const after = await join(t, jobCardId, second, 2);
    expect(after.tripId).toBe(before.tripId);
    expect(await openAccess(t)).toEqual([{ source: "trip_invite", travellerId: second }]);
  });

  test("still blocks the account while it also holds an active guest", async () => {
    const t = harness();
    const { jobCardId } = await seed(t);
    const first = await addTraveller(t, jobCardId, { fullName: "Meera" });
    await join(t, jobCardId, first, 1);
    await cancel(t, first);
    await join(t, jobCardId, await addTraveller(t, jobCardId, { fullName: "Meera" }), 2);
    const third = await addTraveller(t, jobCardId, { fullName: "Kabir" });
    await expect(join(t, jobCardId, third, 3)).rejects.toThrow("ALREADY_ON_TRIP");
  });

  test("shows nothing of the cancelled guest to another account that joins in their place", async () => {
    const t = harness();
    const { jobCardId } = await seed(t);
    const first = await addTraveller(t, jobCardId, { fullName: "Meera Cancelled" });
    const theirs = await join(t, jobCardId, first, 1);
    await cancel(t, first);

    const second = await addTraveller(t, jobCardId, { fullName: "Kabir" });
    const token = `002${"A".repeat(40)}`;
    await actor(t, "ops-head").mutation(api.customerTripInvites.createInvites, {
      channel: "link",
      invites: [{ tokenHash: await hashTripInviteToken(token), travellerId: second }],
      jobCardId,
    });
    const other = t.withIdentity({
      email: "other@example.test",
      issuer: ISSUER,
      subject: "other",
      tokenIdentifier: `${ISSUER}|other`,
    });
    const mine = await other.mutation(api.customerApp.claimInvite, { token });
    expect(mine.tripId).not.toBe(theirs.tripId);
    const rows = await t.run(
      async (ctx) => await ctx.db.query("customerJourneyEntitlements").collect()
    );
    expect(
      rows
        .filter((row) => row.authUserId === `${ISSUER}|other`)
        .map(({ travellerId }) => travellerId)
    ).toEqual([second]);
    const trip = await other.query(api.customerApp.getMyTrip, {
      referenceNow: NOW,
      tripId: mine.tripId,
    });
    expect(JSON.stringify(trip)).toContain("Kabir");
    expect(JSON.stringify(trip)).not.toContain("Meera");
  });
});
