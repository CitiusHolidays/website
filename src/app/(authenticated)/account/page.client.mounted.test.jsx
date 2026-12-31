import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { until } from "@/components/portal/portalTestWaits";

mock.module("@/lib/auth-client", () => ({ logout: () => Promise.resolve() }));

mock.module("next/image", () => ({
  default: ({ alt }) => <span>{alt}</span>,
}));

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citiusholidays.com/account",
});

let AccountClient;
let ReducedMotionProvider;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  for (const name of ["Element", "Event", "HTMLElement", "KeyboardEvent", "MutationObserver"]) {
    globalThis[name] = dom.window[name];
  }
  globalThis.Node = dom.window.Node;
  globalThis.getComputedStyle = dom.window.getComputedStyle;
  globalThis.requestAnimationFrame = dom.window.requestAnimationFrame;
  globalThis.cancelAnimationFrame = dom.window.cancelAnimationFrame;
  dom.window.scrollTo = ({ top }) => {
    dom.window.scrollY = top;
  };
  dom.window.matchMedia = () => ({
    addEventListener: () => undefined,
    matches: true,
    removeEventListener: () => undefined,
  });
  globalThis.matchMedia = dom.window.matchMedia;
  ({ default: AccountClient } = await import("./page.client"));
  ({ default: ReducedMotionProvider } = await import(
    "@/components/providers/ReducedMotionProvider"
  ));
});

afterEach(() => document.body.replaceChildren());
afterAll(() => dom.window.close());

const KEY = "madeuptripkey000000001";
const trip = {
  destination: "Made-up lake",
  endDate: "2099-06-17",
  gallery: [],
  itinerary: [],
  name: "Made-up lake trip",
  startDate: "2099-06-10",
};
const summary = {
  booking: { id: "booking_secret_id", status: "confirmed", travelers: 2 },
  category: "upcoming",
  trip,
  tripKey: KEY,
};
const text = () => document.body.textContent;
const button = (label) =>
  [...document.querySelectorAll("button")].find((node) => node.textContent.includes(label));
const press = (label) => act(async () => button(label).click());

async function openAt(address, { answer = () => Response.json(summary) } = {}) {
  dom.window.history.replaceState(null, "", address);
  globalThis.fetch = mock(() => Promise.resolve(answer()));
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <ReducedMotionProvider>
        <AccountClient
          initialQuery={dom.window.location.search}
          journeys={{ referenceNow: 1, summaries: [summary] }}
          user={{ email: "guest@example.com", name: "Guest" }}
        />
      </ReducedMotionProvider>
    )
  );
  return () => act(async () => root.unmount());
}

describe("Account addresses on screen", () => {
  test("A trip opens at its own address, and Back returns to its card", async () => {
    const close = await openAt("/account");
    dom.window.scrollY = 640;
    await press("View itinerary");
    await until(() => text().includes("Itinerary snapshot"));
    expect(dom.window.location.search).toBe(`?trip=${KEY}`);
    expect(dom.window.scrollY).toBe(0);
    expect(dom.window.location.href).not.toContain("booking_secret_id");

    await act(async () => dom.window.history.back());
    await until(() => !text().includes("Itinerary snapshot"));
    expect(dom.window.location.search).toBe("");
    await until(() => document.activeElement?.dataset.tripKey === KEY);
    await until(() => dom.window.scrollY === 640);
    expect(dom.window.scrollY).toBe(640);
    await close();
  });

  test("Reloading on a trip shows that trip, and its Back button goes to the list", async () => {
    const close = await openAt(`/account?trip=${KEY}`);
    await until(() => text().includes("Itinerary snapshot"));
    await press("Back to journeys");
    await until(() => text().includes("Upcoming journey"));
    expect(dom.window.location.pathname + dom.window.location.search).toBe("/account");
    await close();
  });

  test("Another customer's trip address says only that the link does not work", async () => {
    const close = await openAt("/account?trip=someoneelsestrip000001");
    expect(text()).toContain("This link does not open a trip in your account");
    expect(text()).toContain("Upcoming journey");
    expect(globalThis.fetch).not.toHaveBeenCalled();
    await close();
  });

  test("Each tab has an address that Back walks through", async () => {
    const close = await openAt("/account?tab=settings");
    expect(text()).toContain("Account Settings");
    await press("Journeys");
    expect(dom.window.location.search).toBe("");
    await press("Profile");
    expect(dom.window.location.search).toBe("?tab=profile");
    await act(async () => dom.window.history.back());
    await until(() => dom.window.location.search === "");
    expect(text()).toContain("Upcoming journey");
    await close();
  });
});
