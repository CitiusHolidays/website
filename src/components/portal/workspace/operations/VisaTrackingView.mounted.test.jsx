import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { VisaTrackingView } from "./VisaTrackingView";

/** Anything to press in a row, apart from the button that opens its record. */
const ROW_CONTROLS = "tbody button:not([data-record-opener]), tbody [role=checkbox]";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/portal/visa",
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

const VISA = {
  appointmentDate: "2026-12-28",
  id: "visa-1",
  jobCode: "JC/1",
  notes: "Bank letter missing",
  status: "Appointment Scheduled",
  travelBatchReference: "Batch A",
  travelHub: "Mumbai",
  travellerName: "Asha Patel",
};

async function mount(permissions) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const openModal = mock(() => undefined);
  await act(async () =>
    root.render(
      <VisaTrackingView
        deleteItem={async () => undefined}
        deleteSelected={async () => true}
        has={(permission) => permissions.includes(permission)}
        openModal={openModal}
        removeManyVisas={async () => undefined}
        removeVisa={async () => undefined}
        rows={[VISA]}
      />
    )
  );
  return {
    cards: () => container.querySelector(".portal-record-cards").textContent,
    container,
    headers: () =>
      [...container.querySelectorAll("table thead th")].map((th) => th.textContent).filter(Boolean),
    openModal,
    unmount: () => act(async () => root.unmount()),
  };
}

describe("Visa Tracking", () => {
  test("The row holds one fact to a column", async () => {
    const view = await mount([P.VIEW_VISA, P.MANAGE_VISA]);
    expect(view.headers()).toEqual([
      "Traveller",
      "Job Card",
      "Status",
      "Appointment",
      "Hub",
      "Notes",
      "Action",
    ]);
    await view.unmount();
  });

  test("A phone card leaves the series behind Columns, as the table does", async () => {
    phone = true;
    const view = await mount([P.VIEW_VISA]);
    expect(view.cards()).not.toContain("Batch A");
    await view.unmount();
  });

  test("Edit opens the visa form with the row's own values", async () => {
    const view = await mount([P.VIEW_VISA, P.MANAGE_VISA]);
    await act(async () =>
      view.container.querySelector('tbody button[aria-label="Edit Asha Patel visa"]').click()
    );
    expect(view.openModal.mock.calls).toEqual([
      [
        "visa",
        {
          appointmentDate: "2026-12-28",
          entityId: "visa-1",
          notes: "Bank letter missing",
          visaRecordId: "visa-1",
          visaStatus: "Appointment Scheduled",
        },
      ],
    ]);
    await view.unmount();
  });

  test("Someone who can only view gets no actions and nothing to select", async () => {
    const view = await mount([P.VIEW_VISA]);
    expect(view.headers()).not.toContain("Action");
    expect(view.container.querySelector(ROW_CONTROLS)).toBeNull();
    await view.unmount();
  });
});
