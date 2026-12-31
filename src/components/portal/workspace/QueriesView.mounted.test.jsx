import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { drawBothRowLayouts } from "@/components/portal/rowLayoutTestDom";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { queriesFrom } from "../../../../test-helpers/queriesFrom";

const noLayouts = () => [];
// The Columns menu asks for the saved layouts of the list, and there are none here.
mock.module("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useMutation: () => noLayouts,
  useQueries: queriesFrom(noLayouts),
  useQuery: noLayouts,
}));
mock.module("@/components/portal/PortalConfirmDialog", () => ({ usePortalConfirm: () => ({}) }));

const noop = () => undefined;
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/portal/queries",
});

let PortalToastProvider;
let QueriesView;
let RecordDrawerContext;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  for (const key of [
    "document",
    "HTMLElement",
    "Element",
    "Node",
    "Event",
    "MouseEvent",
    "PointerEvent",
    "KeyboardEvent",
    "MutationObserver",
  ]) {
    globalThis[key] = dom.window[key];
  }
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  [{ PortalToastProvider }, { QueriesView }, { RecordDrawerContext }] = await Promise.all([
    import("@/components/portal/PortalToast"),
    import("./QueriesView"),
    import("@/components/portal/record/recordDrawerContext"),
  ]);
});

let unmount = noop;
afterEach(async () => {
  await unmount();
  window.localStorage.clear();
});
afterAll(() => dom.window.close());

const DAY_MS = 86_400_000;
const complete = {
  approxMargin: 45_000,
  attachments: [{ fileName: "itinerary.pdf", id: "file-1" }],
  batchingNotes: "Two groups",
  budgetAmount: 95_500,
  clientName: "Dakshin Cement Works Dealers Meet",
  confirmedAt: "2026-12-19T08:00:00.000Z",
  contractingOwnerId: "staff-contracting",
  createdAt: "2026-12-01T08:00:00.000Z",
  destination: "Singapore",
  id: "query-1",
  jobCardCode: "JC-12",
  jobCardId: "job-1",
  leadStage: "Confirmation",
  paxCount: 295,
  proposalDocument: { fileName: "proposal-doc.pdf", proposalId: "proposal-1" },
  queryCode: "Q-0461",
  salesOwnerName: "Kunal Rao",
  salesStageChangedAt: new Date(Date.now() - 3 * DAY_MS).toISOString(),
  salesStatus: "Order Confirmed",
  submittedToContractingAt: "2026-12-05T08:00:00.000Z",
  ticketingOwnerId: "staff-ticketing",
  ticketingScope: "International",
  travelEndDate: "2027-01-28",
  travelInBatches: true,
  travelStartDate: "2027-01-23",
};

async function mount({ current = null, permissions = [], roles = ["Sales"], rows, ...props } = {}) {
  const opened = [];
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const drawer = {
    current,
    openRecord: (link, options) => opened.push([link, options?.order]),
  };
  const has = (permission) => permissions.includes(permission);
  const draw = () =>
    act(async () =>
      root.render(
        <PortalToastProvider>
          <RecordDrawerContext value={drawer}>
            <QueriesView
              access={{ permissions, roles }}
              deleteItem={noop}
              getFinalizedPdfUrl={noop}
              getQueryAttachmentUrl={noop}
              has={has}
              openModal={noop}
              removeQuery={noop}
              rows={rows ?? [complete]}
              submitToContracting={noop}
              {...props}
            />
          </RecordDrawerContext>
        </PortalToastProvider>
      )
    );
  await draw();
  unmount = async () => {
    unmount = noop;
    await act(async () => root.unmount());
    container.remove();
  };
  await drawBothRowLayouts();
  return {
    cards: container.querySelector(".portal-record-cards"),
    container,
    headers: () => [...container.querySelectorAll("th")].map((cell) => cell.textContent.trim()),
    opened,
    row: container.querySelector("tbody tr"),
  };
}

const click = (node) =>
  act(async () => {
    node.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

async function columnOptions(container) {
  const button = [...container.querySelectorAll("button")].find(
    (entry) => entry.textContent.trim() === "Columns"
  );
  await click(button);
  return [...document.querySelectorAll('[role="checkbox"][aria-label$=" column"]')];
}

/** A cell as it is seen, without the whole value that only a screen reader gets. */
function seen(cell) {
  const copy = cell.cloneNode(true);
  for (const hidden of copy.querySelectorAll(".sr-only")) {
    hidden.remove();
  }
  return copy.textContent.trim();
}

describe("Sales Queries list", () => {
  test("A row and a card say the place, dates and owner short, and keep the whole of each", async () => {
    const wordy = {
      ...complete,
      destination: "Kochi, Munnar & Kumarakom, Kerala",
      salesOwnerName: "Ananya Bhattacharjee",
      travelEndDate: "2020-07-04",
      travelStartDate: "2020-06-29",
    };
    const view = await mount({ rows: [wordy] });
    const cells = [...view.row.querySelectorAll("td")].map(seen);
    for (const [short, full] of [
      ["Kochi +2", wordy.destination],
      ["29 Jun – 4 Jul 2020", "29/06/2020 – 04/07/2020"],
      ["Ananya B.", wordy.salesOwnerName],
    ]) {
      expect(cells).toContain(short);
      for (const place of [view.row, view.cards]) {
        const shown = place.querySelector(`[title="${full}"]`);
        expect(shown.textContent).toBe(short);
        // The whole value is read instead of the short one, and once.
        expect(shown.getAttribute("aria-hidden")).toBe("true");
        expect(shown.nextElementSibling.textContent).toBe(full);
      }
    }
  });

  test("What is not known yet stays a word", async () => {
    const bare = { ...complete, destination: "", salesOwnerName: "", travelStartDate: "" };
    const view = await mount({ rows: [bare] });
    const cells = [...view.row.querySelectorAll("td")].map(seen);
    expect(cells.filter((text) => text === "TBD")).toHaveLength(2);
    expect(cells).toContain("Unassigned");
  });

  test("Shows ten columns, one fact each, and keeps the rest in the Columns menu", async () => {
    const view = await mount({ permissions: [P.MANAGE_QUERIES] });
    expect(view.headers()).toEqual([
      "Query",
      "Client",
      "Destination",
      "Travel dates",
      "Stage",
      "Pax",
      "Sales owner",
      "Job Card",
      "Reference itinerary",
      "Action",
    ]);
    const options = await columnOptions(view.container);
    const off = options.filter((option) => option.getAttribute("aria-checked") !== "true");
    expect(off.map((option) => option.textContent.trim())).toEqual([
      "Budget per Person",
      "Approx. margin",
      "Ticketing scope",
      "Travel in Series",
      "Proposal document",
      "Created",
      "Submitted",
      "Confirmed",
    ]);
    await off.reduce((previous, option) => previous.then(() => click(option)), Promise.resolve());
    const { textContent } = view.container.querySelector("tbody tr");
    for (const fact of [
      "INR 95,500",
      "INR 45,000",
      "International",
      "Two groups",
      "JC-12",
      "itinerary.pdf",
      "proposal-doc.pdf",
      "01/12/2026",
      "05/12/2026",
      "19/12/2026",
    ]) {
      expect(textContent).toContain(fact);
    }
  });

  test("The stage says how long the query has been in it", async () => {
    const view = await mount();
    expect(view.row.querySelector('[data-kind="status"]').textContent).toContain("3 days");
  });

  test("Staff who may only view open the record from the row's one button", async () => {
    const view = await mount({ current: { id: "query-1", kind: "query" } });
    const openers = view.row.querySelectorAll('[data-record-opener="query-1"]');
    expect(openers).toHaveLength(1);
    expect(view.row.getAttribute("aria-current")).toBe("true");
    await click(openers[0]);
    expect(view.opened).toEqual([[{ id: "query-1", kind: "query" }, undefined]]);
  });

  test("Attention is one mark with its reason, written out on the phone card", async () => {
    const view = await mount({ rows: [{ ...complete, travelStartDate: "" }] });
    const reason = "Travel dates need confirmation";
    expect(view.row.querySelectorAll(`[aria-label="Needs attention: ${reason}"]`)).toHaveLength(1);
    expect(view.row.textContent).not.toContain(reason);
    expect(view.cards.textContent).toContain(reason);
  });

  test("The lost list says why instead of marking every row", async () => {
    const lost = {
      ...complete,
      leadStage: "Lost",
      lostReason: "Budget",
      salesStatus: "Order Lost",
    };
    const view = await mount({ historyScope: "lost", rows: [lost] });
    expect(view.container.querySelector("[data-attention]")).toBeNull();
    expect(view.headers()).toContain("Lost reason");
    expect(view.headers()).toHaveLength(9);
    expect(view.row.textContent).toContain("Budget");
  });
});
