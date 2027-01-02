import { afterEach, describe, expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "../../../test-helpers/accountPage";
import { AccountJourneysPanel } from "./AccountJourneysPanel";
import { formatAccountDateRange } from "./accountPresentation";

/** What the office calls things. A customer reads none of it. */
const OFFICE_WORDS = /packet|job card|offer received|organizer access|visa records/i;

afterEach(() => {
  document.body.replaceChildren();
  window.history.replaceState(null, "", "/account");
});

const upcomingJourney = {
  booking: {
    id: "booking_upcoming",
    status: "confirmed",
    travelers: 2,
  },
  entitlement: { role: "purchaser", source: "public_booking_owner" },
  trip: {
    coverImage: "/gallery/spiritual/aerial-view.webp",
    destination: "Kailash and Mansarovar",
    endDate: "2099-06-17",
    gallery: [
      {
        alt: "Lake Mansarovar at dusk",
        src: "/gallery/spiritual/mansarovar-lake.webp",
      },
    ],
    itinerary: [
      {
        day: "Day 1",
        desc: "Morning flight and transfer",
        title: "Arrival in Kathmandu",
      },
      {
        accommodation: "Lake View Guest House",
        day: "Day 2",
        location: "Mansarovar",
        title: "Stay by the lake",
      },
    ],
    name: "Kailash Journey",
    slug: "kailash-journey",
    startDate: "2099-06-10",
  },
  tripKey: "upcomingtripkey0000001",
};

const pastJourney = {
  booking: {
    id: "booking_past",
    status: "confirmed",
    travelers: 1,
  },
  trip: {
    coverImage: "/gallery/spiritual/pashupatinath.webp",
    destination: "Kathmandu",
    endDate: "2025-03-18",
    gallery: [],
    itinerary: [],
    name: "Kathmandu Discovery",
    slug: "kathmandu-discovery",
    startDate: "2025-03-12",
  },
  tripKey: "pasttripkey00000000001",
};

const loadUpcomingJourney = () => Promise.resolve(upcomingJourney);
const loadPastJourney = () => Promise.resolve(pastJourney);

function confirmedTrip(overrides = {}) {
  return {
    confirmedOfferId: "confirmedOffers_1",
    confirmedPax: 3,
    destination: "Kyoto",
    entitlement: { role: "organizer", source: "crm_operator_grant" },
    itinerary: { content: "Day 1: Arrival", title: "Confirmed itinerary", version: 2 },
    jobCode: "JC-0001-AS",
    jobStatus: "In Operations",
    queryCode: "Q-0001",
    travelEndDate: "2026-11-10",
    travelStartDate: "2026-11-01",
    ...overrides,
  };
}

async function mount(element) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(element));
  return {
    container,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

function deferred() {
  let resolve;
  const promise = new Promise((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

describe("Customer Account journey composition", () => {
  test("Uses journey photography across the upcoming, stay, and past journey sections", async () => {
    const view = await mount(
      <AccountJourneysPanel
        cancelledBookings={[]}
        loadJourneyDetail={loadUpcomingJourney}
        pastBookings={[pastJourney]}
        upcomingBookings={[upcomingJourney]}
      />
    );

    expect(view.container.textContent).toContain("Kailash Journey");
    // Said on the large card, and once more beside the itinerary.
    const upcoming = formatAccountDateRange("2099-06-10", "2099-06-17");
    expect(view.container.textContent.split(upcoming)).toHaveLength(3);
    expect(view.container.textContent).toContain(
      formatAccountDateRange("2025-03-12", "2025-03-18")
    );
    const status = [...view.container.querySelectorAll('[data-surface="account"]')].find(
      (element) => element.textContent === "Confirmed"
    );
    expect(status).not.toBeNull();
    expect(status.className).toContain("account-success");
    expect(view.container.textContent).toContain("Itinerary preview");
    expect(view.container.textContent).toContain("Lake View Guest House");
    expect(view.container.textContent).toContain("Kathmandu Discovery");
    expect(view.container.querySelector('img[alt="Kailash Journey"]')).not.toBeNull();
    expect(view.container.querySelector('img[alt="Lake Mansarovar at dusk"]')).not.toBeNull();
    expect(
      view.container.querySelector('button[aria-label="Open itinerary for Kathmandu Discovery"]')
    ).not.toBeNull();

    const itineraryButton = [...view.container.querySelectorAll("button")].find((button) =>
      button.textContent.includes("View itinerary")
    );
    await act(async () => {
      itineraryButton.click();
      await Promise.resolve();
    });
    expect(view.container.textContent).toContain("Back to journeys");
    expect(view.container.textContent).toContain("Day by day");

    await view.unmount();
  });

  test("Opens a past journey inside the customer account", async () => {
    const view = await mount(
      <AccountJourneysPanel
        cancelledBookings={[]}
        loadJourneyDetail={loadPastJourney}
        pastBookings={[pastJourney]}
        upcomingBookings={[]}
      />
    );

    const pastJourneyButton = view.container.querySelector(
      'button[aria-label="Open itinerary for Kathmandu Discovery"]'
    );
    await act(async () => {
      pastJourneyButton.click();
      await Promise.resolve();
    });

    expect(view.container.textContent).toContain("Back to journeys");
    expect(view.container.textContent).toContain("Day by day");

    await view.unmount();
  });

  test("Keeps an honest empty state when there is no upcoming journey", async () => {
    const view = await mount(
      <AccountJourneysPanel cancelledBookings={[]} pastBookings={[]} upcomingBookings={[]} />
    );

    expect(view.container.textContent).toContain("No upcoming trips");
    expect(view.container.textContent).toContain("Completed trips appear here.");

    await view.unmount();
  });

  test("Renders an authoritative read-only confirmed trip packet", async () => {
    const view = await mount(
      <AccountJourneysPanel
        cancelledBookings={[]}
        confirmedTrips={[confirmedTrip()]}
        pastBookings={[]}
        upcomingBookings={[]}
      />
    );
    expect(view.container.textContent).toContain("Your confirmed trip");
    expect(view.container.textContent).toContain("Kyoto");
    expect(view.container.textContent).toContain("You organise this trip");
    expect(view.container.textContent).toContain("JC-0001-AS");
    expect(view.container.textContent).toContain("You cannot change it here");
    expect(view.container.textContent).not.toContain("No upcoming trips");
    expect(view.container.textContent).not.toMatch(OFFICE_WORDS);
    expect(view.container.querySelector("input, textarea, select")).toBeNull();
    await view.unmount();
  });

  test("Shows the visa part of a trip still to come, and no heading without one", async () => {
    const visa = {
      checkedOn: "2026-06-01",
      documents: ["Paper one", "Paper two"],
      forTravellersWith: "A Sampleland passport",
      howLong: "",
      notice: "The embassy decides who gets a visa, and its rules can change.",
      place: "Sampleland",
      whereToApply: "At https://visa.example.test/apply.",
      writtenBy: "Citius visa desk",
    };
    const trips = [
      confirmedTrip({ visa }),
      confirmedTrip({ confirmedOfferId: "confirmedOffers_2" }),
      confirmedTrip({
        confirmedOfferId: "confirmedOffers_3",
        travelEndDate: "2020-06-08",
        travelStartDate: "2020-06-01",
        visa: { ...visa, place: "Overland" },
      }),
    ];
    const view = await mount(
      <AccountJourneysPanel
        cancelledBookings={[]}
        confirmedTrips={trips}
        pastBookings={[]}
        referenceNow={Date.parse("2026-06-10T06:00:00Z")}
        upcomingBookings={[]}
      />
    );
    const headings = [...view.container.querySelectorAll("h4")].map((one) => one.textContent);
    expect(headings.filter((heading) => heading.startsWith("Visa"))).toEqual([
      "Visa for Sampleland",
    ]);
    const text = view.container.textContent;
    expect(text).toContain(
      "Written by the Citius visa desk. Last checked 1 June 2026. The embassy"
    );
    expect(text).not.toContain("How long it takes");
    const link = view.container.querySelector('a[href="https://visa.example.test/apply"]');
    expect(link.textContent).toBe("https://visa.example.test/apply");
    await view.unmount();
  });

  test("Shows the visa part on the large trip and on a smaller one, with its lines", async () => {
    const visa = (place) => ({
      checkedOn: "2026-06-01",
      documents: [],
      forTravellersWith: "A Sampleland passport",
      howLong: "",
      notice: "",
      place,
      whereToApply: "Online\nor at the desk",
      writtenBy: "",
    });
    const view = await mount(
      <AccountJourneysPanel
        cancelledBookings={[]}
        confirmedTrips={[
          confirmedTrip({
            travelEndDate: "2099-11-10",
            travelStartDate: "2099-11-01",
            visa: visa("Largeland"),
          }),
          confirmedTrip({
            confirmedOfferId: "confirmedOffers_2",
            itinerary: null,
            travelEndDate: "2099-11-10",
            travelStartDate: "2099-11-02",
            visa: visa("Smalland"),
          }),
        ]}
        pastBookings={[]}
        referenceNow={Date.parse("2026-06-10T06:00:00Z")}
        upcomingBookings={[]}
      />
    );
    const headings = [...view.container.querySelectorAll("h4")].map((one) => one.textContent);
    expect(headings.filter((heading) => heading.startsWith("Visa"))).toEqual([
      "Visa for Largeland",
      "Visa for Smalland",
    ]);
    const lines = [...view.container.querySelectorAll("dd .whitespace-pre-line")];
    expect(lines.map((one) => one.textContent)).toEqual([
      "Online\nor at the desk",
      "Online\nor at the desk",
    ]);
    await view.unmount();
  });

  test("Loads every confirmed-trip page without replacing the packets already shown", async () => {
    const requestedCursors = [];
    const loadConfirmedTripsPage = (cursor) => {
      requestedCursors.push(cursor);
      return Promise.resolve({
        continueCursor: "",
        isDone: true,
        page: [
          confirmedTrip({
            confirmedOfferId: "confirmedOffers_2",
            destination: "Lisbon",
            queryCode: "Q-0002",
            travelEndDate: "2027-06-08",
            travelStartDate: "2027-06-01",
          }),
        ],
      });
    };
    const view = await mount(
      <AccountJourneysPanel
        cancelledBookings={[]}
        confirmedTrips={[confirmedTrip()]}
        confirmedTripsCursor="cursor-1"
        confirmedTripsDone={false}
        loadConfirmedTripsPage={loadConfirmedTripsPage}
        pastBookings={[]}
        upcomingBookings={[]}
      />
    );

    const loadMore = [...view.container.querySelectorAll("button")].find(
      (button) => button.textContent === "Load more confirmed trips"
    );
    await act(async () => {
      loadMore.click();
      await Promise.resolve();
    });

    expect(requestedCursors).toEqual(["cursor-1"]);
    expect(view.container.textContent).toContain("Kyoto");
    expect(view.container.textContent).toContain("Lisbon");
    expect(view.container.textContent).not.toContain("Load more confirmed trips");
    expect(view.container.querySelector("input, textarea, select")).toBeNull();
    await view.unmount();
  });

  test("Keeps confirmed-trip pagination retryable after a stable failure message", async () => {
    let attempts = 0;
    const loadConfirmedTripsPage = () => {
      attempts += 1;
      if (attempts === 1) {
        return Promise.reject(new Error("private provider details"));
      }
      return Promise.resolve({
        continueCursor: "",
        isDone: true,
        page: [
          confirmedTrip({
            confirmedOfferId: "confirmedOffers_2",
            destination: "Lisbon",
            queryCode: "Q-0002",
          }),
        ],
      });
    };
    const view = await mount(
      <AccountJourneysPanel
        cancelledBookings={[]}
        confirmedTrips={[confirmedTrip()]}
        confirmedTripsCursor="cursor-1"
        confirmedTripsDone={false}
        loadConfirmedTripsPage={loadConfirmedTripsPage}
        pastBookings={[]}
        upcomingBookings={[]}
      />
    );

    let loadMore = [...view.container.querySelectorAll("button")].find(
      (button) => button.textContent === "Load more confirmed trips"
    );
    await act(async () => {
      loadMore.click();
      await Promise.resolve();
    });
    expect(view.container.querySelector('[role="alert"]')?.textContent).toBe(
      "More confirmed trips could not be loaded. Please try again."
    );
    expect(view.container.textContent).not.toContain("private provider details");

    loadMore = [...view.container.querySelectorAll("button")].find(
      (button) => button.textContent === "Load more confirmed trips"
    );
    await act(async () => {
      loadMore.click();
      await Promise.resolve();
    });
    expect(attempts).toBe(2);
    expect(view.container.textContent).toContain("Lisbon");
    expect(view.container.querySelector('[role="alert"]')).toBeNull();
    await view.unmount();
  });

  test("Loads only the selected journey detail and reports a recoverable failure", async () => {
    const requested = [];
    const loadUnavailableJourney = (bookingId) => {
      requested.push(bookingId);
      return Promise.reject(new Error("offline"));
    };
    const view = await mount(
      <AccountJourneysPanel
        cancelledBookings={[]}
        loadJourneyDetail={loadUnavailableJourney}
        pastBookings={[pastJourney]}
        referenceNow={123}
        upcomingBookings={[upcomingJourney]}
      />
    );

    expect(requested).toEqual([]);
    const itineraryButton = [...view.container.querySelectorAll("button")].find((button) =>
      button.textContent.includes("View itinerary")
    );
    await act(async () => {
      itineraryButton.click();
      await Promise.resolve();
    });
    expect(requested).toEqual(["booking_upcoming"]);
    expect(view.container.textContent).toContain(
      "Journey details could not be loaded. Please try again."
    );
    expect(view.container.textContent).toContain("Back to journeys");

    await view.unmount();
  });

  test("Does not reopen a journey when a pending detail request finishes after Back", async () => {
    const request = deferred();
    const loadPendingJourney = () => request.promise;
    const view = await mount(
      <AccountJourneysPanel
        cancelledBookings={[]}
        loadJourneyDetail={loadPendingJourney}
        pastBookings={[]}
        upcomingBookings={[upcomingJourney]}
      />
    );

    const itineraryButton = [...view.container.querySelectorAll("button")].find((button) =>
      button.textContent.includes("View itinerary")
    );
    await act(async () => itineraryButton.click());
    const backButton = [...view.container.querySelectorAll("button")].find((button) =>
      button.textContent.includes("Back to journeys")
    );
    await act(async () => backButton.click());
    await act(async () => {
      request.resolve(upcomingJourney);
      await request.promise;
    });

    expect(view.container.textContent).toContain("Upcoming journey");
    expect(view.container.textContent).not.toContain("Day by day");
    await view.unmount();
  });

  test("Ignores an older detail response when two journey requests overlap", async () => {
    const upcomingRequest = deferred();
    const pastRequest = deferred();
    const loadOverlappingJourney = (bookingId) =>
      bookingId === "booking_upcoming" ? upcomingRequest.promise : pastRequest.promise;
    const view = await mount(
      <AccountJourneysPanel
        cancelledBookings={[]}
        loadJourneyDetail={loadOverlappingJourney}
        pastBookings={[pastJourney]}
        upcomingBookings={[upcomingJourney]}
      />
    );

    const upcomingButton = [...view.container.querySelectorAll("button")].find((button) =>
      button.textContent.includes("View itinerary")
    );
    const pastButton = view.container.querySelector(
      'button[aria-label="Open itinerary for Kathmandu Discovery"]'
    );
    act(() => {
      upcomingButton.click();
      pastButton.click();
    });
    await act(async () => {
      pastRequest.resolve(pastJourney);
      await pastRequest.promise;
    });
    await act(async () => {
      upcomingRequest.resolve(upcomingJourney);
      await upcomingRequest.promise;
    });

    expect(view.container.querySelector("section.relative h2")?.textContent).toBe(
      "Kathmandu Discovery"
    );
    await view.unmount();
  });
});

describe("The day plan of a confirmed trip", () => {
  /** Dates around the reader's own today, so the tests hold on any day. */
  const localDate = (offset) => {
    const date = new Date();
    date.setDate(date.getDate() + offset);
    return [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, "0"),
      String(date.getDate()).padStart(2, "0"),
    ].join("-");
  };
  const planned = (offsets, overrides = {}) =>
    confirmedTrip({
      itinerary: {
        content: "The same plan as text",
        days: offsets.map((offset, index) => ({
          date: localDate(offset),
          day: index + 1,
          stops: [{ text: `Stop of day ${index + 1}.`, time: "09:00" }],
          title: `Title ${index + 1}`,
        })),
        title: "Kyoto in autumn",
        version: 1,
      },
      travelEndDate: localDate(offsets.at(-1)),
      travelStartDate: localDate(offsets[0]),
      ...overrides,
    });
  const show = (confirmedTrips) =>
    mount(
      <AccountJourneysPanel
        confirmedTrips={confirmedTrips}
        pastBookings={[]}
        referenceNow={Date.now()}
        upcomingBookings={[]}
      />
    );
  const texts = (container, selector) =>
    [...container.querySelectorAll(selector)].map((element) => element.textContent);

  test("Lists every day under its number, with a heading and its stops", async () => {
    const view = await show([planned([20, 21, 22])]);
    expect(texts(view.container, "article h3")).toEqual(["Kyoto in autumn"]);
    expect(texts(view.container, "article h5")).toEqual(["Title 1", "Title 2", "Title 3"]);
    expect(texts(view.container, "article ol > li ul > li")).toHaveLength(3);
    expect(view.container.querySelector("article details")).toBeNull();
    expect(view.container.querySelector("[aria-current]")).toBeNull();
    await view.unmount();
  });

  test("Opens at today on the trip and folds the days that are over", async () => {
    const view = await show([planned([-2, -1, 0, 1])]);
    const today = view.container.querySelector('[aria-current="date"]');
    expect(today.textContent).toContain("Title 3");
    expect(today.textContent).toContain("Today");
    const earlier = view.container.querySelector("article details");
    expect(earlier.open).toBe(false);
    expect(earlier.querySelector("summary").textContent).toBe("2 earlier days");
    expect(texts(earlier, "h5")).toEqual(["Title 1", "Title 2"]);
    await view.unmount();
  });

  test("Puts the trip in use first with its plan open, and a past one last behind a press", async () => {
    const view = await show([
      planned([30, 31], { confirmedOfferId: "later", destination: "Later" }),
      planned([0, 1], { confirmedOfferId: "now", destination: "Now" }),
      planned([-30, -29], { confirmedOfferId: "past", destination: "Past" }),
    ]);
    const articles = [...view.container.querySelectorAll("article")];
    expect(articles.map((article) => article.querySelector("h3 + div p").textContent)).toEqual([
      "Now",
      "Later",
      "Past",
    ]);
    expect(articles.map((article) => article.querySelectorAll("details").length)).toEqual([
      0, 1, 1,
    ]);
    await view.unmount();
  });

  test("Keeps a plan written as one text whole", async () => {
    const content = "We meet at 9.\n\nThen lunch.";
    const view = await show([
      planned([20, 21], { itinerary: { content, title: "Plan", version: 1 } }),
    ]);
    expect(view.container.querySelector("article section").textContent).toBe(
      `Day by dayTrip record${content}`
    );
    await view.unmount();
  });

  test("Says nothing of a plan for a trip that has none to show", async () => {
    const view = await show([planned([20, 21], { itinerary: null })]);
    expect(texts(view.container, "article h3")).toEqual(["Kyoto"]);
    expect(view.container.textContent).not.toContain("Day by day");
    expect(view.container.textContent).not.toContain("itinerary is");
    await view.unmount();
  });
});
