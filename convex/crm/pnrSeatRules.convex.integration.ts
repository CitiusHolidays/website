import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { NOW, outcome, type World, world } from "./groupWrites.fixture";

// Two rules the office set in December 2026: two travellers on one PNR never have the same seat,
// and a PNR never has more Issued tickets than its Total Seats. Synthetic data only.
const { ticketing } = api.crm;
const TAKEN = /Seat 14C on PNR RULES1 .* another traveller/;
const FULL = /PNR RULES1 has Total Seats set to 1/;

type Traveller = "mine" | "theirs";

async function setup(totalSeats = 9) {
  const w = await world("admin");
  // The world's own tickets would take part in every rule below.
  await w.t.run(async (ctx) => {
    for (const { _id } of await ctx.db.query("tickets").collect()) {
      await ctx.db.delete("tickets", _id);
    }
    for (const { _id } of await ctx.db.query("seatAllocations").collect()) {
      await ctx.db.delete("seatAllocations", _id);
    }
  });
  const addPnr = async (pnrCode: string, seats: number) =>
    (
      await w.actor.mutation(ticketing.createPnr, {
        airline: "Synthetic Air",
        jobCardId: w.jobCardId,
        pnrCode,
        route: "BOM-DPS",
        totalSeats: seats,
      })
    ).id;
  const pnrId = await addPnr("RULES1", totalSeats);
  const otherPnrId = await addPnr("RULES2", 9);
  const addTicket = async (
    who: Traveller,
    fields: {
      pnrId?: Id<"pnrs">;
      seatNumber?: string;
      ticketStatus?: Doc<"tickets">["ticketStatus"];
    } = {}
  ) =>
    (
      await w.actor.mutation(ticketing.createTicket, {
        jobCardId: w.jobCardId,
        paymentType: "Company Paid",
        pnrId,
        ticketStatus: "Pending Issue",
        travellerId: w[who].travellerId,
        ...fields,
      })
    ).id;
  const addSeat = async (
    who: Traveller,
    fields: { pnrId?: string; seatNumber?: string; status?: "Assigned" | "Available" | "Held" } = {}
  ) =>
    (
      await w.actor.mutation(ticketing.saveSeatAllocation, {
        jobCardId: w.jobCardId,
        pnrId,
        seatNumber: "14C",
        status: "Assigned",
        travellerId: w[who].travellerId,
        ...fields,
      })
    ).id;
  return { addPnr, addSeat, addTicket, otherPnrId, pnrId, w };
}

const seatOf = async (w: World, ticketId: Id<"tickets">) =>
  (await w.t.run((ctx) => ctx.db.get("tickets", ticketId)))?.seatNumber || "none";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("a seat taken from a traveller leaves their ticket", () => {
  test("given to someone else", async () => {
    const f = await setup();
    const [mine, theirs] = [await f.addTicket("mine"), await f.addTicket("theirs")];
    const seatAllocationId = await f.addSeat("mine");
    await f.w.actor.mutation(ticketing.updateSeatAllocation, {
      seatAllocationId,
      travellerId: f.w.theirs.travellerId,
    });
    expect([await seatOf(f.w, mine), await seatOf(f.w, theirs)]).toEqual(["none", "14C"]);
  });

  test("made available, held or deleted", async () => {
    const f = await setup();
    const ticketId = await f.addTicket("mine");
    const seatAllocationId = await f.addSeat("mine");
    const set = (status: "Assigned" | "Available" | "Held") =>
      f.w.actor.mutation(ticketing.updateSeatAllocation, { seatAllocationId, status });
    await set("Available");
    expect(await seatOf(f.w, ticketId)).toBe("none");
    await set("Assigned");
    expect(await seatOf(f.w, ticketId)).toBe("14C");
    await set("Held");
    expect(await seatOf(f.w, ticketId)).toBe("none");
    await set("Assigned");
    await f.w.actor.mutation(ticketing.removeSeatAllocation, { seatAllocationId });
    expect(await seatOf(f.w, ticketId)).toBe("none");
  });

  test("a seat somebody typed on the ticket stays, and so does one they still have", async () => {
    const f = await setup();
    const ticketId = await f.addTicket("mine");
    const spare = await f.addSeat("mine");
    await f.addSeat("mine");
    await f.w.actor.mutation(ticketing.removeSeatAllocation, { seatAllocationId: spare });
    expect(await seatOf(f.w, ticketId)).toBe("14C");
    const typed = await f.addSeat("mine", { seatNumber: "15A" });
    await f.w.actor.mutation(ticketing.updateTicket, { seatNumber: "16B", ticketId });
    await f.w.actor.mutation(ticketing.removeSeatAllocation, { seatAllocationId: typed });
    expect(await seatOf(f.w, ticketId)).toBe("16B");
  });

  test("a seat on one PNR leaves the ticket on another alone", async () => {
    const f = await setup();
    const out = await f.addTicket("mine");
    const back = await f.addTicket("mine", { pnrId: f.otherPnrId, seatNumber: "2A" });
    const seatAllocationId = await f.addSeat("mine");
    expect([await seatOf(f.w, out), await seatOf(f.w, back)]).toEqual(["14C", "2A"]);
    await f.w.actor.mutation(ticketing.updateSeatAllocation, {
      pnrId: f.otherPnrId,
      seatAllocationId,
    });
    expect([await seatOf(f.w, out), await seatOf(f.w, back)]).toEqual(["none", "14C"]);
  });
});

describe("two travellers on one PNR never have the same seat", () => {
  test("a second seat row, also one only held or typed in small letters", async () => {
    const f = await setup();
    await f.addSeat("mine");
    expect(await outcome(f.addSeat("theirs"))).toMatch(TAKEN);
    expect(await outcome(f.addSeat("theirs", { seatNumber: " 14c ", status: "Held" }))).toMatch(
      TAKEN
    );
  });

  test("the same number is fine on another PNR, for the same traveller or on a free row", async () => {
    const f = await setup();
    await f.addSeat("mine");
    await f.addSeat("mine");
    await f.addSeat("theirs", { pnrId: f.otherPnrId });
    await f.addSeat("theirs", { status: "Available" });
    expect(await f.w.t.run((ctx) => ctx.db.query("seatAllocations").collect())).toHaveLength(4);
  });

  test("an edited seat row", async () => {
    const f = await setup();
    await f.addSeat("mine");
    const seatAllocationId = await f.addSeat("theirs", { pnrId: f.otherPnrId, seatNumber: "15A" });
    const edit = (fields: { pnrId?: string; seatNumber?: string }) =>
      f.w.actor.mutation(ticketing.updateSeatAllocation, { seatAllocationId, ...fields });
    expect(await outcome(edit({ pnrId: f.pnrId, seatNumber: "14C" }))).toMatch(TAKEN);
    await edit({ pnrId: f.pnrId });
    expect(await outcome(edit({ seatNumber: "14C" }))).toMatch(TAKEN);
  });

  test("a ticket: new, edited, moved to the PNR or taken up again", async () => {
    const f = await setup();
    await f.addTicket("mine", { seatNumber: "14C" });
    expect(await outcome(f.addTicket("theirs", { seatNumber: "14c" }))).toMatch(TAKEN);
    const ticketId = await f.addTicket("theirs");
    const edit = (fields: { pnrId?: string; seatNumber?: string }) =>
      f.w.actor.mutation(ticketing.updateTicket, { ticketId, ...fields });
    expect(await outcome(edit({ seatNumber: "14C" }))).toMatch(TAKEN);
    await edit({ pnrId: f.otherPnrId, seatNumber: "14C" });
    expect(await outcome(edit({ pnrId: f.pnrId }))).toMatch(TAKEN);
    await f.w.actor.mutation(ticketing.updateTicketStatus, { ticketId, ticketStatus: "Cancelled" });
    await edit({ pnrId: f.pnrId });
    expect(
      await outcome(
        f.w.actor.mutation(ticketing.updateTicketStatus, { ticketId, ticketStatus: "Issued" })
      )
    ).toMatch(TAKEN);
  });

  test("a seat row without a PNR, when it reaches a ticket on one", async () => {
    const f = await setup();
    await f.addTicket("mine", { seatNumber: "14C" });
    const ticketId = await f.addTicket("theirs");
    expect(await outcome(f.addSeat("theirs", { pnrId: undefined }))).toMatch(TAKEN);
    expect(await seatOf(f.w, ticketId)).toBe("none");
  });

  test("a cancelled ticket's seat can go to someone else", async () => {
    const f = await setup();
    await f.addTicket("mine", { seatNumber: "14C", ticketStatus: "Cancelled" });
    const ticketId = await f.addTicket("theirs", { seatNumber: "14C" });
    expect(await seatOf(f.w, ticketId)).toBe("14C");
  });

  test("two who already share a seat can still be edited, and one can move", async () => {
    const f = await setup();
    const mine = await f.addSeat("mine");
    const theirs = await f.addSeat("theirs", { seatNumber: "15A" });
    const ticketId = await f.addTicket("theirs");
    await f.w.t.run((ctx) => ctx.db.patch("seatAllocations", theirs, { seatNumber: "14C" }));
    await f.w.actor.mutation(ticketing.updateSeatAllocation, {
      notes: "Near the exit",
      seatAllocationId: mine,
    });
    await f.w.actor.mutation(ticketing.updateSeatAllocation, {
      notes: "Vegetarian",
      seatAllocationId: theirs,
    });
    await f.w.actor.mutation(ticketing.updateTicket, { mealPreference: "Veg", ticketId });
    await f.w.actor.mutation(ticketing.updateSeatAllocation, {
      seatAllocationId: theirs,
      seatNumber: "16B",
    });
    expect(await seatOf(f.w, ticketId)).toBe("16B");
  });
});

describe("a PNR never has more Issued tickets than Total Seats", () => {
  const issued = async (f: Awaited<ReturnType<typeof setup>>) =>
    (await f.w.t.run((ctx) => ctx.db.get("pnrs", f.pnrId)))?.issuedSeats;

  test("a new ticket, a status change and a move are refused on a full PNR", async () => {
    const f = await setup(1);
    await f.addTicket("mine", { ticketStatus: "Issued" });
    expect(await outcome(f.addTicket("theirs", { ticketStatus: "Issued" }))).toMatch(FULL);
    const ticketId = await f.addTicket("theirs");
    expect(
      await outcome(
        f.w.actor.mutation(ticketing.updateTicketStatus, { ticketId, ticketStatus: "Issued" })
      )
    ).toMatch(FULL);
    await f.w.actor.mutation(ticketing.updateTicket, {
      pnrId: f.otherPnrId,
      ticketId,
      ticketStatus: "Issued",
    });
    expect(
      await outcome(f.w.actor.mutation(ticketing.updateTicket, { pnrId: f.pnrId, ticketId }))
    ).toMatch(FULL);
    expect(await issued(f)).toBe(1);
  });

  test("more Total Seats, or a cancelled ticket, makes room", async () => {
    const f = await setup(1);
    const first = await f.addTicket("mine", { ticketStatus: "Issued" });
    await f.w.actor.mutation(ticketing.updatePnr, { pnrId: f.pnrId, totalSeats: 2 });
    await f.addTicket("theirs", { ticketStatus: "Issued" });
    await f.w.actor.mutation(ticketing.updateTicketStatus, {
      ticketId: first,
      ticketStatus: "Cancelled",
    });
    await f.addTicket("mine", { ticketStatus: "Issued" });
    expect(await issued(f)).toBe(2);
  });

  test("Total Seats can't go below the tickets already issued", async () => {
    const f = await setup(3);
    await f.addTicket("mine", { ticketStatus: "Issued" });
    await f.addTicket("theirs", { ticketStatus: "Issued" });
    const total = (totalSeats: number) =>
      outcome(f.w.actor.mutation(ticketing.updatePnr, { pnrId: f.pnrId, totalSeats }));
    expect(await total(1)).toMatch(/Total Seats can't be lower .*RULES1 \(2\)/);
    expect(await total(2)).not.toMatch(/Total Seats/);
  });

  test("a stored count that is too high refuses nobody a free seat", async () => {
    const f = await setup(2);
    await f.addTicket("mine", { ticketStatus: "Issued" });
    await f.w.t.run((ctx) => ctx.db.patch("pnrs", f.pnrId, { issuedSeats: 2 }));
    await f.addTicket("theirs", { ticketStatus: "Issued" });
    expect(await f.w.t.run((ctx) => ctx.db.query("tickets").collect())).toHaveLength(2);
  });

  test("a PNR that is already over full can be edited, and raised step by step", async () => {
    const f = await setup(3);
    const ticketId = await f.addTicket("mine", { ticketStatus: "Issued" });
    await f.addTicket("mine", { ticketStatus: "Issued" });
    await f.addTicket("theirs", { ticketStatus: "Issued" });
    await f.w.t.run((ctx) => ctx.db.patch("pnrs", f.pnrId, { totalSeats: 1 }));
    await f.w.actor.mutation(ticketing.updatePnr, {
      fareType: "Group",
      pnrId: f.pnrId,
      totalSeats: 1,
    });
    await f.w.actor.mutation(ticketing.updatePnr, { pnrId: f.pnrId, totalSeats: 2 });
    await f.w.actor.mutation(ticketing.updateTicket, { mealPreference: "Veg", ticketId });
    expect(await issued(f)).toBe(3);
  });
});
