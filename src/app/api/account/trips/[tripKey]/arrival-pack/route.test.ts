import { beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { tripKeyFor } from "@/lib/account/tripKey.server";
import type { JsonValue } from "@/lib/jsonValue";

const NEEDS_THE_INTERNET = /<script|https?:|src="\/|@import|url\((?!data:)/;
/** The logo and the heading font travel in the file as letters and digits that mean nothing. */
const EMBEDDED = /data:[^")]+/g;

const day = (index: number, extra = {}) => ({
  accommodation: "Lake View Guest House",
  day: `Day ${index}`,
  desc: "Boats in the morning.",
  location: "Pokhara",
  meals: "Breakfast",
  title: "Lakeside day",
  ...extra,
});
const booked = {
  booking: { id: "booking_1", status: "confirmed", totalAmount: 987_654, travelers: 2 },
  category: "upcoming",
  trip: {
    endDate: "2099-06-15",
    itinerary: [day(1, { title: "Flight <b>in</b>" }), day(2), day(3, { accommodation: "" })],
    name: "Made-up lakes",
    startDate: "2099-06-10",
  },
};
const confirmed = {
  confirmedOfferId: "offer_1",
  confirmedPax: 24,
  destination: "Baku",
  itinerary: { content: "Day 1: Old city walk\nBring a hat.\nDay 2: Home", title: "Baku plan" },
  queryCode: "Q-SECRET",
  sellingPricePerPax: 123_456,
  travelEndDate: "2099-02-18",
  travelStartDate: "2099-02-14",
};

let token: string | null;
let enabled: boolean;
let bookings: (typeof booked)[];
let detail: JsonValue;
let packets: (typeof confirmed)[];
let calls: string[];

mock.module("@/lib/auth-server", () => ({
  fetchAuthQuery: (reference: Parameters<typeof getFunctionName>[0], args: JsonValue) => {
    const name = getFunctionName(reference);
    calls.push(name);
    if (name === "bookings:getMyJourneySummaries") {
      return { summaries: bookings };
    }
    if (name === "bookings:getMyJourneyDetail") {
      return detail;
    }
    // The packet sits on the second page.
    return JSON.stringify(args).includes("page-2")
      ? { continueCursor: "", isDone: true, page: packets }
      : { continueCursor: "page-2", isDone: false, page: [] };
  },
  getToken: () => token,
}));
mock.module("@/lib/operationalControls/runtimeService", () => ({
  resolveOperationalControl: (key: string) => ({ enabled, key }),
}));

const { GET } = await import("./route");
const download = (id: string) =>
  GET(new Request("http://localhost/api/account/trips/x/arrival-pack"), {
    params: Promise.resolve({ tripKey: tripKeyFor(id) }),
  });

beforeEach(() => {
  token = "account-token";
  enabled = true;
  bookings = [booked];
  detail = booked;
  packets = [confirmed];
  calls = [];
});

describe("Arrival Pack download", () => {
  test("A booked trip downloads as one private file that needs nothing from the internet", async () => {
    const response = await download("booking_1");
    const file = (await response.text()).replaceAll(EMBEDDED, "data:");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="citius-arrival-pack-made-up-lakes.html"'
    );
    expect(file).toContain("10 June 2099 to 15 June 2099");
    expect(file).toContain("Flight &lt;b&gt;in&lt;/b&gt;");
    expect(file).toContain("Day 1 to Day 2");
    expect(file).toContain("tel:+919831082929");
    expect(file).not.toMatch(NEEDS_THE_INTERNET);
    expect(file).not.toContain("987");
    expect(file).not.toContain("booking_1");
  });

  test("A confirmed trip on a later page downloads its dates and plan, without office facts", async () => {
    const file = (await (await download("offer_1")).text()).replaceAll(EMBEDDED, "data:");
    expect(file).toContain("Old city walk");
    expect(file).toContain("Bring a hat.");
    expect(file).toContain("14 February 2099 to 18 February 2099");
    expect(file).not.toContain("Q-SECRET");
    expect(file).not.toContain("123");
  });

  test("Access is looked up at every download, and losing it ends in the same plain refusal", async () => {
    expect((await download("booking_1")).status).toBe(200);
    detail = null;
    const revoked = await download("booking_1");
    const stranger = await download("booking_of_someone_else");
    expect([revoked.status, stranger.status]).toEqual([404, 404]);
    const words = await revoked.text();
    expect(words).toBe(await stranger.text());
    expect(words).not.toContain("Made-up");
  });

  test("Refuses without a sign-in, and reads no trip while the switch is off", async () => {
    enabled = false;
    expect((await download("booking_1")).status).toBe(404);
    token = null;
    expect((await download("booking_1")).status).toBe(401);
    expect(calls).toEqual([]);
  });

  test.each([
    ["over", { category: "past" }],
    ["unpaid", { booking: { ...booked.booking, status: "pending" } }],
    ["without a plan", { trip: { ...booked.trip, itinerary: [] } }],
  ])("Makes none for a booked trip that is %s", async (_state, change) => {
    detail = { ...booked, ...change };
    expect((await download("booking_1")).status).toBe(404);
  });

  test("Makes none for a confirmed trip that is over", async () => {
    packets = [{ ...confirmed, travelEndDate: "2020-01-02", travelStartDate: "2020-01-01" }];
    expect((await download("offer_1")).status).toBe(404);
  });
});
