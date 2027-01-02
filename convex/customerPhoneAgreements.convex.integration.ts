import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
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
  /** The number each screen showed last. What is chosen there is sent with it, as the screens do. */
  const seen = { asha: PHONE, ravi: PHONE, staff: NUMBER };
  const shown = (who: "asha" | "ravi", phone = PHONE) => {
    seen[who] = phone;
    return actor(t, who).query(api.customerPhoneAgreements.getMine, { phone });
  };
  /** The same, with only whether any trip counts as agreed. */
  const mine = async (who: "asha" | "ravi", phone = PHONE) => {
    const answer = await shown(who, phone);
    if (!answer) {
      return null;
    }
    const { agreed, channel, onOtherNumber, problem } = answer;
    return { agreed: agreed.length > 0, channel, onOtherNumber, problem };
  };
  /** Ticks for the trips the screen shows without a yes, or clears the box. */
  const choose = async (
    who: "asha" | "ravi",
    agree: boolean,
    travellerIds: Id<"travellers">[] = [travellerOf[who]]
  ) => {
    later();
    await actor(t, who).mutation(api.customerPhoneAgreements.chooseMine, {
      choice: agree ? { channel: "whatsapp", kind: "agree", travellerIds } : { kind: "stop" },
      phone: seen[who],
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
  const forTraveller = async (travellerId: Id<"travellers">) => {
    const answer = await staff.query(api.customerPhoneAgreements.getForTraveller, { travellerId });
    seen.staff = answer?.phone || seen.staff;
    return answer;
  };
  const record = (travellerId: Id<"travellers">, agreedAt = Date.now()) =>
    staff.mutation(api.customerPhoneAgreements.recordForTraveller, {
      agreedAt,
      channel: "whatsapp",
      how: "phone_call",
      phone: seen.staff,
      travellerId,
      wording: WORDING,
    });
  return {
    choose,
    forTraveller,
    jobCardId,
    later,
    meera,
    mine,
    reach,
    record,
    shown,
    staff,
    t,
    travellerOf,
  };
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
        choice: { channel: "whatsapp", kind: "agree", travellerIds: [] },
        phone: PHONE,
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
        choice: { channel: "whatsapp", kind: "agree", travellerIds: [] },
        phone: PHONE,
        wording: "2020-01-01",
      })
    ).rejects.toThrow("PHONE_WORDING_CHANGED");
    expect(await mine("asha")).toMatchObject({ agreed: false });
  });
});

describe("what a tick shows is what counts", () => {
  /** Asha joins a second trip with the same number. */
  async function secondTrip(a: Awaited<ReturnType<typeof trip>>) {
    const second = await addTraveller(a.t, a.jobCardId, { contactNo: PHONE, fullName: "Asha" });
    await a.t.run((ctx) =>
      ctx.db.insert("customerJourneyEntitlements", {
        authUserId: "https://day-plans.test|asha",
        capabilities: ["view_confirmed_trip"],
        createdAt: NOW,
        jobCardId: a.jobCardId,
        role: "traveller",
        source: "trip_invite",
        travellerId: second,
        updatedAt: NOW,
      })
    );
    return second;
  }
  const idsOf = (rows: { travellerId: Id<"travellers"> }[] = []) =>
    rows.map(({ travellerId }) => travellerId);

  test("a trip joined later asks for its own yes, and clearing the box stops both", async () => {
    const a = await trip();
    const first = a.travellerOf.asha;
    await a.choose("asha", true);
    const second = await secondTrip(a);
    const [before, reachSecond] = await Promise.all([a.shown("asha"), a.reach(second)]);
    expect(idsOf(before?.agreed)).toEqual([first]);
    expect(idsOf(before?.open)).toEqual([second]);
    expect(before?.agreed[0]).toMatchObject({ destination: "Srinagar", startDate: "2026-12-10" });
    expect(reachSecond).toMatchObject({ failure: "no_agreement" });
    await a.choose("asha", true, [second]);
    expect(new Set(idsOf((await a.shown("asha"))?.agreed))).toEqual(new Set([first, second]));
    await a.choose("asha", false);
    expect(await a.reach(first)).toMatchObject({ failure: "stopped" });
    expect(await a.reach(second)).toMatchObject({ failure: "stopped" });
  });

  test("a yes counts for the trips that were shown, and for nobody else's", async () => {
    const a = await trip();
    const second = await secondTrip(a);
    await a.choose("asha", true, [a.travellerOf.asha]);
    expect(idsOf((await a.shown("asha"))?.open)).toEqual([second]);
    await expect(a.choose("asha", true, [a.meera])).rejects.toThrow("PHONE_NOT_ON_A_TRIP");
    expect(await a.reach(a.meera)).toMatchObject({ failure: "no_agreement" });
  });

  test("saving another number, or none, ends the yes on the old one and says so", async () => {
    for (const next of ["+91 99999 00009", ""]) {
      const a = await trip();
      const save = (phoneNumber: string) => {
        a.later();
        return actor(a.t, "asha").mutation(api.userProfiles.updateMyProfile, {
          name: "Asha",
          phoneNumber,
        });
      };
      expect(await save(PHONE)).toMatchObject({ phoneMessagesEnded: false });
      await a.choose("asha", true);
      expect(await save("0091 (99999) 00001")).toMatchObject({ phoneMessagesEnded: false });
      expect(await a.reach(a.travellerOf.asha)).toMatchObject({ failure: null });
      expect(await save(next)).toMatchObject({ phoneMessagesEnded: true });
      expect(await a.reach(a.travellerOf.asha)).toMatchObject({ failure: "stopped" });
      expect(await save(PHONE)).toMatchObject({ phoneMessagesEnded: false });
      expect(await a.mine("asha")).toMatchObject({ agreed: false });
    }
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
      phone: NUMBER,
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
        phone: NUMBER,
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

test("what hung off a forgotten number goes on being cleared, and no other number's", async () => {
  const { choose, t } = await trip();
  await choose("asha", true);
  const left = await t.run(async (ctx) => {
    const [other, consent] = await Promise.all([
      ctx.db.query("customerPhoneContacts").first(),
      ctx.db.query("customerPhoneConsents").first(),
    ]);
    if (!(other && consent)) {
      throw new Error("The yes made no contact");
    }
    const { _creationTime: _made, _id: _other, ...contact } = other;
    const { _creationTime: _given, _id: _consent, ...agreed } = consent;
    const contactId = await ctx.db.insert("customerPhoneContacts", {
      ...contact,
      phone: "+919999900009",
    });
    // More than one turn takes, as on a number that was used for years.
    for (let row = 0; row < 501; row += 1) {
      await ctx.db.insert("customerPhoneConsents", { ...agreed, contactId });
    }
    await ctx.db.delete("customerPhoneContacts", contactId);
    return { contactId, other: other._id };
  });
  const of = async () =>
    (await t.run((ctx) => ctx.db.query("customerPhoneConsents").collect())).map(
      ({ contactId }) => contactId
    );
  await t.mutation(internal.customerPhoneContacts.clearForgotten, { contactId: left.contactId });
  expect((await of()).filter((id) => id === left.contactId)).toHaveLength(1);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(new Set(await of())).toEqual(new Set([left.other]));
});

test("independent probe: a customer's tick cannot land on a replacement profile number", async () => {
  const a = await trip();
  const replacement = "+919999900009";
  const user = actor(a.t, "asha");
  const shown = await a.shown("asha");
  expect(shown?.open).toHaveLength(1);
  expect(shown?.channel).toBe("whatsapp");
  // The original tab already saved its profile, but has not sent the tick yet.
  // Meanwhile the traveller record and the profile in another tab move to the new number.
  await a.t.run((ctx) =>
    ctx.db.patch("travellers", a.travellerOf.asha, { contactNo: replacement })
  );
  await user.mutation(api.userProfiles.updateMyProfile, { name: "Asha", phoneNumber: replacement });
  await a
    .choose(
      "asha",
      true,
      shown?.open.map(({ travellerId }) => travellerId)
    )
    .catch(() => null);
  expect((await a.shown("asha", replacement))?.agreed).toEqual([]);
});

test("independent probe: staff's open form cannot record a yes for a replacement number", async () => {
  const a = await trip();
  expect(await a.forTraveller(a.meera)).toMatchObject({ phoneEnding: "0001", state: "none" });
  await a.t.run((ctx) => ctx.db.patch("travellers", a.meera, { contactNo: "+919888800001" }));
  await a.record(a.meera).catch(() => null);
  expect(await a.forTraveller(a.meera)).toMatchObject({ state: "none" });
});

// Found by review: clearing the tick ends reminders too, and a new tick leaves them off.
test("the tick says when it leaves day plan reminders off", async () => {
  const a = await trip();
  const reminders = async () => (await a.shown("asha"))?.remindersStopped;
  await a.choose("asha", true);
  await a.t.run(async (ctx) => {
    const [contact] = await ctx.db.query("customerPhoneContacts").collect();
    if (!contact) {
      throw new Error("The yes made no contact");
    }
    const made = { createdAt: NOW, createdBy: "synthetic", updatedAt: NOW };
    const queryId = await ctx.db.insert("queries", {
      ...made,
      clientName: "Synthetic",
      contractingStatus: "Order Confirmed",
      paxCount: 1,
      queryCode: "Q-1",
      queryType: "FIT",
      salesStatus: "Order Confirmed",
      travelType: "Domestic Travel",
    });
    const at = { ...made, queryId };
    const proposalId = await ctx.db.insert("proposals", {
      ...at,
      clientName: "Synthetic",
      itinerarySummary: "Srinagar",
      preparedBy: "synthetic",
      proposalCode: "P-1",
      sellingPrice: 1000,
      status: "Sent",
    });
    const confirmedOfferId = await ctx.db.insert("confirmedOffers", {
      ...at,
      airfarePerPax: 0,
      confirmedPax: 1,
      landCostPerPax: 0,
      profitPerPax: 0,
      proposalId,
      sellingPricePerPax: 1000,
      travelStartDate: "2026-12-10",
      visaCostPerPax: 0,
    });
    await ctx.db.insert("customerTripReminders", {
      agreedAt: Date.now(),
      authUserId: "https://day-plans.test|asha",
      channel: "whatsapp",
      confirmedOfferId,
      contactId: contact._id,
      updatedAt: Date.now(),
    });
  });
  expect(await reminders()).toBe(false);
  await a.choose("asha", false);
  expect(await reminders()).toBe(true);
  await a.choose("asha", true);
  expect(await a.shown("asha")).toMatchObject({ agreed: [{}], remindersStopped: true });
  expect((await a.shown("ravi"))?.remindersStopped).toBe(false);
  await a.t.run(async (ctx) => {
    const [reminder] = await ctx.db.query("customerTripReminders").collect();
    if (reminder) {
      await ctx.db.patch("customerTripReminders", reminder._id, { agreedAt: Date.now() + 1000 });
    }
  });
  expect(await reminders()).toBe(false);
});

describe("a choice counts for the number it was made for", () => {
  const NEWER = "+919888800001";

  test("a stop from an old form stops nobody on the newer number, and says why", async () => {
    const a = await trip();
    await a.forTraveller(a.meera);
    await a.t.run((ctx) => ctx.db.patch("travellers", a.meera, { contactNo: NEWER }));
    await expect(a.record(a.meera)).rejects.toThrow("nothing was recorded");
    await expect(
      a.staff.mutation(api.customerPhoneAgreements.withdrawForTraveller, {
        how: "email",
        phone: NUMBER,
        travellerId: a.meera,
      })
    ).rejects.toThrow("nothing was recorded");
    await a.t.run(async (ctx) => {
      const [profile] = await ctx.db.query("userProfiles").collect();
      if (profile) {
        await ctx.db.patch("userProfiles", profile._id, { phoneNumber: NEWER });
      }
    });
    await expect(a.choose("asha", true)).rejects.toThrow("PHONE_NUMBER_CHANGED");
    await expect(a.choose("asha", false)).rejects.toThrow("PHONE_NUMBER_CHANGED");
    expect(await a.t.run((ctx) => ctx.db.query("customerPhoneConsents").collect())).toEqual([]);
  });

  test("random orders of showing, changing numbers and choosing put no yes on another number", async () => {
    const NUMBERS = [NUMBER, NEWER, "+919999900009", "+919777700009"];
    const kept = { orders: 0, recorded: 0, refused: 0 };
    for (let run = 1; run <= 300; run += 1) {
      let state = run;
      const pick = (sides: number) => {
        state = (state * 48_271) % 2_147_483_647;
        return state % sides;
      };
      const number = () => NUMBERS[pick(NUMBERS.length)] ?? NUMBER;
      const a = await trip();
      const yeses = () =>
        a.t.run(async (ctx) => {
          const rows = await ctx.db.query("customerPhoneConsents").collect();
          const said = rows.filter(({ action }) => action === "agreed");
          return await Promise.all(
            said.map(async ({ contactId }) => {
              const contact = await ctx.db.get("customerPhoneContacts", contactId);
              return contact?.phone;
            })
          );
        });
      const change = async () => {
        const next = number();
        const who = pick(2) === 0 ? a.travellerOf.asha : a.meera;
        if (pick(3) > 0) {
          await a.t.run((ctx) => ctx.db.patch("travellers", who, { contactNo: next }));
        }
        if (pick(3) > 0) {
          await actor(a.t, "asha").mutation(api.userProfiles.updateMyProfile, {
            name: "Asha",
            phoneNumber: next,
          });
        }
      };
      for (let step = 0; step < 8; step += 1) {
        const before = await yeses();
        let chosenFor: string | undefined;
        let sent: Promise<unknown>;
        if (pick(2) === 0) {
          chosenFor = number();
          const open = (await a.shown("asha", chosenFor))?.open ?? [];
          await change();
          sent = a.choose(
            "asha",
            true,
            open.map(({ travellerId }) => travellerId)
          );
        } else {
          chosenFor = (await a.forTraveller(a.meera))?.phone;
          await change();
          a.later();
          sent = a.record(a.meera);
        }
        const went = await sent.then(
          () => true,
          () => false
        );
        const added = (await yeses()).slice(before.length);
        kept.orders += 1;
        kept.recorded += added.length;
        kept.refused += went ? 0 : 1;
        expect(new Set(added).size, `run ${run}`).toBeLessThanOrEqual(1);
        expect(
          added.every((phone) => phone === chosenFor),
          `run ${run}`
        ).toBe(true);
      }
    }
    expect(kept.orders).toBe(2400);
    expect(kept.recorded).toBeGreaterThan(100);
    expect(kept.refused).toBeGreaterThan(100);
  }, 120_000);
});
