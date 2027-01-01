import { afterEach, describe, expect, test } from "bun:test";
import { act } from "react";
import { renderToString } from "react-dom/server";
import { createRoot, hydrateRoot } from "../../../test-helpers/accountPage";
import { AccountJourneysPanel } from "./AccountJourneysPanel";

const roots = [];
afterEach(async () => {
  await act(() => {
    for (const root of roots.splice(0)) {
      root.unmount();
    }
  });
  document.body.replaceChildren();
  window.history.replaceState(null, "", "/account");
});

/** Around the reader's own today, so the tests hold on any day. */
function localDate(offset) {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, "0"))
    .join("-");
}

const booked = (status, { name = "Coast Road", start = -2 } = {}) => ({
  booking: { id: `booking_${name}`, status, travelers: 2 },
  trip: {
    endDate: localDate(start + 3),
    gallery: [],
    itinerary: [1, 2, 3, 4].map((day) => ({ day: `Day ${day}`, title: `Title ${day}` })),
    name,
    startDate: localDate(start),
  },
  tripKey: `tripkey${name.replaceAll(" ", "")}0000000000000`.slice(0, 22),
});

async function show(element) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => root.render(element));
  return container;
}

async function openTrip(status) {
  const journey = booked(status);
  const isEnded = ["cancelled", "failed", "refunded"].includes(status);
  const container = await show(
    <AccountJourneysPanel
      cancelledBookings={isEnded ? [journey] : []}
      loadJourneyDetail={() => Promise.resolve(journey)}
      pastBookings={[]}
      referenceNow={Date.now()}
      upcomingBookings={isEnded ? [] : [journey]}
    />
  );
  await act(async () => container.querySelector(`[data-trip-key="${journey.tripKey}"]`).click());
  return container;
}

describe("The page of a booked trip whose dates include today", () => {
  test.each([
    ["cancelled", "Booking status: Cancelled"],
    ["failed", "Booking status: Failed"],
    ["refunded", "Booking status: Refunded"],
    ["pending", "Booking status: Pending"],
  ])("Says that a booking is %s, and shows its days without a today", async (status, words) => {
    const container = await openTrip(status);
    expect(container.textContent).toContain(words);
    expect(container.querySelector("[aria-current]")).toBeNull();
    expect(container.textContent).not.toContain("earlier day");
    expect(container.querySelectorAll("section h4")).toHaveLength(4);
  });

  test("Opens a confirmed booking at today", async () => {
    const container = await openTrip("confirmed");
    expect(container.textContent).toContain("Booking status: Confirmed");
    expect(container.querySelector('[aria-current="date"]').textContent).toContain("Title 3");
    expect(container.textContent).toContain("2 earlier days");
  });
});

describe("The booking that leads the journeys", () => {
  test("Is the next confirmed one, not an unpaid one that starts before it", async () => {
    const container = await show(
      <AccountJourneysPanel
        pastBookings={[]}
        referenceNow={Date.now()}
        upcomingBookings={[
          booked("pending", { name: "Unpaid trip" }),
          booked("confirmed", { name: "Paid trip", start: 5 }),
        ]}
      />
    );
    expect(container.querySelector("article h2").textContent).toBe("Paid trip");
  });

  test("Does not call an unpaid trip under way", async () => {
    const container = await show(
      <AccountJourneysPanel
        pastBookings={[]}
        referenceNow={Date.now()}
        upcomingBookings={[booked("pending")]}
      />
    );
    expect(container.textContent).not.toContain("Trip in progress");
  });
});

test("The first paint is the server's, whatever the visitor's clock says", async () => {
  const start = "2027-03-01";
  const page = (
    <AccountJourneysPanel
      pastBookings={[]}
      referenceNow={Date.parse("2027-02-20T00:00:00Z")}
      upcomingBookings={[
        { ...booked("confirmed"), trip: { ...booked("confirmed").trip, startDate: start } },
      ]}
    />
  );
  const { now } = Date;
  const container = document.createElement("div");
  document.body.append(container);
  const mismatches = [];
  try {
    Date.now = () => Date.parse("2027-02-20T00:00:00Z");
    container.innerHTML = renderToString(page);
    Date.now = () => Date.parse("2027-02-19T12:00:00Z");
    await act(() => {
      roots.push(
        hydrateRoot(container, page, {
          onRecoverableError: (error) => mismatches.push(error.message),
        })
      );
    });
  } finally {
    Date.now = now;
  }
  expect(mismatches).toEqual([]);
  expect(container.textContent).toContain("Departs in 9 days");
});

test("The way to the trip record moves the reader and leaves the browser's history alone", async () => {
  const container = await show(
    <AccountJourneysPanel
      confirmedTrips={[
        {
          confirmedOfferId: "offer",
          destination: "Kyoto",
          itinerary: { content: "Day 1: Arrive", title: "Kyoto" },
          travelEndDate: localDate(9),
          travelStartDate: localDate(8),
        },
      ]}
      pastBookings={[]}
      referenceNow={Date.now()}
      upcomingBookings={[]}
    />
  );
  const shown = [];
  // jsdom has no layout, so it has no scrolling either.
  window.Element.prototype.scrollIntoView = function scrollIntoView() {
    shown.push(this);
  };
  const before = [window.history.length, window.location.href];
  const way = [...container.querySelectorAll("a, button")].find(
    ({ textContent }) => textContent === "Trip record"
  );
  await act(async () => way.click());
  expect([window.history.length, window.location.href]).toEqual(before);
  expect(document.activeElement.textContent).toStartWith("Trip record");
  expect(document.activeElement).not.toBe(way);
  expect(shown).toEqual([document.activeElement]);
  Reflect.deleteProperty(window.Element.prototype, "scrollIntoView");
});
