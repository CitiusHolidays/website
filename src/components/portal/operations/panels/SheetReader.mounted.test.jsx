import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import ExcelJS from "exceljs";
import { JSDOM } from "jsdom";
import { act } from "react";
import { until } from "../../portalTestWaits";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citius.test/portal/operations/trip/jobCards_1",
});
const nothing = () => undefined;
const NONE = [];
const TRIP = { clientName: "Himadri Seeds", jobCardId: "jobCards_1", jobCode: "JC/1" };
const SHEET = [
  ["Name as per Passport", "Contact No", "Dealer Name"],
  ["Meera Example", "9000000001", "Example Traders"],
  ["Mohan Example", "9000000002", "Example Traders"],
];
const parts = {};
let root;

/** The server makes a guest of every row. */
const previewPassengerImport = ({ rows }) =>
  Promise.resolve({ rows: rows.map(({ fullName, id }) => ({ action: "create", fullName, id })) });
const commitPassengerImport = ({ rows }) =>
  Promise.resolve({
    batches: NONE,
    created: rows.length,
    failed: 0,
    rowResults: NONE,
    total: rows.length,
    updated: 0,
  });

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  for (const name of [
    "document",
    "Element",
    "Event",
    "HTMLElement",
    "HTMLInputElement",
    "KeyboardEvent",
    "MouseEvent",
    "MutationObserver",
    "Node",
    "PointerEvent",
  ]) {
    globalThis[name] = dom.window[name];
  }
  globalThis.getComputedStyle = dom.window.getComputedStyle;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  dom.window.requestAnimationFrame = globalThis.requestAnimationFrame;
  dom.window.cancelAnimationFrame = globalThis.cancelAnimationFrame;
  dom.window.HTMLElement.prototype.scrollIntoView = nothing;
  mock.module("convex/react", () => ({
    useAction: () => nothing,
    useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
    useMutation: () => nothing,
    usePaginatedQuery: () => ({ loadMore: nothing, results: NONE, status: "Exhausted" }),
    useQuery: () => undefined,
  }));
  mock.module("../../workspace/usePassengerSheets", () => ({
    usePassengerSheets: () => ({ commitPassengerImport, previewPassengerImport }),
  }));
  Object.assign(
    parts,
    ...(await Promise.all([
      import("react-dom/client"),
      import("../../PortalConfirmDialog"),
      import("../../PortalToast"),
      import("../../PortalUnsavedChanges"),
      import("../operationsContext"),
      import("./SheetReader"),
    ]))
  );
});
afterEach(async () => {
  await act(() => root.unmount());
  document.body.replaceChildren();
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});

const button = (name) =>
  [...document.querySelectorAll("button")].find(
    (one) => (one.getAttribute("aria-label") ?? one.textContent.trim()) === name
  );
async function press(name) {
  await until(() => button(name) && !button(name).disabled);
  await act(() => button(name).click());
}

/** Shows the reader in a panel, drops a sheet on it and waits until it can be saved. */
async function readSheet() {
  const told = new Map();
  const report = (source, unsaved) => told.set(source, unsaved);
  root = parts.createRoot(document.body.appendChild(document.createElement("main")));
  await act(() =>
    root.render(
      <parts.PortalToastProvider>
        <parts.PortalConfirmProvider>
          <parts.OperationsContext value={{ finish: nothing, reader: {}, trips: NONE }}>
            <parts.UnsavedChangesProvider report={report}>
              <parts.SheetReader trip={TRIP} />
            </parts.UnsavedChangesProvider>
          </parts.OperationsContext>
        </parts.PortalConfirmProvider>
      </parts.PortalToastProvider>
    )
  );
  const book = new ExcelJS.Workbook();
  book.addWorksheet("Guests").addRows(SHEET);
  const file = new File([await book.xlsx.writeBuffer()], "guests.xlsx");
  const input = document.querySelector('input[type="file"]');
  Object.defineProperty(input, "files", { value: [file] });
  await act(() => input.dispatchEvent(new Event("change", { bubbles: true })));
  await until(() => document.body.textContent.includes("This looks like a traveller list"));
  return { isUnsaved: () => [...told.values()].includes(true) };
}

test("Back from the report offers another sheet, with the focus on the button that chooses it", async () => {
  await readSheet();
  await press("Save");
  await press("Back to import");
  await until(() => button("Choose a sheet"));
  expect(document.body.textContent).not.toContain("This looks like");
  await until(() => document.activeElement === button("Choose a sheet"));
  expect(document.activeElement).toBe(button("Choose a sheet"));
});

test("A sheet is unsaved from the moment it is read until it is saved", async () => {
  const { isUnsaved } = await readSheet();
  await until(isUnsaved);
  expect(isUnsaved()).toBe(true);
  await press("Save");
  await until(() => button("Back to import"));
  expect(isUnsaved()).toBe(false);
  await press("Back to import");
  await until(() => button("Choose a sheet"));
  expect(isUnsaved()).toBe(false);
});
