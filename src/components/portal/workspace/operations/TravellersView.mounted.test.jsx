import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { PortalFilterActionsProvider } from "@/components/portal/PortalFilterActions";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { TravellersView } from "./TravellersView";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/portal/travellers",
});
let phone = false;

beforeAll(() => {
  Object.assign(globalThis, {
    document: dom.window.document,
    Element: dom.window.Element,
    Event: dom.window.Event,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    MouseEvent: dom.window.MouseEvent,
    Node: dom.window.Node,
    requestAnimationFrame: (callback) => setTimeout(callback, 0),
    window: dom.window,
  });
  dom.window.matchMedia = () => ({
    addEventListener: () => undefined,
    matches: phone,
    removeEventListener: () => undefined,
  });
});
afterAll(() => dom.window.close());
afterEach(() => {
  phone = false;
  document.body.replaceChildren();
});

const TRAVELLER = {
  callingStatus: "Pending",
  contactNo: "+91 90000 00001",
  email: "asha@example.test",
  foodPreference: "Jain",
  fullName: "Asha Patel",
  gender: "Female",
  hotelAllocation: "Tower A",
  id: "t-1",
  jobCardId: "jc-1",
  jobCode: "JC/1",
  roomType: "Twin",
  specialRequests: "Lower floor",
  ticketStatus: "Issued",
  travelDate: "2027-01-05",
  visaStatus: "Approved",
};
const JOB_CARDS = [{ clientName: "Acme", id: "jc-1", jobCode: "JC/1", tourManagerName: "Omkar" }];
const OPERATIONS = [
  P.MANAGE_TRAVELLERS,
  P.VIEW_OPERATIONS,
  P.VIEW_TOUR_MANAGERS,
  P.VIEW_TRAVELLERS,
];
const TICKETING = [P.VIEW_TOUR_MANAGERS, P.VIEW_TRAVELLERS];

async function mount({ moreToLoad = false, permissions = OPERATIONS, rows, ...props } = {}) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const travellers = rows ?? [TRAVELLER];
  const openModal = mock(() => undefined);
  const setJobCardFilter = mock(() => undefined);
  await act(async () =>
    root.render(
      <PortalFilterActionsProvider clearAllFilters={() => undefined} moreToLoad={moreToLoad}>
        <TravellersView
          countRows={travellers}
          deleteItem={async () => undefined}
          deleteSelected={async () => true}
          has={(permission) => permissions.includes(permission)}
          jobCardFilter=""
          jobCards={JOB_CARDS}
          openModal={openModal}
          removeManyTravellers={async () => undefined}
          removeTraveller={async () => undefined}
          rows={travellers}
          setJobCardFilter={setJobCardFilter}
          {...props}
        />
      </PortalFilterActionsProvider>
    )
  );
  const buttons = () => [...container.querySelectorAll("button")];
  return {
    cards: () => container.querySelector(".portal-record-cards").textContent,
    click: (name) =>
      act(async () =>
        buttons()
          .find(
            (item) => item.getAttribute("aria-label") === name || item.textContent.trim() === name
          )
          .click()
      ),
    container,
    headers: () => [...container.querySelectorAll("table thead th")].map((th) => th.textContent),
    openModal,
    setJobCardFilter,
    unmount: () => act(async () => root.unmount()),
  };
}

const MINOR = {
  ...TRAVELLER,
  fullName: "Kavya Iyer",
  guardians: [{ fullName: "Meera Iyer", id: "g1" }],
  id: "t-2",
  isMinor: true,
};

describe("Traveller Master Sheet", () => {
  test("The row holds eight facts, and personal details wait behind Columns", async () => {
    const view = await mount();
    expect(view.headers().filter(Boolean)).toEqual([
      "Traveller",
      "Job Card",
      "Calling",
      "Visa",
      "Ticket",
      "Room and hotel",
      "Tour Manager",
      "Action",
    ]);
    const table = view.container.querySelector("tbody").textContent;
    expect(table).toContain("Twin · Tower A");
    expect(table).toContain("Omkar");
    for (const hidden of ["+91 90000 00001", "asha@example.test", "Jain", "Lower floor"]) {
      expect(table).not.toContain(hidden);
    }
    await view.unmount();
  });

  test("A person who can only view gets no new personal detail, no edit and no selection", async () => {
    phone = true;
    const view = await mount({ permissions: TICKETING });
    for (const absent of ["+91 90000 00001", "Tower A", "Lower floor", "Travel date", "Notes"]) {
      expect(view.container.textContent).not.toContain(absent);
    }
    expect(view.container.querySelector('[role="checkbox"]')).toBeNull();
    expect(view.container.querySelector('[aria-label="Edit Asha Patel"]')).toBeNull();
    await view.unmount();

    const closed = await mount({ permissions: [P.VIEW_TRAVELLERS] });
    expect(closed.headers()).not.toContain("Tour Manager");
    await closed.unmount();
  });

  test("The Tour Manager is named only where the Job Card settles it", async () => {
    const view = await mount({
      rows: [
        { ...TRAVELLER, fullName: "In a series", id: "a", travelBatchId: "b-1" },
        { ...TRAVELLER, fullName: "Job Card elsewhere", id: "b", jobCardId: "jc-9" },
      ],
    });
    const [series, elsewhere] = [...view.container.querySelectorAll("tbody tr")].map(
      (row) => row.textContent
    );
    expect(series).toContain("Set by series");
    expect(series).not.toContain("Omkar");
    expect(elsewhere).toContain("Not loaded");
    await view.unmount();
  });

  test("A minor's consent stays in the row and on the phone card", async () => {
    const consent = {
      note: "",
      receivedAt: Date.parse("2026-11-07T12:00:00Z"),
      recordedByName: "Synthetic Ops Lead",
    };
    const view = await mount({
      rows: [MINOR, { ...MINOR, fullName: "Rohan Iyer", id: "t-3", parentalConsent: consent }],
    });
    const rows = [...view.container.querySelectorAll("tbody tr")].map((row) => row.textContent);
    expect(rows[0]).toContain("Minor, consent pending");
    expect(rows[1]).toContain("Minor, consent received");
    await view.unmount();

    phone = true;
    const card = await mount({ rows: [MINOR] });
    expect(card.cards()).toContain("Minor, consent pending");
    expect(card.cards()).not.toContain("Guardian: Meera Iyer");
    await card.unmount();
  });

  test("Edit opens the traveller form with the row's values", async () => {
    const view = await mount();
    await view.click("Edit Asha Patel");
    const [modal, initial] = view.openModal.mock.calls[0];
    expect(modal).toBe("traveller");
    expect(initial).toMatchObject({
      entityId: "t-1",
      hotelAllocation: "Tower A",
      notes: "Lower floor",
    });
    await view.unmount();
  });

  test("The counts say when they cover only what is loaded", async () => {
    const partial = await mount({ moreToLoad: true });
    expect(partial.container.textContent).toContain("of the 1 traveller loaded so far");
    await partial.unmount();
    const all = await mount();
    expect(all.container.textContent).toContain("of 1 traveller");
    expect(all.container.textContent).not.toContain("loaded so far");
    await all.unmount();
  });

  test("Counts by Job Card open on request, and a Job Card there filters the page", async () => {
    const view = await mount();
    expect(view.container.querySelectorAll("table")).toHaveLength(1);
    await view.click("Counts by Job Card");
    expect(view.container.querySelectorAll("table")).toHaveLength(2);
    expect(view.container.textContent).toContain("Jain: 1");
    await view.click("Show only JC/1");
    expect(view.setJobCardFilter).toHaveBeenCalledWith("jc-1");
    await view.unmount();
  });
});
