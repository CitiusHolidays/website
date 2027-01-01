import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { addTraveller, NOW, outcome, type World, world } from "./groupWrites.fixture";

// Synthetic data only: the two groups and the second Job Card of the group write tests.
const { createPnr, getPnrListRow, listBookingFlights, updatePnr } = api.crm.ticketing;
const FORBIDDEN = "FORBIDDEN";
const NOT_HERE = "This flight is not on this Job Card. Choose another flight.";

const booking = (w: World, fields: { flightGroupId?: string } = {}) => ({
  airline: "Synthetic Air",
  jobCardId: w.jobCardId,
  pnrCode: "NEW1",
  route: "DEL-DXB",
  totalSeats: 4,
  ...fields,
});
const stored = (w: World, pnrId: Id<"pnrs">) => w.t.run((ctx) => ctx.db.get("pnrs", pnrId));
const setFlight = (w: World, pnrId: Id<"pnrs">, flightGroupId: Id<"flightGroups"> | undefined) =>
  w.t.run((ctx) => ctx.db.patch("pnrs", pnrId, { flightGroupId }));
/** One group's tour manager may change only a PNR they made themself. */
const madeByOneself = (w: World, pnrId: Id<"pnrs">) =>
  w.t.run(async (ctx) => {
    const createdBy = (await ctx.db.get("staffUsers", w.staffId))?.authUserId;
    await ctx.db.patch("pnrs", pnrId, { createdBy });
  });
const flightsOf = (w: World, pnrId?: string) =>
  w.actor.query(listBookingFlights, { jobCardId: w.jobCardId, pnrId });

describe("a PNR keeps the flight Ticketing chose", () => {
  test("a new PNR takes a flight of its Job Card, and its row names it", async () => {
    const w = await world("head");
    const { id } = await w.actor.mutation(
      createPnr,
      booking(w, { flightGroupId: w.mine.flightGroupId })
    );
    expect((await stored(w, id))?.flightGroupId).toBe(w.mine.flightGroupId);
    const row = await w.actor.query(getPnrListRow, { pnrId: id });
    expect(row?.flightGroupId).toBe(w.mine.flightGroupId);
  });

  test("the flight is optional, and blank is none", async () => {
    const w = await world("head");
    const [without, blank] = await Promise.all([
      w.actor.mutation(createPnr, booking(w)),
      w.actor.mutation(createPnr, booking(w, { flightGroupId: "" })),
    ]);
    expect((await stored(w, without.id))?.flightGroupId).toBeUndefined();
    expect((await stored(w, blank.id))?.flightGroupId).toBeUndefined();
  });

  test("a flight can be changed and cleared, and stays when a save does not name it", async () => {
    const w = await world("head");
    const pnrId = w.emptyPnrId;
    await w.actor.mutation(updatePnr, { flightGroupId: w.mine.flightGroupId, pnrId });
    await w.actor.mutation(updatePnr, { flightGroupId: w.theirs.flightGroupId, pnrId });
    await w.actor.mutation(updatePnr, { pnrId, route: "BOM-DXB" });
    expect((await stored(w, pnrId))?.flightGroupId).toBe(w.theirs.flightGroupId);
    await w.actor.mutation(updatePnr, { flightGroupId: "", pnrId });
    expect((await stored(w, pnrId))?.flightGroupId).toBeUndefined();
  });

  test("a flight of another Job Card, or no flight at all, is refused and nothing is written", async () => {
    const w = await world("head");
    const pnrId = w.emptyPnrId;
    for (const flightGroupId of [w.elsewhere.flightGroupId, "not-a-flight", w.jobCardId]) {
      const saves = await Promise.all([
        outcome(w.actor.mutation(createPnr, booking(w, { flightGroupId }))),
        outcome(w.actor.mutation(updatePnr, { flightGroupId, pnrId, route: "BOM-DXB" })),
      ]);
      expect(saves).toEqual([NOT_HERE, NOT_HERE]);
    }
    expect(await stored(w, pnrId)).toMatchObject({ route: "DEL-DXB" });
    expect((await stored(w, pnrId))?.flightGroupId).toBeUndefined();
    const added = await w.t.run((ctx) =>
      ctx.db
        .query("pnrs")
        .withIndex("by_pnrCode", (q) => q.eq("pnrCode", "NEW1"))
        .collect()
    );
    expect(added).toEqual([]);
  });

  test("a flight a colleague changed meanwhile is not written over", async () => {
    const w = await world("head");
    const pnrId = w.emptyPnrId;
    await setFlight(w, pnrId, w.theirs.flightGroupId);
    const save = w.actor.mutation(updatePnr, {
      answersClash: true,
      flightGroupId: w.mine.flightGroupId,
      pnrId,
      seen: { flightGroupId: "" },
    });
    await expect(save).resolves.toMatchObject({
      changedMeanwhile: {
        message: expect.stringContaining("“Flight” is now Flights B"),
        now: { flightGroupId: w.theirs.flightGroupId },
      },
    });
    expect((await stored(w, pnrId))?.flightGroupId).toBe(w.theirs.flightGroupId);
  });
});

describe("a person with one group", () => {
  test("adds a PNR with their own group's flight only", async () => {
    const w = await world("oneGroup");
    const add = (flightGroupId?: string) =>
      outcome(w.actor.mutation(createPnr, booking(w, { flightGroupId })));
    expect(await add(w.mine.flightGroupId)).toBe("saved");
    expect(await add()).toBe("saved");
    expect(await add(w.theirs.flightGroupId)).toBe(FORBIDDEN);
    expect(await add(w.nobodys.flightGroupId)).toBe(FORBIDDEN);
  });

  test("neither moves their PNR to another group's flight nor takes such a flight off", async () => {
    const w = await world("oneGroup");
    const pnrId = w.emptyPnrId;
    await madeByOneself(w, pnrId);
    const move = (flightGroupId: string) =>
      outcome(w.actor.mutation(updatePnr, { flightGroupId, pnrId }));
    expect(await move(w.theirs.flightGroupId)).toBe(FORBIDDEN);
    expect(await move(w.mine.flightGroupId)).toBe("saved");
    await setFlight(w, pnrId, w.theirs.flightGroupId);
    expect(await move("")).toBe(FORBIDDEN);
    expect(await move(w.mine.flightGroupId)).toBe(FORBIDDEN);
    // What is not about the flight stays theirs to change, as before.
    expect(await outcome(w.actor.mutation(updatePnr, { pnrId, route: "BOM-DXB" }))).toBe("saved");
  });
});

describe("the flights a booking form offers", () => {
  test("are the Job Card's, by day and time, each with its legs in order", async () => {
    const w = await world("head");
    await w.t.run(async (ctx) => {
      const leg = (
        flightGroupId: Id<"flightGroups">,
        fields: Partial<Doc<"flightSegments">> & { segmentIndex: number }
      ) =>
        ctx.db.insert("flightSegments", {
          airline: "Synthetic Air",
          createdAt: NOW,
          createdBy: "someone",
          dateLabel: "2027-01-01",
          departTime: "09:00",
          destination: "DXB",
          flightGroupId,
          flightNumber: "SY 1",
          importKey: `${flightGroupId}-${fields.segmentIndex}`,
          jobCardId: w.jobCardId,
          origin: "DEL",
          sourceGroupIndex: 0,
          sourceSheet: "x",
          updatedAt: NOW,
          ...fields,
        });
      await leg(w.mine.flightGroupId, {
        dateLabel: "2027-01-09",
        destination: "DEL",
        origin: "DXB",
        segmentIndex: 1,
      });
      await leg(w.mine.flightGroupId, { dateLabel: "31/02/2027", segmentIndex: 2 });
      await leg(w.mine.flightGroupId, { departTime: "18:30", segmentIndex: 0 });
      await leg(w.theirs.flightGroupId, {
        dateLabel: "01/01/2027",
        departTime: "06:10",
        segmentIndex: 0,
      });
    });
    const { flights } = await flightsOf(w);
    expect(flights.map(({ name }) => name)).toEqual(["Flights B", "Flights A", "Flights Nobody"]);
    expect(flights[0].legs[0].day).toBe("2027-01-01");
    expect(flights[1]).toMatchObject({
      airline: "AI",
      canChoose: true,
      id: w.mine.flightGroupId,
      legs: [
        { day: "2027-01-01", departTime: "18:30", destination: "DXB", origin: "DEL" },
        { day: "2027-01-09", destination: "DEL", origin: "DXB" },
        { dateLabel: "31/02/2027", day: null },
      ],
    });
  });

  test("another group's flight is named, and not offered, to a person with one group", async () => {
    const w = await world("oneGroup");
    const { flights } = await flightsOf(w);
    const offered = flights.filter(({ canChoose }) => canChoose).map(({ name }) => name);
    expect(offered).toEqual(["Flights A"]);
    expect(flights).toHaveLength(3);
  });

  test("say which one a PNR has, for a PNR of this Job Card only", async () => {
    const w = await world("head");
    await setFlight(w, w.mine.pnrId, w.mine.flightGroupId);
    await setFlight(w, w.elsewhere.pnrId, w.elsewhere.flightGroupId);
    expect((await flightsOf(w, w.mine.pnrId)).pnrFlightId).toBe(w.mine.flightGroupId);
    expect(await flightsOf(w, w.elsewhere.pnrId)).toMatchObject({
      pnrFlightId: null,
      travellerCount: null,
    });
    expect((await flightsOf(w)).pnrFlightId).toBeNull();
  });

  test("count each traveller on the PNR once, and nobody who is not flying on it", async () => {
    const w = await world("head");
    const pnrId = w.emptyPnrId;
    expect((await flightsOf(w, pnrId)).travellerCount).toBe(0);
    const [left, cancelled, seated] = await Promise.all([
      addTraveller(w.t, w.jobCardId, "Left Out", { cancellation: true }),
      addTraveller(w.t, w.jobCardId, "Cancelled Ticket"),
      addTraveller(w.t, w.jobCardId, "Seat Only"),
    ]);
    await w.t.run(async (ctx) => {
      const base = {
        createdAt: NOW,
        createdBy: "x",
        jobCardId: w.jobCardId,
        pnrId,
        updatedAt: NOW,
      };
      const ticket = (
        travellerId: Id<"travellers"> | undefined,
        ticketStatus: Doc<"tickets">["ticketStatus"]
      ) =>
        ctx.db.insert("tickets", {
          ...base,
          paymentType: "Company Paid",
          ticketStatus,
          travellerId,
        });
      const seat = (travellerId: Id<"travellers">, status: Doc<"seatAllocations">["status"]) =>
        ctx.db.insert("seatAllocations", { ...base, seatNumber: "1A", status, travellerId });
      await ticket(w.mine.travellerId, "Issued");
      await ticket(w.theirs.travellerId, "Pending Issue");
      await ticket(left, "Issued");
      await ticket(cancelled, "Refund Pending");
      await ticket(undefined, "Issued");
      await seat(w.mine.travellerId, "Assigned");
      await seat(seated, "Held");
      await seat(cancelled, "Blocked");
    });
    expect((await flightsOf(w, pnrId)).travellerCount).toBe(3);
  });

  test("tell a person with one group no count of a PNR that is not theirs", async () => {
    const w = await world("oneGroup");
    expect((await flightsOf(w, w.sharedPnrId)).travellerCount).toBeNull();
    await madeByOneself(w, w.mine.pnrId);
    expect((await flightsOf(w, w.mine.pnrId)).travellerCount).toBe(1);
  });

  test("are none for a Job Card the person cannot open, and refused without the ticketing right", async () => {
    const [ticketing, tourManager] = await Promise.all([world("oneGroup"), world("tourManager")]);
    expect(
      await ticketing.actor.query(listBookingFlights, { jobCardId: ticketing.otherJobCardId })
    ).toEqual({ flights: [], pnrFlightId: null, seatLeft: null, travellerCount: null });
    expect(await outcome(flightsOf(tourManager))).toBe(FORBIDDEN);
  });
});
