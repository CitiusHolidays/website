import { afterEach, describe, expect, test, vi } from "vitest";
import { endHarness, passportPage, tripHarness } from "../../test-helpers/tripPassportHarness";
import { api } from "../_generated/api";
import { world } from "./groupWrites.fixture";

/**
 * Two ways to the same write that do not keep the same rule. `test.fails` marks what goes wrong
 * today: when the rule is kept everywhere, that test turns red, and then it loses its `.fails`. The
 * plain test beside each one shows the way that keeps the rule. Synthetic people only.
 */
const { finance, jobCards, ticketing, travellers } = api.crm;
const PHONE = "+919810012345";

afterEach(endHarness);

/** A traveller who agreed to WhatsApp messages on a number nobody else has. */
async function agreedToMessages() {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout"] });
  const w = await world("admin", {});
  const { travellerId } = w.mine;
  await w.t.run(async (ctx) => {
    await ctx.db.patch("travellers", travellerId, { contactNo: PHONE });
    const contactId = await ctx.db.insert("customerPhoneContacts", {
      agreedAt: 1,
      channel: "whatsapp",
      createdAt: 1,
      phone: PHONE,
      updatedAt: 1,
    });
    await ctx.db.insert("customerPhoneConsents", {
      action: "agreed",
      at: 1,
      channel: "whatsapp",
      contactId,
      jobCardId: w.jobCardId,
      place: "traveller_form",
      travellerId,
      wording: "1",
    });
  });
  return {
    afterCleanup: async () => {
      await w.t.finishAllScheduledFunctions(vi.runAllTimers);
      return await w.t.run(async (ctx) => ({
        agreements: (await ctx.db.query("customerPhoneConsents").collect()).length,
        guests: (await ctx.db.query("travellers").collect()).filter(
          ({ _id }) => _id === travellerId
        ).length,
        numbers: (await ctx.db.query("customerPhoneContacts").collect()).length,
      }));
    },
    travellerId,
    w,
  };
}
const NOTHING_KEPT = { agreements: 0, guests: 0, numbers: 0 };

describe("somebody who is deleted", () => {
  test("is gone from the list after either delete", async () => {
    const one = await agreedToMessages();
    await one.w.actor.mutation(travellers.remove, { travellerId: one.travellerId });
    expect(await one.afterCleanup()).toMatchObject({ guests: 0 });
    const all = await agreedToMessages();
    await all.w.actor.mutation(jobCards.remove, { jobCardId: all.w.jobCardId });
    expect(await all.afterCleanup()).toMatchObject({ guests: 0 });
  });

  test.fails("leaves their phone number behind when the traveller is deleted", async () => {
    const { afterCleanup, travellerId, w } = await agreedToMessages();
    await w.actor.mutation(travellers.remove, { travellerId });
    expect(await afterCleanup()).toEqual(NOTHING_KEPT);
  });

  test.fails("leaves their phone number behind when the Job Card is deleted", async () => {
    const { afterCleanup, w } = await agreedToMessages();
    await w.actor.mutation(jobCards.remove, { jobCardId: w.jobCardId });
    expect(await afterCleanup()).toEqual(NOTHING_KEPT);
  });
});

/** A child whose age came from a passport, with a parent and their consent added by staff. */
async function childWithConsent() {
  const h = await tripHarness();
  const trip = await h.jobCard();
  const parent = await h.traveller(trip, { fullName: "Meena Menon", isMinor: false });
  const child = await h.traveller(trip, {
    fullName: "RIA MENON",
    givenName: "RIA",
    surname: "MENON",
  });
  await h.drop(trip, [
    passportPage({ birth: "2018-05-05", given: "RIA", number: "Z7000001", surname: "MENON" }),
  ]);
  const edit = (fields: { isMinor?: boolean | null }) =>
    h.as("operations").mutation(travellers.update, { travellerId: child, ...fields });
  await h.as("operations").mutation(travellers.update, {
    guardianTravellerIds: [parent],
    parentalConsentReceived: true,
    travellerId: child,
  });
  const marks = async () => {
    const row = await h.t.run((ctx) => ctx.db.get("travellers", child));
    return {
      consent: row?.parentalConsent !== undefined,
      isMinor: row?.isMinor,
      parent: row?.firstGuardianTravellerId !== undefined,
    };
  };
  expect(await marks()).toEqual({ consent: true, isMinor: true, parent: true });
  return { edit, h, marks };
}
const NOT_A_MINOR = { consent: false, isMinor: undefined, parent: false };

describe("a child whose age is taken back", () => {
  test("loses the parent and the consent in the form", async () => {
    const { edit, marks } = await childWithConsent();
    await edit({ isMinor: null });
    expect(await marks()).toEqual(NOT_A_MINOR);
  });

  test.fails("keeps a parental consent after the passport is undone", async () => {
    const { h, marks } = await childWithConsent();
    const [file] = await h.all("tripPassportFiles");
    await h.undo(file._id);
    expect(await marks()).toEqual(NOT_A_MINOR);
  });
});

test.fails("a note on a seat puts the old seat back on the ticket", async () => {
  const { actor, jobCardId, mine, t } = await world("admin");
  const { id: seatAllocationId } = await actor.mutation(ticketing.saveSeatAllocation, {
    jobCardId,
    pnrId: mine.pnrId,
    seatNumber: "14C",
    status: "Assigned",
    travellerId: mine.travellerId,
  });
  await actor.mutation(ticketing.updateTicket, { seatNumber: "20A", ticketId: mine.ticketId });
  await actor.mutation(ticketing.updateSeatAllocation, { notes: "Window", seatAllocationId });
  const ticket = await t.run((ctx) => ctx.db.get("tickets", mine.ticketId));
  expect(ticket?.seatNumber).toBe("20A");
});

describe("an expense is for more than nothing", () => {
  const claim = { category: "Hotel", paidBy: "Employee" };
  const WRONG = [
    ["nothing", { cashAmount: 0 }],
    ["less than nothing", { cashAmount: -500 }],
    ["no number", { cashAmount: Number.NaN }],
    ["less than nothing in one part", { cardAmount: 900, cashAmount: -500 }],
  ] as const;

  test.fails.each(WRONG)("a new one for %s is saved", async (_name, amounts) => {
    const { actor } = await world("admin");
    await expect(actor.mutation(finance.createExpense, { ...claim, ...amounts })).rejects.toThrow();
  });

  test.fails.each(WRONG)("one changed to %s is saved", async (_name, amounts) => {
    const { actor } = await world("admin");
    const { id } = await actor.mutation(finance.createExpense, { ...claim, cashAmount: 100 });
    await expect(
      actor.mutation(finance.updateExpense, { expenseId: id, ...amounts })
    ).rejects.toThrow();
  });
});
