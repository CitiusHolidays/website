import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { queriesFrom } from "../../../../test-helpers/queriesFrom";

import { until } from "../portalTestWaits";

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
  url: "https://citiusholidays.com/portal/proposals",
});

let ProposalsView;
let PortalToastProvider;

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
  [{ PortalToastProvider }, { ProposalsView }] = await Promise.all([
    import("@/components/portal/PortalToast"),
    import("./ProposalsView"),
  ]);
});

let unmount = noop;
afterEach(async () => {
  await unmount();
  window.localStorage.clear();
});
afterAll(() => dom.window.close());

const draft = {
  airfarePerPax: 0,
  attachmentCount: 5,
  attachments: [{ fileName: "costing.xlsx", id: "file-1" }],
  clientName: "Everline Kitchens R&R Programme",
  costPrice: 47_400,
  createdAt: "2026-12-19T08:00:00.000Z",
  finalizedPdf: { fileName: "everline-final.pdf", uploadedAt: "2026-12-19T08:00:00.000Z" },
  hasCollaborators: false,
  id: "proposal-1",
  itinerarySummary: "5 nights, Leh & Nubra",
  landCostPerPax: 32_700,
  lastEditedAt: "2026-12-20T08:00:00.000Z",
  lastEditedByName: "Nandini Pillai",
  linkedQueryCount: 5,
  preparedBy: "Aslam Contractor",
  pricingEnteredAt: new Date().toISOString(),
  proposalCode: "P-0186",
  proposalRevision: 4,
  queriesToSend: [
    { id: "query-1", queryCode: "Q-0450" },
    { id: "query-2", queryCode: "Q-0451" },
  ],
  query: { contractingOwnerId: "s-1", id: "query-1", queryCode: "Q-0450" },
  queryId: "query-1",
  queryPreview: [
    { clientName: "Everline North", contractingOwnerId: "s-1", id: "query-1", queryCode: "Q-0450" },
    { clientName: "Everline South", contractingOwnerId: "s-1", id: "query-2", queryCode: "Q-0451" },
  ],
  sellingPrice: 51_400,
  status: "Draft",
  taxRate: 5,
  updatedAt: new Date().toISOString(),
  visaCostPerPax: 0,
};

async function mount({ manage = true, rows = [draft] } = {}) {
  const sent = [];
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <PortalToastProvider>
        <ProposalsView
          deleteItem={noop}
          getFinalizedPdfUrl={noop}
          getProposalAttachmentUrl={noop}
          has={(permission) => manage && permission === P.MANAGE_PROPOSALS}
          openModal={noop}
          removeProposal={noop}
          rows={rows}
          sendProposalToSales={(target) => sent.push(target)}
        />
      </PortalToastProvider>
    )
  );
  unmount = async () => {
    unmount = noop;
    await act(async () => root.unmount());
    container.remove();
  };
  return {
    container,
    headers: () => [...container.querySelectorAll("th")].map((cell) => cell.textContent.trim()),
    row: container.querySelector("tbody tr"),
    sent,
  };
}

const click = (node) =>
  act(async () => {
    node.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
const buttonWith = (parent, text) =>
  [...parent.querySelectorAll("button")].find((entry) => entry.textContent.trim() === text);

const menuItem = (text) =>
  [...document.querySelectorAll('[role="menuitem"]')].find(
    (entry) => entry.textContent.trim() === text
  );
async function openMenu(row) {
  const more = row.querySelector('[aria-label="More actions for P-0186"]');
  await act(() => {
    more.focus();
    more.dispatchEvent(new window.KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" }));
  });
  await until(() => document.querySelector('[role="menuitem"]'));
}

describe("Proposals list", () => {
  test("Shows eight columns, the Job Card among them, and keeps every other fact behind Columns", async () => {
    const view = await mount();
    expect(view.headers()).toEqual([
      "Proposal",
      "Client",
      "Selling/Pax",
      "Queries",
      "Job Card",
      "Status",
      "Prepared by",
      "Action",
    ]);
    await click(buttonWith(view.container, "Columns"));
    const off = [...document.querySelectorAll('[role="checkbox"][aria-label$=" column"]')].filter(
      (option) => option.getAttribute("aria-checked") !== "true"
    );
    await off.reduce((previous, option) => previous.then(() => click(option)), Promise.resolve());
    for (const fact of [
      "5 nights, Leh & Nubra",
      "19/12/2026",
      "INR 47,400",
      "INR 32,700",
      "5%",
      "Nandini Pillai · 20/12/2026",
      "everline-final.pdf",
      "costing.xlsx",
      "+4 more",
      "Draft in progress",
    ]) {
      expect(view.row.textContent).toContain(fact);
    }
    // Airfare and visa were never entered, so they are a dash and not a zero price.
    expect(view.row.textContent).not.toContain("INR 0");
  });

  test("A person who chose to see or hide Itinerary keeps that choice", async () => {
    const choose = (itinerary) =>
      window.localStorage.setItem("portal-columns:proposals", JSON.stringify({ itinerary }));
    choose(true);
    const shown = await mount();
    expect(shown.headers()).toContain("Itinerary");
    expect(shown.row.textContent).toContain("5 nights, Leh & Nubra");
    await unmount();
    choose(false);
    expect((await mount()).headers()).not.toContain("Itinerary");
  });

  test("Prepared by is short and keeps the whole name", async () => {
    const view = await mount();
    expect(view.row.querySelector('[title="Aslam Contractor"]').textContent).toBe("Aslam C.");
    await unmount();
    const unknown = await mount({ rows: [{ ...draft, preparedBy: "" }] });
    expect(unknown.row.textContent).toContain("Not recorded");
  });

  test("Several linked queries are a count that opens their codes and clients", async () => {
    const view = await mount();
    await click(buttonWith(view.row, "5 queries"));
    const panel = document.querySelector('[role="dialog"][aria-label="Queries linked to P-0186"]');
    for (const text of ["Q-0450", "Everline North", "Q-0451", "Everline South", "3 more"]) {
      expect(panel.textContent).toContain(text);
    }
    await unmount();
    const single = await mount({
      rows: [{ ...draft, linkedQueryCount: 1, queryPreview: draft.queryPreview.slice(0, 1) }],
    });
    expect(single.row.textContent).toContain("Q-0450");
    expect(buttonWith(single.row, "1 queries")).toBeUndefined();
  });

  test("The short Send button keeps its full name and exact target", async () => {
    const view = await mount();
    await click(view.row.querySelector('[aria-label="Send to Sales for Q-0450"]'));
    expect(view.sent).toEqual([
      { proposalId: "proposal-1", proposalRevision: 4, queryId: "query-1" },
    ]);
  });

  test("A shared proposal has one Send for each query that still waits, named by its code", async () => {
    const view = await mount();
    const send = view.row.querySelector('[aria-label="Send to Sales for Q-0450"]');
    expect(send.textContent).toBe("Send to Sales for Q-0450");
    await openMenu(view.row);
    await click(menuItem("Send to Sales for Q-0451"));
    expect(view.sent).toEqual([
      { proposalId: "proposal-1", proposalRevision: 4, queryId: "query-2" },
    ]);
  });

  test("Once sent for one query, the other keeps its Send; once none waits, Files leads", async () => {
    const queriesToSend = [{ id: "query-2", queryCode: "Q-0451" }];
    const partly = await mount({ rows: [{ ...draft, queriesToSend, status: "Sent" }] });
    await click(partly.row.querySelector('[aria-label="Send to Sales for Q-0451"]'));
    expect(partly.sent.map(({ queryId }) => queryId)).toEqual(["query-2"]);
    await unmount();
    const revised = await mount({ rows: [{ ...draft, queriesToSend: [] }] });
    expect(revised.row.querySelector('[aria-label^="Send to Sales"]')).toBeNull();
    expect(buttonWith(revised.row, "Files")).toBeDefined();
  });

  test("Every row opens its record, and only work that needs someone is marked", async () => {
    const withSales = { ...draft, id: "proposal-2", proposalCode: "P-0002", status: "Sent" };
    const uncosted = { ...draft, id: "proposal-3", pricingEnteredAt: null, proposalCode: "P-0003" };
    const view = await mount({ manage: false, rows: [withSales, uncosted] });
    expect(view.container.querySelectorAll("tbody [data-record-opener]")).toHaveLength(2);
    const [sales, open] = view.container.querySelectorAll("tbody tr");
    expect(sales.querySelector('[aria-label^="Needs attention"]')).toBeNull();
    expect(sales.textContent).toContain("With Sales");
    expect(
      open.querySelector('[aria-label="Needs attention: Costing not started"]')
    ).not.toBeNull();
    expect(open.querySelector('[aria-label^="More actions"]')).toBeNull();
  });
});
