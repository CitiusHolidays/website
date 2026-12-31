import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { NOW, outcome, type World, world } from "./groupWrites.fixture";
import type { PublicPassengerImportRow } from "./importRows";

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
  const [pnrId, otherPnrId] = await Promise.all([
    addPnr("RULES1", totalSeats),
    addPnr("RULES2", 9),
  ]);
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

const sheetRow = (
  fullName: string,
  more: Partial<PublicPassengerImportRow> = {}
): PublicPassengerImportRow => ({
  foodPreference: "Veg",
  fullName,
  guestType: "Client",
  id: `Sheet1:${fullName}`,
  importKey: `key-${fullName}`,
  passport: {},
  paymentType: "Company Paid",
  roomType: "Twin",
  sourceRowNumber: 2,
  sourceSheet: "Sheet1",
  visaRequired: false,
  ...more,
});

const importRows = async (w: World, rows: PublicPassengerImportRow[]) =>
  await w.actor.action(api.crm.importActions.commitPassengerImport, {
    jobCardId: w.jobCardId,
    rows,
  });

async function pnrState(w: World, pnrCode: string) {
  return await w.t.run(async (ctx) => {
    const pnr = (await ctx.db.query("pnrs").collect()).find((row) => row.pnrCode === pnrCode);
    const tickets = pnr
      ? await ctx.db
          .query("tickets")
          .withIndex("by_pnrId", (q) => q.eq("pnrId", pnr._id))
          .collect()
      : [];
    const seats = pnr
      ? await ctx.db
          .query("seatAllocations")
          .withIndex("by_pnrId", (q) => q.eq("pnrId", pnr._id))
          .collect()
      : [];
    return {
      issued: tickets.filter((ticket) => ticket.ticketStatus === "Issued"),
      pnr,
      seats,
      tickets,
    };
  });
}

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
    expect(await seatOf(f.w, ticketId)).toBe("none");
    const seatAllocationId = await f.addSeat("mine");
    expect(await seatOf(f.w, ticketId)).toBe("14C");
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
    expect(await seatOf(f.w, ticketId)).toBe("none");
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
    const [out, back] = await Promise.all([
      f.addTicket("mine"),
      f.addTicket("mine", { pnrId: f.otherPnrId, seatNumber: "2A" }),
    ]);
    expect(await seatOf(f.w, out)).toBe("none");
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
    const [mine, theirs, ticketId] = await Promise.all([
      f.addSeat("mine"),
      f.addSeat("theirs", { seatNumber: "15A" }),
      f.addTicket("theirs"),
    ]);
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
    expect(await total(2)).toBe("saved");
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

describe("sheet imports follow the seat rules", () => {
  beforeEach(() => {
    vi.stubEnv("ENCRYPTION_KEY", btoa("0".repeat(32)));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test("a multi-passenger sheet import on a new PNR raises Total Seats for every ticket", async () => {
    const w = await world("admin");
    const result = await importRows(w, [
      sheetRow("Import One", { ticketing: { domesticPnr: "IMPS1", domesticTicket: "TKT-1" } }),
      sheetRow("Import Two", {
        sourceRowNumber: 3,
        ticketing: { domesticPnr: "IMPS1", domesticTicket: "TKT-2" },
      }),
    ]);
    expect(result.failed).toBe(0);
    const state = await pnrState(w, "IMPS1");
    expect(state.issued.map((ticket) => ticket.ticketNumber)).toEqual(["TKT-1", "TKT-2"]);
    expect(state.pnr).toMatchObject({ issuedSeats: 2, totalSeats: 2 });
    const { pnr } = state;
    if (!pnr) {
      throw new Error("no imported PNR");
    }
    const manual = () =>
      w.actor.mutation(ticketing.createTicket, {
        jobCardId: w.jobCardId,
        paymentType: "Company Paid",
        pnrId: pnr._id,
        ticketNumber: "TKT-3",
        ticketStatus: "Issued",
        travellerId: w.mine.travellerId,
      });
    expect(await outcome(manual())).toMatch(/PNR IMPS1 has Total Seats set to 2/);
  });

  test("re-importing a pending ticket counts every issued ticket even with stale seats", async () => {
    const w = await world("admin");
    const firstRow = sheetRow("Import One", {
      ticketing: { domesticPnr: "IMPS2", domesticTicket: "TKT-1" },
    });
    const first = await importRows(w, [firstRow]);
    expect(first.failed).toBe(0);
    const before = await pnrState(w, "IMPS2");
    const pnrId = before.pnr?._id;
    const ticketId = before.tickets[0]?._id;
    if (!(pnrId && ticketId)) {
      throw new Error("no imported ticket");
    }
    await w.actor.mutation(ticketing.updateTicketStatus, {
      ticketId: String(ticketId),
      ticketStatus: "Pending Issue",
    });
    // Simulate a stale stored count and Total Seats lowered to one before re-import.
    await w.t.run((ctx) => ctx.db.patch("pnrs", pnrId, { issuedSeats: 1, totalSeats: 1 }));
    const returned = await importRows(w, [
      { ...firstRow, specialRequests: "Re-imported after pending" },
    ]);
    expect(returned.failed).toBe(0);
    const afterReimport = await pnrState(w, "IMPS2");
    expect(afterReimport.issued).toHaveLength(1);
    expect(afterReimport.pnr).toMatchObject({ issuedSeats: 1, totalSeats: 1 });

    const second = await importRows(w, [
      sheetRow("Import Two", { ticketing: { domesticPnr: "IMPS2", domesticTicket: "TKT-2" } }),
    ]);
    expect(second.failed).toBe(0);
    const afterSecond = await pnrState(w, "IMPS2");
    expect(afterSecond.issued.map((ticket) => ticket.ticketNumber)).toEqual(["TKT-1", "TKT-2"]);
    expect(afterSecond.pnr?.issuedSeats).toBe(afterSecond.issued.length);
    expect(afterSecond.pnr?.totalSeats).toBeGreaterThanOrEqual(afterSecond.issued.length);
    expect(afterSecond.pnr).toMatchObject({ issuedSeats: 2, totalSeats: 2 });

    const { pnr } = afterSecond;
    if (!pnr) {
      throw new Error("no imported PNR");
    }
    const manual = () =>
      w.actor.mutation(ticketing.createTicket, {
        jobCardId: w.jobCardId,
        paymentType: "Company Paid",
        pnrId: pnr._id,
        ticketNumber: "TKT-3",
        ticketStatus: "Issued",
        travellerId: w.mine.travellerId,
      });
    expect(await outcome(manual())).toMatch(/PNR IMPS2 has Total Seats set to 2/);
    await w.actor.mutation(ticketing.updatePnr, { pnrId: pnr._id, totalSeats: 3 });
    expect(await outcome(manual())).toBe("saved");
  });

  test("re-importing a cancelled seated ticket leaves it cancelled and keeps the other traveller's seat", async () => {
    const w = await world("admin");
    const row = sheetRow("Seat Import", {
      ticketing: { domesticPnr: "IMPS3", domesticTicket: "TKT-S1" },
    });
    const first = await importRows(w, [row]);
    expect(first.failed).toBe(0);
    const before = await pnrState(w, "IMPS3");
    const pnrId = before.pnr?._id;
    const ticketId = before.tickets[0]?._id;
    if (!(pnrId && ticketId)) {
      throw new Error("no imported ticket");
    }
    await w.actor.mutation(ticketing.updateTicket, {
      seatNumber: "14C",
      ticketId: String(ticketId),
    });
    await w.actor.mutation(ticketing.updateTicketStatus, {
      ticketId: String(ticketId),
      ticketStatus: "Cancelled",
    });
    await w.actor.mutation(ticketing.saveSeatAllocation, {
      jobCardId: w.jobCardId,
      pnrId,
      seatNumber: "14C",
      status: "Assigned",
      travellerId: w.theirs.travellerId,
    });
    const returned = await importRows(w, [{ ...row, specialRequests: "Re-imported" }]);
    expect(returned.failed).toBe(0);
    const after = await pnrState(w, "IMPS3");
    expect(after.tickets.find((ticket) => ticket._id === ticketId)?.ticketStatus).toBe("Cancelled");
    expect(after.issued).toHaveLength(0);
    expect(
      after.seats
        .filter((seat) => seat.seatNumber === "14C" && seat.status === "Assigned")
        .map((seat) => seat.travellerId)
    ).toEqual([w.theirs.travellerId]);
  });
});

describe("Total Seats on a new PNR", () => {
  test("refuses less than none in the words the edit uses, and takes none", async () => {
    const { addPnr, pnrId, w } = await setup();
    const refusal = await outcome(w.actor.mutation(ticketing.updatePnr, { pnrId, totalSeats: -1 }));
    expect(refusal).toContain("Total seats cannot be negative");
    expect(await outcome(addPnr("BELOW", -1))).toEqual(refusal);
    expect(await outcome(addPnr("ZERO", 0))).not.toEqual(refusal);
  });
});
