// biome-ignore-all lint/performance/noJsxPropsBind: mounted test mocks and callbacks are intentionally local.
import { afterAll, afterEach, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { until } from "@/components/portal/portalTestWaits";
import { PORTAL_PERMISSIONS } from "@/lib/portal/constants";

let layouts = [];
let sent = [];
const toasts = [];

mock.module("@convex/_generated/api", () => ({
  api: { crm: { tableLayouts: { listForTable: "list", remove: "remove", save: "save" } } },
}));
mock.module("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useMutation: (name) => (args) => {
    sent.push([name, args]);
    return Promise.resolve();
  },
  useQueries: (asked) => ("answer" in asked ? { answer: layouts } : {}),
}));
const toast = {
  error: (text) => toasts.push(["error", text]),
  success: (text) => toasts.push(["success", text]),
};
mock.module("@/components/portal/PortalToast", () => ({ usePortalToast: () => toast }));

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/portal/queries",
});

let PortalAccessProvider;
let PortalConfirmProvider;
let SelectableDataTable;
let useLayoutCommands;
let useOpenTable;
let container;
let root;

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
  globalThis.window.matchMedia = () => ({
    addEventListener: () => undefined,
    matches: false,
    removeEventListener: () => undefined,
  });
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  [
    { PortalAccessProvider },
    { PortalConfirmProvider },
    { SelectableDataTable },
    { useLayoutCommands },
    { useOpenTable },
  ] = await Promise.all([
    import("@/components/portal/PortalAccessContext"),
    import("@/components/portal/PortalConfirmDialog"),
    import("@/components/portal/SelectableDataTable"),
    import("@/components/portal/useLayoutCommands"),
    import("@/lib/portal/tableLayout"),
  ]);
});

beforeEach(() => {
  layouts = [];
  sent = [];
  toasts.length = 0;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  window.localStorage.clear();
});

afterAll(() => {
  mock.restore();
  dom.window.close();
});

const ROWS = [
  { city: "Rome", client: "Alpha", id: "q-1", owner: "Nina" },
  { city: "Oslo", client: "Bravo", id: "q-2", owner: "Omar" },
];
const COLUMNS = [
  { id: "query", kind: "identity", label: "Query", render: (row) => row.id },
  ...["client", "owner", "city"].map((id) => ({
    hideable: true,
    id,
    label: id,
    render: (row) => row[id],
    sortValue: (row) => row[id],
  })),
];
const LAYOUT = {
  canDelete: true,
  columns: ["query", "city", "client", "owner"],
  hidden: ["owner"],
  id: "l-1",
  name: "By city",
  sharedRole: null,
  sort: { columnId: "city", direction: "asc" },
};

// Each test has its own table, because the order is held for the whole visit.
const draw = (columnsId, permissions = [], beside = null) =>
  act(async () =>
    root.render(
      <PortalAccessProvider access={{ allowed: true, permissions, roles: ["Sales"] }}>
        <PortalConfirmProvider>
          <SelectableDataTable columns={COLUMNS} columnsId={columnsId} empty="None" rows={ROWS} />
          {beside}
        </PortalConfirmProvider>
      </PortalAccessProvider>
    )
  );
const headers = () => [...container.querySelectorAll("th")].map((cell) => cell.textContent.trim());
const firstRow = () => container.querySelector("tbody tr").textContent;
const button = (name) =>
  [...document.querySelectorAll("button")].find(
    (node) => (node.getAttribute("aria-label") ?? node.textContent.trim()) === name
  );
const press = (name) =>
  act(async () => {
    button(name).click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

test("A column moves one place and the order is still there on the next visit", async () => {
  await draw("move");
  await press("Columns");
  expect(button("Move client earlier").disabled).toBe(true);
  await press("Move city earlier");
  expect(headers()).toEqual(["Query", "client", "city", "owner"]);
  expect(JSON.parse(window.localStorage.getItem("portal-column-order:move"))).toEqual([
    "client",
    "city",
    "owner",
  ]);
});

test("Choosing a layout sets columns, order and sorting, and the usual columns come back", async () => {
  layouts = [LAYOUT];
  await draw("choose");
  await press("Columns");
  await press("By city");
  expect(headers()).toEqual(["Query", "city", "client"]);
  expect(firstRow()).toContain("Oslo");
  expect(toasts).toEqual([["success", "By city is on"]]);

  await press("Columns");
  await press("Back to the usual columns");
  expect(headers()).toEqual(["Query", "client", "owner", "city"]);
  expect(firstRow()).toContain("Rome");
});

test("A layout of columns that are gone changes nothing, says so, and can be deleted", async () => {
  layouts = [{ ...LAYOUT, columns: ["old", "older"], hidden: [], sort: null }];
  await draw("broken");
  await press("Columns");
  await press("By city");
  expect(headers()).toEqual(["Query", "client", "owner", "city"]);
  expect(toasts[0][0]).toBe("error");
  await press("Delete the layout By city");
  // One press only asks. The CRM's own question wants the button held.
  await until(() => document.querySelector('[data-testid="portal-confirm-hold"]'));
  expect(document.body.textContent).toContain("Delete the layout By city?");
  expect(sent).toEqual([]);
  await act(async () => {
    document
      .querySelector('[data-testid="portal-confirm-hold"]')
      .dispatchEvent(new dom.window.Event("pointerdown", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 2200));
  });
  expect(sent).toEqual([["remove", { id: "l-1" }]]);
  await until(() => document.activeElement === button("Columns"));
  expect(document.activeElement).toBe(button("Columns"));
});

test("After a layout is saved the focus is back on Columns, where it is now", async () => {
  await draw("saved");
  await press("Columns");
  await press("Save this layout");
  await until(() => document.querySelector('[role="dialog"] input'));
  const field = document.querySelector('[role="dialog"] input');
  await until(() => document.activeElement === field);
  expect(document.activeElement).toBe(field);
  act(() => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set.call(
      field,
      "By city"
    );
    field.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
  await press("Save layout");
  await until(() => document.activeElement === button("Columns"));
  expect(document.activeElement).toBe(button("Columns"));
  expect(sent[0][0]).toBe("save");
});

test("A layout someone else keeps for the role has no delete button", async () => {
  layouts = [{ ...LAYOUT, canDelete: false, sharedRole: "Sales" }];
  await draw("shared");
  await press("Columns");
  expect(document.body.textContent).toContain("For Sales");
  expect(button("Delete the layout By city for Sales")).toBeUndefined();
});

test("Only someone who manages staff is offered a role to save for", async () => {
  await draw("offer");
  await press("Columns");
  await press("Save this layout");
  await until(() => document.querySelector('[role="dialog"] input'));
  expect(document.body.textContent).toContain("Keeps the columns");
  expect(document.body.textContent).not.toContain("Only me");

  await draw("offer", [PORTAL_PERMISSIONS.MANAGE_STAFF]);
  expect(document.body.textContent).toContain("Only me");
});

test("A layout name being typed stays when the list loads again or its reads stop", async () => {
  const [{ PortalFilterActionsProvider }, { PortalToolbarSlot }] = await Promise.all([
    import("@/components/portal/PortalFilterActions"),
    import("@/components/portal/PortalToolbarSlot"),
  ]);
  const page = (rows) =>
    act(async () =>
      root.render(
        <PortalAccessProvider access={{ allowed: true, permissions: [], roles: ["Sales"] }}>
          <PortalConfirmProvider>
            <PortalFilterActionsProvider value={{}}>
              <PortalToolbarSlot />
              <SelectableDataTable columns={COLUMNS} columnsId="typed" empty="None" rows={rows} />
            </PortalFilterActionsProvider>
          </PortalConfirmProvider>
        </PortalAccessProvider>
      )
    );
  await page(ROWS);
  await press("Columns");
  await press("Save this layout");
  await until(() => document.querySelector('[role="dialog"] input'));
  const field = document.querySelector('[role="dialog"] input');
  await page(undefined);
  expect(field.isConnected).toBe(true);
  await page([]);
  expect(field.isConnected).toBe(true);
  await page(ROWS);
  expect(field.isConnected).toBe(true);
});

test("The search window applies a layout to the table on the page", async () => {
  layouts = [LAYOUT];
  let commands = [];
  function Layouts({ table }) {
    commands = useLayoutCommands(table);
    return null;
  }
  function Search() {
    const table = useOpenTable();
    return table ? <Layouts table={table} /> : null;
  }
  await draw("search", [], <Search />);
  expect(commands.map(({ name }) => name)).toEqual(["By city"]);
  await act(async () => commands[0].run());
  expect(headers()).toEqual(["Query", "city", "client"]);
  expect(toasts).toEqual([["success", "By city is on"]]);
});
