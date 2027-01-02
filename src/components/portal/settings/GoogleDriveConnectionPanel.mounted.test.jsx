import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { questionIsIn, until } from "@/components/portal/portalTestWaits";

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
      googleDriveConnection: {
        clearLeftoverTempDocs: "clearLeftoverTempDocs",
        getConnectionStatus: "getConnectionStatus",
      },
      googleDriveConnectionActions: {
        disconnect: "disconnect",
        retryRevocations: "retryRevocations",
        startConnection: "startConnection",
      },
      tripPassportCleanup: { clearDeletedByHand: "clearDeletedByHand" },
    },
  },
}));

mock.module("convex/react", () => ({
  useAction: (reference) => (args) => {
    actionCalls.push({ args, reference });
    return Promise.resolve(actionResults.get(reference));
  },
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useMutation: (reference) => (args) => {
    actionCalls.push({ args, reference });
    return Promise.resolve(actionResults.get(reference));
  },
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

const NOTHING_PENDING = {
  leftoverPassports: [],
  leftoverTempDocs: [],
  manualRevocations: [],
  pendingRevocations: 0,
  signInInProgress: false,
};

const findButton = (root, text) =>
  [...root.querySelectorAll("button")].find((item) => item.textContent.includes(text));

describe("GoogleDriveConnectionPanel", () => {
  test("says Drive is not set up, without a connect button, when the client is missing", async () => {
    connectionStatus = { ...NOTHING_PENDING, state: "not_configured" };
    const view = await mountPanel();
    expect(view.container.textContent).toContain("Not set up");
    expect(view.container.textContent).toContain("not set up for this CRM yet");
    expect(view.container.textContent).toContain("Ask a developer to set it up.");
    expect(findButton(view.container, "Connect")).toBeUndefined();
    await view.unmount();
  });

  test("shows the connected account and Google's outcome, never a token, and no second connect", async () => {
    currentSearch = "tab=integrations&googleDrive=connected";
    connectionStatus = {
      ...NOTHING_PENDING,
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
    // Changing accounts means disconnecting first.
    expect(findButton(view.container, "Connect")).toBeUndefined();
    expect(findButton(view.container, "Disconnect")).toBeDefined();
    await view.unmount();
  });

  test("asks for reconnection and confirms before disconnecting", async () => {
    connectionStatus = {
      ...NOTHING_PENDING,
      accountEmail: "crm-drive@citius.example",
      connectedAt: 1,
      connectedByName: "Synthetic Admin",
      scopes: [],
      state: "needs_reconnect",
    };
    const view = await mountPanel();
    expect(view.container.textContent).toContain("Needs reconnecting");
    expect(view.container.textContent).toContain("Connect again to resume");
    expect(findButton(view.container, "Connect Google Drive")).toBeDefined();
    await act(async () => findButton(view.container, "Disconnect").click());
    await until(questionIsIn);
    expect(document.body.textContent).toContain("Disconnect the CRM Google account?");
    expect(document.body.textContent).toContain("Hold to disconnect");
    expect(actionCalls).toEqual([]);
    await view.unmount();
  });

  test("starts the Google sign-in when nothing is connected or pending", async () => {
    connectionStatus = { ...NOTHING_PENDING, state: "not_connected" };
    actionResults.set("startConnection", { authorizationUrl: "about:blank" });
    const view = await mountPanel();
    await act(async () => findButton(view.container, "Connect Google Drive").click());
    expect(actionCalls).toEqual([{ args: {}, reference: "startConnection" }]);
    await view.unmount();
  });

  test("while Google has not confirmed a revoke, connecting waits and an Admin can retry", async () => {
    connectionStatus = { ...NOTHING_PENDING, pendingRevocations: 1, state: "revoke_pending" };
    actionResults.set("retryRevocations", { attempted: 1, revoked: 1 });
    const view = await mountPanel();
    const text = view.container.textContent;
    expect(text).toContain("Disconnecting");
    expect(text).toContain("Google has not confirmed yet that the CRM lost its access");
    expect(text).toContain("myaccount.google.com/permissions");
    expect(text).toContain("1 Google sign-in is waiting");
    expect(findButton(view.container, "Connect")).toBeUndefined();
    expect(findButton(view.container, "Disconnect")).toBeUndefined();
    await act(async () => findButton(view.container, "Retry removing access").click());
    expect(actionCalls).toEqual([{ args: {}, reference: "retryRevocations" }]);
    await view.unmount();
  });

  test("a server that is not live says that it let go, not that Google confirmed anything", async () => {
    connectionStatus = { ...NOTHING_PENDING, pendingRevocations: 1, state: "revoke_pending" };
    actionResults.set("retryRevocations", { attempted: 1, letGo: 1, revoked: 0 });
    const view = await mountPanel();
    await act(async () => findButton(view.container, "Retry removing access").click());
    await until(() => document.body.textContent.includes("This server has let go"));
    expect(document.body.textContent).toContain(
      "This server has let go of Google Drive. Other servers keep their access."
    );
    expect(document.body.textContent).not.toContain(
      "Google has not confirmed yet. The CRM keeps trying."
    );
    await view.unmount();
  });

  test("lists grants whose automatic revokes ran out, to revoke by hand at Google", async () => {
    connectionStatus = {
      ...NOTHING_PENDING,
      manualRevocations: [
        { accountEmail: "old-drive@citius.example", id: "revocation-1" },
        { id: "revocation-2" },
      ],
      pendingRevocations: 2,
      state: "revoke_pending",
    };
    const view = await mountPanel();
    const text = view.container.textContent;
    expect(text).toContain("Revoke it by hand at myaccount.google.com/permissions");
    expect(text).toContain("old-drive@citius.example");
    expect(text).toContain("an account Google did not name");
    expect(findButton(view.container, "Retry removing access")).toBeDefined();
    await view.unmount();
  });

  test("tells an Admin how many temporary copies are left in an account that is no longer connected", async () => {
    connectionStatus = {
      ...NOTHING_PENDING,
      leftoverTempDocs: [
        { accountEmail: "old-drive@citius.example", connected: false, count: 3, more: false },
      ],
      state: "not_connected",
    };
    const view = await mountPanel();
    expect(view.container.textContent).toContain(
      "3 temporary copies left in old-drive@citius.example. Delete them in Google Drive (named citius-passport-name-scan-temp), then press the button below."
    );
    await view.unmount();
  });

  test("clears leftover copies only after the Admin confirms deleting them in Drive", async () => {
    connectionStatus = {
      ...NOTHING_PENDING,
      accountEmail: "crm-drive@citius.example",
      connectedAt: 1,
      leftoverTempDocs: [
        { accountEmail: "crm-drive@citius.example", connected: true, count: 200, more: true },
        { accountEmail: "old-drive@citius.example", connected: false, count: 1, more: false },
      ],
      scopes: [],
      state: "connected",
    };
    actionResults.set("clearLeftoverTempDocs", { cleared: 1 });
    const view = await mountPanel();
    const text = view.container.textContent;
    expect(text).toContain(
      "200 or more temporary copies in crm-drive@citius.example could not be deleted. Delete them in Google Drive"
    );
    expect(text).toContain("1 temporary copy left in old-drive@citius.example");
    const buttons = [...view.container.querySelectorAll("button")].filter((item) =>
      item.textContent.includes("deleted these in Drive")
    );
    expect(buttons).toHaveLength(2);
    await act(async () => buttons[1].click());
    await until(questionIsIn);
    expect(document.body.textContent).toContain("Have you deleted these temporary copies");
    expect(actionCalls).toEqual([]);
    await act(async () => findButton(document.body, "Clear the records").click());
    await until(() => actionCalls.length > 0);
    expect(actionCalls).toEqual([
      { args: { accountEmail: "old-drive@citius.example" }, reference: "clearLeftoverTempDocs" },
    ]);
    await view.unmount();
  });

  test("lists the passports only a person can delete, and clears them after a yes", async () => {
    connectionStatus = {
      ...NOTHING_PENDING,
      leftoverPassports: [
        {
          accountEmail: "crm-drive@citius.example",
          connected: true,
          files: [
            { driveFileId: "file/1", kind: "file" },
            { driveFileId: "folder-1", kind: "folder" },
          ],
          more: false,
        },
      ],
      state: "connected",
    };
    actionResults.set("clearDeletedByHand", { cleared: 2 });
    const view = await mountPanel();
    expect(view.container.textContent).toContain("somebody else put them into a trip's folder");
    const links = [...view.container.querySelectorAll("a")].map((link) => link.href);
    expect(links).toEqual([
      "https://drive.google.com/file/d/file%2F1/view",
      "https://drive.google.com/drive/folders/folder-1",
    ]);
    await act(async () => findButton(view.container, "deleted these in Drive").click());
    await until(questionIsIn);
    expect(actionCalls).toEqual([]);
    await act(async () => findButton(document.body, "Clear the records").click());
    await until(() => actionCalls.length > 0);
    expect(actionCalls).toEqual([
      {
        args: {
          accountEmail: "crm-drive@citius.example",
          driveFileIds: ["file/1", "folder-1"],
        },
        reference: "clearDeletedByHand",
      },
    ]);
    await view.unmount();
  });

  test("tells an Admin which passports another server made, and to leave them if it still runs", async () => {
    connectionStatus = {
      ...NOTHING_PENDING,
      accountEmail: "crm-drive@citius.example",
      leftoverPassports: ["live", "old-address.convex.site"].map((madeBy, index) => ({
        accountEmail: "crm-drive@citius.example",
        connected: true,
        files: [{ driveFileId: `made-elsewhere-${index}`, kind: "folder" }],
        madeBy,
        more: false,
      })),
      state: "connected",
    };
    const view = await mountPanel();
    const text = view.container.textContent;
    expect(text).toContain("that the live server made, not this one");
    expect(text).toContain("that the server at old-address.convex.site made, not this one");
    expect(text).toContain("If that server still runs, leave them in Drive");
    expect(text).not.toContain("somebody else put them");
    await view.unmount();
  });

  test("not on live: only says to leave another server's passports, without a link or a button", async () => {
    const leaveThem =
      "This is not the live server. Leave these in Drive: they belong to another server.";
    connectionStatus = {
      ...NOTHING_PENDING,
      accountEmail: "crm-drive@citius.example",
      leftoverPassports: [
        {
          accountEmail: "crm-drive@citius.example",
          connected: true,
          files: [{ driveFileId: "of-live", kind: "file" }],
          leaveThem,
          madeBy: "live.convex.site",
          more: true,
        },
      ],
      state: "connected",
    };
    const view = await mountPanel();
    expect(view.container.textContent).toContain(leaveThem);
    expect(view.container.textContent).not.toContain("delete them in Drive");
    expect(view.container.innerHTML).not.toContain("of-live");
    expect(findButton(view.container, "I've deleted these in Drive")).toBeUndefined();
    await view.unmount();
  });

  test("waits while another Google sign-in is finishing", async () => {
    connectionStatus = { ...NOTHING_PENDING, signInInProgress: true, state: "not_connected" };
    const view = await mountPanel();
    expect(view.container.textContent).toContain("A Google sign-in is still finishing");
    expect(findButton(view.container, "Connect")).toBeUndefined();
    await view.unmount();
  });

  test("explains a sign-in that finished after the connection changed", async () => {
    currentSearch = "tab=integrations&googleDrive=superseded";
    connectionStatus = { ...NOTHING_PENDING, state: "not_connected" };
    const view = await mountPanel();
    expect(view.container.textContent).toContain("changed while you were signing in");
    await view.unmount();
  });
});
