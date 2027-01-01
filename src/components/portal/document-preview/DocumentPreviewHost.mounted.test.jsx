import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act, useState } from "react";
import { requestDocumentPreview } from "@/lib/portal/documentPreview";
import { aMoment, dialogIsGone, dialogIsIn, questionIsIn, until } from "../portalTestWaits";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citiusholidays.com/portal",
});

let createRoot;
let DocumentPreviewHost;
let PortalConfirmProvider;
let useLateWindow;
const mountedRoots = new Set();
const WAITING_CODE = { status: "waiting" };

function createTrackedRoot(container) {
  const root = createRoot(container);
  mountedRoots.add(root);
  return root;
}

async function unmountRoot(root) {
  await act(async () => root.unmount());
  mountedRoots.delete(root);
}

async function waitForPreview(predicate) {
  await until(predicate);
  if (!predicate()) {
    throw new Error("Preview did not reach its expected visible state");
  }
}

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Element = dom.window.Element;
  globalThis.Node = dom.window.Node;
  globalThis.Event = dom.window.Event;
  globalThis.CustomEvent = dom.window.CustomEvent;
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
  ({ DocumentPreviewHost } = await import("./DocumentPreviewHost"));
  ({ PortalConfirmProvider } = await import("../PortalConfirmDialog"));
  ({ useLateWindow } = await import("../useLateCode"));
});

afterEach(async () => {
  await act(() => {
    for (const root of mountedRoots) {
      root.unmount();
    }
    mountedRoots.clear();
  });
  document.body.replaceChildren();
  window.history.replaceState(null, "", "/portal");
  globalThis.fetch = undefined;
});
afterAll(() => dom.window.close());

/** The preview is open and shows these words. */
const previewSays = (words) => () =>
  dialogIsIn() && document.querySelector('[role="dialog"]').textContent.includes(words);

/** The button of the portal, by its words. */
const buttonNamed = (words) =>
  [...document.querySelectorAll("button")].find((candidate) => candidate.textContent === words);

describe("A document asked for before the viewer has loaded", () => {
  test("Opens by a link or by a button, once the viewer is there", async () => {
    globalThis.fetch = () =>
      Promise.resolve(new Response("Day 1: Delhi", { headers: { "Content-Type": "text/plain" } }));
    const { PortalDocumentPreview } = await import("./PortalDocumentPreview");
    const container = document.createElement("div");
    document.body.append(container);
    const link = document.createElement("a");
    link.href = "/api/portal/files/commercial/file-1";
    link.textContent = "Itinerary.txt";
    document.body.append(link);
    const root = createTrackedRoot(container);
    await act(async () =>
      root.render(
        <PortalConfirmProvider>
          <PortalDocumentPreview />
        </PortalConfirmProvider>
      )
    );
    link.focus();
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    act(() => {
      link.dispatchEvent(click);
    });
    expect(click.defaultPrevented).toBe(true);
    await waitForPreview(previewSays("Day 1: Delhi"));
    expect(window.location.search).toBe("?preview=%2Fapi%2Fportal%2Ffiles%2Fcommercial%2Ffile-1");
    await unmountRoot(root);
  });

  test("A window whose code cannot load says so, and opens on Try again", async () => {
    const answers = [false, true];
    const late = {
      ahead: () => Promise.resolve(),
      need: () => Promise.resolve(answers.shift()),
      read: () => WAITING_CODE,
      subscribe: () => () => undefined,
    };
    function Opener() {
      const [shown, setShown] = useState(false);
      const { openWindow } = useLateWindow(late, {
        failure: "Search could not be loaded",
        show: () => setShown(true),
      });
      return (
        <button onClick={openWindow} type="button">
          {shown ? "Open" : "Closed"}
        </button>
      );
    }
    const container = document.createElement("div");
    document.body.append(container);
    const root = createTrackedRoot(container);
    await act(async () =>
      root.render(
        <PortalConfirmProvider>
          <Opener />
        </PortalConfirmProvider>
      )
    );
    await act(async () => buttonNamed("Closed").click());
    await until(questionIsIn);
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
      "Search could not be loaded"
    );
    await act(async () => buttonNamed("Try again").click());
    await until(() => buttonNamed("Open"));
    expect(buttonNamed("Open")).toBeTruthy();
    expect(answers).toEqual([]);
    await unmountRoot(root);
  });
});

describe("DocumentPreviewHost", () => {
  test("Opens private text in-app, exposes explicit download, and restores focus", async () => {
    globalThis.fetch = (url) => {
      expect(url).toBe("/api/portal/files/commercial/file-1?mode=preview");
      return Promise.resolve(
        new Response("Day 1: Delhi\nDay 2: Agra", {
          headers: {
            "Content-Disposition":
              "inline; filename=notes.txt; filename*=UTF-8''Sacred%20Bharat%20notes.txt",
            "Content-Type": "text/plain",
            "X-Document-Preview-Warnings": "unsupported_content_omitted",
          },
          status: 200,
        })
      );
    };
    const container = document.createElement("div");
    document.body.append(container);
    const root = createTrackedRoot(container);
    await act(async () => root.render(<DocumentPreviewHost />));
    const opener = document.createElement("button");
    opener.textContent = "View itinerary";
    document.body.append(opener);
    opener.focus();

    act(() => {
      requestDocumentPreview({ sourceUrl: "/api/portal/files/commercial/file-1" });
    });
    await waitForPreview(previewSays("Day 1: Delhi"));

    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("Sacred Bharat notes.txt");
    expect(dialog?.textContent).toContain("Day 1: Delhi");
    expect(dialog?.textContent).toContain("Document ready");
    expect(dialog?.textContent).toContain("Some parts of this file cannot be shown here.");
    const searchInput = dialog?.querySelector("#document-preview-search");
    expect(searchInput?.className).toContain("bg-white");
    expect(searchInput?.className).toContain("text-slate-950");
    expect(searchInput?.style.backgroundColor).toBe("rgb(255, 255, 255)");
    expect(searchInput?.style.color).toBe("rgb(15, 23, 42)");
    expect(
      dialog?.querySelector('a[download="Sacred Bharat notes.txt"]')?.getAttribute("href")
    ).toBe("/api/portal/files/commercial/file-1");
    expect(dialog?.contains(document.activeElement)).toBe(true);

    const close = dialog.querySelector('button[aria-label="Close document preview"]');
    await act(async () => close.click());
    await until(() => dialogIsGone(opener));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(opener);

    await unmountRoot(root);
  });

  test("Offers an explicit retry and sends one retry request before rendering", async () => {
    const requestedUrls = [];
    globalThis.fetch = (url) => {
      requestedUrls.push(url);
      if (requestedUrls.length === 1) {
        return Promise.resolve(
          Response.json(
            { canRetry: true, errorCode: "conversion_failed", status: "unavailable" },
            { status: 422 }
          )
        );
      }
      return Promise.resolve(
        new Response("Recovered preview", {
          headers: {
            "Content-Disposition": "inline; filename=recovered.txt",
            "Content-Type": "text/plain",
          },
          status: 200,
        })
      );
    };
    const container = document.createElement("div");
    document.body.append(container);
    const root = createTrackedRoot(container);
    await act(async () => root.render(<DocumentPreviewHost />));

    act(() => {
      requestDocumentPreview({ sourceUrl: "/api/portal/files/query/attachment-1" });
    });
    await waitForPreview(() =>
      [...document.querySelectorAll("button")].some(
        (button) => button.textContent === "Retry preview"
      )
    );

    const retryButton = [...document.querySelectorAll("button")].find(
      (button) => button.textContent === "Retry preview"
    );
    expect(retryButton).not.toBeUndefined();
    await act(async () => retryButton.click());
    await waitForPreview(() =>
      document.querySelector('[role="dialog"]')?.textContent.includes("Recovered preview")
    );

    expect(requestedUrls).toEqual([
      "/api/portal/files/query/attachment-1?mode=preview",
      "/api/portal/files/query/attachment-1?mode=preview&retry=1",
    ]);
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Recovered preview");

    await unmountRoot(root);
  });

  test("Navigates commercial files on demand without prefetching", async () => {
    const requestedUrls = [];
    globalThis.fetch = (url) => {
      requestedUrls.push(url);
      const second = String(url).includes("file-2");
      return Promise.resolve(
        new Response(second ? "Second file" : "First file", {
          headers: {
            "Content-Disposition": `inline; filename=${second ? "second" : "first"}.txt`,
            "Content-Type": "text/plain",
          },
          status: 200,
        })
      );
    };
    const container = document.createElement("div");
    document.body.append(container);
    const root = createTrackedRoot(container);
    await act(async () => root.render(<DocumentPreviewHost />));

    act(() => {
      requestDocumentPreview({
        navigation: {
          currentIndex: 0,
          items: [
            { fileName: "first.txt", sourceUrl: "/api/portal/files/commercial/file-1" },
            { fileName: "second.txt", sourceUrl: "/api/portal/files/commercial/file-2" },
          ],
        },
        sourceUrl: "/api/portal/files/commercial/file-1",
      });
    });
    await waitForPreview(() =>
      document.querySelector('[role="dialog"]')?.textContent.includes("First file")
    );

    expect(requestedUrls).toHaveLength(1);
    const next = document.querySelector('button[aria-label="View next file"]');
    expect(next).not.toBeNull();
    await act(async () => next.click());
    await waitForPreview(() =>
      document.querySelector('[role="dialog"]')?.textContent.includes("Second file")
    );

    expect(requestedUrls).toEqual([
      "/api/portal/files/commercial/file-1?mode=preview",
      "/api/portal/files/commercial/file-2?mode=preview",
    ]);
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Second file");

    await unmountRoot(root);
  });

  test("Restores an authorized internal preview link and clears it on close", async () => {
    globalThis.fetch = () =>
      Promise.resolve(
        new Response("Linked file", {
          headers: { "Content-Type": "text/plain" },
          status: 200,
        })
      );
    window.history.replaceState(
      null,
      "",
      "/portal?preview=%2Fapi%2Fportal%2Ffiles%2Fcommercial%2Ffile-1"
    );
    const container = document.createElement("div");
    document.body.append(container);
    const root = createTrackedRoot(container);
    await act(async () => root.render(<DocumentPreviewHost />));
    await waitForPreview(previewSays("Linked file"));

    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("Linked file");
    expect(window.location.search).toContain("preview=");
    await act(async () =>
      dialog.querySelector('button[aria-label="Close document preview"]').click()
    );
    expect(window.location.search).toBe("");

    await unmountRoot(root);
  });

  test("Removes a malformed external preview link without opening or crashing", async () => {
    let fetchCount = 0;
    globalThis.fetch = () => {
      fetchCount += 1;
      return Promise.resolve(new Response("unexpected"));
    };
    window.history.replaceState(null, "", "/portal?preview=https%3A%2F%2Fevil.example%2Ffile");
    const container = document.createElement("div");
    document.body.append(container);
    const root = createTrackedRoot(container);
    await act(async () => root.render(<DocumentPreviewHost />));
    await aMoment();

    expect(fetchCount).toBe(0);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(window.location.search).toBe("");

    await unmountRoot(root);
  });

  test("Suppresses multi-file navigation for sensitive document routes", async () => {
    globalThis.fetch = () =>
      Promise.resolve(
        new Response("Sensitive file", {
          headers: { "Content-Type": "text/plain" },
          status: 200,
        })
      );
    const container = document.createElement("div");
    document.body.append(container);
    const root = createTrackedRoot(container);
    await act(async () => root.render(<DocumentPreviewHost />));

    act(() => {
      requestDocumentPreview({
        navigation: {
          currentIndex: 0,
          items: [
            { sourceUrl: "/api/portal/files/passport/traveller-1" },
            { sourceUrl: "/api/portal/files/passport/traveller-2" },
          ],
        },
        sourceUrl: "/api/portal/files/passport/traveller-1",
      });
    });
    await waitForPreview(previewSays("Sensitive file"));

    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("Sensitive document");
    expect(dialog?.querySelector('button[aria-label="View next file"]')).toBeNull();

    await unmountRoot(root);
  });

  test("Exposes accessible image zoom and rotation controls", async () => {
    globalThis.fetch = () =>
      Promise.resolve(
        new Response(new Uint8Array([137, 80, 78, 71]), {
          headers: {
            "Content-Disposition": "inline; filename=passport-scan.png",
            "Content-Type": "image/png",
          },
          status: 200,
        })
      );
    const container = document.createElement("div");
    document.body.append(container);
    const root = createTrackedRoot(container);
    await act(async () => root.render(<DocumentPreviewHost />));

    act(() => {
      requestDocumentPreview({ sourceUrl: "/api/portal/files/passport/traveller-1" });
    });
    await waitForPreview(() => document.querySelector('button[aria-label="Zoom in"]'));

    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.querySelector('button[aria-label="Zoom in"]')).not.toBeNull();
    expect(dialog?.querySelector('button[aria-label="Zoom out"]')).not.toBeNull();
    expect(dialog?.querySelector('button[aria-label="Rotate clockwise"]')).not.toBeNull();

    await unmountRoot(root);
  });
});
