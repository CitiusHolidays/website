import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { actor, addTraveller, harness, NOW, seed } from "./crm/appTrip.fixture";
import { reachablePhone } from "./lib/customerPhoneOutbox";
import { PHONE_MESSAGE_WORDING as WORDING } from "./lib/phoneMessageWording";

/** Who can say yes to phone messages, and for whom. Synthetic people and numbers only. */

const PHONE = "+91 99999 00001";
const NUMBER = "+919999900001";
const CONTROL = "messages.customer_phone";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

/** Asha is in the app and shares her number with Meera, who is not. Ravi has another number. */
async function trip({ switchedOn = true } = {}) {
  const t = harness();
  const { jobCardId, travellerOf } = await seed(t);
  const meera = await addTraveller(t, jobCardId, { contactNo: PHONE, fullName: "Meera Nair" });
  await t.run(async (ctx) => {
    await ctx.db.patch("travellers", travellerOf.asha, { contactNo: PHONE });
    await ctx.db.patch("travellers", travellerOf.ravi, { contactNo: "+1 202 555 0143" });
    for (const key of ["asha", "ravi"]) {
      await ctx.db.insert("userProfiles", {
        authUserId: `https://day-plans.test|${key}`,
        createdAt: NOW,
        email: `${key}@day-plans.test`,
        name: key,
        phoneNumber: PHONE,
        updatedAt: NOW,
      });
    }
    await ctx.db.insert("operationalControlPlaneState", {
      activatedAt: NOW,
      activatedBy: "synthetic",
      activatedByName: "Synthetic",
      key: "global",
      reason: "Synthetic",
      revision: 1,
    });
    await ctx.db.insert("operationalControlStates", {
      key: CONTROL,
      reason: "Synthetic",
      revision: 1,
      state: switchedOn ? "enabled" : "disabled",
      updatedAt: NOW,
      updatedBy: "synthetic",
      updatedByName: "Synthetic",
    });
  });
  const later = () => vi.setSystemTime(Date.now() + 2000);
  const mine = (who: "asha" | "ravi", phone = PHONE) =>
    actor(t, who).query(api.customerPhoneAgreements.getMine, { phone });
  const choose = async (who: "asha" | "ravi", agree: boolean) => {
    later();
    await actor(t, who).mutation(api.customerPhoneAgreements.chooseMine, {
      agree,
      channel: "whatsapp",
      wording: WORDING,
    });
  };
  /** What the next invite would find for this traveller. */
  const reach = (travellerId: Id<"travellers">) =>
    t.run(async (ctx) => {
      const consents = await ctx.db.query("customerPhoneConsents").collect();
      const { contact: _contact, ...answer } = {
        contact: null,
        ...(await reachablePhone(ctx, PHONE, (contactId, channel) =>
          consents
            .filter(
              (row) =>
                row.travellerId === travellerId &&
                row.contactId === contactId &&
                row.channel === channel
            )
            .reduce<number | undefined>((at, row) => Math.max(at ?? 0, row.at), undefined)
        )),
      };
      return answer;
    });
  const staff = actor(t, "ops-head");
  const forTraveller = (travellerId: Id<"travellers">) =>
    staff.query(api.customerPhoneAgreements.getForTraveller, { travellerId });
  const record = (travellerId: Id<"travellers">, agreedAt = Date.now()) =>
    staff.mutation(api.customerPhoneAgreements.recordForTraveller, {
      agreedAt,
      channel: "whatsapp",
      how: "phone_call",
      phoneEnding: "0001",
      travellerId,
      wording: WORDING,
    });
  return { choose, forTraveller, later, meera, mine, reach, record, staff, t, travellerOf };
}

describe("a customer's own tick", () => {
  test("covers them alone, not the others who share the number", async () => {
    const { choose, meera, mine, reach, t, travellerOf } = await trip();
    expect(await mine("asha")).toEqual({
      agreed: false,
      channel: "whatsapp",
      onOtherNumber: false,
      problem: null,
    });
    await choose("asha", true);
    expect(await mine("asha")).toMatchObject({ agreed: true });
    expect(await reach(travellerOf.asha)).toMatchObject({ channel: "whatsapp", failure: null });
    expect(await reach(meera)).toMatchObject({ failure: "no_agreement" });
    const rows = await t.run((ctx) => ctx.db.query("customerPhoneConsents").collect());
    expect(rows).toMatchObject([
      {
        action: "agreed",
        place: "account_profile",
        travellerId: travellerOf.asha,
        wording: WORDING,
      },
    ]);
  });

  test("a second tick adds nothing, and clearing it stops the number", async () => {
    const { choose, mine, reach, t, travellerOf } = await trip();
    await choose("asha", true);
    await choose("asha", true);
    await choose("asha", false);
    await choose("asha", false);
    expect(await mine("asha")).toMatchObject({ agreed: false, channel: "whatsapp" });
    expect(await reach(travellerOf.asha)).toMatchObject({ failure: "stopped" });
    const rows = await t.run((ctx) => ctx.db.query("customerPhoneConsents").collect());
    expect(rows.map(({ action }) => action)).toEqual(["agreed", "stopped"]);
    await choose("asha", true);
    expect(await mine("asha")).toMatchObject({ agreed: true });
  });

  test("someone whose trip has another number cannot agree or stop for this one", async () => {
    const { choose, mine, t } = await trip();
    expect(await mine("ravi")).toEqual({
      agreed: false,
      channel: null,
      onOtherNumber: true,
      problem: null,
    });
    await choose("asha", true);
    await expect(choose("ravi", true)).rejects.toThrow("PHONE_NOT_ON_A_TRIP");
    await expect(choose("ravi", false)).rejects.toThrow("PHONE_NOT_ON_A_TRIP");
    expect(await mine("asha")).toMatchObject({ agreed: true });
    expect(await t.run((ctx) => ctx.db.query("customerPhoneConsents").collect())).toHaveLength(1);
  });

  test("names the channel of the number's country, or why there is none", async () => {
    const { mine } = await trip();
    expect(await mine("ravi", "+1 202 555 0143")).toMatchObject({ channel: "rcs", problem: null });
    expect(await mine("asha", "99999 00001")).toMatchObject({ problem: "country_code_missing" });
    expect(await mine("asha", "+53 5 1234567")).toMatchObject({ problem: "country_not_covered" });
    expect(await mine("asha", " ")).toMatchObject({ problem: "no_number" });
  });

  test("is not there while switched off, for strangers, or on an ended trip", async () => {
    const off = await trip({ switchedOn: false });
    expect(await off.mine("asha")).toBeNull();
    await expect(off.choose("asha", true)).rejects.toThrow("PHONE_CHANNEL_CHANGED");
    const { choose, mine, t, travellerOf } = await trip();
    expect(await t.query(api.customerPhoneAgreements.getMine, { phone: PHONE })).toBeNull();
    await expect(
      t.mutation(api.customerPhoneAgreements.chooseMine, {
        agree: true,
        channel: "whatsapp",
        wording: WORDING,
      })
    ).rejects.toThrow("PHONE_NOT_REACHABLE");
    await t.run(async (ctx) => {
      await ctx.db.patch("travellers", travellerOf.asha, { isMinor: true });
    });
    expect(await mine("asha")).toBeNull();
    await expect(choose("asha", true)).rejects.toThrow("PHONE_NOT_ON_A_TRIP");
  });

  test("words that are no longer shown count for nothing", async () => {
    const { mine, t } = await trip();
    await expect(
      actor(t, "asha").mutation(api.customerPhoneAgreements.chooseMine, {
        agree: true,
        channel: "whatsapp",
        wording: "2020-01-01",
      })
    ).rejects.toThrow("PHONE_WORDING_CHANGED");
    expect(await mine("asha")).toMatchObject({ agreed: false });
  });
});

describe("a yes that staff record", () => {
  test("keeps who recorded it, when the person said it and how", async () => {
    const { forTraveller, meera, reach, record, travellerOf } = await trip();
    expect(await forTraveller(meera)).toMatchObject({
      canRecord: true,
      channel: "whatsapp",
      given: null,
      phoneEnding: "0001",
      state: "none",
    });
    await record(meera, NOW - 60_000);
    expect(await forTraveller(meera)).toMatchObject({
      given: {
        at: NOW - 60_000,
        place: "staff_phone_call",
        recordedByName: "Synthetic Ops Head",
      },
      state: "agreed",
    });
    expect(await reach(meera)).toMatchObject({ failure: null });
    expect(await reach(travellerOf.asha)).toMatchObject({ failure: "no_agreement" });
  });

  test("a stop covers the number, and an older yes does not end it", async () => {
    const { choose, forTraveller, later, meera, mine, record, staff } = await trip();
    await choose("asha", true);
    await record(meera);
    later();
    const stoppedAt = Date.now();
    await staff.mutation(api.customerPhoneAgreements.withdrawForTraveller, {
      how: "email",
      phoneEnding: "0001",
      travellerId: meera,
    });
    expect(await forTraveller(meera)).toMatchObject({ given: null, state: "stopped" });
    expect(await mine("asha")).toMatchObject({ agreed: false });
    later();
    await expect(record(meera, stoppedAt - 1000)).rejects.toThrow("asked to stop after that time");
    await record(meera);
    expect(await forTraveller(meera)).toMatchObject({ state: "agreed" });
    expect(await mine("asha")).toMatchObject({ agreed: false });
  });

  test("is refused for a minor, a changed number, the future, and staff who may not", async () => {
    const { meera, record, t } = await trip();
    await expect(record(meera, NOW + 60_000)).rejects.toThrow("cannot be in the future");
    const as = (who: "ops-other" | "ravi" | "sales") =>
      actor(t, who).mutation(api.customerPhoneAgreements.recordForTraveller, {
        agreedAt: NOW,
        channel: "whatsapp",
        how: "in_person",
        phoneEnding: "0001",
        travellerId: meera,
        wording: WORDING,
      });
    await expect(as("ravi")).rejects.toThrow();
    await expect(as("sales")).rejects.toThrow("FORBIDDEN");
    await expect(as("ops-other")).rejects.toThrow("Traveller not found");
    await t.run((ctx) => ctx.db.patch("travellers", meera, { isMinor: true }));
    await expect(record(meera)).rejects.toThrow("minor");
    await t.run((ctx) => ctx.db.patch("travellers", meera, { contactNo: "+91 99999 00002" }));
    await expect(record(meera)).rejects.toThrow("number changed");
    expect(await t.run((ctx) => ctx.db.query("customerPhoneContacts").collect())).toEqual([]);
  });

  test("the section is not there while phone messages are switched off", async () => {
    const { forTraveller, meera, record } = await trip({ switchedOn: false });
    expect(await forTraveller(meera)).toBeNull();
    await expect(record(meera)).rejects.toThrow("changed meanwhile");
  });
});

test("one contact is kept for a number, however it was typed", async () => {
  const { choose, meera, record, t } = await trip();
  await choose("asha", true);
  await t.run((ctx) => ctx.db.patch("travellers", meera, { contactNo: "0091 (99999) 00001" }));
  await record(meera);
  const contacts = await t.run((ctx) => ctx.db.query("customerPhoneContacts").collect());
  expect(contacts.map(({ phone }) => phone)).toEqual([NUMBER]);
});
