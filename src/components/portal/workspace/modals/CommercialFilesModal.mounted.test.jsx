// biome-ignore-all lint/performance/noJsxPropsBind: mounted test callbacks are intentionally local.
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act, useState } from "react";
import { aMoment, dialogIsGone, dialogIsIn, questionIsIn, until } from "../../portalTestWaits";

const fileRow = {
  attachmentId: "attachment-1",
  canDelete: true,
  canEditNote: true,
  canRestore: false,
  canRestoreHistory: false,
  category: "workingFile",
  createdAt: Date.UTC(2026, 7, 6),
  createdBy: "E2E Sales",
  fileKind: "attachment",
  fileName: "itinerary.pdf",
  fileSize: 1200,
  id: "file-1",
  lifecycle: "active",
  mimeType: "application/pdf",
  readOnly: false,
  sourceCode: "Q-0043",
  sourceId: "query-1",
  sourceLabel: "Q-0043",
  sourceType: "query",
  teamArea: "sales",
  teamLabel: "Sales",
  uploaderTeam: "Sales",
};
const sourceOption = {
  code: "Q-0043",
  id: "query-1",
  label: "Q-0043",
  sourceType: "query",
  teamAreas: ["sales"],
};
const queryResult = {
  items: [fileRow],
  nextCursor: null,
  sourceOptions: [sourceOption],
  total: 1,
  writableSources: [sourceOption],
};
const asyncNoop = async () => undefined;
let currentQueryResult = queryResult;
let currentAction = asyncNoop;
/** Answers whichever command is sent, for example with a refusal. */
let answerCommand = asyncNoop;
const currentMutation = (args) => answerCommand(args);

mock.module("convex/react", () => ({
  useAction: () => currentAction,
  useMutation: () => currentMutation,
  usePaginatedQuery: () => ({ results: [], status: "Exhausted" }),
  useQuery: () => currentQueryResult,
}));

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citiusholidays.com/portal",
});

let CommercialFilesModal;
let createRoot;
let PortalConfirmProvider;
let PortalToastProvider;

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
  ({ PortalConfirmProvider } = await import("@/components/portal/PortalConfirmDialog"));
  ({ PortalToastProvider } = await import("@/components/portal/PortalToast"));
  ({ CommercialFilesModal } = await import("./CommercialFilesModal"));
});

afterEach(() => {
  currentQueryResult = queryResult;
  currentAction = asyncNoop;
  answerCommand = asyncNoop;
  document.body.replaceChildren();
});
afterAll(() => dom.window.close());

const fieldLabelled = (scope, text) => {
  const label = [...scope.querySelectorAll("label")].find(
    (candidate) => candidate.textContent.trim() === text
  );
  return label ? document.getElementById(label.htmlFor) : null;
};
const buttonNamed = (scope, text) =>
  [...scope.querySelectorAll("button")].find((button) => button.textContent.trim() === text);

function Harness({ onClose }) {
  const [modal, setModal] = useState(null);
  const show = () => setModal("commercialFiles");
  const close = () => {
    onClose();
    setModal(null);
  };
  return (
    <PortalToastProvider>
      <PortalConfirmProvider>
        <button data-testid="commercial-opener" onClick={show} type="button">
          Manage files
        </button>
        <CommercialFilesModal
          close={close}
          form={{ entityId: "query-1", entryPoint: "query" }}
          modal={modal}
        />
      </PortalConfirmProvider>
    </PortalToastProvider>
  );
}

describe("CommercialFilesModal", () => {
  test("Opens in the side panel and stays there around a question", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    let closeCount = 0;
    const recordClose = () => {
      closeCount += 1;
    };
    await act(async () => root.render(<Harness onClose={recordClose} />));
    const opener = container.querySelector('[data-testid="commercial-opener"]');
    opener.focus();
    await act(async () => opener.click());
    await until(dialogIsIn);

    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.className).toContain("portal-drawer-wide");
    expect(dialog?.parentElement.className).toContain("z-[80]");
    expect(dialog?.hasAttribute("data-starting-style")).toBe(false);
    expect(dialog?.textContent).toContain("Commercial Files");
    expect(dialog?.textContent).toContain("itinerary.pdf");
    expect(dialog?.textContent).toContain("Uploaded by Sales - E2E Sales");
    expect(dialog?.contains(document.activeElement)).toBe(true);

    const uploadNote = fieldLabelled(dialog, "Upload note (optional)");
    expect(uploadNote?.type).toBe("text");
    act(() => {
      uploadNote.value = "Draft upload note";
      uploadNote.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(uploadNote.value).toBe("Draft upload note");

    const editNoteButton = dialog.querySelector('button[aria-label="Edit note for itinerary.pdf"]');
    await act(async () => editNoteButton.click());
    const editNote = dialog.querySelector('input[aria-label="Edit note for itinerary.pdf"]');
    expect(editNote?.type).toBe("text");
    expect(editNote).not.toBe(uploadNote);
    act(() => {
      editNote.value = "Supplier revisions";
      editNote.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const saveNoteButton = [...dialog.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "Save note"
    );
    await act(async () => saveNoteButton.click());
    expect(dialog.querySelector('input[aria-label="Edit note for itinerary.pdf"]')).toBeNull();

    const deleteButton = dialog.querySelector('button[aria-label="Delete itinerary.pdf"]');
    await act(async () => deleteButton.click());
    await until(questionIsIn);
    const alert = document.querySelector('[role="alertdialog"]');
    expect(alert?.textContent).toContain("Delete commercial file");
    expect(document.activeElement?.textContent).toBe("Cancel");

    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
    });
    await until(dialogIsIn);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(document.querySelector('[role="dialog"]')).toBe(dialog);
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(deleteButton.getAttribute("data-tabindex")).toBe("0");

    const backdrop = document.querySelector('[class*="--portal-scrim"]');
    act(() => {
      backdrop.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      backdrop.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await until(() => dialogIsGone(opener));
    expect(closeCount).toBe(1);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(opener);

    await act(async () => opener.click());
    await until(dialogIsIn);
    const reopenedDialog = document.querySelector('[role="dialog"]');
    const reopenedUploadNote = fieldLabelled(reopenedDialog, "Upload note (optional)");
    expect(reopenedUploadNote.value).toBe("");

    await act(async () => root.unmount());
    container.remove();
  });

  test("A refused note is told beside the note, once, and Save note then keeps it", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(<Harness onClose={() => undefined} />));
    await act(async () => container.querySelector('[data-testid="commercial-opener"]').click());
    await until(dialogIsIn);
    const dialog = document.querySelector('[role="dialog"]');
    await act(async () =>
      dialog.querySelector('button[aria-label="Edit note for itinerary.pdf"]').click()
    );
    const note = dialog.querySelector('input[aria-label="Edit note for itinerary.pdf"]');
    act(() => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set.call(
        note,
        "Mine"
      );
      note.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const sent = [];
    let refuse;
    const message = "“Note” is now Theirs. Check it, then save again to keep it.";
    answerCommand = ({ seen }) => {
      sent.push(seen);
      return sent.length === 1
        ? new Promise((resolve) => {
            refuse = () => resolve({ changedMeanwhile: { message, now: { note: "Theirs" } } });
          })
        : Promise.resolve();
    };
    await act(async () => buttonNamed(dialog, "Save note").click());
    // It is on its way: words typed now would not be in it, and a second press would send it twice.
    expect(note.matches(":disabled")).toBe(true);
    expect(buttonNamed(dialog, "Saving…").matches(":disabled")).toBe(true);
    await act(async () => refuse());
    expect(note.matches(":disabled")).toBe(false);
    expect(dialog.querySelector('[role="alert"]')?.textContent).toBe(message);
    expect(document.querySelectorAll("[data-sonner-toast]")).toHaveLength(0);
    expect(note.value).toBe("Mine");
    await act(async () => buttonNamed(dialog, "Save note").click());
    expect(sent).toEqual([{ note: "" }, { note: "Theirs" }]);
    expect(document.body.textContent).not.toContain(message);
    await act(async () => root.unmount());
    container.remove();
  });

  test("Asks before closing over an edited file note, but not over an untouched one", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const closes = [];
    await act(async () => root.render(<Harness onClose={() => closes.push("closed")} />));
    await act(async () => container.querySelector('[data-testid="commercial-opener"]').click());
    await until(dialogIsIn);
    const dialog = document.querySelector('[role="dialog"]');
    const close = dialog.querySelector('[aria-label="Close Commercial Files"]');
    const clickInAlert = async (label) => {
      const alert = document.querySelector('[role="alertdialog"]');
      const button = [...alert.querySelectorAll("button")].find(
        (candidate) => candidate.textContent.trim() === label
      );
      await act(async () => button.click());
      await until(dialogIsIn);
    };

    await act(async () =>
      dialog.querySelector('button[aria-label="Edit note for itinerary.pdf"]').click()
    );
    const note = dialog.querySelector('input[aria-label="Edit note for itinerary.pdf"]');
    const setValue = Object.getOwnPropertyDescriptor(
      dom.window.HTMLInputElement.prototype,
      "value"
    ).set;
    act(() => {
      setValue.call(note, "Supplier revisions");
      note.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => close.click());
    await until(questionIsIn);
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
      "Discard changes?"
    );
    await clickInAlert("Keep editing");
    expect(closes).toEqual([]);
    expect(note.value).toBe("Supplier revisions");

    act(() => {
      setValue.call(note, "");
      note.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => close.click());
    await until(() => dialogIsGone());
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(closes).toEqual(["closed"]);

    await act(async () => root.unmount());
    container.remove();
  });

  test("Escape closes it and gives focus back, but asks first over a note that is not saved", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const closes = [];
    await act(async () => root.render(<Harness onClose={() => closes.push("closed")} />));
    const opener = container.querySelector('[data-testid="commercial-opener"]');
    const pressEscape = () =>
      act(() => {
        document.activeElement.dispatchEvent(
          new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Escape" })
        );
      });
    opener.focus();
    await act(async () => opener.click());
    await until(dialogIsIn);
    pressEscape();
    await until(() => dialogIsGone(opener));
    expect(closes).toEqual(["closed"]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(opener);

    await act(async () => opener.click());
    await until(dialogIsIn);
    await act(async () =>
      buttonNamed(document.querySelector('[role="dialog"]'), "Add files").click()
    );
    const note = document.querySelector('[placeholder="Optional note or description"]');
    act(() => {
      note.focus();
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set.call(
        note,
        "Supplier revisions"
      );
      note.dispatchEvent(new Event("input", { bubbles: true }));
    });
    pressEscape();
    await until(questionIsIn);
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
      "Discard changes?"
    );
    pressEscape();
    await until(dialogIsIn);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(note.isConnected).toBe(true);
    expect(note.value).toBe("Supplier revisions");
    expect(closes).toEqual(["closed"]);

    await act(async () => root.unmount());
    container.remove();
  });

  test("Keeps a chosen file while the upload form is closed, and asks before losing it", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const closes = [];
    await act(async () => root.render(<Harness onClose={() => closes.push("closed")} />));
    await act(async () => container.querySelector('[data-testid="commercial-opener"]').click());
    await until(dialogIsIn);
    const dialog = document.querySelector('[role="dialog"]');
    const input = dialog.querySelector('input[type="file"]');
    expect(input.closest("[hidden]")).not.toBeNull();

    const toggle = buttonNamed(dialog, "Add files");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await act(async () => toggle.click());
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(input.closest("[hidden]")).toBeNull();
    Object.defineProperty(input, "files", {
      configurable: true,
      value: [new dom.window.File(["x"], "rates.pdf", { type: "application/pdf" })],
    });
    await act(async () => input.dispatchEvent(new dom.window.Event("change", { bubbles: true })));
    expect(dialog.textContent).toContain("1 file ready to add to Q-0043, Sales");

    await act(async () => buttonNamed(dialog, "Hide upload").click());
    await act(async () => buttonNamed(dialog, "Done").click());
    await until(questionIsIn);
    const question = document.querySelector('[role="alertdialog"]');
    expect(question?.textContent).toContain("Discard changes?");
    expect(closes).toEqual([]);
    await act(async () => buttonNamed(question, "Discard changes").click());
    await until(() => dialogIsGone());
    expect(closes).toEqual(["closed"]);

    await act(async () => root.unmount());
    container.remove();
  });

  test("Stays open while files upload, and says so when an upload fails", async () => {
    let failUpload;
    currentAction = () =>
      new Promise((_resolve, reject) => {
        failUpload = reject;
      });
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const closes = [];
    await act(async () => root.render(<Harness onClose={() => closes.push("closed")} />));
    await act(async () => container.querySelector('[data-testid="commercial-opener"]').click());
    const dialog = () => document.querySelector('[role="dialog"]');
    await until(dialog);
    await act(async () => buttonNamed(dialog(), "Add files").click());
    const input = dialog().querySelector('input[type="file"]');
    Object.defineProperty(input, "files", {
      configurable: true,
      value: [new dom.window.File(["x"], "rates.pdf", { type: "application/pdf" })],
    });
    await act(async () => input.dispatchEvent(new dom.window.Event("change", { bubbles: true })));
    await act(async () => buttonNamed(dialog(), "Upload files").click());
    expect(buttonNamed(dialog(), "Uploading…")).toBeDefined();

    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
    });
    await aMoment();
    expect(closes).toEqual([]);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(buttonNamed(dialog(), "Done").disabled).toBe(true);
    expect(dialog().querySelector('[aria-label="Close Commercial Files"]').disabled).toBe(true);

    await act(async () => failUpload(new Error("Unable to upload rates.pdf. Try again.")));
    expect(dialog().querySelector('[role="alert"]')?.textContent).toBe(
      "Unable to upload rates.pdf. Try again."
    );
    expect(buttonNamed(dialog(), "Done").disabled).toBe(false);
    await act(async () => root.unmount());
    container.remove();
  });

  test("Groups files by team and source and explains read-only access", async () => {
    currentQueryResult = {
      items: [
        fileRow,
        { ...fileRow, fileName: "rates.xlsx", id: "file-2" },
        {
          ...fileRow,
          fileName: "contract.pdf",
          id: "file-3",
          sourceId: "proposal-1",
          sourceLabel: "P-0012",
          sourceType: "proposal",
          teamArea: "contracting",
          teamLabel: "Contracting",
        },
      ],
      nextCursor: null,
      sourceOptions: [sourceOption],
      total: 3,
      writableSources: [],
    };
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(<Harness onClose={() => undefined} />));
    await act(async () => container.querySelector('[data-testid="commercial-opener"]').click());
    await until(dialogIsIn);

    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain(
      "You have read-only access to the linked sources. Files can still be viewed or downloaded below."
    );
    expect(fieldLabelled(dialog, "Upload note (optional)")).toBeNull();
    expect([...dialog.querySelectorAll("h3")].map((heading) => heading.textContent)).toEqual([
      "Sales · Q-0043",
      "Contracting · P-0012",
    ]);
    expect(dialog?.textContent).toContain("3 files in this view");

    await act(async () => root.unmount());
    container.remove();
  });

  test("Asks before a new source, team area or category clears the chosen files, then returns to that list", async () => {
    const proposal = {
      code: "P-0007",
      id: "proposal-1",
      label: "P-0007",
      sourceType: "proposal",
      teamAreas: ["contracting", "sales"],
    };
    currentQueryResult = { ...queryResult, writableSources: [proposal, sourceOption] };
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(<Harness onClose={asyncNoop} />));
    await act(async () => container.querySelector('[data-testid="commercial-opener"]').click());
    await until(dialogIsIn);
    const dialog = document.querySelector('[role="dialog"]');
    await act(async () => buttonNamed(dialog, "Add files").click());

    const question = () => document.querySelector('[role="alertdialog"]');
    const options = () => [...document.querySelectorAll('[role="option"]')];
    const focused = () => document.activeElement?.getAttribute("data-field-label") ?? "nothing";
    const choose = async (label, option) => {
      const field = fieldLabelled(dialog, label);
      await act(async () => {
        field.focus();
        field.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" }));
        await Promise.resolve();
      });
      const findChoice = () =>
        options().find((candidate) => candidate.textContent.trim() === option);
      await until(findChoice);
      const choice = findChoice();
      act(() => {
        choice.focus();
        choice.click();
      });
      await until(() => field.getAttribute("aria-expanded") === "false");
    };
    const chooseFile = async () => {
      const input = dialog.querySelector('input[type="file"]');
      Object.defineProperty(input, "files", {
        configurable: true,
        value: [new dom.window.File(["x"], "rates.pdf", { type: "application/pdf" })],
      });
      await act(async () => input.dispatchEvent(new dom.window.Event("change", { bubbles: true })));
    };
    const answer = async (name) => {
      await until(question);
      expect(question()?.textContent).toContain("Discard chosen files?");
      await act(async () => buttonNamed(question(), name).click());
      await until(() => !question());
    };

    await choose("Upload source", "P-0007");
    expect(question()).toBeNull();
    const changes = [
      ["Upload team area", "Sales", "Contracting"],
      ["Upload category", "Proposal Doc (PDF)", "Working File"],
      ["Upload source", "Q-0043", "P-0007"],
    ];
    for (const [label, next, before] of changes) {
      // biome-ignore lint/performance/noAwaitInLoops: each question must be answered before the next.
      await chooseFile();
      await choose(label, next);
      await answer("Keep files");
      expect(dialog.textContent).toContain("rates.pdf");
      expect(fieldLabelled(dialog, label).textContent).toContain(before);
      await until(() => focused() === label);
      expect(focused()).toBe(label);
      await choose(label, next);
      await answer("Discard files");
      expect(dialog.textContent).not.toContain("rates.pdf");
      expect(fieldLabelled(dialog, label).textContent).toContain(next);
      await until(() => focused() === label);
      expect(focused()).toBe(label);
    }
    await act(async () => root.unmount());
    container.remove();
  }, 30_000);
});
