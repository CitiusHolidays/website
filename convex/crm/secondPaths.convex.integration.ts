import { afterEach, describe, expect, test, vi } from "vitest";
import { endHarness, passportPage, tripHarness } from "../../test-helpers/tripPassportHarness";
import { api } from "../_generated/api";
import { encryptPassportFields } from "../lib/encryption";
import { world } from "./groupWrites.fixture";

/**
 * Two ways to the same write that do not keep the same rule. `test.fails` marks what goes wrong
 * today: when the rule is kept everywhere, that test turns red, and then it loses its `.fails`. The
 * plain test beside each one shows the way that keeps the rule. Synthetic people only.
 */
const { finance, jobCards, ticketing, travellers } = api.crm;
const PHONE = "+919810012345";

afterEach(endHarness);

/** A traveller who agreed to WhatsApp messages on a number nobody else has, and may have said STOP since. */
async function agreedToMessages({ stoppedAt }: { stoppedAt?: number } = {}) {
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
      stoppedAt,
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
        stops: (await ctx.db.query("customerPhoneStops").collect()).map((row) => row.stoppedAt),
      }));
    },
    travellerId,
    w,
  };
}
const NOTHING_KEPT = { agreements: 0, guests: 0, numbers: 0, stops: [] };

describe("somebody who is deleted", () => {
  test("is gone from the list after either delete", async () => {
    const one = await agreedToMessages();
    await one.w.actor.mutation(travellers.remove, { travellerId: one.travellerId });
    expect(await one.afterCleanup()).toMatchObject({ guests: 0 });
    const all = await agreedToMessages();
    await all.w.actor.mutation(jobCards.remove, { jobCardId: all.w.jobCardId });
    expect(await all.afterCleanup()).toMatchObject({ guests: 0 });
  });

  // Their number goes either way. A STOP they said stays, without the number.
  const BEFORE = [
    ["who agreed", {}, NOTHING_KEPT],
    ["who said STOP", { stoppedAt: 2 }, { ...NOTHING_KEPT, stops: [2] }],
  ] as const;

  test.each(BEFORE)(
    "%s leaves no number when the traveller is deleted",
    async (_who, said, left) => {
      const { afterCleanup, travellerId, w } = await agreedToMessages(said);
      await w.actor.mutation(travellers.remove, { travellerId });
      expect(await afterCleanup()).toEqual(left);
    }
  );

  test.each(BEFORE)(
    "%s leaves no number when the Job Card is deleted",
    async (_who, said, left) => {
      const { afterCleanup, w } = await agreedToMessages(said);
      await w.actor.mutation(jobCards.remove, { jobCardId: w.jobCardId });
      expect(await afterCleanup()).toEqual(left);
    }
  );
});

/** A child whose age came from a passport, with a parent and their consent added by staff, or without. */
async function childWithConsent({ isStaffSure = true } = {}) {
  const h = await tripHarness();
  const trip = await h.jobCard();
  const [parent, child] = await Promise.all([
    h.traveller(trip, { fullName: "Meena Menon", isMinor: false }),
    h.traveller(trip, { fullName: "RIA MENON", givenName: "RIA", surname: "MENON" }),
  ]);
  await h.drop(trip, [
    passportPage({ birth: "2018-05-05", given: "RIA", number: "Z7000001", surname: "MENON" }),
  ]);
  const edit = (fields: { isMinor?: boolean | null }) =>
    h.as("operations").mutation(travellers.update, { travellerId: child, ...fields });
  if (isStaffSure) {
    await h.as("operations").mutation(travellers.update, {
      guardianTravellerIds: [parent],
      parentalConsentReceived: true,
      travellerId: child,
    });
  }
  const marks = async () => {
    const row = await h.t.run((ctx) => ctx.db.get("travellers", child));
    return {
      consent: row?.parentalConsent !== undefined,
      isMinor: row?.isMinor,
      parent: row?.firstGuardianTravellerId !== undefined,
    };
  };
  const marked = { consent: isStaffSure, isMinor: true, parent: isStaffSure };
  expect(await marks()).toEqual(marked);
  return { child, edit, h, marked, marks };
}
const NOT_A_MINOR = { consent: false, isMinor: undefined, parent: false };

describe("a child whose age is taken back", () => {
  test("loses the parent and the consent in the form", async () => {
    const { edit, marks } = await childWithConsent();
    await edit({ isMinor: null });
    expect(await marks()).toEqual(NOT_A_MINOR);
  });

  test("is of unknown age again after the passport is undone", async () => {
    const { h, marks } = await childWithConsent({ isStaffSure: false });
    const [file] = await h.all("tripPassportFiles");
    await h.undo(file._id);
    expect(await marks()).toEqual(NOT_A_MINOR);
  });

  // No passport sets a parent or a consent. Who has one is a minor by staff's own word.
  test("stays a minor after the undo with the parent and the consent staff recorded", async () => {
    const { h, marked, marks } = await childWithConsent();
    const [file] = await h.all("tripPassportFiles");
    await h.undo(file._id);
    expect(await marks()).toEqual(marked);
  });

  test("loses all three when the undo brings an adult's birth date back", async () => {
    const { child, h, marks } = await childWithConsent();
    const [file] = await h.all("tripPassportFiles");
    await h.t.run(async (ctx) => {
      const { undo } = (await ctx.db.get("tripPassportFiles", file._id)) ?? {};
      if (undo) {
        // As when staff had typed these details, and settled the child's passport over them.
        const encryptedPayload = encryptPassportFields({ dateOfBirth: "1990-05-05" });
        await ctx.db.patch("tripPassportFiles", file._id, {
          undo: { ...undo, detailsBefore: { encryptedPayload } },
        });
      }
    });
    await h.undo(file._id);
    expect(await marks()).toEqual(NOT_A_MINOR);
    const logged = await h.t.run((ctx) => ctx.db.query("activityLogs").collect());
    expect(
      logged.filter(
        ({ action, entityId }) => action === "parental_consent_cleared" && entityId === child
      )
    ).toHaveLength(1);
  });
});

/** A seat on a traveller's ticket, which the ticket desk changed on the ticket since. */
async function seatChangedOnTicket() {
  const { actor, jobCardId, mine, t } = await world("admin");
  const { id: seatAllocationId } = await actor.mutation(ticketing.saveSeatAllocation, {
    jobCardId,
    pnrId: mine.pnrId,
    seatNumber: "14C",
    status: "Assigned",
    travellerId: mine.travellerId,
  });
  await actor.mutation(ticketing.updateTicket, { seatNumber: "20A", ticketId: mine.ticketId });
  return {
    edit: async (fields: {
      notes?: string;
      pnrId?: string;
      seatNumber?: string;
      status?: "Assigned" | "Held";
      travellerId?: string;
    }) => {
      await actor.mutation(ticketing.updateSeatAllocation, { seatAllocationId, ...fields });
      return (await t.run((ctx) => ctx.db.get("tickets", mine.ticketId)))?.seatNumber;
    },
    mine,
  };
}

describe("a seat changed on the ticket", () => {
  test("stays through every edit of the seat row that does not say the seat", async () => {
    const { edit, mine } = await seatChangedOnTicket();
    expect(await edit({ notes: "Window" })).toBe("20A");
    expect(await edit({ notes: "Window", status: "Assigned" })).toBe("20A");
    expect(await edit({ travellerId: mine.travellerId })).toBe("20A");
    expect(await edit({ pnrId: mine.pnrId })).toBe("20A");
    expect(await edit({ pnrId: "" })).toBe("20A");
  });

  test("gives way when somebody says the seat, or assigns the row anew", async () => {
    const said = await seatChangedOnTicket();
    expect(await said.edit({ seatNumber: "15D" })).toBe("15D");
    const anew = await seatChangedOnTicket();
    expect(await anew.edit({ status: "Held" })).toBe("20A");
    expect(await anew.edit({ status: "Assigned" })).toBe("14C");
  });
});

describe("an expense is for more than nothing", () => {
  const claim = { category: "Hotel", paidBy: "Employee" };
  const NOTHING = "Enter at least one expense amount greater than zero.";
  const WRONG = [
    ["nothing", { cashAmount: 0 }, NOTHING],
    ["less than nothing", { cashAmount: -500 }, "Cash Amount cannot be negative."],
    ["no number", { cashAmount: Number.NaN }, "Cash Amount cannot be negative."],
    [
      "less than nothing in one part",
      { cardAmount: 900, cashAmount: -500 },
      "Cash Amount cannot be negative.",
    ],
    ["a total of nothing", { amount: 0 }, NOTHING],
    ["a total below nothing", { amount: -500 }, NOTHING],
    ["a total that is no number", { amount: Number.NaN }, NOTHING],
  ] as const;

  test.each(WRONG)("a new one for %s is refused", async (_name, amounts, words) => {
    const { actor } = await world("admin");
    await expect(actor.mutation(finance.createExpense, { ...claim, ...amounts })).rejects.toThrow(
      words
    );
  });

  test.each(WRONG)("one changed to %s is refused", async (_name, amounts, words) => {
    const { actor } = await world("admin");
    const { id } = await actor.mutation(finance.createExpense, { ...claim, cashAmount: 100 });
    await expect(
      actor.mutation(finance.updateExpense, { expenseId: id, ...amounts })
    ).rejects.toThrow(words);
  });

  test("one part can go to nothing while another part is left", async () => {
    const { actor } = await world("admin");
    const parts = { cardAmount: 900, cashAmount: 100 };
    const { id } = await actor.mutation(finance.createExpense, { ...claim, ...parts });
    await actor.mutation(finance.updateExpense, { cashAmount: 0, expenseId: id });
    const row = await actor.query(finance.getExpenseListRow, { expenseId: id });
    expect(row).toMatchObject({ amount: 900, cardAmount: 900, cashAmount: 0 });
  });

  test("one whose total was lost is not sent, whatever its parts say", async () => {
    const { actor, t } = await world("admin");
    const { id: expenseId } = await actor.mutation(finance.createExpense, {
      ...claim,
      cashAmount: 100,
    });
    await t.run((ctx) => ctx.db.patch("expenseEntries", expenseId, { amount: 0 }));
    await expect(actor.mutation(finance.submitExpenseForApproval, { expenseId })).rejects.toThrow(
      NOTHING
    );
  });

  test("an old one for nothing takes a note, but is sent only once it has an amount", async () => {
    const { actor, t } = await world("admin");
    const { id: expenseId } = await actor.mutation(finance.createExpense, {
      ...claim,
      cashAmount: 100,
    });
    await t.run((ctx) => ctx.db.patch("expenseEntries", expenseId, { amount: 0, cashAmount: 0 }));
    await actor.mutation(finance.updateExpense, { expenseId, notes: "Synthetic note" });
    // The page sends the parts and the currency of an amount together.
    const parts = { cardAmount: 0, cashAmount: 0, currency: "USD", epayAmount: 0 } as const;
    await actor.mutation(finance.updateExpense, { expenseId, ...parts });
    const row = () => actor.query(finance.getExpenseListRow, { expenseId });
    expect(await row()).toMatchObject({
      canSubmit: false,
      currency: "USD",
      notes: "Synthetic note",
      submitNeeds: NOTHING,
    });
    await expect(actor.mutation(finance.submitExpenseForApproval, { expenseId })).rejects.toThrow(
      NOTHING
    );
    await actor.mutation(finance.updateExpense, { cashAmount: 40, expenseId });
    expect(await row()).toMatchObject({ amount: 40, canSubmit: true, submitNeeds: null });
    await actor.mutation(finance.submitExpenseForApproval, { expenseId });
  });
});
