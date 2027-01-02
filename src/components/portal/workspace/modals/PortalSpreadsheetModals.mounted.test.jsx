import { afterAll, afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act, useState } from "react";
import { aMoment, dialogIsGone, dialogIsIn, questionIsIn, until } from "../../portalTestWaits";

let savedFlightPage = { loadMore: () => undefined, results: [], status: "Exhausted" };
/** What the server lists of the booked flights a flight sheet changes. */
let bookedChanges = null;
/** What the server counts for the Job Card of an export. */
const passportCounts = {
  complete: true,
  correctionRequired: 0,
  expiredOrTooClose: 0,
  noPassport: 0,
  notChecked: 0,
  total: 325,
  verified: 325,
};
mock.module("convex/react", () => ({
  useAction: () => async () => passportCounts,
  useMutation: () => async () => undefined,
  usePaginatedQuery: (_query, args) =>
    args === "skip"
      ? { ...savedFlightPage, results: [], status: "LoadingFirstPage" }
      : savedFlightPage,
  useQuery: (_query, args) => (args === "skip" ? undefined : bookedChanges),
}));

let createRoot;
let FlightExportModal;
let FlightImportModal;
let PassengerExportModal;
let PassengerImportModal;
let ImportModalShell;
let PASSENGER_IMPORT_MODAL_CONFIGS;
let PortalConfirmProvider;
let PortalToastProvider;
let PortalWorkspaceSpreadsheetModals;

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citiusholidays.com/portal",
});

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Element = dom.window.Element;
  globalThis.Node = dom.window.Node;
  globalThis.Event = dom.window.Event;
  globalThis.KeyboardEvent = dom.window.KeyboardEvent;
  globalThis.MouseEvent = dom.window.MouseEvent;
  globalThis.PointerEvent = dom.window.PointerEvent ?? dom.window.MouseEvent;
  globalThis.MutationObserver = dom.window.MutationObserver;
  globalThis.getComputedStyle = dom.window.getComputedStyle;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = (frame) => clearTimeout(frame);
  dom.window.requestAnimationFrame = globalThis.requestAnimationFrame;
  dom.window.cancelAnimationFrame = globalThis.cancelAnimationFrame;
  const matchMedia = (query) => ({
    addEventListener: () => undefined,
    addListener: () => undefined,
    dispatchEvent: () => false,
    matches: false,
    media: String(query),
    onchange: null,
    removeEventListener: () => undefined,
    removeListener: () => undefined,
  });
  globalThis.matchMedia = matchMedia;
  dom.window.matchMedia = matchMedia;
  ({ createRoot } = await import("react-dom/client"));
  ({ PortalToastProvider } = await import("@/components/portal/PortalToast"));
  ({ PortalConfirmProvider } = await import("@/components/portal/PortalConfirmDialog"));
  ({ FlightExportModal } = await import("./FlightExportModal"));
  ({ FlightImportModal } = await import("./FlightImportModal"));
  ({ PassengerExportModal } = await import("./PassengerExportModal"));
  ({ PassengerImportModal } = await import("./PassengerImportModal"));
  ({ ImportModalShell } = await import("./spreadsheetModalShell"));
  ({ PASSENGER_IMPORT_MODAL_CONFIGS } = await import("./spreadsheetModalConfigs"));
  ({ PortalWorkspaceSpreadsheetModals } = await import("./PortalWorkspaceSpreadsheetModals"));
});

afterEach(() => document.body.replaceChildren());
afterAll(() => dom.window.close());

const doNothing = () => undefined;
const returnExportOperation = async () => ({ operationId: "passengerExportOperations_1" });
const returnExportDownload = async () => ({
  fileName: "JC-0001-passengers.xlsx",
  url: "https://example.com/export.xlsx",
});
const returnEmptyPreview = async () => ({ rows: [] });
const returnImportResult = async () => ({ created: 0, updated: 0 });
const returnFlightImportResult = async () => ({ createdSegments: 0, updatedSegments: 0 });

function SpreadsheetHarness({ onClose }) {
  const [open, setOpen] = useState(false);
  const openModal = () => setOpen(true);
  const closeModal = () => {
    onClose();
    setOpen(false);
  };
  return (
    <PortalToastProvider>
      <PortalConfirmProvider>
        <button data-testid="spreadsheet-opener" onClick={openModal} type="button">
          Import passengers
        </button>
        <PassengerImportModal
          close={closeModal}
          commitPassengerImport={returnImportResult}
          jobCards={[]}
          open={open}
          previewPassengerImport={returnEmptyPreview}
        />
      </PortalConfirmProvider>
    </PortalToastProvider>
  );
}

const figures = () =>
  Object.fromEntries(
    [...document.querySelector("dl").children].map((figure) => [
      figure.querySelector("dt").textContent,
      figure.querySelector("dd").textContent,
    ])
  );
const buttonNamed = (scope, name) =>
  [...scope.querySelectorAll("button")].find(
    (button) => (button.getAttribute("aria-label") || button.textContent.trim()) === name
  );
async function chooseFile(name, content = new Blob(["workbook"])) {
  const input = document.querySelector('input[type="file"]');
  Object.defineProperty(input, "files", {
    configurable: true,
    value: [new File([content], name)],
  });
  await act(async () => input.dispatchEvent(new dom.window.Event("change", { bubbles: true })));
  await until(() => document.querySelector('[role="dialog"]').textContent.includes(name));
}
async function chooseJobCard(code) {
  const select = document.querySelector('[role="combobox"]');
  await act(async () => {
    select.focus();
    select.dispatchEvent(
      new dom.window.KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" })
    );
    await Promise.resolve();
  });
  const option = [...document.body.querySelectorAll('[role="option"]')].find((candidate) =>
    candidate.textContent.includes(code)
  );
  await act(async () => option.click());
  await until(() => select.textContent.includes(code));
}
const FLIGHT_ROWS = [
  ["12-Jan-27", "Test Air", "TA 101", "10:00", "DEL", "12:00", "BOM", "2h", ""],
  ["14-Jan-27", "Test Air", "TA 102", "18:00", "BOM", "20:00", "DEL", "2h", ""],
  ["15-Jan-27", "Test Air", "", "18:00", "BOM", "20:00", "DEL", "2h", ""],
];
/** The first flight once more, typed in another way. */
const SAME_FLIGHT = ["12 Jan 2027", "TEST AIR", "TA101", "10:00", "Del", "12:00", "Bom", "", ""];
async function flightWorkbook(more = []) {
  const [{ default: ExcelJS }, { FLIGHT_EXPORT_HEADER }] = await Promise.all([
    import("exceljs"),
    import("@/lib/portal/spreadsheetImports"),
  ]);
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet("Group A").addRows([FLIGHT_EXPORT_HEADER, ...FLIGHT_ROWS, ...more]);
  return new File([await workbook.xlsx.writeBuffer()], "flights.xlsx");
}

const pressEscape = () =>
  act(() => {
    document.activeElement.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Escape" })
    );
  });

describe("Mounted spreadsheet modal loading boundary", () => {
  test("Maps all passenger-family imports to durable operation kinds", () => {
    expect(
      PASSENGER_IMPORT_MODAL_CONFIGS.map(({ importKind, modal }) => [modal, importKind])
    ).toEqual([
      ["passengerImport", "passenger"],
      ["travellerImport", "traveller"],
      ["roomingImport", "rooming"],
      ["passportImport", "passport"],
      ["visaImport", "visa"],
    ]);
  });
  test("Keeps spreadsheet imports as native file inputs with exact workbook acceptance", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    await act(async () =>
      root.render(
        <PortalToastProvider>
          <PortalConfirmProvider>
            <PassengerImportModal
              close={doNothing}
              commitPassengerImport={returnImportResult}
              jobCards={[]}
              open
              previewPassengerImport={returnEmptyPreview}
            />
          </PortalConfirmProvider>
        </PortalToastProvider>
      )
    );
    await until(() => document.querySelector('input[type="file"]'));

    const input = document.querySelector('input[type="file"]');
    expect(input?.getAttribute("accept")).toBe(".xlsx");
    expect(document.body.textContent).toContain("Passenger spreadsheet");
    expect(document.body.textContent).toContain("Upload Passengers");
    expect(document.body.textContent).toContain("Job Card * required");

    await act(async () => root.unmount());
    container.remove();
  });

  test("Opens in the wide side panel and closes on a click outside and on Escape", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    let closeCount = 0;
    const recordClose = () => {
      closeCount += 1;
    };
    await act(async () => root.render(<SpreadsheetHarness onClose={recordClose} />));
    const opener = container.querySelector('[data-testid="spreadsheet-opener"]');
    opener.focus();
    await act(async () => opener.click());
    await until(dialogIsIn);

    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.className).toContain("portal-drawer-wide");
    expect(dialog?.parentElement.className).toContain("z-[80]");
    expect(dialog?.hasAttribute("data-starting-style")).toBe(false);
    expect(dialog?.contains(document.activeElement)).toBe(true);

    const backdrop = document.querySelector(".portal-record-scrim");
    act(() => {
      backdrop.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      backdrop.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await until(() => dialogIsGone(opener));
    expect(closeCount).toBe(1);
    expect(document.activeElement).toBe(opener);

    await act(async () => opener.click());
    await until(dialogIsIn);
    pressEscape();
    await until(() => dialogIsGone(opener));
    expect(closeCount).toBe(2);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(opener);

    await act(async () => root.unmount());
    container.remove();
  });

  test("Keeps inactive spreadsheet modal host free of dialogs on the dashboard path", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);

    await act(async () =>
      root.render(
        <PortalToastProvider>
          <PortalConfirmProvider>
            <PortalWorkspaceSpreadsheetModals
              workspace={{
                closeModal: doNothing,
                commitFlightImport: returnFlightImportResult,
                commitPassengerImport: returnImportResult,
                flightItinerary: undefined,
                form: {},
                getPassengerExportDownload: returnExportDownload,
                jobCards: undefined,
                modal: null,
                passengerExportOperations: undefined,
                passengerImportOperations: undefined,
                previewPassengerImport: returnEmptyPreview,
                startPassengerExport: returnExportOperation,
              }}
            />
          </PortalConfirmProvider>
        </PortalToastProvider>
      )
    );

    expect(container.querySelector('[role="dialog"]')).toBeNull();

    await act(async () => root.unmount());
  });

  test("Keeps every closed spreadsheet dialog safe before job cards load", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);

    await act(async () =>
      root.render(
        <PortalToastProvider>
          <PortalConfirmProvider>
            <PassengerImportModal
              close={doNothing}
              commitPassengerImport={returnImportResult}
              jobCards={undefined}
              open={false}
              previewPassengerImport={returnEmptyPreview}
            />
            <FlightImportModal
              close={doNothing}
              commitFlightImport={returnFlightImportResult}
              jobCards={undefined}
              open={false}
            />
            <PassengerExportModal
              close={doNothing}
              getPassengerExportDownload={returnExportDownload}
              jobCards={undefined}
              open={false}
              startPassengerExport={returnExportOperation}
            />
            <FlightExportModal
              close={doNothing}
              itinerary={undefined}
              jobCards={undefined}
              open={false}
            />
          </PortalConfirmProvider>
        </PortalToastProvider>
      )
    );

    expect(container.querySelector('[role="dialog"]')).toBeNull();

    await act(async () => root.unmount());
  });

  test("Shows durable export completion and downloads the stored workbook", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const anchorClick = spyOn(dom.window.HTMLAnchorElement.prototype, "click").mockImplementation(
      () => undefined
    );
    const fetchDownload = spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(new Uint8Array([1, 2, 3]), { status: 200 })
    );
    const createObjectUrl = spyOn(URL, "createObjectURL").mockReturnValue(
      "blob:https://citiusholidays.com/export"
    );
    const revokeObjectUrl = spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    try {
      await act(async () =>
        root.render(
          <PortalToastProvider>
            <PortalConfirmProvider>
              <PassengerExportModal
                close={doNothing}
                getPassengerExportDownload={returnExportDownload}
                jobCards={[{ id: "jobCards_1", jobCode: "JC-0001" }]}
                open
                operations={[
                  {
                    exportKind: "passenger",
                    id: "passengerExportOperations_1",
                    jobCardId: "jobCards_1",
                    rowsProcessed: 325,
                    stalled: false,
                    status: "completed",
                    verifiedPassportsOnly: true,
                  },
                ]}
                startPassengerExport={returnExportOperation}
              />
            </PortalConfirmProvider>
          </PortalToastProvider>
        )
      );
      await until(dialogIsIn);
      const select = document.querySelector('[role="combobox"]');
      await act(async () => {
        select.focus();
        select.dispatchEvent(
          new dom.window.KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" })
        );
        await Promise.resolve();
      });
      const option = Array.from(document.body.querySelectorAll('[role="option"]')).find(
        (candidate) => candidate.textContent.includes("JC-0001")
      );
      await act(async () => option.click());
      expect(document.body.textContent).toContain("325 rows are ready to download");
      const download = Array.from(document.querySelectorAll("button")).find((button) =>
        button.textContent.includes("Download Spreadsheet")
      );
      await act(async () => download.click());
      expect(fetchDownload).toHaveBeenCalledWith("https://example.com/export.xlsx", {
        credentials: "same-origin",
      });
      expect(createObjectUrl).toHaveBeenCalledTimes(1);
      expect(anchorClick).toHaveBeenCalledTimes(1);
      await until(() => revokeObjectUrl.mock.calls.length > 0);
      expect(revokeObjectUrl).toHaveBeenCalledWith("blob:https://citiusholidays.com/export");
    } finally {
      revokeObjectUrl.mockRestore();
      createObjectUrl.mockRestore();
      fetchDownload.mockRestore();
      anchorClick.mockRestore();
      await act(async () => root.unmount());
      container.remove();
    }
  });

  test("Shows durable import progress and per-row preview actions", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const parsedRows = [
      { fullName: "Asha Rao", id: "row-1", sourceRowNumber: 2, sourceSheet: "Guests" },
      { fullName: "Ravi Kumar", id: "row-2", sourceRowNumber: 3, sourceSheet: "Guests" },
      { fullName: "Mira Shah", id: "row-3", sourceRowNumber: 4, sourceSheet: "Guests" },
    ];
    try {
      await act(async () =>
        root.render(
          <PortalToastProvider>
            <PortalConfirmProvider>
              <PassengerImportModal
                close={doNothing}
                commitPassengerImport={returnImportResult}
                jobCards={[{ id: "jobCards_1", jobCode: "JC-0001" }]}
                open
                operations={[
                  {
                    batchTotal: 3,
                    completedBatches: 1,
                    failed: 1,
                    importKinds: ["passenger"],
                    jobCardId: "jobCards_1",
                    processed: 10,
                    stalled: true,
                    status: "running",
                    total: 30,
                  },
                ]}
                parseWorkbookFile={async () => ({
                  errors: [
                    {
                      id: "row-5",
                      message: "Row is missing SURNAME/GIVEN NAME or passenger name.",
                      sourceRowNumber: 5,
                      sourceSheet: "Guests",
                    },
                  ],
                  rows: parsedRows,
                  skipped: Array.from({ length: 10 }, (_, index) => ({
                    id: `row-${index + 6}`,
                    reason: "Duplicate passenger row already included in this upload.",
                    sourceRowNumber: index + 6,
                    sourceSheet: "Guests",
                  })),
                })}
                previewPassengerImport={async () => ({
                  rows: [
                    { action: "create", id: "row-1" },
                    { action: "update", id: "row-2" },
                  ],
                })}
              />
            </PortalConfirmProvider>
          </PortalToastProvider>
        )
      );
      await until(dialogIsIn);
      expect(document.body.textContent).toContain("JC-0001: running");
      expect(document.body.textContent).toContain(
        "1 of 3 batches complete · 10 rows processed · 1 row failed"
      );
      expect(document.body.textContent).toContain(
        "The upload stopped. Choose the same file again to go on. Nobody is added twice."
      );

      const input = document.querySelector('input[type="file"]');
      Object.defineProperty(input, "files", {
        configurable: true,
        value: [new dom.window.File(["workbook"], "guests.xlsx")],
      });
      await act(async () => input.dispatchEvent(new dom.window.Event("change", { bubbles: true })));
      const actionCells = () =>
        Array.from(document.querySelectorAll("tbody tr")).map(
          (row) => row.querySelector("td")?.textContent
        );
      expect(actionCells()).toEqual(["Add or update", "Add or update", "Add or update"]);

      const select = document.querySelector('[role="combobox"]');
      await act(async () => {
        select.focus();
        select.dispatchEvent(
          new dom.window.KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" })
        );
        await Promise.resolve();
      });
      const option = Array.from(document.body.querySelectorAll('[role="option"]')).find(
        (candidate) => candidate.textContent.includes("JC-0001")
      );
      await act(async () => option.click());
      await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
      expect(actionCells()).toEqual(["Add", "Update", "Add or update"]);
      expect(figures()).toEqual({
        "Need correction": "1",
        Ready: "3",
        Skipped: "10",
        "Will be added": "1",
        "Will be updated": "1",
      });
      expect(document.body.textContent).toContain("1 to add, 1 to update, 11 not uploaded");
      expect(document.body.textContent).toContain(
        "Guests row 5: Row is missing SURNAME/GIVEN NAME or passenger name."
      );
      expect(document.body.textContent).toContain("Guests row 15: Duplicate passenger row");
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  test("Says which rows a sheet cannot place, and which saved passport details it keeps", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(async () =>
        root.render(
          <PortalToastProvider>
            <PortalConfirmProvider>
              <PassengerImportModal
                close={doNothing}
                commitPassengerImport={returnImportResult}
                jobCards={[{ id: "jobCards_1", jobCode: "JC-0001" }]}
                open
                parseWorkbookFile={async () => ({
                  errors: [],
                  rows: [
                    {
                      fullName: "Anna Eriksson",
                      id: "row-1",
                      sourceRowNumber: 2,
                      sourceSheet: "G",
                    },
                    { fullName: "Asha Rao", id: "row-2", sourceRowNumber: 3, sourceSheet: "G" },
                  ],
                  skipped: [],
                })}
                previewPassengerImport={async () => ({
                  rows: [
                    { action: "refuse", id: "row-1", message: "Two guests have this name." },
                    { action: "update", id: "row-2", message: "The saved details stay." },
                  ],
                })}
              />
            </PortalConfirmProvider>
          </PortalToastProvider>
        )
      );
      await until(dialogIsIn);
      await chooseFile("guests.xlsx");
      const select = document.querySelector('[role="combobox"]');
      await act(async () => {
        select.focus();
        select.dispatchEvent(
          new dom.window.KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" })
        );
        await Promise.resolve();
      });
      const option = Array.from(document.body.querySelectorAll('[role="option"]')).find(
        (candidate) => candidate.textContent.includes("JC-0001")
      );
      await act(async () => option.click());
      await until(() => document.body.textContent.includes("1 not uploaded"));
      const listed = (title) =>
        Array.from(document.querySelectorAll("section")).find((section) =>
          section.querySelector("h3")?.textContent.startsWith(title)
        )?.textContent;
      expect(listed("Rows that could change the wrong guest")).toBe(
        "Rows that could change the wrong guest 1 row, not uploadedG row 2: Two guests have this name."
      );
      expect(listed("Saved passport details")).toBe(
        "Saved passport details 1 rowG row 3: The saved details stay."
      );
      expect(figures()).toEqual({
        "Need correction": "1",
        Ready: "1",
        Skipped: "0",
        "Will be added": "0",
        "Will be updated": "1",
      });
      expect(document.querySelector("tbody td")?.textContent).toBe("Not uploaded");
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  test("Warns about passport dates that cannot be right before saving, and still saves", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const rowOf = (fullName, sourceRowNumber, expiryDate, issueDate) => ({
      fullName,
      id: `row-${sourceRowNumber}`,
      passport: { expiryDate, issueDate, number: "Z0000001" },
      sourceRowNumber,
      sourceSheet: "G",
    });
    const rows = [
      rowOf("Anna Eriksson", 2, "1936-04-18", ""),
      rowOf("Asha Rao", 3, "2027-05-01", "2027-06-01"),
      rowOf("Dev Nair", 4, "2025-05-01", "2015-05-02"),
    ];
    try {
      await act(async () =>
        root.render(
          <PortalToastProvider>
            <PortalConfirmProvider>
              <PassengerImportModal
                close={doNothing}
                commitPassengerImport={returnImportResult}
                jobCards={[{ id: "jobCards_1", jobCode: "JC-0001" }]}
                open
                parseWorkbookFile={async () => ({ errors: [], rows, skipped: [] })}
                previewPassengerImport={async () => ({
                  rows: rows.map(({ id }) => ({ action: "create", id })),
                })}
              />
            </PortalConfirmProvider>
          </PortalToastProvider>
        )
      );
      await until(dialogIsIn);
      await chooseFile("guests.xlsx");
      await chooseJobCard("JC-0001");
      await until(() => document.body.textContent.includes("3 to add"));
      const warning = Array.from(document.querySelectorAll("section")).find((section) =>
        section.querySelector("h3")?.textContent.startsWith("These passport dates look wrong.")
      );
      expect(Array.from(warning.querySelectorAll("li"), (line) => line.textContent)).toEqual([
        "G row 2: The passport of Anna Eriksson ends on 18 April 1936, which is more than twenty years ago.",
        "G row 3: The passport of Asha Rao ends on 1 May 2027, which is before it was issued.",
      ]);
      const save = document.querySelector('[role="dialog"] button.portal-primary-btn');
      expect(save.disabled).toBe(false);
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  test("Keeps saved values unless the person uploading takes the sheet's, and asks which group is which", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const sent = [];
    const place = { sourceSheet: "G", travelBatchReference: "North" };
    const difference = { field: "contactNo", label: "Phone", saved: "91", seen: "s1", sheet: "92" };
    const room = {
      field: "roomType",
      label: "Room type",
      saved: "Twin",
      seen: "s2",
      sheet: "Single",
    };
    const saved = { roomType: "Twin", travelBatchCode: "", travelHub: "" };
    const check = {
      id: "check-1",
      rows: [{ id: "a", seen: { contactNo: "s1" }, travellerId: "t1" }],
    };
    const press = async (element) => act(async () => element.click());
    const pick = async (label, option) => {
      const select = Array.from(document.querySelectorAll('[role="combobox"]')).find((box) =>
        document.querySelector(`label[for="${box.id}"]`)?.textContent.startsWith(label)
      );
      await act(async () => {
        select.focus();
        select.dispatchEvent(
          new dom.window.KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" })
        );
        await Promise.resolve();
      });
      await press(
        Array.from(document.body.querySelectorAll('[role="option"]')).find((candidate) =>
          candidate.textContent.includes(option)
        )
      );
    };
    try {
      await act(async () =>
        root.render(
          <PortalToastProvider>
            <PortalConfirmProvider>
              <PassengerImportModal
                close={doNothing}
                commitPassengerImport={(args) => {
                  sent.push(args);
                  return returnImportResult();
                }}
                importKind="traveller"
                jobCards={[{ id: "jobCards_1", jobCode: "JC-0001" }]}
                open
                parseWorkbookFile={async () => ({
                  errors: [],
                  rows: [
                    { ...place, fullName: "Asha Rao", id: "a", sourceRowNumber: 2 },
                    { ...place, fullName: "Ravi Kumar", id: "b", sourceRowNumber: 3 },
                    { ...place, fullName: "Mira Shah", id: "c", sourceRowNumber: 4 },
                  ],
                  skipped: [],
                })}
                previewPassengerImport={async ({ rows }) => ({
                  check,
                  groupsNotFound: rows.some((row) => row.travelBatchReference === "North")
                    ? [{ guests: 3, name: "North" }]
                    : [],
                  groupsOnJobCard: [{ code: "B01", label: "B01, Dubai" }],
                  rows: [
                    {
                      action: "update",
                      differences: [difference],
                      id: "a",
                      saved,
                      travellerName: "Asha Rao",
                    },
                    {
                      action: "update",
                      differences: [difference, room],
                      id: "b",
                      saved,
                      travellerName: "Ravi Kumar",
                    },
                    {
                      action: "refuse",
                      id: "c",
                      isRemoved: true,
                      message: "Removed on 1 Dec 2026.",
                    },
                  ],
                })}
              />
            </PortalConfirmProvider>
          </PortalToastProvider>
        )
      );
      await until(dialogIsIn);
      await chooseFile("guests.xlsx");
      await pick("Job Card", "JC-0001");
      await until(() => document.body.textContent.includes("Different from what is saved"));
      expect(document.body.textContent).toContain("Phone: saved 91, in the sheet 92");
      expect(figures()).toMatchObject({ "Will be added": "0", "Will be updated": "2" });
      await pick("North (3)", "B01");
      const box = (name) => document.querySelector(`[role="checkbox"][aria-label="${name}"]`);
      await until(() => box("Take the sheet's: Ravi Kumar"));
      const rooms = () =>
        Array.from(document.querySelectorAll("section")).find((section) =>
          section.querySelector("h3")?.textContent.startsWith("Passengers by room type")
        )?.textContent;
      // The rooms are the ones the guests will have, not the sheet's.
      expect(rooms()).toContain("Twin: 2");
      await press(box("Take the sheet's: Ravi Kumar"));
      expect(rooms()).toContain("Single: 1Twin: 1");
      await press(box("Add again: Mira Shah"));
      expect(figures()).toMatchObject({ "Will be added": "1" });
      const button = Array.from(document.querySelectorAll("button")).find(({ textContent }) =>
        textContent.includes("Upload Passengers")
      );
      await press(button);
      await until(() => sent.length > 0);
      expect(sent[0].choices).toEqual({
        b: { takeSheet: { contactNo: "s1", roomType: "s2" } },
        c: { addRemoved: true },
      });
      // What this check showed goes with the upload, so that later changes are not overwritten.
      expect(sent[0].check).toEqual(check);
      expect(sent[0].rows.map((row) => row.travelBatchReference)).toEqual(["B01", "B01", "B01"]);
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  test("Sends every row with the upload and no client refusal strings", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const commits = [];
    const commitPassengerImport = (args) => {
      commits.push(args);
      return {
        batches: [],
        created: 1,
        failed: 1,
        rowResults: [
          {
            disposition: "failed",
            fullName: "Anna Eriksson",
            id: "row-1",
            message: "Two guests have this name.",
          },
          { disposition: "created", fullName: "Asha Rao", id: "row-2" },
        ],
        total: 2,
        updated: 0,
      };
    };
    try {
      await act(async () =>
        root.render(
          <PortalToastProvider>
            <PortalConfirmProvider>
              <PassengerImportModal
                close={doNothing}
                commitPassengerImport={commitPassengerImport}
                jobCards={[{ id: "jobCards_1", jobCode: "JC-0001" }]}
                open
                parseWorkbookFile={async () => ({
                  errors: [],
                  rows: [
                    {
                      fullName: "Anna Eriksson",
                      id: "row-1",
                      sourceRowNumber: 2,
                      sourceSheet: "G",
                    },
                    {
                      fullName: "Asha Rao",
                      id: "row-2",
                      sourceRowNumber: 3,
                      sourceSheet: "G",
                    },
                  ],
                  skipped: [],
                })}
                previewPassengerImport={async () => ({
                  rows: [
                    { action: "refuse", id: "row-1", message: "Two guests have this name." },
                    { action: "update", id: "row-2", message: "The saved details stay." },
                  ],
                })}
              />
            </PortalConfirmProvider>
          </PortalToastProvider>
        )
      );
      await until(dialogIsIn);
      await chooseFile("guests.xlsx");
      await chooseJobCard("JC-0001");
      await until(() => document.body.textContent.includes("1 not uploaded"));
      await act(async () => buttonNamed(document, "Upload Passengers").click());
      await until(() => commits.length === 1);
      expect(commits[0]).toMatchObject({ jobCardId: "jobCards_1" });
      expect(commits[0]).not.toHaveProperty("refusedRows");
      expect(commits[0].rows.map(({ id }) => id)).toEqual(["row-1", "row-2"]);
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  test.each([
    ["passenger", (props) => <PassengerImportModal {...props} />],
    ["flight", (props) => <FlightImportModal {...props} />],
  ])("Says what to do with a file the %s import cannot read", async (_kind, renderModal) => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const modal = renderModal({ close: doNothing, jobCards: [], open: true });
    await act(async () =>
      root.render(
        <PortalToastProvider>
          <PortalConfirmProvider>{modal}</PortalConfirmProvider>
        </PortalToastProvider>
      )
    );
    await until(dialogIsIn);
    const alert = () => document.querySelector('[role="alert"]')?.textContent;
    await chooseFile("old.xls");
    await until(alert);
    expect(alert()).toBe(
      "old.xls is not an Excel workbook (.xlsx). Open it in Excel, save it as .xlsx, and choose it again."
    );
    await chooseFile("broken.xlsx");
    await until(() => alert()?.includes("broken.xlsx"));
    expect(alert()).toBe(
      "broken.xlsx could not be read as an Excel workbook. Open it in Excel, save it as .xlsx without a password, and choose it again."
    );
    await act(async () => root.unmount());
    container.remove();
  });

  test("Lets staff match headings it does not know, then uploads those people", async () => {
    const { default: ExcelJS } = await import("exceljs");
    const { parseTravellerMasterWorkbookFile } = await import("./spreadsheetModalRuntime");
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet("Guests").addRows([
      ["Naam", "Jagah"],
      ["Asha Verma", "Pune"],
    ]);
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const uploads = [];
    const upload = (args) => {
      uploads.push(args);
      return Promise.resolve({ created: 1, total: 1, updated: 0 });
    };
    const preview = ({ rows }) =>
      Promise.resolve({ rows: rows.map((row) => ({ ...row, action: "create" })) });
    await act(async () =>
      root.render(
        <PortalToastProvider>
          <PortalConfirmProvider>
            <PassengerImportModal
              close={doNothing}
              commitPassengerImport={upload}
              jobCards={[{ clientName: "Test Co", id: "job-1", jobCode: "JC-0001" }]}
              open
              operations={[
                {
                  batchTotal: 1,
                  completedBatches: 1,
                  failed: 0,
                  importKinds: ["passenger"],
                  jobCardId: "job-1",
                  processed: 2,
                  stalled: false,
                  status: "completed",
                  total: 2,
                },
              ]}
              parseWorkbookFile={parseTravellerMasterWorkbookFile}
              previewPassengerImport={preview}
              uploadLabel="Upload Traveller Master"
            />
          </PortalConfirmProvider>
        </PortalToastProvider>
      )
    );
    await until(dialogIsIn);
    await chooseJobCard("JC-0001");
    expect(document.body.textContent).toContain("JC-0001: completed");
    await chooseFile("guests.xlsx", await workbook.xlsx.writeBuffer());
    await until(() => buttonNamed(document, "Use these columns"));
    expect(document.body.textContent).not.toContain("JC-0001: completed");
    const uploadButton = buttonNamed(document, "Upload Traveller Master");
    expect(uploadButton.disabled).toBe(true);
    const reason = document.getElementById(uploadButton.getAttribute("aria-describedby"));
    expect(reason.textContent).toContain("No column with the person's name was recognised");

    const select = document.querySelector('[role="combobox"][aria-label="Naam"]');
    await act(async () => {
      select.focus();
      select.dispatchEvent(
        new dom.window.KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" })
      );
      await Promise.resolve();
    });
    const option = [...document.querySelectorAll('[role="option"]')].find(
      (candidate) => candidate.textContent === "Full name"
    );
    await act(async () => option.click());
    await act(async () => buttonNamed(document, "Use these columns").click());
    await until(() => !uploadButton.disabled);
    await act(async () => uploadButton.click());
    await until(() => uploads.length === 1);
    expect(uploads[0].rows.map(({ fullName }) => fullName)).toEqual(["Asha Verma"]);
    await act(async () => root.unmount());
    container.remove();
  });

  test("Says in numbers what a flight upload adds, updates, removes and leaves out", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const uploads = [];
    const file = await flightWorkbook([SAME_FLIGHT]);
    const { parseFlightWorkbookFile } = await import("@/lib/portal/spreadsheetImports");
    const kept = (await parseFlightWorkbookFile(file)).groups[0].segments[0].importKey;
    savedFlightPage = {
      ...savedFlightPage,
      results: [
        {
          id: "flightGroups_1",
          importKey: "group a|0",
          name: "Group A itinerary 1",
          segments: [
            { airline: "Test Air", flightNumber: "TA 101", id: "s1", importKey: kept },
            {
              airline: "Test Air",
              dateLabel: "13-Jan-27",
              destination: "DEL",
              flightNumber: "TA 99",
              id: "s2",
              importKey: "old",
              origin: "BOM",
            },
          ],
        },
      ],
    };
    try {
      await act(async () =>
        root.render(
          <PortalToastProvider>
            <PortalConfirmProvider>
              <FlightImportModal
                close={doNothing}
                commitFlightImport={(args) => {
                  uploads.push(args);
                  return returnFlightImportResult();
                }}
                jobCards={[{ id: "jobCards_1", jobCode: "JC-0001" }]}
                open
              />
            </PortalConfirmProvider>
          </PortalToastProvider>
        )
      );
      await until(dialogIsIn);
      await chooseFile("flights.xlsx", file);
      await until(() => document.querySelector("dl"));
      expect(figures()).toMatchObject({ Segments: "2", "Will be added": "–" });
      expect(document.body.textContent).toContain("Choose a Job Card to see what will change.");
      expect(buttonNamed(document, "Upload Flights").disabled).toBe(true);

      await chooseJobCard("JC-0001");
      expect(figures()).toEqual({
        Groups: "1",
        "Need correction": "1",
        Segments: "2",
        "Will be added": "1",
        "Will be removed": "1",
        "Will be updated": "1",
      });
      expect(document.body.textContent).toContain(
        "Group A itinerary 1: 13-Jan-27, Test Air TA 99, BOM to DEL"
      );
      expect(document.body.textContent).toContain(
        "These saved flights go, and the flights listed below are what each group has then."
      );
      expect(document.body.textContent).not.toContain("are not in it");
      expect(document.body.textContent).toContain(
        "Group A row 4: Flight row is missing Flight No."
      );
      expect(document.body.textContent).toContain(
        "Flights that are in the file twice 1 row, not uploadedGroup A row 5: TA 101 on 12-Jan-27 is already in row 2, so it is added once."
      );
      expect(document.body.textContent).toContain(
        "1 to add, 1 to update, 1 to remove, 2 not uploaded"
      );
      expect(uploads).toEqual([]);

      await act(async () => buttonNamed(document, "Upload Flights").click());
      expect(uploads).toHaveLength(1);
      expect(uploads[0].groups[0].segments.map(({ flightNumber }) => flightNumber)).toEqual([
        "TA 101",
        "TA 102",
      ]);
      await until(() => document.body.textContent.includes("left out 1 repeated row"));
      expect(uploads[0].jobCardId).toBe("jobCards_1");
      expect(uploads[0].groups[0].segments[0].importKey).toBe(kept);
    } finally {
      savedFlightPage = { ...savedFlightPage, results: [] };
      await act(async () => root.unmount());
      container.remove();
    }
  });

  test("A flight upload that changes a booked flight waits for the answer to exactly that change", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const uploads = [];
    const itinerary = (departTime) => ({
      group: null,
      legs: [
        {
          airline: "Test Air",
          arriveTime: "11:25",
          date: "2027-01-12",
          dateLabel: null,
          departTime,
          flightNumber: "TA 101",
          from: "DEL",
          to: "BOM",
        },
      ],
    });
    const change = (key, travellers) => ({
      apps: [
        {
          change: "leaves",
          id: "flight-2",
          name: "Feeder",
          sameDayAs: ["Group A itinerary 1"],
          travellers: 1,
        },
      ],
      flights: [
        {
          becomes: itinerary("05:10"),
          id: "flight-1",
          name: "Group A itinerary 1",
          now: itinerary("02:40"),
          travellers,
        },
      ],
      key,
    });
    const render = () =>
      act(async () =>
        root.render(
          <PortalToastProvider>
            <PortalConfirmProvider>
              <FlightImportModal
                close={doNothing}
                commitFlightImport={(args) => {
                  uploads.push(args);
                  return returnFlightImportResult();
                }}
                jobCards={[{ id: "jobCards_1", jobCode: "JC-0001" }]}
                open
              />
            </PortalConfirmProvider>
          </PortalToastProvider>
        )
      );
    const box = () => document.querySelector('[role="dialog"] [role="checkbox"]');
    const upload = () => buttonNamed(document, "Upload Flights");
    try {
      bookedChanges = undefined;
      await render();
      await until(dialogIsIn);
      await chooseFile("flights.xlsx", await flightWorkbook());
      await until(() => document.querySelector("dl"));
      await chooseJobCard("JC-0001");
      expect(document.body.textContent).toContain("Checking the flights on this Job Card…");
      expect(upload().disabled).toBe(true);

      bookedChanges = change("two", 2);
      await render();
      expect(document.body.textContent).toContain(
        "1 flight will change for travellers with a booking"
      );
      expect(document.body.textContent).toContain("Group A itinerary 1 · 2 travellers");
      expect(document.body.textContent).toContain(
        "“Feeder” will no longer show for 1 traveller: “Group A itinerary 1” is on the same day."
      );
      expect(document.body.textContent).toContain("Tue 12/01/2027, 05:10 to 11:25 · TA\u00a0101");
      expect(document.body.textContent).toContain("changes to confirm");
      expect(upload().disabled).toBe(true);

      await act(async () => box().click());
      expect(upload().disabled).toBe(false);

      // No flight reads otherwise, but their app shows others.
      const only = { apps: [{ ...bookedChanges.apps[0], change: "comes", sameDayAs: [] }] };
      bookedChanges = { ...only, flights: [], key: "only" };
      await render();
      expect(document.body.textContent).toContain(
        "Travellers with a booking will see other flights"
      );
      expect(document.body.textContent).toContain("“Feeder” will also show for 1 traveller.");
      expect(document.body.textContent).toContain("Change what they see");
      bookedChanges = { ...only, apps: [{ ...only.apps[0], change: "moves" }], flights: [] };
      await render();
      expect(document.body.textContent).toContain(
        "“Feeder” will show on another day or in another order for 1 traveller."
      );
      // Too much to read.
      bookedChanges = { ...change("large", null), apps: null };
      await render();
      expect(document.body.textContent).toContain("Some may see fewer flights than now.");
      bookedChanges = change("two", 2);
      await render();
      await act(async () => box().click());

      // Someone else booked it meanwhile: the answer was to two travellers.
      bookedChanges = change("three", 3);
      await render();
      expect(box().getAttribute("aria-checked")).toBe("false");
      expect(upload().disabled).toBe(true);
      await act(async () => box().click());
      await act(async () => upload().click());
      expect(uploads.map(({ acceptedChanges }) => acceptedChanges)).toEqual(["three"]);
    } finally {
      bookedChanges = null;
      await act(async () => root.unmount());
      container.remove();
    }
  });

  test.each([
    [
      "passenger",
      (close) => (
        <PassengerImportModal
          close={close}
          commitPassengerImport={returnImportResult}
          jobCards={[]}
          open
          parseWorkbookFile={async () => ({ rows: [] })}
          previewPassengerImport={returnEmptyPreview}
        />
      ),
    ],
    [
      "flight",
      (close) => (
        <FlightImportModal
          close={close}
          commitFlightImport={returnFlightImportResult}
          jobCards={[]}
          open
        />
      ),
    ],
  ])(
    "Asks before a %s import closes over a chosen file, and not before one is chosen",
    async (_kind, renderModal) => {
      const container = document.createElement("div");
      document.body.append(container);
      const root = createRoot(container);
      const closes = [];
      await act(async () =>
        root.render(
          <PortalToastProvider>
            <PortalConfirmProvider>
              {renderModal(() => closes.push("closed"))}
            </PortalConfirmProvider>
          </PortalToastProvider>
        )
      );
      await until(dialogIsIn);
      const dialog = document.querySelector('[role="dialog"]');

      await act(async () => buttonNamed(dialog, "Cancel").click());
      expect(closes).toEqual(["closed"]);

      await chooseFile("guests.xlsx");
      const answers = [
        ["Cancel", "Keep editing", 1],
        ["Close dialog", "Keep editing", 1],
        ["Escape", "Keep editing", 1],
        ["Escape", "Discard changes", 2],
      ];
      for (const [leave, answer, closeCount] of answers) {
        // biome-ignore lint/performance/noAwaitInLoops: each question must be answered before the next.
        await (leave === "Escape"
          ? pressEscape()
          : act(async () => buttonNamed(dialog, leave).click()));
        await until(questionIsIn);
        const question = document.querySelector('[role="alertdialog"]');
        expect(question?.textContent).toContain("Discard changes?");
        expect(closes).toHaveLength(1);
        expect(dialog.textContent).toContain("guests.xlsx");
        await act(async () => buttonNamed(question, answer).click());
        await until(() => dialogIsIn() && closes.length === closeCount);
        expect(closes).toHaveLength(closeCount);
      }

      await act(async () => root.unmount());
      container.remove();
    }
  );

  test("Nothing closes a spreadsheet dialog while its file is uploading", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const closes = [];
    await act(async () =>
      root.render(
        <PortalConfirmProvider>
          <ImportModalShell
            actions={null}
            busy
            close={() => closes.push("closed")}
            open
            title="Import Flights"
          >
            <input aria-label="Any field" />
          </ImportModalShell>
        </PortalConfirmProvider>
      )
    );
    await until(dialogIsIn);
    const dialog = document.querySelector('[role="dialog"]');
    dialog.querySelector("input").focus();
    pressEscape();
    await aMoment();
    for (const name of ["Cancel", "Close dialog"]) {
      act(() => buttonNamed(dialog, name).click());
    }
    expect(closes).toEqual([]);
    expect(document.querySelector('[role="dialog"]')).toBe(dialog);
    await act(async () => root.unmount());
    container.remove();
  });

  /** Uploads through a window beside a link to another page. `finish` ends the upload as failed. */
  async function uploadBesideALink(windowFor, button) {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const followed = [];
    let fail;
    const commit = () =>
      new Promise((_resolve, reject) => {
        fail = reject;
      });
    await act(async () =>
      root.render(
        <PortalToastProvider>
          <PortalConfirmProvider>
            <a
              href="/portal/queries"
              onClick={(event) => {
                event.preventDefault();
                followed.push("queries");
              }}
            >
              Queries
            </a>
            {windowFor(commit)}
          </PortalConfirmProvider>
        </PortalToastProvider>
      )
    );
    await until(dialogIsIn);
    await chooseFile("sheet.xlsx", await flightWorkbook());
    await until(() => document.querySelector("dl"));
    await chooseJobCard("JC-0001");
    await until(() => !buttonNamed(document, button).disabled);
    await act(async () => buttonNamed(document, button).click());
    await until(() => fail);
    return {
      finish: () => act(async () => fail(new Error("Sample service unavailable"))),
      followed,
      pressLink: () => act(async () => container.querySelector("a").click()),
      unmount: async () => {
        await act(async () => root.unmount());
        container.remove();
      },
    };
  }

  const jobCards = [{ id: "jobCards_1", jobCode: "JC-0001" }];
  test.each([
    [
      "passenger",
      "Upload Passengers",
      (commit) => (
        <PassengerImportModal
          close={doNothing}
          commitPassengerImport={commit}
          jobCards={jobCards}
          open
          parseWorkbookFile={async () => ({ rows: [{ fullName: "Asha Rao", id: "row-1" }] })}
          previewPassengerImport={returnEmptyPreview}
        />
      ),
    ],
    [
      "flight",
      "Upload Flights",
      (commit) => (
        <FlightImportModal close={doNothing} commitFlightImport={commit} jobCards={jobCards} open />
      ),
    ],
  ])(
    "A running %s import holds its page and says so, and its window says once that it failed",
    async (_kind, button, windowFor) => {
      bookedChanges = null;
      const { finish, followed, pressLink, unmount } = await uploadBesideALink(windowFor, button);
      await pressLink();
      expect(followed).toEqual([]);
      expect(questionIsIn()).toBeFalsy();
      const hold = "Keep this page open until the upload ends.";
      expect(document.querySelector('[role="dialog"]').textContent).toContain(hold);
      await finish();
      const alert = () => document.querySelector('[role="dialog"] [role="alert"]');
      await until(alert);
      expect(alert().textContent).toBe("Sample service unavailable");
      await aMoment();
      expect(document.querySelector("[data-sonner-toast]")).toBeNull();
      expect(document.querySelector('[role="dialog"]').textContent).not.toContain(hold);
      // The file is still chosen, so leaving now asks first.
      await pressLink();
      await until(questionIsIn);
      expect(followed).toEqual([]);
      await unmount();
    }
  );
});
