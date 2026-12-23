// biome-ignore-all lint/performance/noJsxPropsBind: mounted test callbacks are intentionally local.
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act, useState } from "react";
import { aMoment, dialogIsGone, dialogIsIn, questionIsIn, until } from "../../portalTestWaits";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citiusholidays.com/portal",
});

let createRoot;
let PassportUploadModal;
let PortalConfirmProvider;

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
  ({ PassportUploadModal } = await import("./PassportUploadModal"));
  ({ PortalConfirmProvider } = await import("@/components/portal/PortalConfirmDialog"));
});

afterEach(() => document.body.replaceChildren());
afterAll(() => dom.window.close());

function Harness({ isUploading, onClose }) {
  const [traveller, setTraveller] = useState(null);
  const [passportForm, setPassportForm] = useState({
    dateOfBirth: "",
    expiryDate: "",
    nationality: "",
    number: "",
  });
  const show = () => setTraveller({ fullName: "Asha Rao", id: "traveller-1" });
  const close = () => {
    onClose();
    setTraveller(null);
  };
  return (
    <>
      <button data-testid="passport-opener" onClick={show} type="button">
        Upload passport
      </button>
      <PassportUploadModal
        isUploading={isUploading}
        onClose={close}
        onSubmit={(event) => event.preventDefault()}
        passportForm={passportForm}
        setPassportForm={setPassportForm}
        uploadError=""
        uploadTraveller={traveller}
      />
    </>
  );
}

async function openPassport(root, isUploading, onClose) {
  await act(async () =>
    root.render(
      <PortalConfirmProvider>
        <Harness isUploading={isUploading} onClose={onClose} />
      </PortalConfirmProvider>
    )
  );
  const opener = document.querySelector('[data-testid="passport-opener"]');
  opener.focus();
  await act(async () => opener.click());
  await until(dialogIsIn);
  return { dialog: document.querySelector('[role="dialog"]'), opener };
}

describe("PassportUploadModal", () => {
  test("Preserves geometry, action order, and nondismissible outside/Escape policy", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    let closeCount = 0;
    const view = await openPassport(root, false, () => {
      closeCount += 1;
    });

    expect(view.dialog?.className).toContain("max-w-lg");
    expect(view.dialog?.className).not.toContain("max-h-");
    expect(view.dialog?.parentElement.className).toContain("z-[90]");
    expect(view.dialog?.textContent).toContain("Upload & Encrypt Passport: Asha Rao");
    expect(view.dialog?.textContent).toContain("Passport Scan File");
    const buttons = [...view.dialog.querySelectorAll("button")].map((button) =>
      button.textContent.trim()
    );
    expect(buttons.at(-2)).toBe("Cancel");
    expect(buttons.at(-1)).toBe("Encrypt & Upload");
    expect(view.dialog?.contains(document.activeElement)).toBe(true);

    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
    });
    await aMoment();
    const backdrop = document.querySelector('[class*="bg-slate-950/65"]');
    act(() => {
      backdrop.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      backdrop.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await aMoment();
    expect(closeCount).toBe(0);
    expect(document.querySelector('[role="dialog"]')).toBe(view.dialog);

    const cancel = [...view.dialog.querySelectorAll("button")].find(
      (button) => button.textContent === "Cancel"
    );
    await act(async () => cancel.click());
    await until(() => dialogIsGone(view.opener));
    expect(closeCount).toBe(1);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(view.opener);

    await act(async () => root.unmount());
    container.remove();
  });

  test("Asks before closing with a chosen scan or a half-typed date", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    let closeCount = 0;
    const { dialog } = await openPassport(root, false, () => {
      closeCount += 1;
    });
    const cancel = [...dialog.querySelectorAll("button")].find(
      (button) => button.textContent === "Cancel"
    );
    const input = dialog.querySelector("#passport-file-input");
    Object.defineProperty(input, "files", {
      configurable: true,
      value: [{ name: "passport.pdf" }],
    });
    await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
    await act(async () => cancel.click());
    await until(questionIsIn);
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
      "Discard changes?"
    );
    await act(async () => document.querySelector('[data-testid="portal-confirm-cancel"]').click());
    await until(dialogIsIn);
    expect(closeCount).toBe(0);
    expect(document.querySelector('[role="dialog"]')).toBe(dialog);

    Object.defineProperty(input, "files", { configurable: true, value: [] });
    await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
    const expiry = dialog.querySelector("#passport-expiry");
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set.call(
      expiry,
      "12/0"
    );
    await act(async () => expiry.dispatchEvent(new Event("input", { bubbles: true })));
    await act(async () => cancel.click());
    await until(questionIsIn);
    await act(async () => document.querySelector('[data-testid="portal-confirm-submit"]').click());
    await until(() => dialogIsGone());
    expect(closeCount).toBe(1);
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    await act(async () => root.unmount());
    container.remove();
  });

  test("Keeps only the header Close available while encryption is pending", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    let closeCount = 0;
    const view = await openPassport(root, true, () => {
      closeCount += 1;
    });
    const buttons = [...view.dialog.querySelectorAll("button")];
    const close = buttons.find((button) => button.textContent === "Close");
    const cancel = buttons.find((button) => button.textContent === "Cancel");
    const submit = buttons.find((button) => button.textContent.includes("Encrypting & Saving"));
    expect(close.disabled).toBe(false);
    expect(cancel.disabled).toBe(true);
    expect(submit.disabled).toBe(true);

    await act(async () => close.click());
    await until(() => dialogIsGone(view.opener));
    expect(closeCount).toBe(1);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(view.opener);

    await act(async () => root.unmount());
    container.remove();
  });
});
