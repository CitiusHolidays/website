import aggregateTest from "@convex-dev/aggregate/test";
import { expect, test } from "vitest";
import { api } from "./_generated/api";
import { harness } from "./crm/appTrip.fixture";

/** Any signed-in customer can call these, so a name has a longest length wherever one is saved. */
const TOO_LONG = "a".repeat(201);
const LONGEST = "a".repeat(200);
const REFUSED = /at most 200 characters/;

function customer() {
  const t = harness();
  aggregateTest.register(t, "sacredBharatLeaderboardRanks");
  const me = t.withIdentity({
    email: "yatri@example.com",
    issuer: "https://auth.example.com",
    name: "Yatri",
    subject: "yatri",
    tokenIdentifier: "https://auth.example.com|yatri",
  });
  return { me, t };
}
const passport = (displayName: string) => ({
  displayName,
  isPublic: false,
  shareRecentVisits: false,
  shareWishlist: false,
  slug: "yatri-one",
});

test("A profile name over the limit is refused, and one at the limit is saved", async () => {
  const { me } = customer();
  await expect(me.mutation(api.userProfiles.updateMyProfile, { name: TOO_LONG })).rejects.toThrow(
    REFUSED
  );
  const saved = await me.mutation(api.userProfiles.updateMyProfile, { name: ` ${LONGEST} ` });
  expect(saved?.name).toBe(LONGEST);
});

test("A Sacred Bharat display name over the limit is refused, and nothing is saved", async () => {
  const { me, t } = customer();
  await expect(
    me.mutation(api.sacredBharat.upsertMyPassportProfile, passport(TOO_LONG))
  ).rejects.toThrow(REFUSED);
  expect(await t.run((ctx) => ctx.db.query("sacredBharatProfiles").take(1))).toEqual([]);
  await me.mutation(api.sacredBharat.upsertMyPassportProfile, passport(LONGEST));
  const [row] = await t.run((ctx) => ctx.db.query("sacredBharatProfiles").take(1));
  expect(row?.displayName).toBe(LONGEST);
});

test("A new group with a name over the limit is refused, and no group is made", async () => {
  const { me, t } = customer();
  await expect(me.mutation(api.sacredBharat.createGroup, { name: TOO_LONG })).rejects.toThrow(
    REFUSED
  );
  expect(await t.run((ctx) => ctx.db.query("sacredBharatGroups").take(1))).toEqual([]);
});

test("A group keeps its name when the new one is over the limit", async () => {
  const { me, t } = customer();
  const { id } = await me.mutation(api.sacredBharat.createGroup, { name: "Kailash friends" });
  await expect(
    me.mutation(api.sacredBharat.renameGroup, { groupId: id, name: TOO_LONG })
  ).rejects.toThrow(REFUSED);
  const [group] = await t.run((ctx) => ctx.db.query("sacredBharatGroups").take(1));
  expect(group?.name).toBe("Kailash friends");
});
