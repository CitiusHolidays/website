// biome-ignore-all lint/performance/noJsxPropsBind: mounted test callbacks are intentionally local.
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act, useState } from "react";
import { dialogIsGone, dialogIsIn, until } from "../../portalTestWaits";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citiusholidays.com/portal",
});

let createRoot;
let ImportReconciliationModal;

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
  ({ ImportReconciliationModal } = await import("./ImportReconciliationModal"));
});

afterEach(() => document.body.replaceChildren());
afterAll(() => dom.window.close());

function Harness({ onBack, onClose }) {
  const [open, setOpen] = useState(false);
  const show = () => setOpen(true);
  const close = () => {
    onClose();
    setOpen(false);
  };
  return (
    <>
      <button data-testid="reconciliation-opener" onClick={show} type="button">
        Show reconciliation
      </button>
      <ImportReconciliationModal
        jobCode="JC-0001-NS"
        onBack={onBack}
        onClose={close}
        open={open}
        roomSummaryText="Twin: 2"
        rows={[
          {
            disposition: "created",
            message: "Created",
            rowNumber: 2,
            travellerName: "Asha Rao",
          },
        ]}
        summary={{ created: 1, failed: 0, total: 1, updated: 0 }}
      />
    </>
  );
}

describe("ImportReconciliationModal", () => {
  test("The arrow goes back to the import, and does not close it as Done does", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const went = [];
    await act(async () =>
      root.render(
        <Harness onBack={() => went.push("import")} onClose={() => went.push("closed")} />
      )
    );
    const opener = container.querySelector('[data-testid="reconciliation-opener"]');
    opener.focus();
    await act(async () => opener.click());
    await until(dialogIsIn);
    const arrow = document.querySelector('[role="dialog"] button[aria-label="Back to import"]');
    await act(async () => arrow.click());
    expect(went).toEqual(["import"]);
    await act(async () => root.unmount());
    container.remove();
  });

  test("After the arrow the focus is in the import, on its first field", async () => {
    const { ImportModalShell } = await import("./spreadsheetModalShell");
    function Import() {
      const [open, setOpen] = useState(false);
      const [sent, setSent] = useState(false);
      const upload = () => {
        setSent(true);
        setTimeout(() => setOpen(true), 50);
      };
      return (
        <ImportModalShell
          actions={
            // It is off from the press on, so the browser drops the focus and nothing can take it back.
            <button disabled={sent} id="upload" onClick={upload} type="button">
              Upload
            </button>
          }
          close={() => undefined}
          inFront={
            <ImportReconciliationModal
              onBack={() => setOpen(false)}
              onClose={() => setOpen(false)}
              open={open}
              rows={[]}
            />
          }
          open
          title="Import"
        >
          <button
            aria-controls="jobs"
            aria-expanded="false"
            id="job-card"
            role="combobox"
            type="button"
          >
            Job Card
          </button>
        </ImportModalShell>
      );
    }
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(<Import />));
    const arrow = () => document.querySelector('button[aria-label="Back to import"]');
    await until(dialogIsIn);
    const uploadButton = document.querySelector("#upload");
    uploadButton.focus();
    await act(async () => uploadButton.click());
    await until(() => arrow() !== null);
    await act(async () => arrow().click());
    await until(() => arrow() === null && document.activeElement?.id === "job-card");
    expect(document.activeElement?.id).toBe("job-card");
    await act(async () => root.unmount());
    container.remove();
  });

  test("A shorter report after a paged one lists all its rows", async () => {
    const reportRows = (count) =>
      Array.from({ length: count }, (_, index) => ({
        disposition: "created",
        message: "",
        rowNumber: index + 2,
        travellerName: `Guest ${index + 1}`,
      }));
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const show = (open, count) =>
      act(async () =>
        root.render(
          <ImportReconciliationModal
            onBack={() => undefined}
            onClose={() => undefined}
            open={open}
            rows={reportRows(count)}
          />
        )
      );
    const listed = () => document.querySelectorAll('[role="dialog"] tbody tr').length;
    await show(true, 60);
    await until(dialogIsIn);
    expect(listed()).toBe(50);
    const next = [...document.querySelectorAll('[role="dialog"] button')].find(
      (button) => button.textContent === "Next"
    );
    await act(async () => next.click());
    expect(listed()).toBe(10);
    // "Back to import" only closes the report: the import and this window stay mounted.
    await show(false, 0);
    await until(() => dialogIsGone());
    await show(true, 5);
    await until(dialogIsIn);
    expect(listed()).toBe(5);
    await act(async () => root.unmount());
    container.remove();
  });

  test("Takes the panel over from the import, and closes on Escape and a click outside", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    let closeCount = 0;
    const recordClose = () => {
      closeCount += 1;
    };
    await act(async () => root.render(<Harness onClose={recordClose} />));
    const opener = container.querySelector('[data-testid="reconciliation-opener"]');
    opener.focus();
    await act(async () => opener.click());
    await until(dialogIsIn);

    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.className).toContain("portal-drawer-wide");
    expect(dialog?.parentElement.className).toContain("z-[80]");
    expect(dialog?.querySelector('button[aria-label="Back to import"]')).not.toBeNull();
    expect(dialog?.textContent).toContain("What the upload did");
    expect(dialog?.textContent).toContain("JC-0001-NS");
    expect(dialog?.textContent).toContain("Download CSV");
    expect(dialog?.textContent).toContain("Done");
    expect(dialog?.contains(document.activeElement)).toBe(true);

    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
    });
    await until(() => dialogIsGone(opener));
    expect(closeCount).toBe(1);
    expect(document.activeElement).toBe(opener);

    await act(async () => opener.click());
    await until(dialogIsIn);
    const backdrop = document.querySelector(".portal-record-scrim");
    act(() => {
      backdrop.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      backdrop.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await until(() => dialogIsGone(opener));
    expect(closeCount).toBe(2);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(opener);

    await act(async () => opener.click());
    await until(dialogIsIn);
    const reopened = document.querySelector('[role="dialog"]');
    const done = [...reopened.querySelectorAll("button")].find(
      (button) => button.textContent === "Done"
    );
    await act(async () => done.click());
    await until(() => dialogIsGone(opener));
    expect(closeCount).toBe(3);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(opener);

    await act(async () => opener.click());
    await until(dialogIsIn);
    await act(async () =>
      document.querySelector('[role="dialog"] button[aria-label="Close dialog"]').click()
    );
    await until(() => dialogIsGone(opener));
    expect(closeCount).toBe(4);
    expect(document.activeElement).toBe(opener);

    await act(async () => root.unmount());
    container.remove();
  });
});
