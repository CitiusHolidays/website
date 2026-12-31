import aggregateTest from "@convex-dev/aggregate/test";
import { expect, test } from "vitest";
import { api } from "./_generated/api";
import { harness } from "./crm/appTrip.fixture";
import { PROFILE_NAME_TOO_LONG } from "./lib/profileName";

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
  const save = (name: string) => me.mutation(api.userProfiles.updateMyProfile, { name });
  await expect(save("a".repeat(81))).rejects.toThrow(PROFILE_NAME_TOO_LONG);
  const saved = await save(` ${"a".repeat(80)} `);
  expect(saved?.name).toBe("a".repeat(80));
});

test.each([
  ["bio", 500, "Your bio can have at most 500 characters"],
  ["homeCity", 80, "Your home city can have at most 80 characters"],
] as const)(
  "A Sacred Bharat %s over %i characters is refused, one at the limit is saved",
  async (field, longest, words) => {
    const { me, t } = customer();
    const save = (text: string) =>
      me.mutation(api.sacredBharat.upsertMyPassportProfile, {
        ...passport("Yatri"),
        [field]: text,
      });
    await expect(save("a".repeat(longest + 1))).rejects.toThrow(words);
    await save(` ${"a".repeat(longest)} `);
    const [row] = await t.run((ctx) => ctx.db.query("sacredBharatProfiles").take(1));
    expect(row?.[field]).toBe("a".repeat(longest));
  }
);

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
