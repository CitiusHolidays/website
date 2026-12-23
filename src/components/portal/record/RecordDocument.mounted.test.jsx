// biome-ignore-all lint/suspicious/useAwait: React act callbacks intentionally flush synchronously.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act, useState } from "react";
import { dialogIsGone, dialogIsIn, until } from "../portalTestWaits";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citius.test/portal",
});

/** How long a window waits for a button to come back to. Here that wait never ends. */
const PATIENCE_MS = 250;
let parts;
let root;
let host;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const { window } = dom;
  for (const name of [
    "document",
    "Element",
    "Event",
    "HTMLElement",
    "KeyboardEvent",
    "MouseEvent",
    "MutationObserver",
    "Node",
  ]) {
    globalThis[name] = window[name];
  }
  globalThis.window = window;
  globalThis.PointerEvent = window.PointerEvent ?? window.MouseEvent;
  globalThis.getComputedStyle = window.getComputedStyle;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = (frame) => clearTimeout(frame);
  const startTimer = window.setTimeout.bind(window);
  window.setTimeout = (callback, delay) =>
    delay === PATIENCE_MS ? 0 : startTimer(callback, delay);
  const loaded = await Promise.all([
    import("react-dom/client"),
    import("@/components/ui/application-dialog"),
    import("./RecordDocument"),
  ]);
  parts = Object.assign({}, ...loaded);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
afterAll(() => dom.window.close());

/** Saves first, then asks: the day plan's "Review and publish". */
function PressThatWaits({ save }) {
  const { ControlledDialog, ControlledDialogClose, ControlledDialogTitle, RecordActionButton } =
    parts;
  const [open, setOpen] = useState(false);
  const review = async () => {
    await save();
    setOpen(true);
  };
  return (
    <>
      <RecordActionButton
        action={{ id: "publish", label: "Publish", onSelect: review, pendingLabel: "Saving…" }}
      />
      <ControlledDialog onOpenChange={setOpen} open={open} triggerless>
        <ControlledDialogTitle>Publish the plan?</ControlledDialogTitle>
        <ControlledDialogClose>Cancel</ControlledDialogClose>
      </ControlledDialog>
    </>
  );
}

async function mount(save) {
  host = document.body.appendChild(document.createElement("div"));
  root = parts.createRoot(host);
  await act(async () => root.render(<PressThatWaits save={save} />));
  return host.querySelector("button");
}

/** Chrome's next frame: a button that is `disabled` loses the focus. jsdom leaves it there. */
const nextFrame = () =>
  act(async () => {
    if (document.activeElement.disabled) {
      const other = document.body.appendChild(document.createElement("button"));
      other.focus();
      other.remove();
    }
  });

test("A press that waits opens its window at once and gets the focus back", async () => {
  let finish;
  const publish = await mount(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  await act(async () => {
    publish.focus();
    publish.click();
  });
  await nextFrame();
  expect(document.activeElement).toBe(publish);
  expect(publish.textContent).toBe("Saving…");
  expect(publish.getAttribute("aria-busy")).toBe("true");
  expect(publish.getAttribute("aria-disabled")).toBe("true");

  await act(async () => finish());
  await until(dialogIsIn);
  await act(async () => document.querySelector('[role="dialog"] button').click());
  await until(() => dialogIsGone(publish));
  expect(document.activeElement).toBe(publish);
  expect(publish.getAttribute("aria-disabled")).not.toBe("true");
});

test("A second press while the first one runs does nothing", async () => {
  let finish;
  let saves = 0;
  const publish = await mount(() => {
    saves += 1;
    return new Promise((resolve) => {
      finish = resolve;
    });
  });
  publish.focus();
  await act(async () => publish.click());
  await act(async () => publish.click());
  expect(saves).toBe(1);
  await act(async () => finish());
  await until(dialogIsIn);
});
