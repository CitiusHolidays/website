// biome-ignore-all lint/performance/noJsxPropsBind: mounted test callbacks are intentionally local.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";

// Synthetic names and Drive file ids only.
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citiusholidays.com/portal/passport",
});

const queryResults = new Map();
const mutationCalls = [];
const toastCalls = [];
const confirmCalls = [];

mock.module("@convex/_generated/api", () => ({
  api: {
    crm: {
      passportNameScans: {
        applyNames: "applyNames",
        dismissResult: "dismissResult",
        getLatestScan: "getLatestScan",
        getScanAvailability: "getScanAvailability",
        restartScan: "restartScan",
        startScan: "startScan",
      },
    },
  },
}));

mock.module("convex/react", () => ({
  useMutation: (reference) => (args) => {
    mutationCalls.push({ args, reference });
    const stored = queryResults.get(`${reference}:result`);
    // A function answers each call on its own, so one batch can fail while another succeeds.
    const result = stored instanceof Function ? stored(args) : stored;
    return result instanceof Error ? Promise.reject(result) : Promise.resolve(result);
  },
  // Like Convex, a query the server refused comes back as an error state.
  useQuery_experimental: ({ args, query }) => {
    const result = args === "skip" ? undefined : queryResults.get(query);
    if (result instanceof Error) {
      return { error: result, status: "error" };
    }
    return result === undefined ? { status: "pending" } : { data: result, status: "success" };
  },
}));

mock.module("@/components/portal/PortalToast", () => ({
  usePortalToast: () => ({
    error: (message) => toastCalls.push(["error", message]),
    info: (message) => toastCalls.push(["info", message]),
    success: (message) => toastCalls.push(["success", message]),
  }),
}));

// Confirms straight away, running the action the modal asked to confirm. A test can hold the
// answer open with `confirmGate.wait` to act while the question is on screen.
const confirmGate = { wait: null };
mock.module("@/components/portal/PortalConfirmDialog", () => ({
  usePortalConfirm: () => ({
    confirm: async (request) => {
      confirmCalls.push(request);
      await confirmGate.wait;
      await request.onConfirm?.();
      return true;
    },
  }),
}));

let createRoot;
let PassportNameScanModal;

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
  ({ createRoot } = await import("react-dom/client"));
  ({ PassportNameScanModal } = await import("./PassportNameScanModal"));
});

beforeEach(() => {
  queryResults.clear();
  mutationCalls.length = 0;
  toastCalls.length = 0;
  confirmCalls.length = 0;
  confirmGate.wait = null;
});
afterEach(() => document.body.replaceChildren());
afterAll(() => dom.window.close());

const flushDialog = () => act(async () => new Promise((resolve) => setTimeout(resolve, 350)));
const JOB_CARDS = [{ id: "job-a", label: "JC-SCAN-A · Synthetic client" }];

const travellers = [
  { fullName: "Asha Verma", id: "traveller-asha" },
  { fullName: "Rohit Verma", id: "traveller-rohit" },
];

function run(overrides = {}) {
  return {
    cleanupPending: 0,
    failedFiles: 1,
    heartbeatAt: Date.now(),
    id: "run-1",
    moreThanCap: false,
    namedFiles: 2,
    omittedFiles: 0,
    processedFiles: 3,
    stalled: false,
    startedAt: 1,
    status: "completed",
    totalFiles: 3,
    ...overrides,
  };
}

const EVERY_DETAIL = [
  "number",
  "nationality",
  "dateOfBirth",
  "sex",
  "placeOfBirth",
  "placeOfIssue",
  "issueDate",
  "expiryDate",
];
const results = [
  {
    detailsRead: EVERY_DETAIL,
    detailsWarnings: [],
    driveFileId: "drive-asha",
    givenNames: "ASHA KIRAN",
    id: "result-asha",
    mrzChecksumValid: true,
    ocrStatus: "done",
    ordinal: 1,
    reviewRevision: 1,
    reviewStatus: "pending",
    source: "mrz",
    suggestedTravellerId: "traveller-asha",
    surname: "VERMA",
    warnings: [],
  },
  {
    detailsRead: [],
    detailsWarnings: [],
    driveFileId: "drive-big",
    failureCode: "too_large_for_drive_ocr",
    id: "result-big",
    ocrStatus: "failed",
    ordinal: 2,
    reviewRevision: 1,
    reviewStatus: "pending",
    warnings: [],
  },
  {
    detailsRead: ["number", "nationality", "dateOfBirth", "sex"],
    detailsWarnings: ["number_unconfirmed", "expiryDate_mismatch"],
    driveFileId: "drive-unknown",
    givenNames: "ROHIT",
    id: "result-unknown",
    ocrStatus: "done",
    ordinal: 3,
    reviewRevision: 4,
    reviewStatus: "pending",
    source: "visual",
    surname: "VERMA",
    warnings: ["no_machine_readable_zone"],
  },
];

async function mountModal(onClose = () => undefined, jobCards = JOB_CARDS) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const render = () =>
    root.render(<PassportNameScanModal jobCards={jobCards} onClose={onClose} open />);
  await act(async () => render());
  await flushDialog();
  return {
    dialog: document.querySelector('[role="dialog"]'),
    /** Renders again, as a new query result would. */
    rerender: async () => {
      await act(async () => render());
    },
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

function setValue(element, value) {
  const prototype =
    element instanceof dom.window.HTMLSelectElement
      ? dom.window.HTMLSelectElement.prototype
      : dom.window.HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value").set.call(element, value);
  element.dispatchEvent(
    new dom.window.Event(element instanceof dom.window.HTMLSelectElement ? "change" : "input", {
      bubbles: true,
    })
  );
}

const button = (dialog, text) =>
  [...dialog.querySelectorAll("button")].find((item) => item.textContent.includes(text));

describe("PassportNameScanModal", () => {
  test("says plainly when no CRM Google account is connected and offers no folder field", async () => {
    queryResults.set("getScanAvailability", { connection: "not_connected" });
    queryResults.set("getLatestScan", null);
    const view = await mountModal();
    expect(view.dialog.textContent).toContain("No CRM Google account is connected");
    expect(view.dialog.querySelector("#passport-name-scan-folder")).toBeNull();
    await view.unmount();
  });

  test("starts a scan for the chosen Job Card from a pasted folder link", async () => {
    queryResults.set("getScanAvailability", { connection: "connected" });
    queryResults.set("getLatestScan", null);
    queryResults.set("startScan:result", { runId: "run-1" });
    const view = await mountModal();
    const jobCard = view.dialog.querySelector("#passport-name-scan-job-card");
    expect(jobCard.value).toBe("job-a");
    const folder = view.dialog.querySelector("#passport-name-scan-folder");
    expect(button(view.dialog, "Read passports").disabled).toBe(true);
    await act(async () =>
      setValue(folder, " https://drive.google.com/drive/folders/folderAAAAAAAAAAAAAA ")
    );
    await act(async () => button(view.dialog, "Read passports").click());
    expect(mutationCalls).toEqual([
      {
        args: {
          folder: "https://drive.google.com/drive/folders/folderAAAAAAAAAAAAAA",
          jobCardId: "job-a",
        },
        reference: "startScan",
      },
    ]);
    await view.unmount();
  });

  test("shows server refusals in plain words", async () => {
    queryResults.set("getScanAvailability", { connection: "connected" });
    queryResults.set("getLatestScan", null);
    queryResults.set(
      "startScan:result",
      new Error("A scan is already running for this Job Card. Wait for it to finish.")
    );
    const view = await mountModal();
    await act(async () =>
      setValue(view.dialog.querySelector("#passport-name-scan-folder"), "folderAAAAAAAAAAAAAA")
    );
    await act(async () => button(view.dialog, "Read passports").click());
    expect(view.dialog.querySelector('[role="alert"]')?.textContent).toBeTruthy();
    await view.unmount();
  });

  test("shows progress while the folder is read", async () => {
    queryResults.set("getScanAvailability", { connection: "connected" });
    queryResults.set("getLatestScan", {
      results: [],
      run: run({ processedFiles: 4, status: "scanning", totalFiles: 10 }),
      travellers,
    });
    const view = await mountModal();
    const progress = view.dialog.querySelector('[role="progressbar"]');
    expect(progress.getAttribute("aria-valuenow")).toBe("4");
    expect(progress.getAttribute("aria-valuemax")).toBe("10");
    expect(view.dialog.textContent).toContain("Reading passport 4 of 10");
    expect(view.dialog.querySelector("#passport-name-scan-folder")).toBeNull();
    expect(button(view.dialog, "Apply names and details")).toBeUndefined();
    await view.unmount();
  });

  test("reviews names, lets staff edit and match them, and applies only ticked rows", async () => {
    queryResults.set("getScanAvailability", { connection: "connected" });
    queryResults.set("getLatestScan", { results, run: run(), travellers });
    queryResults.set("applyNames:result", {
      outcomes: [
        { outcome: "applied", resultId: "result-asha" },
        { outcome: "refused", reason: "traveller_not_on_job_card", resultId: "result-unknown" },
      ],
    });
    const view = await mountModal();
    const { dialog } = view;
    expect(dialog.textContent).toContain("Too large for Drive to read");
    expect(dialog.textContent).toContain("No machine-readable lines");
    expect(dialog.textContent).toContain("Suggested match");

    const ashaBox = dialog.querySelector('[aria-label="Apply what was read from Passport 1 of 3"]');
    const unknownBox = dialog.querySelector(
      '[aria-label="Apply what was read from Passport 3 of 3"]'
    );
    expect(ashaBox.checked).toBe(true);
    expect(unknownBox.checked).toBe(false);
    expect(unknownBox.disabled).toBe(true);
    expect(
      dialog.querySelector('[aria-label="Apply what was read from Passport 2 of 3"]')
    ).toBeNull();
    expect(button(dialog, "Apply names and details").textContent).toContain("(1)");

    await act(async () =>
      setValue(dialog.querySelector('[aria-label="Given names from Passport 1 of 3"]'), "ASHA K")
    );
    await act(async () =>
      setValue(
        dialog.querySelector('[aria-label="Traveller for Passport 3 of 3"]'),
        "traveller-rohit"
      )
    );
    expect(unknownBox.checked).toBe(true);
    expect(button(dialog, "Apply names and details").textContent).toContain("(2)");

    await act(async () => button(dialog, "Apply names and details").click());
    expect(mutationCalls).toEqual([
      {
        args: {
          items: [
            {
              givenNames: "ASHA K",
              resultId: "result-asha",
              reviewRevision: 1,
              surname: "VERMA",
              travellerId: "traveller-asha",
            },
            {
              givenNames: "ROHIT",
              resultId: "result-unknown",
              reviewRevision: 4,
              surname: "VERMA",
              travellerId: "traveller-rohit",
            },
          ],
          runId: "run-1",
        },
        reference: "applyNames",
      },
    ]);
    expect(dialog.textContent).toContain("That traveller is not on this Job Card.");
    expect(toastCalls).toContainEqual(["success", "1 name applied to travellers."]);
    await view.unmount();
  });

  test("labels each row by its place in the folder and links it to Drive, never by file name", async () => {
    queryResults.set("getScanAvailability", { connection: "connected" });
    queryResults.set("getLatestScan", { results, run: run(), travellers });
    const view = await mountModal();
    const links = [...view.dialog.querySelectorAll("a")];
    expect(links.map((link) => link.textContent)).toEqual([
      "Passport 1 of 3 (opens in Google Drive)",
      "Passport 2 of 3 (opens in Google Drive)",
      "Passport 3 of 3 (opens in Google Drive)",
    ]);
    expect(links[0].getAttribute("href")).toBe("https://drive.google.com/file/d/drive-asha/view");
    expect(links[0].getAttribute("rel")).toBe("noopener noreferrer");
    await view.unmount();
  });

  test("says what is read and kept, and which details each passport gave, without a value", async () => {
    queryResults.set("getScanAvailability", { connection: "connected" });
    const several = {
      ...results[2],
      detailsRead: [],
      detailsWarnings: ["several_passports"],
      driveFileId: "drive-several",
      id: "result-several",
      ordinal: 4,
    };
    const none = { ...several, detailsWarnings: [], id: "result-none", ordinal: 5 };
    queryResults.set("getLatestScan", {
      results: [...results, several, none],
      run: run(),
      travellers,
    });
    const view = await mountModal();
    const { dialog } = view;
    expect(dialog.querySelector("h2").textContent).toBe("Read passports from Google Drive");
    expect(dialog.textContent).toContain("keeps the details encrypted");
    expect(dialog.textContent).toContain("saves that passport's details as Not checked");
    expect(dialog.textContent).not.toContain("never stored");
    const heads = [...dialog.querySelectorAll("thead th")].map((head) => head.textContent);
    const at = heads.indexOf("Other details");
    const lines = (index) =>
      [...dialog.querySelectorAll("tbody tr")[index].children[at].querySelectorAll("p")].map(
        (line) => line.textContent
      );
    expect(lines(0)).toEqual(["8 of 8 read."]);
    expect(lines(2)).toEqual([
      "4 of 8 read.",
      "Not read: place of birth, place of issue, issue date, expiry date.",
      "In doubt: passport number (read in one place only), expiry date (shown twice and different).",
    ]);
    expect(lines(3)).toEqual(["None read: there is more than one passport on this scan."]);
    expect(lines(4)).toEqual(["None read."]);
    // A row that was not read spans the columns that a read one fills.
    const cells = [...dialog.querySelectorAll("tbody tr")[1].children];
    expect(cells.reduce((sum, cell) => sum + cell.colSpan, 0)).toBe(heads.length);
    await view.unmount();
  });

  test("says after an Apply whose details were saved and whose were kept", async () => {
    queryResults.set("getScanAvailability", { connection: "connected" });
    const rows = [1, 2, 3, 4].map((ordinal) => ({
      ...results[0],
      detailsRead: ordinal === 4 ? ["number", "sex"] : EVERY_DETAIL,
      id: `result-${ordinal}`,
      ordinal,
      suggestedTravellerId: `traveller-${ordinal}`,
    }));
    queryResults.set("getLatestScan", { results: rows, run: run(), travellers });
    queryResults.set("applyNames:result", {
      outcomes: [
        { details: "saved", outcome: "applied", resultId: "result-1" },
        { details: "kept_existing", outcome: "applied", resultId: "result-2" },
        { details: "none_read", outcome: "applied", resultId: "result-3" },
        { details: "saved", outcome: "applied", resultId: "result-4" },
      ],
    });
    const view = await mountModal();
    await act(async () => button(view.dialog, "Apply names and details").click());
    expect(toastCalls).toEqual([
      [
        "success",
        "4 names applied to travellers. The details of 2 passports are saved as Not checked. 1 traveller already had details, which were kept.",
      ],
    ]);
    queryResults.set("getLatestScan", {
      results: rows.map((row) => ({ ...row, reviewStatus: "applied" })),
      run: run(),
      travellers,
    });
    await view.rerender();
    const notes = [...view.dialog.querySelectorAll("tbody tr")].map(
      (row) => row.lastElementChild.textContent
    );
    expect(notes[0]).toContain("Details saved as Not checked.");
    expect(notes[1]).toContain("already had passport details. They were kept");
    expect(notes[2]).toContain("Only the name was applied");
    // Without an expiry date they are Not checked in the list as well.
    expect(notes[3]).toContain("Details saved as Not checked.");
    await view.unmount();
  });

  test("says which traveller a re-read row was applied to before", async () => {
    queryResults.set("getScanAvailability", { connection: "connected" });
    queryResults.set("getLatestScan", {
      results: [{ ...results[0], previouslyAppliedTravellerId: "traveller-rohit" }],
      run: run(),
      travellers,
    });
    const view = await mountModal();
    expect(view.dialog.textContent).toContain(
      "Applied to Rohit Verma before this file was read again."
    );
    await view.unmount();
  });

  test("an incomplete read with a suggested match starts unticked and asks for a check", async () => {
    queryResults.set("getScanAvailability", { connection: "connected" });
    queryResults.set("getLatestScan", {
      results: [{ ...results[0], possiblyTruncated: true }],
      run: run(),
      travellers,
    });
    const view = await mountModal();
    const box = view.dialog.querySelector(
      '[aria-label="Apply what was read from Passport 1 of 1"]'
    );
    expect(box.checked).toBe(false);
    expect(box.disabled).toBe(false);
    expect(view.dialog.textContent).toContain("Check this name before ticking it.");
    expect(button(view.dialog, "Apply names and details").disabled).toBe(true);
    await view.unmount();
  });

  test("applies in bounded batches and keeps each row's outcome when one batch fails", async () => {
    const many = Array.from({ length: 30 }, (_, index) => ({
      ...results[0],
      driveFileId: `drive-${index}`,
      id: `result-${index}`,
      ordinal: index + 1,
      suggestedTravellerId: `traveller-${index}`,
    }));
    queryResults.set("getScanAvailability", { connection: "connected" });
    queryResults.set("getLatestScan", { results: many, run: run(), travellers });
    queryResults.set("applyNames:result", (args) =>
      args.items.length === 25
        ? new Error("Connection lost")
        : {
            outcomes: args.items.map((item) => ({ outcome: "applied", resultId: item.resultId })),
          }
    );
    const view = await mountModal();
    await act(async () => button(view.dialog, "Apply names and details").click());
    expect(mutationCalls.map((call) => call.args.items.length)).toEqual([25, 5]);
    expect(view.dialog.textContent.split("Not applied. Try again.").length - 1).toBe(25);
    expect(toastCalls).toContainEqual(["success", "5 names applied to travellers."]);
    expect(toastCalls).toContainEqual([
      "error",
      "25 names were not applied. See the notes in the table.",
    ]);
    await view.unmount();
  });

  test("asks before naming an already-named traveller again, then resends with that confirmation", async () => {
    queryResults.set("getScanAvailability", { connection: "connected" });
    queryResults.set("getLatestScan", { results: [results[0]], run: run(), travellers });
    queryResults.set("applyNames:result", (args) => ({
      outcomes: args.items.map((item) =>
        item.reconfirm
          ? { outcome: "applied", resultId: item.resultId }
          : { outcome: "refused", reason: "traveller_already_named", resultId: item.resultId }
      ),
    }));
    const view = await mountModal();
    await act(async () => button(view.dialog, "Apply names and details").click());
    expect(confirmCalls).toHaveLength(1);
    expect(confirmCalls[0].message).toContain("another row already named");
    expect(mutationCalls.map((call) => call.args.items[0].reconfirm)).toEqual([undefined, true]);
    expect(view.dialog.textContent).not.toContain("Another row already named this traveller.");
    await view.unmount();
  });

  test("a stalled scan offers Restart scan", async () => {
    queryResults.set("getScanAvailability", { connection: "connected" });
    queryResults.set("getLatestScan", {
      results: [],
      run: run({ processedFiles: 4, stalled: true, status: "scanning", totalFiles: 10 }),
      travellers,
    });
    queryResults.set("restartScan:result", { runId: "run-2" });
    const view = await mountModal();
    expect(view.dialog.textContent).toContain("no progress for several minutes");
    await act(async () => button(view.dialog, "Restart scan").click());
    expect(mutationCalls).toEqual([{ args: { runId: "run-1" }, reference: "restartScan" }]);
    await view.unmount();
  });

  test("re-checks a running scan at the stall threshold without waiting for the server", async () => {
    queryResults.set("getScanAvailability", { connection: "connected" });
    queryResults.set("getLatestScan", {
      results: [],
      // The server last said "not stalled"; the heartbeat crosses the threshold in a moment.
      run: run({
        heartbeatAt: Date.now() - 5 * 60 * 1000 + 800,
        processedFiles: 4,
        status: "scanning",
        totalFiles: 10,
      }),
      travellers,
    });
    const view = await mountModal();
    expect(view.dialog.textContent).not.toContain("no progress for several minutes");
    // The modal re-checks a second after the threshold.
    await act(async () => new Promise((resolve) => setTimeout(resolve, 2000)));
    expect(view.dialog.textContent).toContain("no progress for several minutes");
    expect(button(view.dialog, "Restart scan")).toBeDefined();
    await view.unmount();
  });

  test("a running scan whose heartbeat is already past the threshold shows as stalled at once", async () => {
    queryResults.set("getScanAvailability", { connection: "connected" });
    queryResults.set("getLatestScan", { results: [], run: run(), travellers });
    const view = await mountModal();
    // A while after the modal last checked the clock, the next result is a run the server still
    // calls running, last heard from just over the threshold ago.
    await act(async () => new Promise((resolve) => setTimeout(resolve, 1000)));
    queryResults.set("getLatestScan", {
      results: [],
      run: run({
        heartbeatAt: Date.now() - 5 * 60 * 1000 - 100,
        processedFiles: 4,
        status: "scanning",
        totalFiles: 10,
      }),
      travellers,
    });
    await view.rerender();
    await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(view.dialog.textContent).toContain("no progress for several minutes");
    await view.unmount();
  });

  test("a Job Card the server refuses shows a plain message in the modal instead of crashing", async () => {
    queryResults.set(
      "getScanAvailability",
      new Error("[CONVEX Q] Uncaught ConvexError: FORBIDDEN")
    );
    queryResults.set("getLatestScan", new Error("[CONVEX Q] Uncaught ConvexError: FORBIDDEN"));
    const view = await mountModal();
    expect(view.dialog.querySelector('[role="alert"]').textContent).toContain(
      "cannot read passports for this Job Card"
    );
    expect(view.dialog.querySelector("#passport-name-scan-job-card")).not.toBeNull();
    await view.unmount();
  });

  test("explains an empty Job Card list", async () => {
    const view = await mountModal(() => undefined, []);
    expect(view.dialog.textContent).toContain("No Job Cards are in the passport list on screen");
    await view.unmount();
  });

  test("asks a second question in the same Apply when the resent row needs another confirmation", async () => {
    queryResults.set("getScanAvailability", { connection: "connected" });
    queryResults.set("getLatestScan", { results: [results[0]], run: run(), travellers });
    queryResults.set("applyNames:result", (args) => ({
      outcomes: args.items.map((item) => {
        if (!item.reconfirm) {
          return { outcome: "refused", reason: "traveller_already_named", resultId: item.resultId };
        }
        return item.confirmClear
          ? { outcome: "applied", resultId: item.resultId }
          : { outcome: "refused", reason: "would_clear_name", resultId: item.resultId };
      }),
    }));
    const view = await mountModal();
    await act(async () => button(view.dialog, "Apply names and details").click());
    expect(confirmCalls.map((call) => call.message)).toEqual([
      expect.stringContaining("another row already named"),
      expect.stringContaining("would clear a name"),
    ]);
    expect(
      mutationCalls.map((call) => [call.args.items[0].reconfirm, call.args.items[0].confirmClear])
    ).toEqual([
      [undefined, undefined],
      [true, undefined],
      [true, true],
    ]);
    await view.unmount();
  });

  test("an edit made while a confirmation is open is kept after confirming", async () => {
    queryResults.set("getScanAvailability", { connection: "connected" });
    const other = { ...results[0], driveFileId: "drive-other", id: "result-other", ordinal: 2 };
    queryResults.set("getLatestScan", { results: [results[0], other], run: run(), travellers });
    queryResults.set("applyNames:result", (args) => ({
      outcomes: args.items.map((item) =>
        item.reconfirm || item.resultId === "result-other"
          ? { outcome: "applied", resultId: item.resultId }
          : { outcome: "refused", reason: "traveller_already_named", resultId: item.resultId }
      ),
    }));
    let answer = () => undefined;
    confirmGate.wait = new Promise((resolve) => {
      answer = resolve;
    });
    const view = await mountModal();
    const surname = () => view.dialog.querySelector('[aria-label="Surname from Passport 2 of 2"]');
    // Untick the second row so the first Apply sends only the first.
    await act(async () =>
      view.dialog.querySelector('[aria-label="Apply what was read from Passport 2 of 2"]').click()
    );
    await act(async () => button(view.dialog, "Apply names and details").click());
    expect(confirmCalls).toHaveLength(1);
    await act(async () => setValue(surname(), "VERMA-KAPOOR"));
    await act(async () => {
      answer();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(mutationCalls.map((call) => call.args.items[0].reconfirm)).toEqual([undefined, true]);
    expect(surname().value).toBe("VERMA-KAPOOR");
    await view.unmount();
  });

  test("shows temporary copy cleanup and files left out apart from the read summary", async () => {
    queryResults.set("getScanAvailability", { connection: "connected" });
    queryResults.set("getLatestScan", {
      results,
      run: run({ cleanupPending: 2, moreThanCap: true, omittedFiles: 7 }),
      travellers,
    });
    const view = await mountModal();
    expect(view.dialog.textContent).toContain("Read 2 of 3 files.");
    expect(view.dialog.textContent).toContain("7 more files were not read");
    const cleanup = view.dialog.querySelector('[role="status"]');
    expect(cleanup.textContent).toContain("Temporary copy cleanup pending: 2 copies");
    await view.unmount();
  });

  test("does not call a temporary copy stuck while the scan is still using it", async () => {
    queryResults.set("getScanAvailability", { connection: "connected" });
    queryResults.set("getLatestScan", {
      results,
      run: run({ cleanupPending: 1, status: "scanning" }),
      travellers,
    });
    const view = await mountModal();
    expect(view.dialog.textContent).not.toContain("cleanup pending");
    await view.unmount();
  });

  test("prefills the Job Card's linked folder and says who may move it", async () => {
    queryResults.set("getScanAvailability", {
      boundFolderId: "folderLINKEDLINKED0000",
      canRebind: false,
      connection: "connected",
    });
    queryResults.set("getLatestScan", null);
    const view = await mountModal();
    expect(view.dialog.querySelector("#passport-name-scan-folder").value).toBe(
      "folderLINKEDLINKED0000"
    );
    expect(view.dialog.textContent).toContain("Only an Admin or Operations Head can move it");
    await view.unmount();
  });

  test("says the account is being disconnected while a revoke is pending", async () => {
    queryResults.set("getScanAvailability", { connection: "revoke_pending" });
    queryResults.set("getLatestScan", null);
    const view = await mountModal();
    expect(view.dialog.textContent).toContain("being disconnected");
    expect(view.dialog.querySelector("#passport-name-scan-folder")).toBeNull();
    await view.unmount();
  });

  test("closes from the keyboard", async () => {
    queryResults.set("getScanAvailability", { connection: "connected" });
    queryResults.set("getLatestScan", null);
    let closed = 0;
    const view = await mountModal(() => {
      closed += 1;
    });
    expect(view.dialog.contains(document.activeElement)).toBe(true);
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
    });
    await flushDialog();
    expect(closed).toBe(1);
    await view.unmount();
  });
});
