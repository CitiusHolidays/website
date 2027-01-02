import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { until } from "@/components/portal/portalTestWaits";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/account",
});
const journey = {
  booking: { id: "booking_past", status: "confirmed", travelers: 1 },
  trip: {
    coverImage: "/made-up.webp",
    destination: "Kathmandu",
    endDate: "2025-03-18",
    gallery: [],
    itinerary: [],
    name: "Kathmandu Discovery",
    slug: "kathmandu-discovery",
    startDate: "2025-03-12",
  },
  // What the address names it by, once each journey has an address of its own.
  tripKey: "upcomingtripkey0000001",
};

let AccountJourneysPanel;
let createRoot;
beforeAll(async () => {
  Object.assign(globalThis, {
    document: dom.window.document,
    Element: dom.window.Element,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    Node: dom.window.Node,
    window: dom.window,
  });
  const motion = await import("motion/react");
  // What leaves is gone at once: no frames are drawn here in which it could fade.
  mock.module("motion/react", () => ({ ...motion, AnimatePresence: ({ children }) => children }));
  ({ createRoot } = await import("react-dom/client"));
  ({ AccountJourneysPanel } = await import("./AccountJourneysPanel"));
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});

test("Back to journeys closes the journey and shows the list again", async () => {
  const page = document.body.appendChild(document.createElement("div"));
  const root = createRoot(page);
  const list = 'button[aria-label="Open itinerary for Kathmandu Discovery"]';
  const back = () =>
    [...page.querySelectorAll("button")].find((each) => each.textContent.includes("Back to"));
  await act(async () =>
    root.render(
      <AccountJourneysPanel
        cancelledBookings={[]}
        loadJourneyDetail={async () => journey}
        pastBookings={[journey]}
        upcomingBookings={[]}
      />
    )
  );
  await act(async () => page.querySelector(list).click());
  expect(page.querySelector(list)).toBeNull();
  await act(async () => back().click());
  await until(() => !back());
  expect(back()).toBeUndefined();
  expect(page.querySelector(list)).not.toBeNull();
  await act(async () => root.unmount());
});
