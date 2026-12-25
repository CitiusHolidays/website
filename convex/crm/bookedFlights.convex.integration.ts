import { describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { groupDates } from "../customerApp";
import { tripFlights } from "../lib/customerTripDetails";
import { type Crowded, crowd } from "./bookedFlights.fixture";
import { addTraveller, NOW, world } from "./groupWrites.fixture";

// Synthetic data only: the two groups of the group write tests, with flights and bookings of their
// own. Whatever a booking changes, the Traveller app tab must say what the travellers' phones show.

const { createPnr, createTicket, removePnr, updatePnr, updateTicket, updateTicketStatus } =
  api.crm.ticketing;
const BY = { createdAt: NOW, createdBy: "someone", updatedAt: NOW };

/** "11 BOM-DPS 02:40-11:25": 11 Feb 2027, from, to, and the times when they matter. */
type Leg = string;

async function setup(who: Parameters<typeof world>[0] = "head") {
  const w = await world(who);
  const { jobCardId, t } = w;
  await t.run(async (ctx) => {
    const groups = await ctx.db.query("flightGroups").collect();
    await Promise.all(groups.map(({ _id }) => ctx.db.delete("flightGroups", _id)));
    const seats = await ctx.db.query("seatAllocations").collect();
    await Promise.all(seats.map(({ _id }) => ctx.db.delete("seatAllocations", _id)));
    const tickets = await ctx.db.query("tickets").collect();
    await Promise.all(tickets.map(({ _id }) => ctx.db.delete("tickets", _id)));
    await ctx.db.patch("jobCards", jobCardId, {
      travelEndDate: "2027-02-16",
      travelStartDate: "2027-02-11",
    });
  });
  const flight = (name: string, legs: Leg[], travelBatchId?: Id<"travelBatches">) =>
    t.run(async (ctx) => {
      const parts = legs.map((leg) => {
        const [day, places, times = ""] = leg.split(" ");
        const [origin, destination] = places.split("-");
        const [departTime, arriveTime] = times.split("-");
        return { arriveTime, dateLabel: `${day}/02/2027`, departTime, destination, origin };
      });
      const [last] = parts.slice(-1);
      const flightGroupId = await ctx.db.insert("flightGroups", {
        ...BY,
        airline: "Synthetic Air",
        departureDate: parts[0].dateLabel,
        flightNumber: name,
        jobCardId,
        name,
        route: `${parts[0].origin} - ${last.destination}`,
        totalSeats: 0,
        travelBatchId,
      });
      await Promise.all(
        parts.map((part, segmentIndex) =>
          ctx.db.insert("flightSegments", {
            ...BY,
            ...part,
            airline: "Synthetic Air",
            flightGroupId,
            flightNumber: name,
            importKey: `${name}|${segmentIndex}`,
            jobCardId,
            segmentIndex,
            sourceGroupIndex: 0,
            sourceSheet: "Synthetic",
          })
        )
      );
      return flightGroupId;
    });
  const booking = async (pnrCode: string, flightGroupId?: Id<"flightGroups">) => {
    const { id } = await w.actor.mutation(createPnr, {
      airline: "Synthetic Air",
      flightGroupId,
      jobCardId,
      pnrCode,
      route: "BOM-DPS",
      totalSeats: 1,
    });
    return id;
  };
  const ticket = async (
    travellerId: Id<"travellers">,
    pnrId: string,
    ticketStatus: Doc<"tickets">["ticketStatus"] = "Issued"
  ) => {
    const { id } = await w.actor.mutation(createTicket, {
      jobCardId,
      paymentType: "Company Paid",
      pnrId,
      ticketNumber: "SECRET-TICKET",
      ticketStatus,
      travellerId,
    });
    return id;
  };
  const seat = (travellerId: Id<"travellers">, fields: Partial<Doc<"seatAllocations">>) =>
    t.run((ctx) =>
      ctx.db.insert("seatAllocations", {
        ...BY,
        jobCardId,
        seatNumber: "12A",
        status: "Assigned",
        travellerId,
        ...fields,
      })
    );
  /** The flights in the customer app of every traveller of the trip, by name. */
  const phones = () =>
    t.run(async (ctx) => {
      const [job, travellers] = await Promise.all([
        ctx.db.get("jobCards", jobCardId),
        ctx.db
          .query("travellers")
          .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
          .collect(),
      ]);
      const shown = await Promise.all(
        travellers.map(async (traveller) => {
          const batch = traveller.travelBatchId
            ? await ctx.db.get("travelBatches", traveller.travelBatchId)
            : null;
          const legs = job
            ? await tripFlights(
                ctx,
                job,
                traveller,
                groupDates(job, batch).travelStartDate ?? undefined
              )
            : [];
          return [traveller.fullName, legs.map(({ from, to }) => `${from}-${to}`)] as const;
        })
      );
      return Object.fromEntries(shown);
    });
  const staff = () => w.actor.query(api.crm.travellerAppParts.flights, { jobCardId });
  const A = w.mine.travellerId;
  // SAFETY: the fixture returns the id of the Travel Batch it made for group A.
  const batchA = w.mine.travelBatchId as Id<"travelBatches">;
  return { ...w, A, B: w.theirs.travellerId, batchA, booking, flight, phones, seat, staff, ticket };
}
type Setup = Awaited<ReturnType<typeof setup>>;

/** Every phone beside the staff's tab: the same flights, counts and names on both sides. */
async function agreed(f: Setup) {
  const [shown, said, summary] = await Promise.all([
    f.phones(),
    f.staff(),
    f.actor.query(api.crm.travellerAppParts.summary, {
      jobCardId: f.jobCardId,
      today: "2027-01-01",
    }),
  ]);
  for (const { legs, seenBy } of said.flights) {
    const route = `${legs[0].from}-${legs[0].to}`;
    const seen = Object.values(shown).filter((routes) => routes.includes(route));
    expect([route, seenBy]).toEqual([route, seen.length]);
  }
  const without = Object.keys(shown).filter((name) => shown[name].length === 0);
  const clashing = new Set(said.clashing.travellers?.map(({ fullName }) => fullName));
  const none = said.without.travellers?.map(({ fullName }) => fullName) ?? [];
  expect(without.filter((name) => !clashing.has(name)).sort()).toEqual(none);
  expect(summary.flights).toMatchObject({
    clashing: said.clashing.count,
    without: said.without.count,
  });
  return { said, shown };
}

const hidden = ({ flights }: Awaited<ReturnType<Setup["staff"]>>) =>
  Object.fromEntries(
    flights.map(({ hiddenBy, isFor, legs, seenBy }) => [
      legs[0].flightNumber,
      [seenBy, isFor, hiddenBy],
    ])
  );

const NO_NUMBER = {
  clashing: { count: null },
  flights: [{ seenBy: null }],
  without: { count: null },
};
const MUMBAI = ["11 BOM-DPS 02:40-11:25", "16 DPS-BOM 12:40-18:00"];
const DELHI = ["11 DEL-SIN 01:00-08:00", "16 SIN-DEL 14:00-19:00"];
const FEEDER = ["11 DEL-BOM 00:10-02:10", "16 BOM-DEL 20:00-22:10"];

describe("a booking with a flight", () => {
  test("decides for its travellers, and leaves the others as they were", async () => {
    const f = await setup();
    const mumbai = await f.flight("SY1", MUMBAI);
    await f.flight("SY2", DELHI);
    // Two flights leave that day and nothing says whose is whose.
    expect(Object.values((await agreed(f)).shown).flat()).toEqual([]);
    const pnr = await f.booking("SECRET1", mumbai);
    await f.ticket(f.A, pnr);
    await f.ticket(f.B, pnr, "Pending Issue");
    const { said, shown } = await agreed(f);
    expect(shown).toMatchObject({
      "Newcomer A": [],
      "Traveller A": ["BOM-DPS", "DPS-BOM"],
      "Traveller B": ["BOM-DPS", "DPS-BOM"],
    });
    expect(hidden(said)).toEqual({ SY1: [2, 6, "sameDay"], SY2: [0, 4, "sameDay"] });
  });

  test("goes before the flight of the traveller's group", async () => {
    const f = await setup();
    await f.flight("SY1", MUMBAI, f.batchA);
    const delhi = await f.flight("SY2", DELHI);
    await f.ticket(f.A, await f.booking("SECRET1", delhi));
    const { shown } = await agreed(f);
    expect(shown["Traveller A"]).toEqual(["DEL-SIN", "SIN-DEL"]);
    expect(shown["Newcomer A"]).toEqual(["BOM-DPS", "DPS-BOM"]);
  });

  test("counts by seat as by ticket, and once when both name it", async () => {
    const f = await setup();
    const [mumbai, delhi] = await Promise.all([f.flight("SY1", MUMBAI), f.flight("SY2", DELHI)]);
    const pnrId = await f.t.run((ctx) =>
      ctx.db.insert("pnrs", {
        ...BY,
        airline: "",
        flightGroupId: mumbai,
        issuedSeats: 0,
        jobCardId: f.jobCardId,
        pnrCode: "SECRET1",
        route: "",
        totalSeats: 2,
      })
    );
    await f.seat(f.A, { pnrId });
    await f.ticket(f.A, pnrId);
    await f.seat(f.B, { pnrId, status: "Blocked" });
    await f.seat(f.mine.withoutVisaId, { flightGroupId: delhi });
    expect((await agreed(f)).shown).toMatchObject({
      "Newcomer A": ["DEL-SIN", "SIN-DEL"],
      "Traveller A": ["BOM-DPS", "DPS-BOM"],
      "Traveller B": [],
    });
  });

  test.each([
    ["Pending Issue", true],
    ["Issued", true],
    ["Name Change Required", true],
    ["Reissue Required", true],
    ["Cancelled", false],
    ["Refund Pending", false],
    ["Refunded", false],
  ] as const)("a ticket that is %s: %s", async (status, isTheirs) => {
    const f = await setup();
    const mumbai = await f.flight("SY1", MUMBAI);
    await f.flight("SY2", DELHI);
    const id = await f.ticket(f.A, await f.booking("SECRET1", mumbai));
    await f.actor.mutation(updateTicketStatus, { ticketId: id, ticketStatus: status });
    const { shown } = await agreed(f);
    expect(shown["Traveller A"]).toEqual(isTheirs ? ["BOM-DPS", "DPS-BOM"] : []);
  });
});

describe("what follows a change to the booking", () => {
  async function booked() {
    const f = await setup();
    const [mumbai, delhi] = await Promise.all([f.flight("SY1", MUMBAI), f.flight("SY2", DELHI)]);
    const pnrId = await f.booking("SECRET1", mumbai);
    const ticketId = await f.ticket(f.A, pnrId);
    expect((await agreed(f)).shown["Traveller A"]).toEqual(["BOM-DPS", "DPS-BOM"]);
    const after = async () => (await agreed(f)).shown["Traveller A"];
    return { ...f, after, delhi, pnrId, ticketId };
  }

  test("a cancelled ticket: today's rule again", async () => {
    const f = await booked();
    await f.actor.mutation(updateTicketStatus, { ticketId: f.ticketId, ticketStatus: "Cancelled" });
    expect(await f.after()).toEqual([]);
  });

  test("a ticket moved to another booking: that booking's flight", async () => {
    const f = await booked();
    const other = await f.booking("SECRET2", f.delhi);
    await f.actor.mutation(updateTicket, { pnrId: other, ticketId: f.ticketId });
    expect(await f.after()).toEqual(["DEL-SIN", "SIN-DEL"]);
  });

  test("another flight on the booking, and none", async () => {
    const f = await booked();
    await f.actor.mutation(updatePnr, { flightGroupId: f.delhi, pnrId: f.pnrId });
    expect(await f.after()).toEqual(["DEL-SIN", "SIN-DEL"]);
    await f.actor.mutation(updatePnr, { flightGroupId: "", pnrId: f.pnrId });
    expect(await f.after()).toEqual([]);
  });

  test("a deleted booking, at once and once its tickets are gone", async () => {
    vi.useFakeTimers({ now: NOW });
    try {
      const f = await booked();
      await f.actor.mutation(removePnr, { pnrId: f.pnrId });
      expect(await f.after()).toEqual([]);
      await f.t.finishAllScheduledFunctions(vi.runAllTimers);
      expect(await f.after()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  test("a flight that is gone, or of another Job Card, changes nothing", async () => {
    const f = await booked();
    await f.t.run((ctx) => ctx.db.delete("flightGroups", f.delhi));
    await f.t.run((ctx) => ctx.db.patch("pnrs", f.pnrId, { flightGroupId: f.delhi }));
    // Mumbai is now the only flight of the day, so it is the trip's guess for everyone.
    expect(await f.after()).toEqual(["BOM-DPS", "DPS-BOM"]);
    const elsewhere = await f.t.run((ctx) =>
      ctx.db.insert("flightGroups", {
        ...BY,
        airline: "",
        departureDate: "11/02/2027",
        flightNumber: "SY9",
        jobCardId: f.otherJobCardId,
        name: "",
        route: "GOI - BOM",
        totalSeats: 0,
      })
    );
    await f.t.run((ctx) => ctx.db.patch("pnrs", f.pnrId, { flightGroupId: elsewhere }));
    expect(await f.after()).toEqual(["BOM-DPS", "DPS-BOM"]);
  });
});

describe("a traveller taken off a flight that everybody else is guessed on", () => {
  async function guessed() {
    const f = await setup();
    const mumbai = await f.flight("SY1", MUMBAI);
    return { ...f, mumbai };
  }

  test.each(["Cancelled", "Refund Pending", "Refunded"] as const)(
    "a ticket that is %s: no flight for them, and staff read why",
    async (status) => {
      const f = await guessed();
      const pnr = await f.booking("SECRET1", f.mumbai);
      await f.ticket(f.A, pnr, status);
      const { said, shown } = await agreed(f);
      expect(shown["Traveller A"]).toEqual([]);
      expect(shown["Traveller B"]).toEqual(["BOM-DPS", "DPS-BOM"]);
      expect(said.without.count).toBe(1);
      expect(hidden(said)).toEqual({ SY1: [5, 6, "cancelled"] });
      expect(said.flights[0].cancelled).toBe(1);
      expect(said.without.travellers).toMatchObject([{ isCancelled: true }]);
      await f.ticket(f.A, pnr);
      expect((await agreed(f)).shown["Traveller A"]).toEqual(["BOM-DPS", "DPS-BOM"]);
    }
  );

  test("a released seat, by its PNR or its own flight, unless a ticket is live", async () => {
    const f = await guessed();
    const pnrId = await f.booking("SECRET1", f.mumbai);
    await f.t.run(async (ctx) => {
      const id = ctx.db.normalizeId("pnrs", pnrId);
      await ctx.db.insert("seatAllocations", {
        ...BY,
        jobCardId: f.jobCardId,
        pnrId: id ?? undefined,
        seatNumber: "1A",
        status: "Available",
        travellerId: f.A,
      });
    });
    expect((await agreed(f)).shown["Traveller A"]).toEqual([]);
    await f.ticket(f.A, pnrId);
    expect((await agreed(f)).shown["Traveller A"]).toEqual(["BOM-DPS", "DPS-BOM"]);
  });

  test.each<[string, (f: Setup, pnr: string) => Promise<string>]>([
    ["ticket", (f, pnr) => f.ticket(f.A, pnr, "Pending Issue")],
    [
      "seat",
      (f, pnr) =>
        f.t.run((ctx) =>
          ctx.db.insert("seatAllocations", {
            ...BY,
            jobCardId: f.jobCardId,
            pnrId: ctx.db.normalizeId("pnrs", pnr) ?? undefined,
            seatNumber: "2B",
            status: "Assigned",
            travellerId: f.A,
          })
        ),
    ],
  ])(
    "refunded, with a live %s on a PNR without a flight: that PNR needs its flight, no new ticket",
    async (_kind, rebook) => {
      const f = await guessed();
      await f.ticket(f.A, await f.booking("SECRET1", f.mumbai), "Refunded");
      const next = await f.booking("SECRET2");
      await rebook(f, next);
      const { said, shown } = await agreed(f);
      expect(shown["Traveller A"]).toEqual([]);
      expect(hidden(said)).toEqual({ SY1: [5, 6, "newBooking"] });
      expect(said.flights[0].cancelled).toBe(0);
      expect(said.without.travellers).toMatchObject([{ isCancelled: false }]);
      await f.actor.mutation(updatePnr, { flightGroupId: f.mumbai, pnrId: next });
      expect((await agreed(f)).shown["Traveller A"]).toEqual(["BOM-DPS", "DPS-BOM"]);
    }
  );

  test("a released seat that names the flight itself, and a live ticket on no flight", async () => {
    const f = await setup();
    const mumbai = await f.flight("SY1", MUMBAI, f.batchA);
    await f.seat(f.A, { flightGroupId: mumbai, status: "Available" });
    expect(hidden((await agreed(f)).said).SY1[2]).toBe("cancelled");
    await f.ticket(f.A, await f.booking("SECRET1"));
    expect(hidden((await agreed(f)).said).SY1[2]).toBe("newBooking");
  });

  test("a blocked seat is not a released one: guessed as before, and no reason given", async () => {
    const f = await guessed();
    const pnr = await f.booking("SECRET1", f.mumbai);
    const pnrId = await f.t.run(async (ctx) => ctx.db.normalizeId("pnrs", pnr));
    await f.seat(f.A, { pnrId: pnrId ?? undefined, status: "Blocked" });
    const { said, shown } = await agreed(f);
    expect(shown["Traveller A"]).toEqual(["BOM-DPS", "DPS-BOM"]);
    expect(hidden(said)).toEqual({ SY1: [6, 6, null] });
  });

  test("one cancelled among many who miss the flight for another reason is still told apart", async () => {
    const f = await setup();
    const mumbai = await f.flight("SY1", MUMBAI);
    await f.ticket(f.A, await f.booking("SECRET1", mumbai), "Cancelled");
    // The flight seats somebody who is not travelling with them, so it is nobody's guess.
    await f.seat(f.B, { flightGroupId: mumbai });
    const { said } = await agreed(f);
    expect(hidden(said)).toEqual({ SY1: [1, 6, "seats"] });
    expect(said.flights[0].cancelled).toBe(1);
    expect(said.without.travellers?.filter(({ isCancelled }) => isCancelled)).toMatchObject([
      { fullName: "Traveller A" },
    ]);
  });

  test("a ticket on a PNR without a flight says nothing: guessed as before", async () => {
    const f = await guessed();
    expect((await agreed(f)).shown["Traveller A"]).toEqual(["BOM-DPS", "DPS-BOM"]);
    await f.ticket(f.A, await f.booking("SECRET1"), "Cancelled");
    expect((await agreed(f)).shown["Traveller A"]).toEqual(["BOM-DPS", "DPS-BOM"]);
  });
});

describe("two bookings on one day", () => {
  test("are both shown, in the order they are flown, when they connect", async () => {
    const f = await setup();
    const [mumbai, feeder] = await Promise.all([f.flight("SY1", MUMBAI), f.flight("SY3", FEEDER)]);
    await f.ticket(f.A, await f.booking("SECRET1", mumbai));
    await f.ticket(f.A, await f.booking("SECRET2", feeder));
    const { said, shown } = await agreed(f);
    expect(shown["Traveller A"]).toEqual(["DEL-BOM", "BOM-DPS", "DPS-BOM", "BOM-DEL"]);
    expect(said.clashing).toEqual({ count: 0, travellers: [] });
  });

  /** Traveller A is on both bookings, and the Delhi one is the mistake. */
  async function clash() {
    const f = await setup();
    const [mumbai, delhi] = await Promise.all([f.flight("SY1", MUMBAI), f.flight("SY2", DELHI)]);
    const [first, second] = await Promise.all([
      f.booking("SECRET1", mumbai),
      f.booking("SECRET2", delhi),
    ]);
    const [wrong] = await Promise.all([
      f.ticket(f.A, second),
      f.ticket(f.A, first),
      f.ticket(f.B, first),
      f.flight("SY4", ["16 DPS-GOI 09:00-12:00"], f.batchA),
    ]);
    return { ...f, wrong };
  }

  test("are neither shown when they do not, no guess takes their place, and staff read why", async () => {
    const f = await clash();
    const { said, shown } = await agreed(f);
    expect(shown["Traveller A"]).toEqual([]);
    expect(shown["Traveller B"]).toEqual(["BOM-DPS", "DPS-BOM"]);
    expect(shown["Newcomer A"]).toEqual(["DPS-GOI"]);
    expect(said.clashing).toEqual({
      count: 1,
      travellers: [{ fullName: "Traveller A", groupCode: "A", id: f.A, isCancelled: false }],
    });
    expect(said.without.travellers?.map(({ fullName }) => fullName)).not.toContain("Traveller A");
    await f.actor.mutation(updateTicketStatus, { ticketId: f.wrong, ticketStatus: "Cancelled" });
    const settled = await agreed(f);
    expect(settled.shown["Traveller A"]).toEqual(["BOM-DPS", "DPS-BOM"]);
    expect(settled.said.clashing.count).toBe(0);
  });

  test("say so on a flight that only a clash hides", async () => {
    const f = await setup();
    await f.t.run(async (ctx) => {
      const others = await ctx.db.query("travellers").collect();
      await Promise.all(
        others
          .filter(({ _id }) => _id !== f.A)
          .map(({ _id }) => ctx.db.patch("travellers", _id, { lastMinuteDrop: true }))
      );
    });
    const [mumbai, delhi] = await Promise.all([f.flight("SY1", MUMBAI), f.flight("SY2", DELHI)]);
    await f.ticket(f.A, await f.booking("SECRET1", mumbai));
    await f.ticket(f.A, await f.booking("SECRET2", delhi));
    expect(hidden(await f.staff())).toEqual({ SY1: [0, 1, "bookings"], SY2: [0, 1, "bookings"] });
  });

  test("a clash on the way out leaves the way home", async () => {
    const f = await setup();
    const [out, wrong, home] = await Promise.all([
      f.flight("SY1", ["11 BOM-DPS"]),
      f.flight("SY2", ["11 DEL-SIN"]),
      f.flight("SY3", ["16 DPS-BOM"]),
    ]);
    await f.ticket(f.A, await f.booking("SECRET1", out));
    await f.ticket(f.A, await f.booking("SECRET2", wrong));
    await f.ticket(f.A, await f.booking("SECRET3", home));
    const { said, shown } = await agreed(f);
    expect(shown["Traveller A"]).toEqual(["DPS-BOM"]);
    expect(said.clashing.count).toBe(1);
  });
});

describe("the customer app's own answer", () => {
  test("keeps its shape and holds no PNR and no ticket number", async () => {
    vi.useFakeTimers({ now: NOW });
    try {
      const f = await setup();
      const mumbai = await f.flight("SY1", MUMBAI);
      await f.flight("SY2", DELHI);
      const issuer = "https://booked-flights.test";
      const token = `${issuer}|asha`;
      const tripId = await f.t.run(async (ctx) => {
        await ctx.db.insert("authIdentityLinks", {
          canonicalAuthUserId: token,
          createdAt: NOW,
          legacyAuthUserId: "asha",
          status: "linked",
          updatedAt: NOW,
        });
        return await ctx.db.insert("customerJourneyEntitlements", {
          authUserId: token,
          capabilities: ["view_confirmed_trip"],
          createdAt: NOW,
          jobCardId: f.jobCardId,
          role: "traveller",
          source: "trip_invite",
          travellerId: f.A,
          updatedAt: NOW,
        });
      });
      const asha = f.t.withIdentity({
        email: "asha@example.invalid",
        issuer,
        subject: "asha",
        tokenIdentifier: token,
      });
      const read = () => asha.query(api.customerApp.getMyTrip, { referenceNow: NOW, tripId });
      const before = await read();
      expect(before?.flights).toEqual([]);
      await f.ticket(f.A, await f.booking("SECRET1", mumbai), "Pending Issue");
      const after = await read();
      expect(after?.flights.map((leg) => Object.keys(leg).sort())).toEqual(
        [0, 1].map(() => [
          "airline",
          "arriveTime",
          "date",
          "dateLabel",
          "departTime",
          "flightNumber",
          "from",
          "id",
          "to",
        ])
      );
      expect(after?.flights[0]).toMatchObject({ date: "2027-02-11", dateLabel: null, from: "BOM" });
      // The new ticket is a change of the trip, so its time moves; nothing else does.
      expect({ ...after, flights: [], updatedAt: 0 }).toEqual({ ...before, updatedAt: 0 });
      expect(JSON.stringify(after)).not.toMatch(/SECRET|pnr/i);
      expect(JSON.stringify(await f.staff())).not.toMatch(/SECRET|pnr/i);
    } finally {
      vi.useRealTimers();
    }
  });

  test("is gone with the Job Card, and leaves no booking or flight behind", async () => {
    vi.useFakeTimers({ now: NOW });
    try {
      const f = await setup("admin");
      await f.ticket(f.A, await f.booking("SECRET1", await f.flight("SY1", MUMBAI)));
      await f.actor.mutation(api.crm.jobCards.remove, { jobCardId: f.jobCardId });
      await f.t.finishAllScheduledFunctions(vi.runAllTimers);
      const left = await f.t.run(async (ctx) => {
        const [job, ...rows] = await Promise.all([
          ctx.db.get("jobCards", f.jobCardId),
          ctx.db.query("flightGroups").collect(),
          ctx.db.query("flightSegments").collect(),
          ctx.db.query("pnrs").collect(),
          ctx.db.query("tickets").collect(),
        ]);
        return [job, ...rows.map((of) => of.filter((row) => row.jobCardId === f.jobCardId).length)];
      });
      expect(left).toEqual([null, 0, 0, 0, 0]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a person with one group", () => {
  test("still cannot book a flight of the whole trip, and does not read the whole trip's tab", async () => {
    const f = await setup("oneGroup");
    const wholeTrip = await f.flight("SY1", MUMBAI);
    await expect(f.booking("SECRET1", wholeTrip)).rejects.toThrow("FORBIDDEN");
    await expect(f.staff()).rejects.toThrow("not assigned to you");
  });
});

describe("a sheet that leaves something open", () => {
  test.each(["TBA", "-", "N/A", "?", ""])(
    "a stop written %p connects to nothing",
    async (unknown) => {
      const f = await setup();
      const [one, two] = await Promise.all([
        f.flight("SY1", ["11 DEL-X 06:00-08:00"]),
        f.flight("SY2", ["11 X-DPS 10:00-19:00"]),
      ]);
      await f.t.run(async (ctx) => {
        const [out, on] = await ctx.db.query("flightSegments").collect();
        await ctx.db.patch("flightSegments", out._id, { destination: unknown });
        await ctx.db.patch("flightSegments", on._id, { origin: unknown });
      });
      await f.ticket(f.A, await f.booking("SECRET1", one));
      await f.ticket(f.A, await f.booking("SECRET2", two));
      expect((await f.phones())["Traveller A"]).toEqual([]);
      expect((await f.staff()).clashing.count).toBe(1);
    }
  );

  test("a first leg without a readable day stays first when a booking names the flight", async () => {
    const f = await setup();
    const mumbai = await f.flight("SY1", ["11 GOI-BOM", ...MUMBAI]);
    await f.t.run(async (ctx) => {
      const first = await ctx.db.query("flightSegments").first();
      if (first) {
        await ctx.db.patch("flightSegments", first._id, { dateLabel: "to follow" });
      }
    });
    await f.ticket(f.A, await f.booking("SECRET1", mumbai));
    const { shown } = await agreed(f);
    expect(shown["Traveller A"]).toEqual(["GOI-BOM", "BOM-DPS", "DPS-BOM"]);
  });

  test("a day without a year is read by each group's own first day", async () => {
    const f = await setup();
    const [mumbai, delhi] = await Promise.all([
      f.flight("SY1", ["11 BOM-DPS"]),
      f.flight("SY2", ["11 DEL-SIN"]),
    ]);
    await f.t.run(async (ctx) => {
      const legs = await ctx.db.query("flightSegments").collect();
      for (const { _id, flightGroupId } of legs) {
        if (flightGroupId === mumbai) {
          await ctx.db.patch("flightSegments", _id, { dateLabel: "11 Feb" });
        }
      }
      for (const batch of await ctx.db.query("travelBatches").collect()) {
        const year = batch.batchCode === "A" ? 2027 : 2028;
        await ctx.db.patch("travelBatches", batch._id, { travelStartDate: `${year}-02-11` });
      }
    });
    const [one, two] = [await f.booking("SECRET1", mumbai), await f.booking("SECRET2", delhi)];
    for (const who of [f.A, f.B]) {
      await f.ticket(who, one);
      await f.ticket(who, two);
    }
    // One day for group A, a year apart for group B.
    const { said, shown } = await agreed(f);
    expect(shown).toMatchObject({ "Traveller A": [], "Traveller B": ["DEL-SIN", "BOM-DPS"] });
    expect(said.clashing.count).toBe(1);
  });
});

describe("a ticket moved to another PNR", () => {
  test("leaves the seat on the old one, and the form says which", async () => {
    const f = await setup();
    const [mumbai, delhi] = await Promise.all([f.flight("SY1", MUMBAI), f.flight("SY2", DELHI)]);
    const [old, next] = await Promise.all([
      f.booking("SECRET1", mumbai),
      f.booking("SECRET2", delhi),
    ]);
    const [ticketId, pnrId] = await Promise.all([
      f.ticket(f.A, old),
      f.t.run(async (ctx) => ctx.db.normalizeId("pnrs", old) ?? undefined),
    ]);
    const seatId = await f.seat(f.A, { pnrId, status: "Held" });
    const form = async (chosen: string, over: { ticketId?: string; travellerId?: string } = {}) =>
      (
        await f.actor.query(api.crm.ticketing.listBookingFlights, {
          jobCardId: f.jobCardId,
          pnrId: chosen,
          ticketId,
          travellerId: f.A,
          ...over,
        })
      ).seatLeft;
    expect(await form(next)).toEqual({ seatNumbers: ["12A"], travellerName: "Traveller A" });
    const second = await f.seat(f.A, { pnrId, seatNumber: "3C" });
    await f.seat(f.A, { pnrId, seatNumber: "1A", status: "Available" });
    expect(await form(next)).toEqual({ seatNumbers: ["3C", "12A"], travellerName: "Traveller A" });
    await f.t.run((ctx) => ctx.db.delete("seatAllocations", second));
    expect(await form(old)).toBeNull();
    // A new ticket, or one that goes to somebody else, moves nobody.
    expect(await form(next, { ticketId: undefined })).toBeNull();
    expect(await form(next, { travellerId: f.B })).toBeNull();
    await f.actor.mutation(updateTicket, { pnrId: next, ticketId });
    expect((await agreed(f)).said.clashing).toMatchObject({
      count: 1,
      travellers: [{ fullName: "Traveller A" }],
    });
    await f.t.run((ctx) => ctx.db.patch("seatAllocations", seatId, { status: "Available" }));
    expect((await agreed(f)).shown["Traveller A"]).toEqual(["DEL-SIN", "SIN-DEL"]);
    await f.t.run((ctx) => ctx.db.patch("tickets", ticketId, { pnrId }));
    expect(await form(next)).toBeNull();
  });

  test("tells a person with one group nothing of a traveller of another", async () => {
    const f = await setup("oneGroup");
    await f.seat(f.B, { pnrId: f.theirs.pnrId });
    const { seatLeft } = await f.actor.query(api.crm.ticketing.listBookingFlights, {
      jobCardId: f.jobCardId,
      pnrId: f.mine.pnrId,
      ticketId: f.theirs.ticketId,
      travellerId: f.B,
    });
    expect(seatLeft).toBeNull();
  });
});

describe("size", () => {
  test("1,000 travellers with two bookings each are read in one query's limits", async () => {
    const f = await setup();
    const [mumbai, feeder] = await Promise.all([f.flight("SY1", MUMBAI), f.flight("SY3", FEEDER)]);
    await f.flight("SY2", DELHI);
    const people: Id<"travellers">[] = [];
    for (let index = 0; index < 1000; index += 1) {
      people.push(await addTraveller(f.t, f.jobCardId, `Guest ${index}`));
    }
    await f.t.run(async (ctx) => {
      const pnr = (pnrCode: string, flightGroupId: Id<"flightGroups">) =>
        ctx.db.insert("pnrs", {
          ...BY,
          airline: "",
          flightGroupId,
          issuedSeats: 0,
          jobCardId: f.jobCardId,
          pnrCode,
          route: "",
          totalSeats: 1000,
        });
      const pnrIds = await Promise.all([pnr("SECRET1", mumbai), pnr("SECRET2", feeder)]);
      for (const pnrId of pnrIds) {
        await Promise.all(
          people.map((travellerId) =>
            ctx.db.insert("tickets", {
              ...BY,
              jobCardId: f.jobCardId,
              paymentType: "Company Paid",
              pnrId,
              ticketStatus: "Issued",
              travellerId,
            })
          )
        );
      }
    });
    await f.t.run(async (ctx) => {
      await Promise.all(
        people.flatMap((travellerId) =>
          ["1A", "2A"].map((seatNumber) =>
            ctx.db.insert("seatAllocations", {
              ...BY,
              flightGroupId: mumbai,
              jobCardId: f.jobCardId,
              seatNumber,
              status: "Assigned",
              travellerId,
            })
          )
        )
      );
    });
    const said = await f.staff();
    expect(hidden(said)).toMatchObject({
      SY1: [1000, 1006, "sameDay"],
      SY3: [1000, 1006, "sameDay"],
    });
    expect(said).toMatchObject({ clashing: { count: 0 }, without: { count: 6 } });
    const { flights } = await f.actor.query(api.crm.travellerAppParts.summary, {
      jobCardId: f.jobCardId,
      today: "2027-01-01",
    });
    expect(flights).toEqual({ clashing: 0, groups: 3, without: 6 });
  });

  test("too many tickets to read give no number, never a wrong one", async () => {
    const f = await setup();
    await f.booking("SECRET1", await f.flight("SY1", MUMBAI));
    for (let start = 0; start < 5; start += 1) {
      await f.t.run(async (ctx) => {
        await Promise.all(
          Array.from({ length: 1000 }, () =>
            ctx.db.insert("tickets", {
              ...BY,
              jobCardId: f.jobCardId,
              paymentType: "Company Paid",
              ticketStatus: "Issued",
              travellerId: f.A,
            })
          )
        );
      });
    }
    expect(await f.staff()).toMatchObject(NO_NUMBER);
    // Whatever the unread tickets say, the traveller is not shown a guess.
    expect((await f.phones())["Traveller A"]).toEqual([]);
  });

  test.each<[Crowded, number]>([
    ["seats", 8001],
    ["PNRs with a flight", 1001],
    ["legs", 1001],
  ])("too many %s to read give no number either", async (kind, rows) => {
    const f = await setup();
    const mumbai = await f.flight("SY1", MUMBAI);
    await f.ticket(f.A, await f.booking("SECRET1", mumbai));
    await crowd(f.t, kind, rows, { flightGroupId: mumbai, jobCardId: f.jobCardId });
    expect(await f.staff()).toMatchObject(NO_NUMBER);
    const phone = (await f.phones())["Traveller A"];
    expect(phone).toEqual(kind === "legs" ? [] : ["BOM-DPS", "DPS-BOM"]);
  });

  test("a booked flight beyond the ones that are read is shown, and nothing is guessed", async () => {
    const f = await setup();
    const delhi = await f.flight("SY2", DELHI);
    await crowd(f.t, "flights", 199, { flightGroupId: delhi, jobCardId: f.jobCardId });
    // The 200 that can be read: still a guess.
    expect((await f.phones())["Traveller B"]).toEqual(["DEL-SIN", "SIN-DEL"]);
    await f.flight("SY4", ["20 BOM-GOI"]);
    const mumbai = await f.flight("SY1", MUMBAI);
    await f.ticket(f.A, await f.booking("SECRET1", mumbai));
    expect(await f.phones()).toMatchObject({
      "Traveller A": ["BOM-DPS", "DPS-BOM"],
      "Traveller B": [],
    });
    const { clashing, without } = await f.staff();
    expect([clashing.count, without.count]).toEqual([null, null]);
  });

  test("the live one of more than two hundred tickets counts", async () => {
    const f = await setup();
    await f.flight("SY2", DELHI);
    const pnr = await f.booking("SECRET1", await f.flight("SY1", MUMBAI));
    await f.t.run(async (ctx) => {
      const pnrId = ctx.db.normalizeId("pnrs", pnr) ?? undefined;
      for (let index = 0; index < 200; index += 1) {
        await ctx.db.insert("tickets", {
          ...BY,
          jobCardId: f.jobCardId,
          paymentType: "Company Paid",
          pnrId,
          ticketStatus: "Cancelled",
          travellerId: f.A,
        });
      }
    });
    await f.ticket(f.A, pnr);
    const { shown } = await agreed(f);
    expect(shown["Traveller A"]).toEqual(["BOM-DPS", "DPS-BOM"]);
  });
});
