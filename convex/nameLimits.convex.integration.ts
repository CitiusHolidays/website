import aggregateTest from "@convex-dev/aggregate/test";
import { expect, test } from "vitest";
import { api } from "./_generated/api";
import { harness } from "./crm/appTrip.fixture";
import { PROFILE_NAME_TOO_LONG } from "./lib/profileName";

/** Any signed-in customer can call these, so a name has a longest length wherever one is saved. */
const TOO_LONG = "a".repeat(201);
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
  const saved = await save("a".repeat(80));
  expect(saved?.name).toBe("a".repeat(80));
});

test("A long name that is saved already may come back unchanged with a new phone number", async () => {
  const { me, t } = customer();
  await me.mutation(api.userProfiles.updateMyProfile, { name: "Yatri" });
  const long = "a".repeat(120);
  await t.run(async (ctx) => {
    const row = await ctx.db.query("userProfiles").first();
    if (row) {
      await ctx.db.patch("userProfiles", row._id, { name: long });
    }
  });
  const phoneNumber = "+91 98310 00000";
  const saved = await me.mutation(api.userProfiles.updateMyProfile, { name: long, phoneNumber });
  expect(saved).toMatchObject({ name: long, phoneNumber });
  await expect(me.mutation(api.userProfiles.updateMyProfile, { name: `${long}b` })).rejects.toThrow(
    PROFILE_NAME_TOO_LONG
  );
});

test("A long name from the sign-in may come back unchanged before there is a profile", async () => {
  const { t } = customer();
  const long = "b".repeat(120);
  const me = t.withIdentity({
    email: "new@example.com",
    issuer: "https://auth.example.com",
    name: long,
    subject: "new",
    tokenIdentifier: "https://auth.example.com|new",
  });
  const saved = await me.mutation(api.userProfiles.updateMyProfile, { name: long });
  expect(saved?.name).toBe(long);
});

test("A Sacred Bharat bio and home city have no limit, as before", async () => {
  const { me, t } = customer();
  const [bio, homeCity] = ["a".repeat(600), "b".repeat(200)];
  await me.mutation(api.sacredBharat.upsertMyPassportProfile, {
    ...passport("Yatri"),
    bio: ` ${bio} `,
    homeCity,
  });
  const [row] = await t.run((ctx) => ctx.db.query("sacredBharatProfiles").take(1));
  expect(row).toMatchObject({ bio, homeCity });
});

test("A Sacred Bharat display name over its 30 characters is refused, and nothing is saved", async () => {
  const { me, t } = customer();
  await expect(
    me.mutation(api.sacredBharat.upsertMyPassportProfile, passport("a".repeat(31)))
  ).rejects.toThrow("too_long");
  expect(await t.run((ctx) => ctx.db.query("sacredBharatProfiles").take(1))).toEqual([]);
  await me.mutation(api.sacredBharat.upsertMyPassportProfile, passport("a".repeat(30)));
  const [row] = await t.run((ctx) => ctx.db.query("sacredBharatProfiles").take(1));
  expect(row?.displayName).toBe("a".repeat(30));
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

test("A group whose saved name is over the limit may send it back unchanged", async () => {
  const { me, t } = customer();
  const { id } = await me.mutation(api.sacredBharat.createGroup, { name: "Kailash friends" });
  await t.run((ctx) => ctx.db.patch("sacredBharatGroups", id, { name: TOO_LONG }));
  await me.mutation(api.sacredBharat.renameGroup, { groupId: id, name: ` ${TOO_LONG} ` });
  const name = async () => (await t.run((ctx) => ctx.db.get("sacredBharatGroups", id)))?.name;
  expect(await name()).toBe(TOO_LONG);
  await expect(
    me.mutation(api.sacredBharat.renameGroup, { groupId: id, name: `${TOO_LONG}b` })
  ).rejects.toThrow(REFUSED);
  await me.mutation(api.sacredBharat.renameGroup, { groupId: id, name: "Shorter" });
  expect(await name()).toBe("Shorter");
});
