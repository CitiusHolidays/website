import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citiusholidays.com/portal/settings?tab=integrations",
});

let connectionStatus;
let currentSearch = "";
const actionCalls = [];
const actionResults = new Map();

mock.module("next/navigation", () => ({
  usePathname: () => "/portal/settings",
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
  useSearchParams: () => new URLSearchParams(currentSearch),
}));

mock.module("@convex/_generated/api", () => ({
  api: {
    crm: {
      googleDriveConnection: { getConnectionStatus: "getConnectionStatus" },
      googleDriveConnectionActions: {
        disconnect: "disconnect",
        retryRevocations: "retryRevocations",
        startConnection: "startConnection",
      },
    },
  },
}));

mock.module("convex/react", () => ({
  useAction: (reference) => (args) => {
    actionCalls.push({ args, reference });
    return Promise.resolve(actionResults.get(reference));
  },
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useQuery: () => connectionStatus,
}));

let createRoot;
let GoogleDriveConnectionPanel;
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
  ({ createRoot } = await import("react-dom/client"));
  ({ PortalConfirmProvider } = await import("@/components/portal/PortalConfirmDialog"));
  ({ PortalToastProvider } = await import("@/components/portal/PortalToast"));
  ({ GoogleDriveConnectionPanel } = await import("./GoogleDriveConnectionPanel"));
});

beforeEach(() => {
  actionCalls.length = 0;
  actionResults.clear();
  currentSearch = "";
});
afterEach(() => document.body.replaceChildren());
afterAll(() => dom.window.close());

const flush = () => act(async () => new Promise((resolve) => setTimeout(resolve, 350)));

async function mountPanel() {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <PortalToastProvider>
        <PortalConfirmProvider>
          <GoogleDriveConnectionPanel />
        </PortalConfirmProvider>
      </PortalToastProvider>
    )
  );
  return {
    container,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

const findButton = (root, text) =>
  [...root.querySelectorAll("button")].find((item) => item.textContent.includes(text));

describe("GoogleDriveConnectionPanel", () => {
  test("says Drive is not set up, without a connect button, when the client is missing", async () => {
    connectionStatus = { state: "not_configured" };
    const view = await mountPanel();
    expect(view.container.textContent).toContain("Not set up");
    expect(view.container.textContent).toContain("not set up for this CRM yet");
    expect(view.container.textContent).toContain("ENCRYPTION_KEY");
    expect(findButton(view.container, "Connect")).toBeUndefined();
    await view.unmount();
  });

  test("shows the connected account and Google's outcome, never a token", async () => {
    currentSearch = "tab=integrations&googleDrive=connected";
    connectionStatus = {
      accountEmail: "crm-drive@citius.example",
      connectedAt: Date.UTC(2026, 11, 1, 9, 30),
      connectedByName: "Synthetic Admin",
      scopes: [],
      state: "connected",
    };
    const view = await mountPanel();
    const text = view.container.textContent;
    expect(text).toContain("Google Drive is connected.");
    expect(text).toContain("crm-drive@citius.example");
    expect(text).toContain("by Synthetic Admin");
    expect(findButton(view.container, "Connect a different account")).toBeDefined();
    await view.unmount();
  });

  test("asks for reconnection and confirms before disconnecting", async () => {
    connectionStatus = {
      accountEmail: "crm-drive@citius.example",
      connectedAt: 1,
      connectedByName: "Synthetic Admin",
      scopes: [],
      state: "needs_reconnect",
    };
    const view = await mountPanel();
    expect(view.container.textContent).toContain("Needs reconnecting");
    expect(view.container.textContent).toContain("Connect again to resume");
    await act(async () => findButton(view.container, "Disconnect").click());
    await flush();
    expect(document.body.textContent).toContain("Disconnect the CRM Google account?");
    expect(document.body.textContent).toContain("Hold to disconnect");
    expect(actionCalls).toEqual([]);
    await view.unmount();
  });

  test("while Google has not confirmed a revoke, scans pause and an Admin can retry", async () => {
    connectionStatus = {
      accountEmail: "crm-drive@citius.example",
      connectedAt: 1,
      connectedByName: "Synthetic Admin",
      pendingRevocations: 0,
      revokeAttempts: 2,
      scopes: [],
      state: "revoke_pending",
    };
    actionResults.set("retryRevocations", { attempted: 1, revoked: 1 });
    const view = await mountPanel();
    const text = view.container.textContent;
    expect(text).toContain("Disconnecting");
    expect(text).toContain("has not confirmed removing the CRM's access yet after 2 tries");
    expect(text).toContain("crm-drive@citius.example");
    expect(findButton(view.container, "Disconnect")).toBeUndefined();
    await act(async () => findButton(view.container, "Retry removing access").click());
    expect(actionCalls).toEqual([{ args: {}, reference: "retryRevocations" }]);
    await view.unmount();
  });

  test("counts earlier sign-ins still waiting for Google to confirm their revoke", async () => {
    connectionStatus = {
      accountEmail: "other-drive@citius.example",
      connectedAt: 1,
      connectedByName: "Synthetic Admin",
      pendingRevocations: 2,
      scopes: [],
      state: "connected",
    };
    const view = await mountPanel();
    expect(view.container.textContent).toContain("2 earlier Google sign-ins are waiting");
    expect(findButton(view.container, "Retry removing access")).toBeDefined();
    await view.unmount();
  });

  test("explains a sign-in that finished after the connection changed", async () => {
    currentSearch = "tab=integrations&googleDrive=superseded";
    connectionStatus = { pendingRevocations: 0, state: "not_connected" };
    const view = await mountPanel();
    expect(view.container.textContent).toContain("changed while you were signing in");
    await view.unmount();
  });
});
