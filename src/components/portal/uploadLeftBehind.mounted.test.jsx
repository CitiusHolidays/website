import { afterAll, afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { JSDOM } from "jsdom";
import { Activity, act } from "react";
import { until } from "./portalTestWaits";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citius.test/portal/queries",
});
const nothing = () => undefined;
const FAILED = /did not arrive|unavailable/;
const parts = {};
let unmount = nothing;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  for (const key of [
    "document",
    "Element",
    "Event",
    "HTMLElement",
    "HTMLInputElement",
    "KeyboardEvent",
    "MouseEvent",
    "MutationObserver",
    "Node",
    "PointerEvent",
  ]) {
    globalThis[key] = dom.window[key];
  }
  globalThis.window = dom.window;
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  const loaded = await Promise.all([
    import("react-dom/client"),
    import("./PortalConfirmDialog"),
    import("./PortalToast"),
    import("./PortalModalForm"),
  ]);
  Object.assign(parts, ...loaded);
});
afterEach(() => unmount());
afterAll(() => dom.window.close());

const notices = () =>
  [...document.querySelectorAll("[data-sonner-toast]")].map((notice) => notice.textContent);

/** Uploads a file that does not arrive, with the window left before that is known, or not. */
async function upload(panel, isLeft) {
  let refuse;
  const fetching = spyOn(globalThis, "fetch").mockImplementation(
    () =>
      new Promise((_resolve, reject) => {
        refuse = () => reject(new Error("Sample service unavailable"));
      })
  );
  const container = document.createElement("div");
  document.body.append(container);
  const root = parts.createRoot(container);
  const draw = (mode) =>
    act(async () =>
      root.render(
        <parts.PortalToastProvider>
          <parts.PortalConfirmProvider>
            <Activity mode={mode}>{panel()}</Activity>
          </parts.PortalConfirmProvider>
        </parts.PortalToastProvider>
      )
    );
  unmount = async () => {
    unmount = nothing;
    fetching.mockRestore();
    await act(async () => root.unmount());
    container.remove();
  };
  await draw("visible");
  const input = container.querySelector('input[type="file"]');
  Object.defineProperty(input, "files", {
    configurable: true,
    value: [new File(["x"], "sample.pdf", { type: "application/pdf" })],
  });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
  await until(() => refuse);
  if (isLeft) {
    await draw("hidden");
  }
  await act(async () => refuse());
  await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
  return container;
}

const uploadAddress = async () => "https://files.example.test/upload";
const PANELS = [
  [
    "Reference Itinerary",
    () => (
      <parts.QueryAttachmentsPanel
        attachments={[]}
        attachQueryFile={nothing}
        canManage
        generateQueryUploadUrl={uploadAddress}
        queryId="query-one"
      />
    ),
  ],
  [
    "Proposal Doc",
    () => (
      <parts.FinalizedProposalPdfPanel
        attachFinalizedPdf={nothing}
        canSend
        finalizedPdf={null}
        generateFinalizedPdfUploadUrl={uploadAddress}
        proposalId="proposal-one"
      />
    ),
  ],
];

test.each(PANELS)(
  "A %s that does not arrive gives a notice only when its window was left",
  async (_name, panel) => {
    const open = await upload(panel, false);
    expect(open.querySelector('[role="alert"]')?.textContent ?? open.textContent).toMatch(FAILED);
    expect(notices()).toEqual([]);
    await unmount();
    await upload(panel, true);
    await until(() => notices().length > 0);
    expect(notices()).toHaveLength(1);
    expect(notices()[0]).toMatch(FAILED);
  }
);

test("a long list of files loads the rest when it is asked to", async () => {
  const more = mock(nothing);
  const place = document.body.appendChild(document.createElement("div"));
  const root = parts.createRoot(place);
  await act(async () =>
    root.render(
      <parts.PortalToastProvider>
        <parts.PortalConfirmProvider>
          <parts.QueryAttachmentsPanel
            attachments={[{ fileName: "first.pdf", id: "file-1" }]}
            onLoadMore={more}
            queryId="query-one"
            showLoadMore
          />
        </parts.PortalConfirmProvider>
      </parts.PortalToastProvider>
    )
  );
  const button = [...place.querySelectorAll("button")].find(
    (each) => each.textContent === "Load more files"
  );
  await act(async () => button.click());
  expect(more).toHaveBeenCalledTimes(1);
  await act(async () => root.unmount());
  place.remove();
});
