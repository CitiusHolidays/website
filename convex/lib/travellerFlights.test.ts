import { describe, expect, test } from "bun:test";
import { PUBLIC_DESTINATIONS } from "../../src/data/publicDestinations";
import { JOURNEY_NOTES } from "../../src/data/sacredBharat/journeyNotes";
import { SITES } from "../../src/data/sacredBharat/sites";
import { isoDayFromDisplayDate } from "../../src/lib/formatDate";
import type { Doc, Id } from "../_generated/dataModel";
import { flightDate } from "./customerTripDetails";
import {
  type FlightLeg,
  flightsOfTraveller,
  inOrderFlown,
  isOnBooking,
  knownFlights,
  leftFlights,
  MAX_FLIGHTS,
} from "./travellerFlights";

// SAFETY: Synthetic id, compared as text only.
const flightId = (name: string) => name as Id<"flightGroups">;
// SAFETY: Synthetic id, compared as text only.
const batchId = (name: string) => name as Id<"travelBatches">;
// SAFETY: Synthetic id, compared as text only.
const pnrId = (name: string) => name as Id<"pnrs">;
// SAFETY: Synthetic id, compared as text only.
const travellerId = (name: string) => name as Id<"travellers">;

interface Flight {
  _id: Id<"flightGroups">;
  departureDate: string;
  legs: FlightLeg[];
  travelBatchId?: Id<"travelBatches">;
}

/** "11 BOM-DPS 02:40-13:05": the day of February, the places and the times, "?" for one not known. */
const leg = (text: string): FlightLeg => {
  const [day, places, times = "?-?"] = text.split(" ");
  const [from, to] = places.split("-").map((place) => (place === "?" ? null : place));
  const [departTime, arriveTime] = times.split("-").map((time) => (time === "?" ? null : time));
  return { arriveTime, date: day === "?" ? null : `2027-02-${day}`, departTime, from, to };
};
const flight = (name: string, legs: string[], travelBatchId?: string): Flight => ({
  _id: flightId(name),
  departureDate: legs[0].split(" ")[0],
  legs: legs.map(leg),
  travelBatchId: travelBatchId ? batchId(travelBatchId) : undefined,
});
const names = (flights: { _id: string }[]) => flights.map(({ _id }) => _id);
const settle = (
  flights: Flight[],
  known: string[],
  { batch, left = [], others = [] }: { batch?: string; left?: string[]; others?: string[] } = {}
) => {
  const { clashing, shown } = flightsOfTraveller(
    flights,
    { known: new Set(known), left: new Set(left), others: new Set(others) },
    batch ? batchId(batch) : undefined,
    ({ legs }) => legs
  );
  return { clashing: names(clashing), shown: names(shown) };
};

describe("who is on a booking", () => {
  test.each([
    ["Pending Issue", true],
    ["Issued", true],
    ["Name Change Required", true],
    ["Reissue Required", true],
    ["Cancelled", false],
    ["Refund Pending", false],
    ["Refunded", false],
  ] as const)("a ticket that is %s: %s", (ticketStatus, on) => {
    expect(isOnBooking({ ticketStatus })).toBe(on);
  });

  test.each([
    ["Assigned", true],
    ["Held", true],
    ["Available", false],
    ["Blocked", false],
  ] as const)("a seat that is %s: %s", (status, on) => {
    expect(isOnBooking({ status })).toBe(on);
  });

  test("a flight comes from the seat itself, the seat's PNR or the ticket's PNR, once each", () => {
    const seat = (
      fields: Partial<Pick<Doc<"seatAllocations">, "flightGroupId" | "pnrId" | "status">>
    ) => ({ status: "Assigned" as const, travellerId: travellerId("asha"), ...fields });
    const ticket = (who: string, pnr: string | undefined, ticketStatus = "Issued" as const) => ({
      pnrId: pnr ? pnrId(pnr) : undefined,
      ticketStatus,
      travellerId: travellerId(who),
    });
    const known = knownFlights({
      pnrs: [
        { _id: pnrId("P1"), flightGroupId: flightId("one") },
        { _id: pnrId("P2"), flightGroupId: undefined },
      ],
      seats: [
        seat({ flightGroupId: flightId("two") }),
        seat({ pnrId: pnrId("P1") }),
        seat({ flightGroupId: flightId("released"), status: "Blocked" }),
      ],
      tickets: [
        ticket("asha", "P1"),
        ticket("ravi", "P2"),
        ticket("ravi", undefined),
        ticket("ravi", "gone"),
      ],
    });
    expect([...known].map(([who, flights]) => [who, [...flights]])).toEqual([
      [travellerId("asha"), ["two", "one"]],
    ]);
  });
});

describe("a booked flight against a guess", () => {
  const OUT_AND_BACK = ["11 BOM-DPS", "16 DPS-BOM"];

  test("the booked flight takes the place of the group's and of the trip's", () => {
    const flights = [
      flight("booked", OUT_AND_BACK, "B"),
      flight("group", ["11 DEL-DPS", "16 DPS-DEL"], "A"),
      flight("trip", ["11 CCU-DPS"]),
    ];
    expect(settle(flights, ["booked"], { batch: "A" })).toEqual({
      clashing: [],
      shown: ["booked"],
    });
    expect(settle(flights, [], { batch: "A" }).shown).toEqual(["group"]);
  });

  test("a guess that shares only its way back is dropped whole, and another day's stays", () => {
    const flights = [
      flight("booked", OUT_AND_BACK),
      flight("half", ["10 DEL-DPS", "16 DPS-DEL"], "A"),
      flight("later", ["20 BOM-GOI"], "A"),
    ];
    expect(settle(flights, ["booked"], { batch: "A" }).shown).toEqual(["booked", "later"]);
  });

  test("a guess that is dropped is not replaced by the next best one", () => {
    const flights = [
      flight("booked", OUT_AND_BACK),
      flight("half", ["10 DEL-DPS", "16 DPS-DEL"], "A"),
      flight("trip", ["10 CCU-DPS"]),
    ];
    expect(settle(flights, ["booked"], { batch: "A" }).shown).toEqual(["booked"]);
  });

  test("a flight of another Job Card, or one that is gone, changes nothing", () => {
    const flights = [flight("trip", OUT_AND_BACK)];
    expect(settle(flights, ["elsewhere"])).toEqual({ clashing: [], shown: ["trip"] });
  });

  test("a day that cannot be read is compared as the sheet wrote it, as before", () => {
    const flights = [flight("booked", ["? BOM-DPS"]), flight("trip", ["? DEL-DPS"])];
    expect(settle(flights, ["booked"]).shown).toEqual(["booked"]);
    expect(settle(flights, ["booked", "trip"])).toEqual({
      clashing: [],
      shown: ["booked", "trip"],
    });
  });
});

describe("a flight the traveller was taken off", () => {
  const OUT = ["11 BOM-DPS"];

  test("is named by a ticket or seat that is no longer live, through its PNR or itself", () => {
    const left = leftFlights({
      pnrs: [
        { _id: pnrId("P1"), flightGroupId: flightId("one") },
        { _id: pnrId("P2"), flightGroupId: undefined },
      ],
      seats: [
        { flightGroupId: flightId("two"), status: "Available", travellerId: travellerId("asha") },
        { flightGroupId: flightId("live"), status: "Held", travellerId: travellerId("asha") },
        { flightGroupId: flightId("blocked"), status: "Blocked", travellerId: travellerId("asha") },
        { flightGroupId: flightId("nobody"), status: "Available" },
      ],
      tickets: [
        { pnrId: pnrId("P1"), ticketStatus: "Refunded", travellerId: travellerId("asha") },
        { pnrId: pnrId("P2"), ticketStatus: "Cancelled", travellerId: travellerId("ravi") },
        { pnrId: pnrId("P1"), ticketStatus: "Issued", travellerId: travellerId("ravi") },
      ],
    });
    expect([...left].map(([who, flights]) => [who, [...flights]])).toEqual([
      [travellerId("asha"), ["two", "one"]],
    ]);
  });

  test("is not guessed, of their group or of the trip, and nothing takes its place", () => {
    const flights = [flight("group", OUT, "A"), flight("trip", ["11 DEL-DPS"])];
    expect(settle(flights, [], { batch: "A", left: ["group"] }).shown).toEqual([]);
    expect(settle(flights, [], { left: ["trip"] }).shown).toEqual([]);
    expect(settle(flights, [], { batch: "A", left: ["trip"] }).shown).toEqual(["group"]);
  });

  test("leaves the guess of another day, and is no clash", () => {
    const flights = [flight("out", OUT), flight("later", ["16 DPS-BOM"])];
    expect(settle(flights, [], { left: ["out"] })).toEqual({ clashing: [], shown: ["later"] });
    expect(settle(flights, ["later"], { left: ["out"] }).shown).toEqual(["later"]);
  });

  test("does not become certain for them when two leave that day", () => {
    const flights = [flight("one", OUT), flight("two", ["11 DEL-DPS"])];
    expect(settle(flights, [], { left: ["one"] }).shown).toEqual([]);
  });

  test("is theirs again with a live ticket or seat", () => {
    expect(settle([flight("out", OUT)], ["out"], { left: ["out"] }).shown).toEqual(["out"]);
  });
});

describe("two known flights on one day", () => {
  const pair = (one: string[], two: string[]) =>
    settle([flight("one", one), flight("two", two), flight("trip", ["11 CCU-DPS"])], ["one", "two"])
      .shown;
  const BOTH = ["one", "two"];
  const NONE: string[] = [];

  test.each([
    [
      "one lands where the other leaves",
      ["11 DEL-BOM 06:00-08:10"],
      ["11 BOM-DPS 10:00-19:00"],
      BOTH,
    ],
    [
      "whichever the sheet lists first",
      ["11 BOM-DPS 10:00-19:00"],
      ["11 DEL-BOM 06:00-08:10"],
      BOTH,
    ],
    [
      "it lands the minute the other leaves",
      ["11 DEL-BOM 06:00-10:00"],
      ["11 BOM-DPS 10:00-19:00"],
      BOTH,
    ],
    ["it lands after the other left", ["11 DEL-BOM 06:00-10:01"], ["11 BOM-DPS 10:00-19:00"], NONE],
    ["it lands the next morning", ["11 DEL-BOM 22:00-00:30"], ["11 BOM-DPS 23:00-05:00"], NONE],
    ["the places differ", ["11 DEL-BOM 06:00-08:10"], ["11 CCU-DPS 10:00-19:00"], NONE],
    ["a place is not known", ["11 DEL-? 06:00-08:10"], ["11 ?-DPS 10:00-19:00"], NONE],
    ["no time is known", ["11 DEL-BOM"], ["11 BOM-DPS"], BOTH],
    ["one time is known", ["11 DEL-BOM 06:00-?"], ["11 BOM-DPS ?-19:00"], BOTH],
    ["they leave in the wrong order", ["11 DEL-BOM 10:00-?"], ["11 BOM-DPS 06:00-?"], NONE],
    ["both ways connect", ["11 DEL-BOM", "16 BOM-DEL"], ["11 BOM-DPS", "16 DPS-BOM"], BOTH],
    ["only the way out connects", ["11 DEL-BOM", "16 BOM-DEL"], ["11 BOM-DPS", "16 DPS-CCU"], NONE],
    ["they share no day", ["11 DEL-BOM"], ["12 CCU-DPS"], ["one", "two"]],
  ])("%s", (_name, one, two, shown) => {
    expect(pair(one, two)).toEqual(shown);
  });

  test("the clashing flights are named, whole, and no guess takes their days", () => {
    const flights = [
      flight("one", ["11 BOM-DPS", "16 DPS-BOM"]),
      flight("two", ["11 DEL-DPS", "18 DPS-DEL"]),
      flight("home", ["18 DPS-BOM"], "A"),
      flight("later", ["20 BOM-GOI"], "A"),
    ];
    expect(settle(flights, ["one", "two"], { batch: "A" })).toEqual({
      clashing: ["one", "two"],
      shown: ["later"],
    });
  });

  test("a third booking on another day is not part of the clash", () => {
    const flights = [
      flight("one", ["11 BOM-DPS"]),
      flight("two", ["11 DEL-DPS"]),
      flight("three", ["16 DPS-BOM"]),
    ];
    expect(settle(flights, ["one", "two", "three"])).toEqual({
      clashing: ["one", "two"],
      shown: ["three"],
    });
  });

  test("several bookings form one chain, or none of that day is shown", () => {
    const chain = [
      flight("last", ["11 DXB-LHR 12:00-16:00"]),
      flight("first", ["11 PNQ-BOM 05:00-06:00"]),
      flight("middle", ["11 BOM-DXB 08:00-10:00"]),
    ];
    const all = ["first", "last", "middle"];
    expect(new Set(settle(chain, all).shown)).toEqual(new Set(all));
    expect(settle([...chain, flight("odd", ["11 DEL-GOI 07:00-09:00"])], [...all, "odd"])).toEqual({
      clashing: ["last", "first", "middle", "odd"],
      shown: [],
    });
  });

  test("a flight's own stops of the day are part of the chain", () => {
    expect(
      pair(["11 DEL-BOM 04:00-06:00", "11 BOM-DXB 08:00-10:00"], ["11 DXB-LHR 12:00-16:00"])
    ).toEqual(BOTH);
    expect(
      pair(["11 DEL-BOM 04:00-06:00", "11 BOM-DXB 08:00-10:00"], ["11 BOM-LHR 12:00-16:00"])
    ).toEqual(NONE);
  });

  test.each([
    ["Mumbai (BOM)", "BOM", true],
    ["bom ", " BOM", true],
    ["New Delhi", "new  delhi", true],
    ["Mumbai (BOM)", "mumbai", true],
    ["London (LHR)", "London (LGW)", false],
    ["Mumbai (T2)", "Delhi (T2)", false],
    ["Mumbai", "BOM", false],
    ["", "", false],
    ["TBA", "TBA", false],
    ["t.b.c.", "T.B.C.", false],
    ["-", "-", false],
    ["N/A", "n/a", false],
    ["NA", "NA", false],
    ["?", "?", false],
    ["To be advised", "to be advised", false],
    ["To be confirmed", "To be confirmed", false],
    ["Not known yet", "Not known yet", false],
    ["Unknown", "unknown", false],
    ["Bali (TBA)", "Delhi (TBA)", false],
    ["Airport TBA", "Airport TBA", false],
    ["Bali (TBA)", "bali", true],
    ["Naples", "naples", true],
    ["दिल्ली", "दिल्ली", true],
  ])("%p and %p are one place: %p", (to, from, same) => {
    const one = { ...flight("one", ["11 DEL-X"]), legs: [{ ...leg("11 DEL-X"), to }] };
    const two = { ...flight("two", ["11 X-DPS"]), legs: [{ ...leg("11 X-DPS"), from }] };
    expect(settle([one, two], ["one", "two"]).shown).toEqual(same ? BOTH : NONE);
  });

  test.each([
    ["9:05", "0930", true],
    ["9:05 PM", "21:00", false],
    ["01:10 (+1)", "23:00", false],
    ["12:10 AM", "00:15", true],
    ["about nine", "08:00", true],
    ["3 PM", "14:00", false],
    ["2 PM", "2:30 pm", true],
    ["2:40PM", "14:30", false],
    ["2.40 p.m.", "14:30", false],
    ["14.20", "1410", false],
    ["1420", "14.30", true],
    ["09:05:00", "09:00", false],
    ["14h40", "14:00", false],
    // Not certain, so not known: only the places count.
    ["24:00", "08:00", true],
    ["14:20 / 16:00", "08:00", true],
    ["2027-02-11T14:20", "08:00", true],
    ["0.25", "00:10", true],
    ["9 PM or 10 PM", "08:00", true],
    ["9 am pm", "08:00", true],
    ["21", "08:00", true],
    ["21 PM", "08:00", true],
  ])("lands %p, leaves %p: %p", (arriveTime, departTime, connects) => {
    const one = { ...flight("one", ["11 DEL-BOM"]), legs: [{ ...leg("11 DEL-BOM"), arriveTime }] };
    const two = { ...flight("two", ["11 BOM-DPS"]), legs: [{ ...leg("11 BOM-DPS"), departTime }] };
    expect(settle([one, two], ["one", "two"]).shown).toEqual(connects ? BOTH : NONE);
  });

  test("far more flights on one day than anyone takes are a clash, and answered at once", () => {
    const many = Array.from({ length: 30 }, (_, index) =>
      flight(`f${index}`, [index % 2 ? "11 BOM-DEL" : "11 DEL-BOM"])
    );
    expect(settle(many, names(many)).shown).toEqual([]);
  });
});

describe("a stop that is written but not known", () => {
  const connect = (place: string) =>
    settle(
      [flight("one", ["11 DEL-?"]), flight("two", ["11 ?-DPS"])].map((row, index) => ({
        ...row,
        legs: row.legs.map((flown) => ({ ...flown, [index === 0 ? "to" : "from"]: place })),
      })),
      ["one", "two"]
    ).shown.length === 2;

  test.each([
    "N / A",
    "N.A.",
    "T. B. A.",
    "T-B-C",
    "Mumbai T B A",
    "XXX",
    "x x x",
    "Later",
    "later.",
    "To follow later",
    "Not confirmed",
    "Unconfirmed",
    "To confirm",
    "CONFIRMATION awaited",
    "Awaiting",
    "awaiting airline",
    "Pending",
    "pending - airline",
    "To be advised",
    "Airline to advise",
    "Not yet known",
    "Unknown",
    "- / -",
  ])("%p connects to nothing", (place) => {
    expect(connect(place)).toBe(false);
  });

  test("every place we sell or fly to connects to itself", () => {
    const real = [
      ...PUBLIC_DESTINATIONS.map(({ name }) => name),
      ...SITES.flatMap(({ id, name, place, state }) => [
        place,
        name,
        state,
        JOURNEY_NOTES.get(id)?.nearestAirport ?? place,
      ]),
      // Names that hold, or nearly hold, one of the words.
      "Slater",
      "Latakia (LTK)",
      "Nanning",
      "Natal",
      "Xi'an",
      "Exeter",
      "Kuwait City",
      "Tubuai",
      "St. John's",
      "Notting Hill",
      "Tobermory",
      "Nashik",
      "Abu Dhabi (AUH)",
      "Ho Chi Minh",
    ];
    expect(real.length).toBeGreaterThan(100);
    expect(real.filter((place) => !connect(place))).toEqual([]);
  });

  test("signs and spaces do not make another place", () => {
    const pair = [flight("one", ["11 DEL-?"]), flight("two", ["11 ?-DPS"])];
    pair[0].legs[0].to = "St. John's";
    pair[1].legs[0].from = "ST JOHNS";
    expect(settle(pair, ["one", "two"]).shown).toEqual(["one", "two"]);
  });
});

describe("the legs of several flights", () => {
  const order = (...flights: string[][]) =>
    inOrderFlown(flights.map((legs) => legs.map(leg))).map(({ from, to }) => `${from}-${to}`);

  test("are listed as they are flown, there and back", () => {
    expect(order(["11 BOM-DPS", "16 DPS-BOM"], ["11 DEL-BOM", "16 BOM-DEL"])).toEqual([
      "DEL-BOM",
      "BOM-DPS",
      "DPS-BOM",
      "BOM-DEL",
    ]);
  });

  test("start with a leg whose day cannot be read when the sheet does", () => {
    expect(order(["? GOI-BOM", "11 BOM-DPS", "16 DPS-BOM"])).toEqual([
      "GOI-BOM",
      "BOM-DPS",
      "DPS-BOM",
    ]);
    expect(order(["? GOI-BOM", "16 BOM-DPS"], ["11 DEL-GOI"])).toEqual([
      "DEL-GOI",
      "GOI-BOM",
      "BOM-DPS",
    ]);
  });

  test("keep a day that cannot be read behind the leg before it, and a flight without any day last", () => {
    expect(order(["? GOI-BOM"], ["11 BOM-DPS", "? DPS-SIN"], ["16 SIN-BOM"])).toEqual([
      "BOM-DPS",
      "DPS-SIN",
      "SIN-BOM",
      "GOI-BOM",
    ]);
  });
});

describe("more flights than are read", () => {
  test("a booked flight is shown, and nothing is guessed from a list that is cut off", () => {
    const many = Array.from({ length: MAX_FLIGHTS }, (_, index) => flight(`f${index}`, ["20 A-B"]));
    const booked = flight("booked", ["11 BOM-DPS"]);
    const other = flight("other", ["12 DEL-SIN"]);
    expect(settle([...many.slice(2), booked, other], ["booked"]).shown).toEqual([
      "booked",
      "other",
    ]);
    expect(settle([...many.slice(1), booked, other], ["booked"]).shown).toEqual(["booked"]);
    expect(settle([...many.slice(1), booked, other], []).shown).toEqual([]);
  });
});

describe("without a booking or a seat that names a flight", () => {
  /** `ownFlightGroups` as it was before bookings had flights (9df04b07), word for word. */
  function before(
    groups: readonly Flight[],
    seats: { mine: ReadonlySet<string>; others: ReadonlySet<string> },
    travelBatchId: Id<"travelBatches"> | undefined
  ): Flight[] {
    const seated = groups.filter((group) => seats.mine.has(String(group._id)));
    const seatedDates = new Set(seated.map((group) => group.departureDate));
    const byDate = new Map<string, Flight[]>();
    for (const group of groups) {
      const candidate = !group.travelBatchId || group.travelBatchId === travelBatchId;
      if (candidate && !seatedDates.has(group.departureDate)) {
        byDate.set(group.departureDate, [...(byDate.get(group.departureDate) ?? []), group]);
      }
    }
    const unseated = [...byDate.values()].flatMap((sameDay) => {
      const ownBatch = sameDay.filter((group) => group.travelBatchId);
      const [only, another] = ownBatch.length > 0 ? ownBatch : sameDay;
      return another || (!only.travelBatchId && seats.others.has(String(only._id))) ? [] : [only];
    });
    return [...seated, ...unseated];
  }

  test("20,000 made-up trips answer exactly as they did", () => {
    let state = 20_270_211;
    const below = (limit: number) => {
      state = (Math.imul(state, 1_103_515_245) + 12_345) % 2_147_483_648;
      return Math.abs(state) % limit;
    };
    let guessed = 0;
    for (let trip = 0; trip < 20_000; trip += 1) {
      const flights = Array.from({ length: below(7) }, (_, index) =>
        flight(
          `f${index}`,
          Array.from(
            { length: 1 + below(3) },
            () => `${below(6) === 0 ? "?" : 10 + below(5)} ${["BOM", "DEL", "DPS"][below(3)]}-DXB`
          ),
          [undefined, "A", "B"][below(3)]
        )
      );
      const others = new Set(names(flights).filter(() => below(4) === 0));
      const batch = [undefined, batchId("A"), batchId("B")][below(3)];
      const now = flightsOfTraveller(
        flights,
        { known: new Set(["not on this Job Card"]), left: new Set(), others },
        batch,
        ({ legs }) => legs
      );
      const then = before(flights, { mine: new Set(), others }, batch);
      expect(names(now.shown)).toEqual(names(then));
      expect(now.clashing).toEqual([]);
      guessed += then.length;
    }
    expect(guessed).toBeGreaterThan(10_000);
  });
});

describe("the sheet's own dates", () => {
  test("a written date reads the same for travellers as in the flight schedule", () => {
    const parts = ["0", "1", "02", "9", "11", "12", "13", "28", "29", "30", "31", "32"];
    for (const separator of ["/", ".", "-"]) {
      for (const day of parts) {
        for (const month of parts) {
          for (const year of ["27", "2027", "2028", "7"]) {
            const label = [day, month, year].join(separator);
            expect([label, flightDate(` ${label} `, "2027-02-11")]).toEqual([
              label,
              isoDayFromDisplayDate(label),
            ]);
          }
        }
      }
    }
    expect(flightDate("11/02/2027", undefined)).toBe("2027-02-11");
  });
});
