import { afterAll, afterEach, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { JSDOM } from "jsdom";
import { act, useState, useSyncExternalStore } from "react";
import { questionIsIn, until } from "@/components/portal/portalTestWaits";
import { getPermissionsForRoles } from "@/lib/portal/permissions";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citius.test/portal/queries",
});
const noop = () => undefined;
const EMPTY = { loadMore: noop, results: [], status: "Exhausted" };
const READINESS = {
  tables: { jobCards: true, proposals: true, queries: true, travellers: true },
};

const query = (id, fields) => ({
  acceptedProposalId: null,
  approxMargin: null,
  attachmentCount: 0,
  attachments: [],
  batchingNotes: "",
  budgetAmount: 90_000,
  clientName: `Client ${id}`,
  commercialProjectionState: "ready",
  confirmedAt: null,
  confirmedOffer: null,
  contactMobile: "",
  contactPerson: "Asha",
  contractingOwnerId: "staff-1",
  contractingOwnerName: "Dev",
  contractingStatus: "Pending",
  createdAt: "2026-10-01T09:00:00.000Z",
  destination: "Bali",
  id,
  jobCardCode: null,
  jobCardId: null,
  leadStage: "Inquiry",
  lostReason: "",
  notes: "",
  paxCount: 20,
  proposalDocument: null,
  proposalPreview: null,
  queryCode: id.toUpperCase(),
  queryType: "MICE",
  salesOwnerName: "Mira",
  salesStatus: "Proposal in discussion",
  source: "",
  submittedToContractingAt: "2026-10-02T09:00:00.000Z",
  ticketingOwnerId: "",
  ticketingOwnerName: "",
  ticketingScope: "Not required",
  travelEndDate: "",
  travelInBatches: false,
  travelStartDate: "2027-01-10",
  travelType: "International Travel",
  updatedAt: "2026-10-03T09:00:00.000Z",
  ...fields,
});

const server = { calls: [], loadingDetail: false, onCall: noop, records: [] };

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  for (const key of [
    "window",
    "document",
    "history",
    "HTMLElement",
    "SVGElement",
    "Element",
    "Node",
    "Event",
    "FocusEvent",
    "KeyboardEvent",
    "MouseEvent",
    "HTMLInputElement",
    "InputEvent",
    "MutationObserver",
  ]) {
    globalThis[key] = key === "window" ? dom.window : dom.window[key];
  }
  globalThis.PointerEvent = dom.window.PointerEvent ?? dom.window.MouseEvent;
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  // JSDOM has no layout. The hidden copy of a list (cards or table) has no boxes in a browser.
  dom.window.Element.prototype.getClientRects = function getClientRects() {
    return this.isConnected ? [{}] : [];
  };
  window.matchMedia = (media) => ({
    addEventListener: noop,
    addListener: noop,
    matches: String(media).includes("1024px"),
    media,
    removeEventListener: noop,
    removeListener: noop,
  });
  globalThis.matchMedia = window.matchMedia;
  mock.module("next/navigation", () => ({
    usePathname: () => window.location.pathname,
    useRouter: () => ({ prefetch: noop, push: noop, replace: noop }),
    useSearchParams: () => new URLSearchParams(window.location.search),
  }));
  mock.module("convex/react", () => ({
    useAction: () => async () => undefined,
    useConvex: () => undefined,
    useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
    useMutation: (reference) => async (args) => {
      const name = getFunctionName(reference);
      server.calls.push({ args, name });
      return await server.onCall(name, args);
    },
    usePaginatedQuery: (reference, args) =>
      args !== "skip" && getFunctionName(reference) === "crm/queries:listPage"
        ? { ...EMPTY, results: server.records }
        : EMPTY,
    useQuery: (reference, args) => {
      if (args === "skip") {
        return;
      }
      const name = getFunctionName(reference);
      if (name === "crm/queries:getDetail") {
        if (server.loadingDetail) {
          return;
        }
        return server.records.find((row) => row.id === args.queryId) ?? null;
      }
      return name === "crm/listSearch:getReadiness" ? READINESS : undefined;
    },
  }));
});

afterAll(() => {
  mock.restore();
  dom.window.close();
});

beforeEach(() => {
  server.calls = [];
  server.loadingDetail = false;
  server.onCall = noop;
  server.records = [query("q-1"), query("q-2"), query("q-3")];
});

let unmount = noop;
afterEach(() => unmount());

const drawer = () => document.querySelector('[data-testid="portal-record-drawer"]');
const confirmDialog = () => document.querySelector('[role="alertdialog"]');
const title = () => drawer()?.querySelector("h2")?.textContent;
const isEditing = () => Boolean(drawer()?.querySelector("input, textarea"));
/** The drawer is gone, from the page and from the address. */
const drawerIsGone = () => !(drawer() || window.location.search.includes("open="));
/** What the page answers a button with. A question in front of the drawer answers any of them. */
const ANSWERS = {
  "Add destination": isEditing,
  Cancel: () => !isEditing(),
  "Close query": drawerIsGone,
  "Delete query": questionIsIn,
  "Edit client": isEditing,
  "Edit trip": isEditing,
};

/** Mounts the real Queries page with the drawer beside it. */
async function mountQueries({ roles = ["Sales"], search = "" } = {}) {
  window.history.replaceState(null, "", `/portal/queries${search}`);
  const { createRoot } = await import("react-dom/client");
  const { PortalAccessProvider } = await import("@/components/portal/PortalAccessContext");
  const { PortalConfirmProvider } = await import("@/components/portal/PortalConfirmDialog");
  const { PortalToastProvider } = await import("@/components/portal/PortalToast");
  const { usePortalWorkspaceState } = await import("@/components/portal/usePortalWorkspaceState");
  const { RecordDrawerProvider } = await import("./RecordDrawerProvider");
  // The drawer loads this late; here it is ready, as it is once a page has been quiet.
  await import("./recordKinds");
  const { QueriesView } = await import("@/components/portal/workspace/QueriesView");
  const { recordLinkSnapshot, subscribeRecordLink } = await import("@/lib/portal/recordLink");
  const access = { allowed: true, permissions: getPermissionsForRoles(roles), roles };
  const view = { opened: [] };
  function Page() {
    // Next's router renders the page again when the address changes.
    useSyncExternalStore(subscribeRecordLink, recordLinkSnapshot);
    const [, redraw] = useState(0);
    view.redraw = () => redraw((count) => count + 1);
    const workspace = usePortalWorkspaceState(
      "queries",
      new URLSearchParams(window.location.search)
    ).record;
    view.workspace = workspace;
    return (
      <RecordDrawerProvider workspace={workspace}>
        <QueriesView {...workspace} rows={workspace.filteredQueries} />
      </RecordDrawerProvider>
    );
  }
  const container = document.createElement("main");
  document.body.append(container);
  const root = createRoot(container);
  unmount = async () => {
    unmount = noop;
    await act(async () => root.unmount());
    container.remove();
  };
  await act(async () =>
    root.render(
      <PortalAccessProvider access={access}>
        <PortalToastProvider>
          <PortalConfirmProvider>
            <Page />
          </PortalConfirmProvider>
        </PortalToastProvider>
      </PortalAccessProvider>
    )
  );
  await until(
    () => container.querySelector("[data-record-opener]") && (drawer() || !search.includes("open="))
  );
  const named = (name, scope = document) =>
    [...scope.querySelectorAll("button, [role='menuitem']")].find(
      (button) => (button.getAttribute("aria-label") ?? button.textContent.trim()) === name
    );
  return Object.assign(view, {
    click: async (name, scope, seen = ANSWERS[name]) => {
      const button = named(name, scope);
      if (!button) {
        throw new Error(`No button named ${name}`);
      }
      const before = title();
      const asked = confirmDialog();
      button.focus();
      await act(async () => button.click());
      if (asked) {
        await until(() => !confirmDialog());
      } else {
        await until(() => questionIsIn() || (seen ? seen() : title() !== before));
      }
    },
    drawer,
    named,
    opener: (id) => container.querySelector(`[data-record-opener="${id}"]`),
    openMenu: async (name) => {
      const button = named(name, drawer());
      await act(() => {
        button.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      });
      await until(() => document.querySelector("[role='menuitem']"));
    },
  });
}

/** Presses Back and waits for what the page answers with. */
async function back(answered) {
  await act(async () => window.history.back());
  await until(answered);
}

/** Opens the first row's record, which takes the focus. */
async function openFirst(page) {
  await act(async () => page.opener("q-1").click());
  await until(() => drawer() && document.activeElement === drawer());
}

/** The record itself is there, not the room kept for it. */
const recordIsIn = () =>
  !drawer().querySelector(
    '[data-testid="portal-record-skeleton"], [data-testid="portal-record-reserved"]'
  );

async function press(key, init, seen = () => true) {
  await act(async () =>
    document.activeElement.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key, ...init })
    )
  );
  await until(seen);
}

const nameOf = (element) => element.getAttribute("aria-label") ?? element.textContent.trim();

async function type(label, value) {
  const field = [...drawer().querySelectorAll("label")].find((entry) =>
    entry.textContent.startsWith(label)
  );
  const input = document.getElementById(field.htmlFor);
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
  await act(() => {
    setValue.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return input;
}

test("A shared link opens the record to read, with no edit form", async () => {
  const page = await mountQueries({ search: "?open=query&id=q-2" });
  expect(page.drawer().querySelector("h2").textContent).toBe("Client q-2");
  expect(page.drawer().textContent).toContain("Bali");
  expect(page.drawer().querySelector("input, textarea")).toBeNull();
  expect(page.workspace.modal).toBeNull();
  expect(page.opener("q-2").getAttribute("aria-current")).toBe("true");
  await page.click("Close query");
  expect(page.drawer()).toBeNull();
  expect(window.location.search).toBe("");
});

test("Opening a row adds the link, Back closes the drawer and focus returns to the row", async () => {
  const page = await mountQueries({ search: "?q=Client" });
  page.opener("q-1").focus();
  await openFirst(page);
  expect(Object.fromEntries(new URLSearchParams(window.location.search))).toEqual({
    id: "q-1",
    open: "query",
    q: "Client",
  });
  expect(document.activeElement).toBe(page.drawer());
  await back(() => drawerIsGone() && document.activeElement === page.opener("q-1"));
  expect(page.drawer()).toBeNull();
  expect(window.location.search).toBe("?q=Client");
  expect(document.activeElement).toBe(page.opener("q-1"));
});

test("Previous and Next walk the list as one Back step, and Escape closes", async () => {
  const page = await mountQueries();
  await openFirst(page);
  const { length } = window.history;
  expect(page.named("Previous query").disabled).toBe(true);
  await page.click("Next query");
  await page.click("Next query");
  expect(page.drawer().querySelector("h2").textContent).toBe("Client q-3");
  expect(page.drawer().textContent).toContain("3 of 3");
  expect(page.named("Next query").disabled).toBe(true);
  expect(window.history.length).toBe(length);
  await press("Escape", {}, () => drawerIsGone() && document.activeElement === page.opener("q-3"));
  expect(page.drawer()).toBeNull();
  expect(window.location.search).toBe("");
  expect(document.activeElement).toBe(page.opener("q-3"));
});

test("A filter changed beside the open record survives closing it", async () => {
  const page = await mountQueries();
  await openFirst(page);
  await act(async () => page.workspace.setListFilterValue("queryType", "MICE"));
  await until(() => window.location.search.includes("f_queryType=MICE"));
  expect(new URLSearchParams(window.location.search).get("open")).toBe("query");
  await page.click("Close query");
  const params = new URLSearchParams(window.location.search);
  expect(params.get("open")).toBeNull();
  expect(params.get("f_queryType")).toBe("MICE");
});

test("A person without the right sees the facts and none of the actions", async () => {
  server.records = [query("q-1", { destination: "", ticketingScope: "" })];
  const page = await mountQueries({ roles: ["Accounts Head"], search: "?open=query&id=q-1" });
  expect(page.workspace.has("manage:queries")).toBe(false);
  expect(page.drawer().textContent).toContain("Client q-1");
  expect(page.drawer().querySelector('[data-testid="portal-record-prompt"]')).toBeNull();
  expect(page.drawer().querySelector('[data-testid="portal-record-main-action"]')).toBeNull();
  for (const name of ["Edit trip", "Edit client", "Edit commercial", "Assign"]) {
    expect(page.named(name, page.drawer())).toBeUndefined();
  }
  await page.openMenu("More actions for Q-1");
  expect([...document.querySelectorAll("[role='menuitem']")].map((i) => i.textContent)).toEqual([
    "Files",
  ]);
});

test("The main button follows the record's state and Delete is for the roles that have it", async () => {
  server.records = [query("q-1", { submittedToContractingAt: null }), query("q-2")];
  const sales = await mountQueries({ search: "?open=query&id=q-1" });
  const main = () => document.querySelector('[data-testid="portal-record-main-action"]');
  expect(main().textContent).toBe("Submit to Contracting");
  let finish;
  server.onCall = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  await act(async () => main().click());
  expect(main().textContent).toBe("Submitting…");
  expect(main().getAttribute("aria-disabled")).toBe("true");
  await act(async () => finish());
  expect(server.calls.map((call) => call.name)).toEqual(["crm/queries:submitToContracting"]);
  await sales.click("Next query");
  expect(main().textContent).toBe("Sales Decision");
  await sales.openMenu("More actions for Q-2");
  expect(sales.named("Edit query")).toBeDefined();
  expect(sales.named("Delete query")).toBeUndefined();
  await unmount();

  server.onCall = noop;
  const admin = await mountQueries({ roles: ["Admin"], search: "?open=query&id=q-2" });
  await admin.openMenu("More actions for Q-2");
  await admin.click("Delete query");
  expect(confirmDialog().textContent).toContain("Delete this Query?");
  expect(confirmDialog().textContent).toContain("Delete Q-2? This cannot be undone.");
  expect(server.calls).toHaveLength(1);
  const hold = confirmDialog().querySelector('[data-testid="portal-confirm-hold"]');
  await act(() => {
    hold.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1 }));
  });
  // The hold itself takes two seconds; the wait is for what it does.
  await until(() => server.calls.length > 1);
  expect(server.calls.at(-1)).toMatchObject({
    args: { queryId: "q-2" },
    name: "crm/queries:remove",
  });
  await until(() => !admin.drawer());
  expect(admin.drawer()).toBeNull();
});

test("A missing fact is asked for in one line and saved in place through the form's command", async () => {
  server.records = [query("q-1", { destination: "", notes: "Keep me" })];
  const page = await mountQueries({ search: "?open=query&id=q-1" });
  expect(page.drawer().textContent).toContain("The destination is not set.");
  await page.click("Add destination");
  const input = await type("Destination", "Kochi");
  expect(input.ownerDocument.activeElement).toBe(input);
  server.onCall = () => {
    server.records = [query("q-1", { destination: "Kochi", notes: "Keep me" })];
  };
  await page.click("Save", page.drawer(), () => server.calls.length > 0);
  expect(server.calls).toHaveLength(1);
  // Nothing but the changed field goes, so a colleague's change to another one stays.
  expect(server.calls[0]).toEqual({
    args: {
      answersClash: true,
      destination: "Kochi",
      queryId: "q-1",
      seen: { destination: "" },
    },
    name: "crm/queries:update",
  });
  await act(async () => page.redraw());
  expect(page.drawer().querySelector('[data-testid="portal-record-prompt"]')).toBeNull();
  expect(page.drawer().querySelector("input")).toBeNull();
});

const savedNotices = () =>
  [...document.querySelectorAll("[data-sonner-toast] .portal-sonner-title")].map(
    (notice) => notice.textContent
  );

test.each([
  ["Edit trip", "Destination", "Kochi", { destination: "Kochi", seen: { destination: "Bali" } }],
  ["Edit client", "Mobile", "98765", { contactMobile: "98765", seen: { contactMobile: "" } }],
  [
    "Edit commercial",
    "Budget per Person",
    "95000",
    { budgetAmount: 95_000, seen: { budgetAmount: 90_000 } },
  ],
])(
  "%s: Save sends the one change, closes the section and says Saved",
  async (edit, label, value, sent) => {
    const page = await mountQueries({ search: "?open=query&id=q-1" });
    await page.click(edit, page.drawer(), isEditing);
    await type(label, value);
    await page.click(
      "Save",
      page.drawer(),
      () => !isEditing() || drawer().querySelector("[data-record-error]")
    );
    expect(drawer().querySelector("[data-record-error]")).toBeNull();
    expect(isEditing()).toBe(false);
    await until(() => savedNotices().length > 0);
    expect(savedNotices()).toEqual(["Saved"]);
    expect(server.calls).toEqual([
      { args: { answersClash: true, queryId: "q-1", ...sent }, name: "crm/queries:update" },
    ]);
  }
);

test("An error of the code itself is never read out", async () => {
  const page = await mountQueries({ search: "?open=query&id=q-1" });
  await page.click("Edit trip");
  await type("Destination", "Kochi");
  server.onCall = () => Promise.reject(new TypeError("Cannot read properties of undefined"));
  await page.click("Save", page.drawer(), () => drawer().querySelector("[data-record-error]"));
  expect(drawer().querySelector("[data-record-error]").textContent).toBe("Unable to save.");
});

test("A failed save keeps the typed text and says why; a bad value shows beside its field", async () => {
  const page = await mountQueries({ search: "?open=query&id=q-1" });
  await page.click("Edit trip");
  const pax = await type("No. of Pax", "0");
  await page.click("Save", page.drawer(), () => document.activeElement === pax);
  expect(server.calls).toHaveLength(0);
  expect(document.getElementById(pax.getAttribute("aria-describedby")).textContent).toBe(
    "Enter No. of Pax as 1 or more."
  );
  expect(document.activeElement).toBe(pax);
  await type("No. of Pax", "24");
  server.onCall = () => Promise.reject(new Error("Sample service unavailable"));
  await page.click("Save", page.drawer(), () => drawer().querySelector("[data-record-error]"));
  expect(server.calls).toHaveLength(1);
  expect(page.drawer().querySelector("[data-record-error]").textContent).toContain(
    "Sample service unavailable"
  );
  expect(pax.value).toBe("24");
});

test("A change a colleague beat keeps the typed text, says what is saved, and saves on purpose", async () => {
  const page = await mountQueries({ search: "?open=query&id=q-1" });
  await page.click("Edit trip");
  const pax = await type("No. of Pax", "24");
  const message = "“No. of Pax” is now 30.";
  server.onCall = () => Promise.resolve({ changedMeanwhile: { message, now: { paxCount: 30 } } });
  await page.click("Save", page.drawer(), () => drawer().querySelector("[data-record-error]"));
  expect(page.drawer().querySelector("[data-record-error]").textContent).toContain(message);
  expect(pax.value).toBe("24");
  server.onCall = noop;
  await page.click("Save", page.drawer(), () => server.calls.length > 1);
  expect(server.calls[1].args).toEqual({
    answersClash: true,
    paxCount: 24,
    queryId: "q-1",
    seen: { paxCount: 30 },
  });
});

test("A date that cannot be read stops the save, alone or beside another change", async () => {
  const page = await mountQueries({ search: "?open=query&id=q-1" });
  await page.click("Edit trip");
  const date = await type("Travel Date To", "45/02/2027");
  const stopped = async () => {
    // Leaving the field is what marks it, as a click on Save does.
    await act(async () => date.focus());
    await act(async () => date.blur());
    await page.click("Save", page.drawer(), () => document.activeElement === date);
    expect(server.calls).toHaveLength(0);
    expect(date.isConnected).toBe(true);
    expect(date.value).toBe("45/02/2027");
    expect(document.activeElement).toBe(date);
    expect(document.getElementById(date.getAttribute("aria-describedby")).textContent).toContain(
      "date"
    );
  };
  await stopped();
  await type("No. of Pax", "24");
  await stopped();
  await type("Travel Date To", "14/01/2027");
  await page.click("Save", page.drawer(), () => server.calls.length > 0);
  expect(server.calls).toHaveLength(1);
  expect(server.calls[0].args).toMatchObject({ paxCount: 24, travelEndDate: "2027-01-14" });
});

test("Cancel, Escape and Close ask before they let go of a date that cannot be read", async () => {
  const page = await mountQueries({ search: "?open=query&id=q-1" });
  await page.click("Edit trip");
  const date = await type("Travel Date To", "45/02");
  await act(async () => date.focus());
  await press("Escape", {}, questionIsIn);
  expect(confirmDialog().textContent).toContain("Discard changes?");
  await page.click("Keep editing", confirmDialog());
  expect(date.value).toBe("45/02");

  await page.click("Close query");
  expect(confirmDialog().textContent).toContain("Discard changes?");
  await page.click("Keep editing", confirmDialog());

  await page.click("Cancel", page.drawer());
  expect(confirmDialog().textContent).toContain("Discard changes?");
  await page.click("Discard changes", confirmDialog());
  await until(() => !date.isConnected);
  expect(date.isConnected).toBe(false);
  await page.click("Edit trip");
  await page.click("Cancel", page.drawer());
  expect(confirmDialog()).toBeNull();
  expect(server.calls).toHaveLength(0);
});

test("Save keeps its width and its place beside Cancel while the section saves", async () => {
  const page = await mountQueries({ search: "?open=query&id=q-1" });
  await page.click("Edit trip");
  await type("No. of Pax", "24");
  const held = Promise.withResolvers();
  server.onCall = () => held.promise;
  const save = page.named("Save", page.drawer());
  // Every word the button keeps room for, shown or not: the same words mean the same width.
  const words = () =>
    new Set([
      save.textContent,
      ...[...save.querySelectorAll("[data-label]")].map((n) => n.dataset.label),
    ]);
  expect(words()).toEqual(new Set(["Save", "Saving…"]));
  await page.click("Save", page.drawer(), () => save.textContent === "Saving…");
  expect(save.textContent).toBe("Saving…");
  expect(save.disabled).toBe(true);
  expect(words()).toEqual(new Set(["Save", "Saving…"]));
  await act(async () => held.reject(new Error("Sample service unavailable")));
  await until(() => save.textContent === "Save");
  expect(save.textContent).toBe("Save");
});

test("Leaving with unsaved text asks first, for Close, Next and Back", async () => {
  const page = await mountQueries();
  await openFirst(page);
  await page.click("Edit client");
  await type("Contact Person", "Ravi");

  await page.click("Close query");
  expect(confirmDialog().textContent).toContain("Discard changes?");
  await page.click("Keep editing", confirmDialog());
  expect(page.drawer().querySelector("input[value='Ravi']")).not.toBeNull();

  await back(questionIsIn);
  expect(confirmDialog()).not.toBeNull();
  expect(new URLSearchParams(window.location.search).get("id")).toBe("q-1");
  await page.click("Keep editing", confirmDialog());
  expect(page.drawer().querySelector("input[value='Ravi']")).not.toBeNull();

  await page.click("Next query");
  await page.click("Discard changes", confirmDialog());
  await until(() => title() === "Client q-2" && !isEditing());
  expect(page.drawer().querySelector("h2").textContent).toBe("Client q-2");
  expect(page.drawer().querySelector("input")).toBeNull();
  expect(server.calls).toHaveLength(0);
});

test("Focus stays in the drawer while a record loads, and on the arrow while stepping", async () => {
  const page = await mountQueries();
  const arrive = async () => {
    server.loadingDetail = false;
    await act(async () => page.redraw());
    await until(recordIsIn);
  };
  server.loadingDetail = true;
  await openFirst(page);
  expect(document.activeElement).toBe(page.drawer());
  await arrive();
  expect(document.activeElement).toBe(page.drawer());
  expect(document.getElementById(page.drawer().getAttribute("aria-labelledby")).textContent).toBe(
    "Client q-1"
  );
  server.loadingDetail = true;
  await page.click("Next query");
  await arrive();
  expect(document.activeElement).toBe(page.named("Next query"));
});

test("While a listed record loads it already has its code, name and stage, and no action", async () => {
  server.records = [query("q-1"), query("q-2", { leadStage: "Proposal Sent" })];
  const page = await mountQueries();
  server.loadingDetail = true;
  await openFirst(page);
  const shows = (name, code, stage) => {
    const shown = drawer();
    expect(document.getElementById(shown.getAttribute("aria-labelledby")).textContent).toBe(name);
    expect(shown.querySelector('[aria-current="page"]').textContent).toBe(code);
    expect(shown.querySelector("header").textContent).toContain(stage);
    expect(shown.querySelector('[data-testid="portal-record-skeleton"]')).not.toBeNull();
    expect(shown.textContent).not.toContain("Loading…");
    expect([...shown.querySelectorAll("button, a")].map(nameOf)).toEqual([
      "Previous query",
      "Next query",
      "Close query",
    ]);
  };
  shows("Client q-1", "Q-1", "Inquiry");
  await page.click("Next query");
  shows("Client q-2", "Q-2", "Proposal Sent");
});

test.each([
  ["Sales", { submittedToContractingAt: null }],
  ["Sales", {}],
  ["Sales", { salesStatus: "Order Lost" }],
  ["Contracting", {}],
  ["Contracting Head", { contractingOwnerId: "" }],
  ["Accounts Head", {}],
])("For %s the buttons to come keep their place: %p", async (role, fields) => {
  server.records = [query("q-1", fields)];
  server.loadingDetail = true;
  // A lost query is listed only under its own filter.
  const filter = fields.salesStatus ? `&f_salesStatus=${fields.salesStatus}` : "";
  const page = await mountQueries({ roles: [role], search: `?open=query&id=q-1${filter}` });
  const has = (id) => page.drawer().querySelector(`[data-testid="${id}"]`) !== null;
  expect(has("portal-record-reserved")).toBe(true);
  const reserved = has("portal-record-reserved-main");
  server.loadingDetail = false;
  await act(async () => page.redraw());
  await until(recordIsIn);
  expect(has("portal-record-reserved")).toBe(false);
  expect(has("portal-record-main-action")).toBe(reserved);
});

test("A record that is not in the list keeps the loading view", async () => {
  server.loadingDetail = true;
  const page = await mountQueries({ search: "?open=query&id=q-9" });
  expect(page.drawer().querySelector('[aria-current="page"]').textContent).toBe("Loading…");
  expect(page.drawer().querySelector("h2").textContent).toBe("Loading query");
});

test("Tab starts at the drawer's header and goes round; a menu it opened keeps its own keys", async () => {
  const page = await mountQueries({ search: "?open=query&id=q-2" });
  page.drawer().focus();
  await press("Tab");
  expect(nameOf(document.activeElement)).toBe("Previous query");
  await press("Tab", { shiftKey: true });
  const last = document.activeElement;
  expect(page.drawer().contains(last)).toBe(true);
  expect(nameOf(last)).not.toBe("Previous query");
  await press("Tab");
  expect(nameOf(document.activeElement)).toBe("Previous query");

  await page.openMenu("More actions for Q-2");
  const item = document.querySelector("[role='menuitem']");
  item.focus();
  await press("Tab");
  expect(nameOf(document.activeElement)).not.toBe("Previous query");
});

test("Tab in the list passes over the controls under the drawer, then goes into the drawer", async () => {
  const page = await mountQueries({ search: "?open=query&id=q-2" });
  const controls = document.createElement("div");
  controls.innerHTML =
    '<button data-x="20">One</button><button data-x="900">Under</button><button data-x="40">Two</button><button data-x="950">Last</button>';
  document.querySelector("main").append(controls);
  const [one, under, two, last] = controls.children;
  for (const control of controls.children) {
    control.getBoundingClientRect = () => ({ left: Number(control.dataset.x) });
  }
  page.drawer().getBoundingClientRect = () => ({ left: 800 });
  // The browser moves focus after the key; here the test does.
  const tab = async (from, to, init) => {
    from.focus();
    await press("Tab", init);
    to.focus();
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Tab" }));
  };
  await tab(one, under);
  expect(document.activeElement).toBe(two);
  await tab(two, under, { shiftKey: true });
  expect(document.activeElement).toBe(one);
  await tab(two, last);
  expect(document.activeElement).toBe(page.drawer());
  // Without Tab, focus stays where it was put.
  under.focus();
  expect(document.activeElement).toBe(under);
});

test("A record that is gone says so instead of failing", async () => {
  const page = await mountQueries({ search: "?open=query&id=q-9" });
  expect(page.drawer().textContent).toContain("This query is not available");
});
