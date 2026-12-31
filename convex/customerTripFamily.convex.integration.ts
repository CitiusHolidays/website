import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import betterAuthSchema from "./betterAuth/schema";
import { actor, addTraveller, harness, NOW, seed as seedTrip, tripAs } from "./crm/appTrip.fixture";
import { eraseCustomerAccount } from "./lib/accountErasure";
import { isGrantHeld, openHolds } from "./lib/customerTripAccessHolds";
import { hashTripInviteToken } from "./lib/customerTripInvites";

// Staff take a customer's trip away and give it back (F044). Synthetic data only.

const ISSUER = "https://day-plans.test";
type Harness = ReturnType<typeof harness>;
type Seeded = Awaited<ReturnType<typeof seedTrip>>;
const betterAuthModules = import.meta.glob(["./betterAuth/**/*.ts", "!./betterAuth/**/*.test.ts"]);
const CONTROL = "crm.customer_trip_access" as const;

const TAKEN = "Left the company";
const GIVEN = "Back on the trip";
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
  const grantTo = (accountHolderProfileId: Id<"userProfiles">) =>
    actor(t, "sales").mutation(api.customerConfirmedTrips.grantConfirmedTripEntitlement, {
      accountHolderProfileId,
      queryId: ids.queryId,
      role: "organizer",
    });
  const grant = () => grantTo(ids.profileId);
  const website = async () => {
    const { page } = await customer(t, key).query(
      api.customerConfirmedTrips.getMyConfirmedTripPackets,
      { paginationOpts: ONE_PAGE }
    );
    return page.length;
  };
  return { grant, grantTo, profileId: ids.profileId, website };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

const FAMILY = "family@example.test";
const holdsOf = (t: Harness) => t.run((ctx) => ctx.db.query("customerTripAccessHolds").collect());
const setEmail = (t: Harness, id: Id<"travellers">, email: string) =>
  t.run((ctx) => ctx.db.patch("travellers", id, { email }));
const invitable = async (t: Harness, jobCardId: Id<"jobCards">, ids: Id<"travellers">[]) =>
  (await ops(t).query(api.customerTripInviteEmails.preview, { jobCardId, travellerIds: ids }))
    .recipientCount;

describe("a family with one address", () => {
  test("taking the organiser away leaves a relative who joined with a login of their own", async () => {
    const t = harness();
    const seeded = await seed(t);
    // Ravi joined on his own login; the family gave the office one address, which is also the
    // address of the person Sales let in.
    await setEmail(t, seeded.travellerOf.ravi, FAMILY);
    const { grant } = await salesGrant(t, seeded, "mother", FAMILY);
    const { entitlementId } = await grant();
    await takeAway(t, entitlementId);
    expect(await tripAs(t, "ravi", seeded.tripOf.ravi)).not.toBeNull();
  });

  test("with one relative joined, the one who was taken away is the one who is held", async () => {
    const t = harness();
    const seeded = await seed(t);
    const mother = await addTraveller(t, seeded.jobCardId, { email: FAMILY, fullName: "Mother" });
    await setEmail(t, seeded.travellerOf.ravi, FAMILY);
    const { grant } = await salesGrant(t, seeded, "mother", FAMILY);
    const { entitlementId } = await grant();
    await takeAway(t, entitlementId);
    const [hold] = await holdsOf(t);
    expect({
      heldAs: hold.travellerId === seeded.travellerOf.ravi ? "ravi" : "not ravi",
      motherInvited: await invitable(t, seeded.jobCardId, [mother]),
    }).toEqual({ heldAs: "not ravi", motherInvited: 0 });
  });

  test("one office address on every traveller: taking the organiser away leaves the others in", async () => {
    const t = harness();
    const seeded = await seed(t);
    const { travellerOf, tripOf } = seeded;
    const desk = "travel.desk@example.test";
    await Promise.all([setEmail(t, travellerOf.asha, desk), setEmail(t, travellerOf.ravi, desk)]);
    const { grant } = await salesGrant(t, seeded, "desk", desk);
    const { entitlementId } = await grant();
    await takeAway(t, entitlementId);
    const open = [
      (await tripAs(t, "asha", tripOf.asha)) !== null,
      (await tripAs(t, "ravi", tripOf.ravi)) !== null,
    ];
    expect(open).toEqual([true, true]);
    // Nor does the list of invites say that it was taken from them.
    const { rows } = await ops(t).query(api.customerTripInvites.listForJobCard, {
      jobCardId: seeded.jobCardId,
      referenceNow: NOW,
    });
    const said = rows.map(({ inviteBlockedReason }) => inviteBlockedReason);
    expect(said).not.toContain("access_taken_away");
  });

  test("nobody joined: both relatives are held, both come back when it is given back", async () => {
    const t = harness();
    const seeded = await seed(t);
    const ids = [
      await addTraveller(t, seeded.jobCardId, { email: FAMILY, fullName: "Mother" }),
      await addTraveller(t, seeded.jobCardId, { email: FAMILY, fullName: "Father" }),
    ];
    const [before, { grant }] = await Promise.all([
      invitable(t, seeded.jobCardId, ids),
      salesGrant(t, seeded, "mother", FAMILY),
    ]);
    const { entitlementId } = await grant();
    await takeAway(t, entitlementId);
    const during = await invitable(t, seeded.jobCardId, ids);
    // The menu beside the invites counts the same people.
    const { invites } = await ops(t).query(api.crm.travellerAppParts.summary, {
      jobCardId: seeded.jobCardId,
      referenceNow: NOW,
      today: "2026-12-01",
    });
    expect(invites.ready).toBe(0);
    await giveBack(t, (await holdsOf(t))[0]._id);
    expect([before > 0, during, await invitable(t, seeded.jobCardId, ids)]).toEqual([
      true,
      0,
      before,
    ]);
  });

  test("a traveller taken away by name leaves a relative with the same address alone", async () => {
    const t = harness();
    const { jobCardId, travellerOf, tripOf } = await seed(t);
    const father = await addTraveller(t, jobCardId, { email: FAMILY, fullName: "Father" });
    await Promise.all([
      setEmail(t, travellerOf.asha, FAMILY),
      setEmail(t, travellerOf.ravi, FAMILY),
    ]);
    await takeAway(t, tripOf.asha);
    expect(await tripAs(t, "asha", tripOf.asha)).toBeNull();
    expect(await tripAs(t, "ravi", tripOf.ravi)).not.toBeNull();
    expect(await invitable(t, jobCardId, [father])).toBe(1);
  });
});

describe("what deleting a login leaves of a trip taken away", () => {
  test("nothing in any table names the login, its address or the reason", async () => {
    const t = harness();
    t.registerComponent("betterAuth", betterAuthSchema, betterAuthModules);
    const seeded = await seed(t);
    const { grant } = await salesGrant(t, seeded, "organiser", "organiser@example.test");
    const { entitlementId } = await grant();
    await takeAway(t, entitlementId);
    vi.setSystemTime(NOW + 1000);
    await t.run((ctx) =>
      eraseCustomerAccount(ctx, {
        betterAuthUserIds: [],
        entitlements: "revoke",
        identityIds: [`${ISSUER}|organiser`, "organiser"],
        loginEmails: ["organiser@example.test"],
        now: Date.now(),
        tombstone: "deleted-account",
      })
    );
    const left = await t.run(async (ctx) =>
      JSON.stringify([
        await ctx.db.query("customerTripAccessHolds").collect(),
        await ctx.db.query("customerJourneyEntitlements").collect(),
        await ctx.db.query("userProfiles").collect(),
      ])
    );
    expect(left).not.toMatch(/organiser@|\\|organiser|Left the company/);
    const { taken } = await people(t, seeded.jobCardId);
    await giveBack(t, taken[0].holdId);
    expect((await people(t, seeded.jobCardId)).taken).toEqual([]);
  });

  test("a relative's login on the same record stays held when the other login is deleted", async () => {
    const t = harness();
    t.registerComponent("betterAuth", betterAuthSchema, betterAuthModules);
    const { tripOf } = await seed(t);
    await takeAway(t, tripOf.ravi);
    await takeAway(t, tripOf.asha);
    const holds = await holdsOf(t);
    const asha = holds.find(({ endedTripIds }) => endedTripIds.includes(tripOf.asha));
    await t.run((ctx) =>
      eraseCustomerAccount(ctx, {
        betterAuthUserIds: [],
        entitlements: "revoke",
        identityIds: [...(asha?.authUserIds ?? [])],
        loginEmails: ["asha@day-plans.test"],
        now: NOW,
        tombstone: "deleted-account",
      })
    );
    expect(await tripAs(t, "ravi", tripOf.ravi)).toBeNull();
    const ravi = (await holdsOf(t)).find(({ endedTripIds }) => endedTripIds.includes(tripOf.ravi));
    expect(ravi).toMatchObject({ takenReason: TAKEN });
    expect(ravi?.authUserIds.length).toBeGreaterThan(0);
  });
});

/** The same numbers for the same seed, so that a failing family can be played again. */
function dice(start: number) {
  let state = start;
  const roll = (sides: number) => {
    state = (state * 48_271) % 2_147_483_647;
    return state % sides;
  };
  return { pick: <T>(options: readonly T[]) => options[roll(options.length)] };
}

interface Member {
  /** The address on their row, or none. */
  file: string;
  key: string;
  travellerId: Id<"travellers">;
}

const SHARED = ["family.one@example.test", "travel.desk@example.test"];
const loginId = (key: string) => `${ISSUER}|${key}`;
const signsInWith = (key: string) => `${key.replace("-second", "")}@example.test`;

/**
 * Random families on one trip, with everything done in any order. Beside the code it keeps its own
 * simple list of who may be in: a trip closes only for the chosen person, and gives back what it took.
 */
async function playFamily(start: number) {
  const { pick } = dice(start);
  const t = harness();
  t.registerComponent("betterAuth", betterAuthSchema, betterAuthModules);
  const seeded = await seed(t);
  const { jobCardId } = seeded;
  const said: string[] = [];
  const members: Member[] = [];
  for (const key of ["mother", "father", "aunt", "uncle"]) {
    const file = pick([...SHARED, ...SHARED, `${key}@example.test`, ""]);
    const travellerId = await addTraveller(t, jobCardId, {
      email: file || undefined,
      fullName: key,
    });
    members.push({ file, key, travellerId });
  }
  // Outsiders sign in with a shared address; the others are second logins of a member.
  const outsiders = SHARED.map((address, index) => ({ email: address, key: `organiser-${index}` }));
  const [{ email, key: firstKey }, ...otherOutsiders] = outsiders;
  const sales = await salesGrant(t, seeded, firstKey, email);
  const profiles = new Map([[firstKey, sales.profileId]]);
  const addProfile = async (key: string, address: string) => {
    const id = await t.run((ctx) =>
      ctx.db.insert("userProfiles", {
        authUserId: loginId(key),
        createdAt: NOW,
        email: address,
        emailNormalized: address,
        name: key,
        updatedAt: NOW,
      })
    );
    profiles.set(key, id);
  };
  for (const { key } of members) {
    await addProfile(key, signsInWith(key));
    await addProfile(`${key}-second`, signsInWith(key));
  }
  for (const outsider of otherOutsiders) {
    await addProfile(outsider.key, outsider.email);
  }
  const personOf = (key: string) => key.replace("-second", "");
  const openRows = async () =>
    await t.run(async (ctx) => {
      const holds = await openHolds(ctx, jobCardId);
      const rows = (await ctx.db.query("customerJourneyEntitlements").collect()).filter(
        (row) => row.revokedAt === undefined && row.authUserId.startsWith(ISSUER)
      );
      const kept = await Promise.all(rows.map((row) => isGrantHeld(ctx, holds, row)));
      return rows
        .filter((row, index) => !kept[index] && profiles.has(row.authUserId.split("|")[1]))
        .map((row) => ({ id: row._id, key: row.authUserId.split("|")[1] }));
    });
  /** Taken away and not given back: who was chosen, and the grants it closed. */
  const away = new Map<Id<"customerTripAccessHolds">, { closed: string[]; person: string }>();
  const isAway = (person: string) => [...away.values()].some((one) => one.person === person);
  const deleted = new Set<string>();
  let tokens = 0;
  const attempt = async (work: Promise<unknown>) =>
    await work.then(
      () => true,
      () => false
    );
  const join = async (member: Member, key: string) => {
    tokens += 1;
    return await attempt(
      link(t, jobCardId, member.travellerId, tokens).then((token) =>
        customer(t, key).mutation(api.customerApp.claimInvite, { token })
      )
    );
  };
  const letIn = (key: string) => {
    const accountHolderProfileId = profiles.get(key);
    return accountHolderProfileId
      ? attempt(sales.grantTo(accountHolderProfileId))
      : Promise.resolve(false);
  };
  const steps = {
    back: async () => {
      const [holdId] = away.keys();
      const taken = holdId && away.get(holdId);
      if (!taken) {
        return;
      }
      const before = await openRows();
      if (!(await attempt(giveBack(t, holdId)))) {
        return;
      }
      away.delete(holdId);
      said.push(`back ${taken.person}`);
      const after = new Set((await openRows()).map(({ id }) => String(id)));
      expect(
        before.every(({ id }) => after.has(String(id))),
        said.join(", ")
      ).toBe(true);
      const due = deleted.has(taken.person) || isAway(taken.person) ? [] : taken.closed;
      const added = [...after].filter((id) => !before.some((row) => String(row.id) === id));
      expect(new Set(added), said.join(", ")).toEqual(new Set(due));
    },
    deleteLogin: async () => {
      const { key } = pick(members);
      if (deleted.has(key)) {
        return;
      }
      deleted.add(key);
      said.push(`delete login ${key}`);
      await t.run((ctx) =>
        eraseCustomerAccount(ctx, {
          betterAuthUserIds: [],
          entitlements: "revoke",
          identityIds: [loginId(key), loginId(`${key}-second`)],
          loginEmails: [signsInWith(key)],
          now: Date.now(),
          tombstone: "deleted-account",
        })
      );
      profiles.delete(key);
      profiles.delete(`${key}-second`);
    },
    join: async () => {
      const member = pick(members);
      if (deleted.has(member.key)) {
        return;
      }
      const came = await join(member, member.key);
      said.push(`${member.key} joins: ${came}`);
      expect(came && isAway(member.key), said.join(", ")).toBe(false);
    },
    letIn: async () => {
      const key = pick([
        ...outsiders.map((one) => one.key),
        ...members.map((one) => `${one.key}-second`),
      ]);
      const came = await letIn(key);
      said.push(`Sales lets in ${key}: ${came}`);
      expect(came && isAway(personOf(key)), said.join(", ")).toBe(false);
    },
    take: async () => {
      const before = await openRows();
      if (before.length === 0) {
        return;
      }
      const chosen = pick(before);
      const person = personOf(chosen.key);
      const named = await ops(t).query(api.customerTripAccess.whoLosesTrip, {
        tripId: chosen.id,
        wrongPerson: false,
      });
      const closed = await ops(t).mutation(api.customerTripAccess.takeAway, {
        reason: TAKEN,
        tripId: chosen.id,
        wrongPerson: false,
      });
      said.push(`take ${chosen.key}`);
      expect(closed, said.join(", ")).toEqual(named);
      const after = new Set((await openRows()).map(({ id }) => String(id)));
      const lost = before.filter(({ id }) => !after.has(String(id)));
      expect(lost.map(({ id }) => id)).toContain(chosen.id);
      // An organiser is the same person only when nobody else has the address they sign in with.
      const files = members.map(({ file }) => file);
      const mine = members.find(({ key }) => key === person)?.file ?? "";
      const alone = mine !== "" && files.filter((file) => file === mine).length === 1;
      const allowed = new Set([
        person,
        ...outsiders.filter((one) => alone && one.email === mine).map(({ key }) => key),
      ]);
      expect(
        lost.map(({ key }) => personOf(key)).filter((key) => !allowed.has(key)),
        said.join(", ")
      ).toEqual([]);
      const holds = await t.run((ctx) => ctx.db.query("customerTripAccessHolds").collect());
      const [newest] = holds.reverse();
      if (newest) {
        away.set(newest._id, { closed: lost.map(({ id }) => String(id)), person });
      }
    },
  };
  const order = ["join", "join", "letIn", "letIn", "take", "take", "back", "deleteLogin"] as const;
  for (let turn = 0; turn < 16; turn += 1) {
    vi.setSystemTime(Date.now() + 1000);
    await steps[turn < 4 ? pick(["join", "letIn"] as const) : pick(order)]();
    // Whoever is away is out by every way, on every turn.
    const inside = (await openRows()).map(({ key }) => personOf(key));
    expect(inside.filter(isAway), said.join(", ")).toEqual([]);
  }
  return said;
}

test("random families: only the chosen person loses the trip, and giving back restores what was taken", async () => {
  let taken = 0;
  let back = 0;
  for (let family = 1; family <= 60; family += 1) {
    vi.setSystemTime(NOW);
    const said = await playFamily(family * 7919);
    taken += said.filter((step) => step.startsWith("take")).length;
    back += said.filter((step) => step.startsWith("back")).length;
  }
  // It would prove nothing if hardly anything was taken.
  expect(taken).toBeGreaterThan(60);
  expect(back).toBeGreaterThan(20);
}, 60_000);
