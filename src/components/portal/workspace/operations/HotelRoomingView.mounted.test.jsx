import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { until } from "@/components/portal/portalTestWaits";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { withSelectedJobCard } from "../portalOperationsHelpers";

/** Anything to press in a row, apart from the button that opens its record. */
const ROW_CONTROLS = "tbody button:not([data-record-opener]), tbody [role=checkbox]";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/portal/hotels",
});
let createRoot, HotelsView, RoomCountView, RoomingListView;

beforeAll(async () => {
  Object.assign(globalThis, {
    cancelAnimationFrame: clearTimeout,
    document: dom.window.document,
    Element: dom.window.Element,
    Event: dom.window.Event,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    HTMLButtonElement: dom.window.HTMLButtonElement,
    HTMLElement: dom.window.HTMLElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    KeyboardEvent: dom.window.KeyboardEvent,
    MouseEvent: dom.window.MouseEvent,
    MutationObserver: dom.window.MutationObserver,
    Node: dom.window.Node,
    requestAnimationFrame: (callback) => setTimeout(callback, 0),
    window: dom.window,
  });
  dom.window.matchMedia = () => ({
    addEventListener: () => undefined,
    matches: false,
    removeEventListener: () => undefined,
  });
  // Base UI and React read the window as they load.
  ({ createRoot } = await import("react-dom/client"));
  ({ HotelsView } = await import("./HotelsView"));
  ({ RoomCountView } = await import("./RoomCountView"));
  ({ RoomingListView } = await import("./RoomingListView"));
});
afterAll(() => dom.window.close());
afterEach(() => document.body.replaceChildren());

const VIEW_ONLY = [P.VIEW_OPERATIONS, P.VIEW_TRAVELLERS];
const noopAsync = async () => undefined;

async function mount(element) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(element));
  return {
    container,
    headers: () =>
      [...container.querySelectorAll("table thead th")].map((th) => th.textContent).filter(Boolean),
    unmount: () => act(async () => root.unmount()),
  };
}

function rooming(props = {}) {
  return (
    <RoomingListView
      deleteItem={noopAsync}
      deleteSelected={async () => true}
      has={() => true}
      removeManyTravellers={noopAsync}
      removeTraveller={noopAsync}
      rows={[{ fullName: "Asha Patel", id: "t-1", jobCode: "JC/1", roomType: "Twin" }]}
      {...props}
    />
  );
}

describe("Rooming", () => {
  test("Delete names the traveller in its label and says what else goes with them", async () => {
    const deleteItem = mock(noopAsync);
    const view = await mount(rooming({ deleteItem }));
    const more = view.container.querySelector('tbody button[aria-label^="More actions"]');
    await act(() => {
      more.focus();
      more.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" }));
    });
    await until(() => document.querySelector('[role="menuitem"]'));
    const item = document.querySelector('[role="menuitem"]');
    expect(item.textContent).toBe("Delete traveller");
    await act(async () => item.click());
    const [label, , args, options] = deleteItem.mock.calls[0];
    expect([label, args]).toEqual(["Asha Patel", { travellerId: "t-1" }]);
    expect(options.confirmMessage).toContain("removes the traveller and all their records");
    expect(options.confirmMessage).toContain("not only the rooming entry");
    await view.unmount();
  });

  test("Someone who can only view gets no actions and nothing to select", async () => {
    const view = await mount(rooming({ has: (permission) => VIEW_ONLY.includes(permission) }));
    expect(view.headers()).not.toContain("Action");
    expect(view.container.querySelector(ROW_CONTROLS)).toBeNull();
    await view.unmount();
  });
});

describe("Hotels", () => {
  test("Edit opens the hotel form with the row's own values", async () => {
    const openModal = mock(() => undefined);
    const view = await mount(
      <HotelsView
        deleteItem={noopAsync}
        deleteSelected={async () => true}
        has={() => true}
        openModal={openModal}
        removeHotel={noopAsync}
        removeManyHotels={noopAsync}
        rows={[
          {
            checkInDate: "2027-01-05",
            city: "Kochi",
            id: "h-1",
            jobCardId: "jc-1",
            jobCode: "JC/1",
            name: "Lake House",
            specialInstructions: "Late arrival",
          },
        ]}
      />
    );
    await act(async () =>
      view.container.querySelector('tbody button[aria-label="Edit Lake House"]').click()
    );
    expect(openModal.mock.calls).toEqual([
      [
        "hotel",
        {
          _linkedRecordId: "jc-1",
          _linkedRecordLabel: "JC/1",
          checkInDate: "2027-01-05",
          checkOutDate: undefined,
          city: "Kochi",
          entityId: "h-1",
          hotelName: "Lake House",
          jobCardId: "jc-1",
          notes: "Late arrival",
        },
      ],
    ]);
    await view.unmount();
  });
});

describe("Room Count", () => {
  const summary = {
    breakdownComplete: true,
    complete: true,
    jobBreakdown: [
      {
        assignments: 2,
        clientName: "Acme",
        id: "jc-9",
        jobCode: "JC/9",
        roomTypes: [{ assignments: 2, roomType: "Twin" }],
      },
    ],
    roomTypes: [{ assignments: 2, roomType: "Twin" }],
    totalAssignments: 2,
  };

  test("A Job Card in the breakdown filters the page", async () => {
    const setJobCardFilter = mock(() => undefined);
    const view = await mount(
      <RoomCountView
        jobCardFilter=""
        jobCards={[]}
        setJobCardFilter={setJobCardFilter}
        summary={summary}
      />
    );
    await act(async () =>
      view.container.querySelector('button[aria-label="Show only JC/9"]').click()
    );
    expect(setJobCardFilter.mock.calls).toEqual([["jc-9"]]);
    await view.unmount();
  });

  test("The totals say what they cover", async () => {
    const noteFor = async (props) => {
      const view = await mount(
        <RoomCountView
          jobCardFilter=""
          jobCards={[]}
          setJobCardFilter={() => undefined}
          {...props}
        />
      );
      const note = view.container.querySelector('[aria-label="Room count"] p').textContent;
      await view.unmount();
      return note;
    };
    const page = { ...summary, breakdownComplete: false, scope: "visible-job-page" };
    expect(await noteFor({ summary: page })).toBe("of the Job Cards loaded so far");
    expect(await noteFor({ summary: { ...page, breakdownComplete: true } })).toBe(
      "of all records available to your role"
    );
    expect(await noteFor({ filtersActive: true, summary: { ...page, scope: "all-visible" } })).toBe(
      "of all records available to your role, in the chosen dates"
    );
  });

  test("Names a filtered Job Card that is not in the loaded page", async () => {
    const view = await mount(
      <RoomCountView
        jobCardFilter="jc-9"
        jobCards={[]}
        setJobCardFilter={() => undefined}
        summary={summary}
      />
    );
    expect(view.container.textContent).toContain("Showing room count for JC/9 · Acme");
    await view.unmount();
  });

  test("The filter options gain the selected Job Card once, and only with a known code", () => {
    const loaded = [{ id: "jc-1", jobCode: "JC/1" }];
    const codes = (selected) =>
      withSelectedJobCard(loaded, selected, summary.jobBreakdown).map((job) => job.jobCode);
    expect(codes("jc-9")).toEqual(["JC/1", "JC/9"]);
    expect(codes("jc-1")).toEqual(["JC/1"]);
    expect(codes("jc-unknown")).toEqual(["JC/1"]);
  });
});
