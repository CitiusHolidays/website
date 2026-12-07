// biome-ignore-all lint/performance/noJsxPropsBind: mounted test callbacks are intentionally local.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";

// Synthetic names and file names only.
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citiusholidays.com/portal/passport",
});

const queryResults = new Map();
const mutationCalls = [];
const toastCalls = [];

mock.module("@convex/_generated/api", () => ({
  api: {
    crm: {
      passportNameScans: {
        applyNames: "applyNames",
        dismissResult: "dismissResult",
        getLatestScan: "getLatestScan",
        getScanAvailability: "getScanAvailability",
        startScan: "startScan",
      },
    },
  },
}));

mock.module("convex/react", () => ({
  useMutation: (reference) => (args) => {
    mutationCalls.push({ args, reference });
    const result = queryResults.get(`${reference}:result`);
    return result instanceof Error ? Promise.reject(result) : Promise.resolve(result);
  },
  useQuery: (reference, args) => (args === "skip" ? undefined : queryResults.get(reference)),
}));

mock.module("@/components/portal/PortalToast", () => ({
  usePortalToast: () => ({
    error: (message) => toastCalls.push(["error", message]),
    info: (message) => toastCalls.push(["info", message]),
    success: (message) => toastCalls.push(["success", message]),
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
    failedFiles: 1,
    id: "run-1",
    moreThanCap: false,
    namedFiles: 2,
    processedFiles: 3,
    startedAt: 1,
    status: "completed",
    totalFiles: 3,
    ...overrides,
  };
}

const results = [
  {
    driveFileName: "asha.jpg",
    givenNames: "ASHA KIRAN",
    id: "result-asha",
    mrzChecksumValid: true,
    ocrStatus: "done",
    reviewStatus: "pending",
    source: "mrz",
    suggestedTravellerId: "traveller-asha",
    surname: "VERMA",
    warnings: [],
  },
  {
    driveFileName: "big.png",
    failureCode: "too_large_for_drive_ocr",
    id: "result-big",
    ocrStatus: "failed",
    reviewStatus: "pending",
    warnings: [],
  },
  {
    driveFileName: "unknown.png",
    givenNames: "ROHIT",
    id: "result-unknown",
    ocrStatus: "done",
    reviewStatus: "pending",
    source: "visual",
    surname: "VERMA",
    warnings: ["no_machine_readable_zone"],
  },
];

async function mountModal(onClose = () => undefined) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(<PassportNameScanModal jobCards={JOB_CARDS} onClose={onClose} open />)
  );
  await flushDialog();
  return {
    dialog: document.querySelector('[role="dialog"]'),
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
    expect(button(view.dialog, "Read names").disabled).toBe(true);
    await act(async () =>
      setValue(folder, " https://drive.google.com/drive/folders/folderAAAAAAAAAAAAAA ")
    );
    await act(async () => button(view.dialog, "Read names").click());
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
    await act(async () => button(view.dialog, "Read names").click());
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
    expect(button(view.dialog, "Apply selected names")).toBeUndefined();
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

    const ashaBox = dialog.querySelector('[aria-label="Apply the name read from asha.jpg"]');
    const unknownBox = dialog.querySelector('[aria-label="Apply the name read from unknown.png"]');
    expect(ashaBox.checked).toBe(true);
    expect(unknownBox.checked).toBe(false);
    expect(unknownBox.disabled).toBe(true);
    expect(dialog.querySelector('[aria-label="Apply the name read from big.png"]')).toBeNull();
    expect(button(dialog, "Apply selected names").textContent).toContain("(1)");

    await act(async () =>
      setValue(dialog.querySelector('[aria-label="Given names from asha.jpg"]'), "ASHA K")
    );
    await act(async () =>
      setValue(dialog.querySelector('[aria-label="Traveller for unknown.png"]'), "traveller-rohit")
    );
    expect(unknownBox.checked).toBe(true);
    expect(button(dialog, "Apply selected names").textContent).toContain("(2)");

    await act(async () => button(dialog, "Apply selected names").click());
    expect(mutationCalls).toEqual([
      {
        args: {
          items: [
            {
              givenNames: "ASHA K",
              resultId: "result-asha",
              surname: "VERMA",
              travellerId: "traveller-asha",
            },
            {
              givenNames: "ROHIT",
              resultId: "result-unknown",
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
