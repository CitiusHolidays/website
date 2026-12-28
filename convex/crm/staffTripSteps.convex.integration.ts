import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { addTraveller, NOW, outcome, type World, world } from "./groupWrites.fixture";

// Synthetic data only. Steps staff take on a trip, each followed to what it leaves behind.
// `groupWrites` asks who may take them; these ask whether they do what the screen says.

const HOUR = 3_600_000;
const { ticketing, visa } = api.crm;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

const travellerOf = (w: World, id: Id<"travellers">) =>
  w.t.run((ctx) => ctx.db.get("travellers", id));
const visaOf = (w: World, travellerId: Id<"travellers">) =>
  w.t.run((ctx) =>
    ctx.db
      .query("visaRecords")
      .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
      .unique()
  );
const lastActivity = (w: World) =>
  w.t.run(async (ctx) => (await ctx.db.query("activityLogs").order("desc").first())?.message);

describe("visa records", () => {
  test("a new record starts at Not Started and there is one for each traveller", async () => {
    const w = await world("admin");
    const travellerId = w.mine.withoutVisaId;
    await w.actor.mutation(visa.create, { travellerId });
    expect(await visaOf(w, travellerId)).toMatchObject({
      jobCardId: w.jobCardId,
      status: "Not Started",
    });
    expect(await lastActivity(w)).toBe("Visa tracking record created for Newcomer A");
    expect(await outcome(w.actor.mutation(visa.create, { travellerId }))).toBe(
      "Visa record already exists for this traveller"
    );
  });

  test("a new record's status shows on the traveller", async () => {
    const w = await world("admin");
    const travellerId = w.mine.withoutVisaId;
    await w.actor.mutation(visa.create, { status: "Documents Pending", travellerId });
    expect((await travellerOf(w, travellerId))?.visaStatus).toBe("Documents Pending");
  });

  test("an edit keeps the traveller's status and appointment the same as the record's", async () => {
    const w = await world("admin");
    const { travellerId, visaRecordId } = w.mine;
    await w.actor.mutation(visa.updateRecord, {
      appointmentDate: "2027-01-05",
      notes: "  Morning slot  ",
      status: "Appointment Scheduled",
      visaRecordId,
    });
    expect(await visaOf(w, travellerId)).toMatchObject({
      appointmentDate: "2027-01-05",
      notes: "Morning slot",
      status: "Appointment Scheduled",
    });
    expect(await travellerOf(w, travellerId)).toMatchObject({
      biometricAppointmentDate: "2027-01-05",
      visaStatus: "Appointment Scheduled",
    });
  });

  test("an edit of the notes alone leaves the status and the appointment", async () => {
    const w = await world("admin");
    const { travellerId, visaRecordId } = w.mine;
    await w.actor.mutation(visa.updateRecord, {
      appointmentDate: "2027-01-05",
      status: "Submitted",
      visaRecordId,
    });
    await w.actor.mutation(visa.updateRecord, { notes: "Fee paid", visaRecordId });
    expect(await travellerOf(w, travellerId)).toMatchObject({
      biometricAppointmentDate: "2027-01-05",
      visaStatus: "Submitted",
    });
    expect(await visaOf(w, travellerId)).toMatchObject({
      appointmentDate: "2027-01-05",
      status: "Submitted",
    });
  });

  test("each stage keeps the time it was first reached", async () => {
    const w = await world("admin");
    const { travellerId, visaRecordId } = w.mine;
    const reach = async (
      status: "Approved" | "Checklist Shared" | "Rejected" | "Submitted",
      hours: number
    ) => {
      vi.setSystemTime(NOW + hours * HOUR);
      await w.actor.mutation(visa.updateRecord, { status, visaRecordId });
    };
    await reach("Checklist Shared", 1);
    await reach("Submitted", 2);
    await reach("Rejected", 3);
    await reach("Submitted", 4);
    await reach("Approved", 5);
    expect(await visaOf(w, travellerId)).toMatchObject({
      approvedAt: NOW + 5 * HOUR,
      checklistSharedAt: NOW + HOUR,
      rejectedAt: NOW + 3 * HOUR,
      submittedAt: NOW + 2 * HOUR,
    });
  });

  test("deleting a record lets the traveller start again", async () => {
    const w = await world("admin");
    const { travellerId, visaRecordId } = w.mine;
    await w.actor.mutation(visa.updateRecord, { status: "Rejected", visaRecordId });
    await w.actor.mutation(visa.remove, { visaRecordId });
    expect(await visaOf(w, travellerId)).toBeNull();
    expect((await travellerOf(w, travellerId))?.visaStatus).toBe("Not Started");
    expect(await outcome(w.actor.mutation(visa.create, { travellerId }))).toBe("saved");
  });

  test("deleting several takes those and no other", async () => {
    const w = await world("admin");
    const { deletedCount } = await w.actor.mutation(visa.removeMany, {
      visaRecordIds: [w.mine.visaRecordId, w.theirs.visaRecordId],
    });
    expect(deletedCount).toBe(2);
    expect(await visaOf(w, w.mine.travellerId)).toBeNull();
    expect(await visaOf(w, w.theirs.travellerId)).toBeNull();
    expect(await visaOf(w, w.elsewhere.travellerId)).not.toBeNull();
  });

  // Found by this test, not on the list of known faults: `deleteVisaRecord` always writes
  // "Not Started". Drop `.fails` with the fix.
  test.fails("deleting the record of a traveller who needs no visa leaves Not Required", async () => {
    const w = await world("admin");
    const { travellerId, visaRecordId } = w.mine;
    await w.actor.mutation(api.crm.travellers.update, { travellerId, visaRequired: false });
    expect((await travellerOf(w, travellerId))?.visaStatus).toBe("Not Required");
    await w.actor.mutation(visa.remove, { visaRecordId });
    expect((await travellerOf(w, travellerId))?.visaStatus).toBe("Not Required");
  });
});

describe("seats", () => {
  const seatOnTicket = async (w: World, ticketId: Id<"tickets">) =>
    (await w.t.run((ctx) => ctx.db.get("tickets", ticketId)))?.seatNumber || "none";
  const assign = (w: World, travellerId: Id<"travellers">, seatNumber: string) =>
    w.actor.mutation(ticketing.saveSeatAllocation, {
      jobCardId: w.jobCardId,
      seatNumber,
      status: "Assigned",
      travellerId,
    });

  test("an assigned seat is on the traveller's ticket, and a held one is not", async () => {
    const w = await world("admin");
    await assign(w, w.mine.travellerId, " 14c ");
    await w.actor.mutation(ticketing.saveSeatAllocation, {
      jobCardId: w.jobCardId,
      seatNumber: "15C",
      status: "Held",
      travellerId: w.theirs.travellerId,
    });
    expect(await seatOnTicket(w, w.mine.ticketId)).toBe("14C");
    expect(await seatOnTicket(w, w.theirs.ticketId)).toBe("none");
  });

  test("a corrected seat number is on the ticket too", async () => {
    const w = await world("admin");
    const { id } = await assign(w, w.mine.travellerId, "14C");
    await w.actor.mutation(ticketing.updateSeatAllocation, {
      seatAllocationId: id,
      seatNumber: "14d",
    });
    expect(await seatOnTicket(w, w.mine.ticketId)).toBe("14D");
  });

  test("deleting several seats takes those and no other", async () => {
    const w = await world("admin");
    const { deletedCount } = await w.actor.mutation(ticketing.removeManySeatAllocations, {
      seatAllocationIds: [w.mine.seatAllocationId, w.theirs.seatAllocationId],
    });
    expect(deletedCount).toBe(2);
    const left = await w.t.run((ctx) => ctx.db.query("seatAllocations").collect());
    expect(left.map(({ _id }) => _id)).toEqual([
      w.nobodys.seatAllocationId,
      w.elsewhere.seatAllocationId,
    ]);
  });

  // Found by these tests, not on the list of known faults: only assigning writes a ticket's
  // seat, nothing takes it off again. Drop `.fails` with the fix.
  test.fails("a seat given to someone else leaves the first traveller's ticket", async () => {
    const w = await world("admin");
    const { id } = await assign(w, w.mine.travellerId, "14C");
    await w.actor.mutation(ticketing.updateSeatAllocation, {
      seatAllocationId: id,
      travellerId: w.theirs.travellerId,
    });
    expect(await seatOnTicket(w, w.theirs.ticketId)).toBe("14C");
    expect(await seatOnTicket(w, w.mine.ticketId)).toBe("none");
  });
  test.fails("a released seat leaves the ticket", async () => {
    const w = await world("admin");
    const { id } = await assign(w, w.mine.travellerId, "14C");
    await w.actor.mutation(ticketing.updateSeatAllocation, {
      seatAllocationId: id,
      status: "Available",
    });
    expect(await seatOnTicket(w, w.mine.ticketId)).toBe("none");
  });
  test.fails("a deleted seat leaves the ticket", async () => {
    const w = await world("admin");
    const { id } = await assign(w, w.mine.travellerId, "14C");
    await w.actor.mutation(ticketing.removeSeatAllocation, { seatAllocationId: id });
    expect(await seatOnTicket(w, w.mine.ticketId)).toBe("none");
  });
});

describe("bookings, hotels, calls and invoices", () => {
  test("a new PNR is tidied, active and has no issued seat", async () => {
    const w = await world("admin");
    const { id } = await w.actor.mutation(ticketing.createPnr, {
      airline: " Air India ",
      fareType: " Group ",
      jobCardId: w.jobCardId,
      pnrCode: " abc123 ",
      route: " DEL-DXB ",
      totalSeats: 12,
    });
    expect(await w.t.run((ctx) => ctx.db.get("pnrs", id))).toMatchObject({
      airline: "Air India",
      fareType: "Group",
      issuedSeats: 0,
      pnrCode: "ABC123",
      route: "DEL-DXB",
      status: "Active",
      totalSeats: 12,
    });
    expect(await lastActivity(w)).toBe("ABC123 added to JC-1");
  });

  test("deleting several PNRs leaves the others and every traveller", async () => {
    const w = await world("admin");
    const travellers = () => w.t.run((ctx) => ctx.db.query("travellers").collect());
    const before = (await travellers()).length;
    await w.actor.mutation(ticketing.removeManyPnrs, {
      pnrIds: [w.mine.pnrId, w.emptyPnrId],
    });
    await w.t.finishAllScheduledFunctions(() => vi.runAllTimers());
    const codes = await w.t.run(async (ctx) =>
      (await ctx.db.query("pnrs").collect()).map(({ pnrCode }) => pnrCode).sort()
    );
    expect(codes).toEqual(["PNRB", "PNRC", "PNRNOBODY", "SHARED"]);
    expect(await travellers()).toHaveLength(before);
  });

  test("deleting several hotels takes those and no other", async () => {
    const w = await world("admin");
    await w.actor.mutation(api.crm.ops.removeManyHotels, {
      hotelIds: [w.mine.hotelId, w.theirs.hotelId],
    });
    const left = await w.t.run((ctx) => ctx.db.query("hotels").collect());
    expect(left.map(({ name }) => name)).toEqual(["Hotel Nobody", "Hotel C"]);
  });

  test("a call's result is on that traveller alone", async () => {
    const w = await world("admin");
    await w.actor.mutation(api.crm.travellers.updateCallingStatus, {
      callingStatus: "No response",
      travellerId: w.mine.travellerId,
    });
    expect((await travellerOf(w, w.mine.travellerId))?.callingStatus).toBe("No response");
    expect((await travellerOf(w, w.theirs.travellerId))?.callingStatus).toBe("Pending");
  });

  test("a deleted invoice is gone from the Job Card, and the others stay", async () => {
    const w = await world("admin");
    const invoice = (invoiceNumber: string) =>
      w.actor.mutation(api.crm.finance.createInvoice, {
        expectedAmount: 500,
        invoiceNumber,
        jobCardId: w.jobCardId,
      });
    const { id } = await invoice("INV-1");
    await invoice("INV-2");
    await w.actor.mutation(api.crm.finance.removeInvoice, { invoiceId: id });
    const left = await w.t.run((ctx) => ctx.db.query("invoices").collect());
    expect(left.map(({ invoiceNumber }) => invoiceNumber)).toEqual(["INV-2"]);
    expect(await outcome(w.actor.mutation(api.crm.finance.removeInvoice, { invoiceId: id }))).toBe(
      "Invoice not found"
    );
  });

  test("a traveller added later is offered a visa record until they have one", async () => {
    const w = await world("admin");
    const id = await addTraveller(w.t, w.jobCardId, "Late Joiner");
    const waiting = async () =>
      (await w.actor.query(visa.listTravellersWithoutVisa, {})).map((row) => row.id);
    expect(await waiting()).toContain(id);
    await w.actor.mutation(visa.create, { travellerId: id });
    expect(await waiting()).not.toContain(id);
  });
});
