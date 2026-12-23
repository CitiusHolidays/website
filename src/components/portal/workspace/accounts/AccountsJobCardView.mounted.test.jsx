import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import { installPortalDom } from "../officeCheckIn/officeCheckInTestHarness";

const dom = installPortalDom("https://citiusholidays.com/portal/accounts/job-cards");
const noop = () => undefined;

let AccountsJobCardView;
let createRoot;
let PortalFilterActionsContext;
let PortalToastProvider;
let RecordDrawerContext;
let unmount = noop;

beforeAll(async () => {
  [
    { createRoot },
    { AccountsJobCardView },
    { PortalFilterActionsContext },
    { PortalToastProvider },
    { RecordDrawerContext },
  ] = await Promise.all([
    import("react-dom/client"),
    import("./AccountsJobCardView"),
    import("@/components/portal/portalFilterActionsState"),
    import("@/components/portal/PortalToast"),
    import("@/components/portal/record/recordDrawerContext"),
  ]);
});
afterEach(async () => {
  await unmount();
  window.localStorage.clear();
});
afterAll(() => dom.window.close());

const ORDER = {
  clientName: "Lumina Lighting Solutions",
  confirmedAt: "2026-12-01T08:00:00.000Z",
  destination: "Kochi",
  id: "q-1",
  paxCount: 205,
  queryCode: "Q-0428",
  queryType: "MICE",
  salesStatus: "Order Confirmed",
  travelEndDate: "2027-03-08",
  travelStartDate: "2027-03-02",
};
const CREATOR = {
  email: "asha@example.test",
  id: "staff-1",
  jobCardCreatorEnabled: false,
  name: "Asha Rao",
  roles: ["Accounts"],
};
const DIRECTOR = { permissions: [], roles: ["Directors"] };

const click = (node) =>
  act(async () => {
    node.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

async function mount({ moreToLoad = false, ...props } = {}) {
  const changes = [];
  const modals = [];
  const records = [];
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <PortalToastProvider>
        <PortalFilterActionsContext value={{ moreToLoad }}>
          <RecordDrawerContext value={{ current: null, openRecord: (link) => records.push(link) }}>
            <AccountsJobCardView
              access={DIRECTOR}
              creators={[CREATOR]}
              jobCards={[]}
              openModal={(...args) => modals.push(args)}
              rows={[ORDER]}
              setJobCardCreatorAccess={(args) => changes.push(args)}
              {...props}
            />
          </RecordDrawerContext>
        </PortalFilterActionsContext>
      </PortalToastProvider>
    )
  );
  unmount = async () => {
    unmount = noop;
    await act(async () => root.unmount());
    container.remove();
  };
  const tab = (name) =>
    [...container.querySelectorAll('[role="tab"]')].find((node) => node.textContent.includes(name));
  const button = (name) =>
    [...container.querySelectorAll("tbody button")].find((node) => node.textContent === name);
  return { button, changes, container, modals, records, tab };
}

describe("Accounts / JC", () => {
  test("starts on the orders that wait and hands Open JC the order's facts", async () => {
    const view = await mount({
      rows: [ORDER, { ...ORDER, id: "q-2", queryCode: "Q-0500", salesStatus: "Sent" }],
    });
    expect(view.tab("Waiting for a Job Card").getAttribute("aria-selected")).toBe("true");
    expect(view.tab("Waiting for a Job Card").textContent).toContain("1");
    expect(view.container.querySelectorAll("tbody tr")).toHaveLength(1);

    await click(view.button("Open JC"));
    expect(view.modals).toEqual([
      [
        "jobCard",
        {
          clientName: "Lumina Lighting Solutions",
          confirmedPax: "205",
          destination: "Kochi",
          queryId: "q-1",
          travelEndDate: "2027-03-08",
          travelStartDate: "2027-03-02",
        },
      ],
    ]);
    expect(view.records).toEqual([]);

    await click(view.container.querySelector("tbody tr td:nth-child(2)"));
    expect(view.records).toEqual([{ id: "q-1", kind: "query" }]);
  });

  test("shows no count while more orders can be loaded", async () => {
    const view = await mount({ moreToLoad: true });
    expect(view.tab("Waiting for a Job Card").textContent).toBe("Waiting for a Job Card");
  });

  test("offers to load more orders only under the tab that lists them", async () => {
    const view = await mount({
      moreToLoad: true,
      pagination: { canLoadMore: true, loadedCount: 50, loadMore: noop },
    });
    const loadMore = () =>
      [...view.container.querySelectorAll("button")].filter(
        (node) => node.textContent === "Load more records"
      );
    expect(loadMore()).toHaveLength(1);
    await click(view.tab("Job Card creators"));
    expect(loadMore()).toHaveLength(0);
    await click(view.tab("Payment terms reference"));
    expect(loadMore()).toHaveLength(0);
    await click(view.tab("Waiting for a Job Card"));
    expect(loadMore()).toHaveLength(1);
  });

  test("a linked order shows its Job Card once and offers Files", async () => {
    const view = await mount({
      jobCards: [{ createdAt: "2026-12-05", id: "jc-9", jobCode: "JC-0009", queryId: "q-1" }],
    });
    const row = view.container.querySelector("tbody tr");
    expect(row.textContent).toContain("Linked to JC-0009");
    expect(row.querySelectorAll('[data-slot="portal-badge"]')).toHaveLength(1);
    expect(view.button("Open JC")).toBeUndefined();
    await click(view.button("Files"));
    expect(view.modals).toEqual([["commercialFiles", { entityId: "jc-9", entryPoint: "jobCard" }]]);
  });

  test("Accounts staff open Job Cards but do not decide who else may", async () => {
    const view = await mount({ access: { permissions: [], roles: ["Accounts"] } });
    expect(view.button("Open JC")).toBeDefined();
    await click(view.tab("Job Card creators"));
    expect(view.button("Enable")).toBeUndefined();
    expect(view.container.querySelector("tbody").textContent).toContain("Managed by head");
  });

  test("a role that may not open Job Cards can only look", async () => {
    const view = await mount({ access: { permissions: [], roles: ["Operations"] } });
    expect(view.button("Open JC")).toBeUndefined();
    expect(view.container.querySelector("tbody").textContent).toContain("View only");
  });

  test("the other two tables stay one tab away", async () => {
    const view = await mount();
    await click(view.tab("Job Card creators"));
    await click(view.button("Enable"));
    expect(view.changes).toEqual([{ enabled: true, staffId: "staff-1" }]);
    await click(view.tab("Payment terms reference"));
    expect(view.container.querySelectorAll("tbody tr").length).toBeGreaterThan(1);
  });

  test("keeps the empty texts", async () => {
    const view = await mount({ creators: [], rows: [] });
    expect(view.container.textContent).toContain(
      "No confirmed orders waiting for Job Card creation."
    );
    await click(view.tab("Job Card creators"));
    expect(view.container.textContent).toContain("No Accounts staff found.");
  });
});
