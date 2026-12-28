import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";

/** Anything to press in a row, apart from the button that opens its record. */
const ROW_CONTROLS = "tbody button:not([data-record-opener]), tbody [role=checkbox]";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/portal/passport",
});
let phone = false;
// The passport check has tests of its own; here nobody opens one.
mock.module("convex/react", () => ({ useAction: () => noopAsync, useMutation: () => noopAsync }));
let createRoot, PassportDocumentsView, PortalConfirmProvider, PortalToastProvider;

beforeAll(async () => {
  Object.assign(globalThis, {
    cancelAnimationFrame: clearTimeout,
    document: dom.window.document,
    Element: dom.window.Element,
    Event: dom.window.Event,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    HTMLElement: dom.window.HTMLElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    KeyboardEvent: dom.window.KeyboardEvent,
    MouseEvent: dom.window.MouseEvent,
    MutationObserver: dom.window.MutationObserver,
    Node: dom.window.Node,
    requestAnimationFrame: (callback) => setTimeout(callback, 0),
    window: dom.window,
  });
  dom.window.matchMedia = () => ({
    addEventListener: () => undefined,
    matches: phone,
    removeEventListener: () => undefined,
  });
  // Base UI and React read the window as they load.
  ({ createRoot } = await import("react-dom/client"));
  ({ PortalConfirmProvider } = await import("@/components/portal/PortalConfirmDialog"));
  ({ PortalToastProvider } = await import("@/components/portal/PortalToast"));
  ({ PassportDocumentsView } = await import("./PassportDocumentsView"));
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});
afterEach(() => {
  phone = false;
  document.body.replaceChildren();
});

const PERSONAL = { dateOfBirth: "1990-02-03", passportNumber: "Z1234567" };
const SCANNED = {
  ...PERSONAL,
  clientName: "Acme",
  fullName: "Asha Patel",
  hasPassportScan: true,
  id: "t-1",
  jobCode: "JC/1",
  passportExpiryDate: "2031-05-06",
  passportStatus: "Received",
  travelBatchReference: "Batch A",
};
const MANAGE = [P.VIEW_VISA, P.MANAGE_VISA, P.MANAGE_TRAVELLERS];
const noopAsync = async () => undefined;

async function mount({ canView = true, permissions = MANAGE, ...props } = {}) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <PortalToastProvider>
        <PortalConfirmProvider>
          <PassportDocumentsView
            canViewPassportScans={canView}
            deleteItem={noopAsync}
            deleteSelected={async () => true}
            encryptAndStorePassport={noopAsync}
            generateUploadUrl={noopAsync}
            getPassportDocument={noopAsync}
            has={(permission) => permissions.includes(permission)}
            removeManyTravellers={noopAsync}
            removePassport={noopAsync}
            removeTraveller={noopAsync}
            travellers={[SCANNED]}
            {...props}
          />
        </PortalConfirmProvider>
      </PortalToastProvider>
    )
  );
  return { container, unmount: () => act(async () => root.unmount()) };
}

/** The element once it is on screen. */
async function shown(selector, tries = 200) {
  const found = document.querySelector(selector);
  if (found || tries === 0) {
    return found;
  }
  await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
  return shown(selector, tries - 1);
}

describe("Passport Documents", () => {
  test("The menu tells the scan from the traveller, and the confirmation says what goes", async () => {
    const deleteItem = mock(noopAsync);
    const view = await mount({ deleteItem });
    const more = view.container.querySelector('tbody button[aria-label^="More actions"]');
    await act(() => {
      more.focus();
      more.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" }));
    });
    await shown('[role="menuitem"]');
    const items = [...document.querySelectorAll('[role="menuitem"]')];
    expect(items.map((item) => item.textContent)).toEqual(["Delete Document", "Delete traveller"]);
    await act(async () => items[1].click());
    const [label, , args, options] = deleteItem.mock.calls[0];
    expect([label, args]).toEqual(["Asha Patel", { travellerId: "t-1" }]);
    expect(options.confirmMessage).toContain("not only the passport");
    await view.unmount();
  });

  test("Someone who can only view gets the app note and no buttons", async () => {
    const view = await mount({ canView: false, permissions: [P.VIEW_VISA] });
    expect(view.container.querySelector("tbody").textContent).toContain(
      "Opens in the tour manager app during the trip"
    );
    expect(view.container.querySelector(ROW_CONTROLS)).toBeNull();
    await view.unmount();
  });

  test.each([false, true])(
    "Never shows passport details held by the row (phone: %p)",
    async (on) => {
      phone = on;
      const view = await mount();
      const html = view.container.innerHTML;
      expect(html).toContain("Asha Patel");
      for (const detail of ["Z1234567", "1990", "2031"]) {
        expect(html).not.toContain(detail);
      }
      if (on) {
        const cards = view.container.querySelector(".portal-record-cards").textContent;
        expect(cards).toContain("Decrypt & View");
        expect(cards).not.toContain("Batch A");
      }
      await view.unmount();
    }
  );

  test.each([true, false])(
    "The row's upload sends the file, then stores it or says why not (sent: %p)",
    async (sent) => {
      const store = mock(noopAsync);
      const sentTo = mock(async () => ({ json: async () => ({ storageId: "st-1" }), ok: sent }));
      const { fetch } = globalThis;
      globalThis.fetch = sentTo;
      try {
        const view = await mount({
          encryptAndStorePassport: store,
          generateUploadUrl: async () => "https://upload.test/scan",
          travellers: [{ ...SCANNED, hasPassportScan: false, passportStatus: "Pending" }],
        });
        const upload = [...view.container.querySelectorAll("tbody button")].find((one) =>
          one.textContent.startsWith("Upload")
        );
        await act(async () => upload.click());
        const input = await shown("#passport-file-input");
        const file = new File(["scan"], "scan.pdf", { type: "application/pdf" });
        Object.defineProperty(input, "files", { value: [file] });
        // jsdom's own check for a required file does not see the file given above.
        input.required = false;
        await act(async () =>
          input
            .closest("form")
            .dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }))
        );
        expect(sentTo.mock.calls[0][0]).toBe("https://upload.test/scan");
        const refused = document.body.textContent.includes(
          "Unable to upload this file. Try again."
        );
        const open = document.getElementById("passport-file-input") !== null;
        expect({ open, refused, stored: store.mock.calls.length }).toEqual(
          sent
            ? { open: false, refused: false, stored: 1 }
            : { open: true, refused: true, stored: 0 }
        );
        if (sent) {
          expect(store.mock.calls[0][0]).toMatchObject({
            fileName: "scan.pdf",
            mimeType: "application/pdf",
            tempStorageId: "st-1",
            travellerId: "t-1",
          });
        }
        await view.unmount();
      } finally {
        globalThis.fetch = fetch;
      }
    }
  );
});
