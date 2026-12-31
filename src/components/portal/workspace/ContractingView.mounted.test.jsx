import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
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
  url: "https://citiusholidays.com/portal/contracting",
});

let ContractingView;
let PortalFilterActionsProvider;
let PortalToastProvider;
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
  [
    { PortalToastProvider },
    { ContractingView },
    { RecordDrawerContext },
    { PortalFilterActionsProvider },
  ] = await Promise.all([
    import("@/components/portal/PortalToast"),
    import("./ContractingView"),
    import("@/components/portal/record/recordDrawerContext"),
    import("@/components/portal/PortalFilterActions"),
  ]);
});

let unmount = noop;
afterEach(async () => {
  await unmount();
  window.localStorage.clear();
});
afterAll(() => dom.window.close());

const DAY_MS = 86_400_000;
const daysAgo = (days) => new Date(Date.now() - days * DAY_MS).toISOString();
const open = {
  batchingNotes: "Batch A then Batch B",
  clientName: "Dakshin Cement Works Dealers Meet",
  commercialProjectionState: "ready",
  contractingOwnerId: "staff-1",
  contractingOwnerName: "Nandini Pillai",
  contractingStatus: "Query Received",
  createdAt: daysAgo(9),
  destination: "Singapore",
  id: "query-1",
  notes: "Ballroom for 150",
  paxCount: 295,
  queryCode: "Q-0461",
  salesOwnerName: "Kunal Rao",
  salesStatus: "Proposal in discussion",
  submittedToContractingAt: daysAgo(1),
  ticketingScope: "Not required",
  travelInBatches: true,
  travelStartDate: "2027-01-23",
};
const older = {
  ...open,
  id: "query-2",
  queryCode: "Q-0400",
  submittedToContractingAt: daysAgo(12),
};
const withSales = {
  ...open,
  contractingStatus: "Proposal sent",
  id: "query-3",
  proposalPreview: {
    costPrice: 70_000,
    proposalCode: "P-0001",
    proposalId: "proposal-1",
    proposalRevision: 1,
    status: "Sent",
    updatedAt: 1,
  },
  queryCode: "Q-0399",
  submittedToContractingAt: daysAgo(40),
};
const confirmed = {
  ...withSales,
  approxMargin: 45_000,
  contractingStatus: "Order Confirmed",
  id: "query-4",
  queryCode: "Q-0398",
  salesStatus: "Order Confirmed",
  ticketingScope: "",
};

async function mount({ moreToLoad = false, permissions = [], ...props } = {}) {
  const opened = [];
  const modals = [];
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const drawer = {
    current: null,
    openRecord: (link, options) => opened.push([link, options?.order]),
  };
  await act(async () =>
    root.render(
      <PortalToastProvider>
        <PortalFilterActionsProvider clearAllFilters={noop} moreToLoad={moreToLoad}>
          <RecordDrawerContext value={drawer}>
            <ContractingView
              access={{ roles: ["Contracting"] }}
              canAssign={false}
              deleteItem={noop}
              getFinalizedPdfUrl={noop}
              getQueryAttachmentUrl={noop}
              has={(permission) => permissions.includes(permission)}
              openModal={(modal, initial) => modals.push([modal, initial])}
              removeQuery={noop}
              rows={[open, older, withSales, confirmed]}
              team={[]}
              {...props}
            />
          </RecordDrawerContext>
        </PortalFilterActionsProvider>
      </PortalToastProvider>
    )
  );
  unmount = async () => {
    unmount = noop;
    await act(async () => root.unmount());
    container.remove();
  };
  const rows = () => [...container.querySelectorAll("tbody tr")];
  return {
    button: (text) =>
      [...container.querySelectorAll("button")].find((entry) => entry.textContent.trim() === text),
    codes: () => rows().map((row) => row.querySelector("td").textContent),
    container,
    headers: () => [...container.querySelectorAll("th")].map((cell) => cell.textContent.trim()),
    modals,
    opened,
    rowOf: (code) => rows().find((row) => row.textContent.includes(code)),
  };
}

const click = (node) =>
  act(async () => {
    node.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

async function showColumn(view, label) {
  if (!document.querySelector('[role="checkbox"]')) {
    await click(view.button("Columns"));
  }
  await click(document.querySelector(`[role="checkbox"][aria-label="${label} column"]`));
}

describe("Contracting list", () => {
  test("Shows one fact to a column and one table", async () => {
    const view = await mount();
    expect(view.headers()).toEqual([
      "Query",
      "Client",
      "Destination",
      "Travel dates",
      "Status",
      "Waiting",
      "Pax",
      "Contracting SPOC",
      "Travel in Series",
      "Job Card",
      "Reference itinerary",
      "Action",
    ]);
    expect(view.container.querySelectorAll("table")).toHaveLength(1);
  });

  test("One click on Waiting puts the longest wait first and finished work last", async () => {
    const view = await mount();
    expect(view.rowOf("Q-0400").textContent).toContain("12 days");
    expect(view.rowOf("Q-0461").textContent).toContain("1 day");
    expect(view.rowOf("Q-0399").textContent).not.toContain("40 days");
    await click(view.button("Waiting"));
    expect(view.codes().slice(0, 2)).toEqual(["Q-0400", "Q-0461"]);
    expect(view.container.textContent).not.toContain("older waits");
    await click(view.rowOf("Q-0400").querySelector("[data-record-opener]"));
    expect(view.opened[0][0]).toEqual({ id: "query-2", kind: "query" });
    expect(view.opened[0][1].slice(0, 2)).toEqual(["query-2", "query-1"]);
  });

  test("Marks only open work that someone has to act on", async () => {
    const view = await mount();
    const mark = (code) =>
      view.rowOf(code).querySelector('[aria-label^="Needs attention"]')?.getAttribute("aria-label");
    expect(mark("Q-0400")).toBe("Needs attention: Proposal overdue: 12 days since received");
    expect(mark("Q-0399")).toBeUndefined();
    expect(mark("Q-0398")).toBeUndefined();
  });

  test("Every other fact stays behind Columns", async () => {
    const view = await mount();
    for (const label of ["Progress", "Notes", "Proposal Cost", "Approx. Margin", "Sales SPOC"]) {
      // biome-ignore lint/performance/noAwaitInLoops: each click acts on the menu the last one left open.
      await showColumn(view, label);
    }
    expect(view.rowOf("Q-0399").textContent).toContain("With Sales: awaiting Sales Decision");
    expect(view.rowOf("Q-0399").textContent).toContain("INR 70,000/pax (P-0001)");
    expect(view.rowOf("Q-0398").textContent).toContain("INR 45,000");
    expect(view.rowOf("Q-0461").textContent).toContain("Ballroom for 150");
    expect(view.rowOf("Q-0461").textContent).toContain("Yes · Batch A then Batch B");
    expect(view.rowOf("Q-0461").textContent).toContain("Kunal Rao");
  });

  test("The end of the list says that older waits are still to load, while they are", async () => {
    const words = "Older waits load from the end of the list.";
    const more = await mount({ moreToLoad: true });
    const note = [...more.container.querySelectorAll("p")].find((entry) =>
      entry.textContent.includes(words)
    );
    const table = more.container.querySelector("table");
    expect(table.compareDocumentPosition(note)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await unmount();
    const all = await mount();
    expect(all.container.textContent).not.toContain(words);
    await unmount();
    const lost = await mount({ historyScope: "lost", moreToLoad: true });
    expect(lost.container.textContent).not.toContain(words);
  });

  test("Says the place, dates and SPOC short, and keeps the whole of each", async () => {
    const wordy = {
      ...open,
      destination: "Hanoi & Ha Long Bay, Vietnam",
      travelEndDate: "2020-02-25",
      travelStartDate: "2020-02-20",
    };
    const view = await mount({ rows: [wordy] });
    const row = view.rowOf("Q-0461");
    for (const [short, full] of [
      ["Hanoi +2", wordy.destination],
      ["20 – 25 Feb 2020", "20/02/2020 – 25/02/2020"],
      ["Nandini P.", "Nandini Pillai"],
    ]) {
      expect(row.querySelector(`[title="${full}"]`).textContent).toBe(short);
    }
    // The client may take a second line, and says its whole name when even that is too short.
    const client = row.querySelector(`[title="${open.clientName}"]`);
    expect(client.textContent).toBe(open.clientName);
    expect(client.className).toContain("line-clamp-2");
  });

  test("A destination takes 110px and a second line, so the list fits a 1440px window", async () => {
    const destination = "Almaty, Kazakhstan";
    const view = await mount({ rows: [{ ...open, destination }] });
    const text = view.container.querySelector(`tbody [title="${destination}"]`);
    expect(text.textContent).toBe(destination);
    expect(text.className).toContain("line-clamp-2");
    expect(text.closest("td").style.minWidth).toBe("110px");
    expect(text.closest("td").className).toContain("max-w-[110px]");
  });

  test("The team says which queries its counts come from", async () => {
    const team = [
      {
        email: "n@example.test",
        id: "s-1",
        location: "Mumbai",
        name: "Nandini Pillai",
        roles: ["Contracting"],
      },
      { id: "s-2", name: "Kunal Rao", roles: ["Sales"] },
    ];
    const view = await mount({ canAssign: true, moreToLoad: true, team });
    await click(view.button("Contracting team1"));
    const panel = document.querySelector('[role="dialog"][aria-label="Contracting team"]');
    expect(panel.textContent).toContain("counted in the 4 loaded so far");
    expect(panel.querySelectorAll("li")).toHaveLength(1);
    expect(panel.textContent).toContain("Mumbai · n@example.test");
    expect(panel.textContent).toContain("3 active queries");
  });

  test("Staff without assign rights see no team, and Files leads without a status right", async () => {
    const view = await mount();
    expect(view.container.textContent).not.toContain("Contracting team");
    await click(view.rowOf("Q-0461").querySelector('td[data-kind="action"] button'));
    expect(view.modals).toEqual([
      ["commercialFiles", { entityId: "query-1", entryPoint: "query" }],
    ]);
    await unmount();
    const manager = await mount({ permissions: [P.MANAGE_CONTRACTING] });
    await click(manager.rowOf("Q-0461").querySelector('td[data-kind="action"] button'));
    expect(manager.modals[0][0]).toBe("queryStatus");
  });

  test("Active rows keep their own columns until the lost ones have loaded", async () => {
    const view = await mount({ historyScope: "lost", listedHistoryScope: "active" });
    expect(view.headers()).toContain("Waiting");
    expect(view.container.querySelector("tbody").textContent).toContain(open.clientName);
  });

  test("The lost list drops the waiting column and marks nothing", async () => {
    const lost = { ...open, contractingStatus: "Order Lost", salesStatus: "Order Lost" };
    const view = await mount({ historyScope: "lost", rows: [lost] });
    expect(view.headers()).not.toContain("Waiting");
    expect(view.container.querySelector("[data-attention]")).toBeNull();
  });
});
