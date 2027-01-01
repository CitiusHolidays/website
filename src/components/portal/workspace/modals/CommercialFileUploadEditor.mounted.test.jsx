import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { JSDOM } from "jsdom";
import { act } from "react";

const stored = [];
let failingFileName = "";

mock.module("convex/react", () => ({
  useAction: (ref) => {
    if (getFunctionName(ref) === "crm/commercialFileActions:generateUploadUrl") {
      return () =>
        Promise.resolve({ uploadToken: "token", uploadUrl: "https://upload.citius.test/" });
    }
    return ({ fileName }) => {
      stored.push(fileName);
      return Promise.resolve();
    };
  },
}));

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citiusholidays.com/portal",
});
const originalFetch = globalThis.fetch;
let CommercialFileUploadEditor;
let PortalConfirmProvider;
let PortalToastProvider;
let createRoot;
let root;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  for (const name of [
    "window",
    "document",
    "HTMLElement",
    "HTMLInputElement",
    "Element",
    "Node",
    "Event",
    "MouseEvent",
    "MutationObserver",
  ]) {
    globalThis[name] = dom.window[name] ?? dom.window;
  }
  globalThis.getComputedStyle = dom.window.getComputedStyle;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = (frame) => clearTimeout(frame);
  ({ createRoot } = await import("react-dom/client"));
  ({ PortalConfirmProvider } = await import("@/components/portal/PortalConfirmDialog"));
  ({ PortalToastProvider } = await import("@/components/portal/PortalToast"));
  ({ CommercialFileUploadEditor } = await import("./CommercialFileUploadEditor"));
});
afterEach(async () => {
  if (root) {
    await act(() => root.unmount());
    root = null;
  }
  document.body.replaceChildren();
  globalThis.fetch = originalFetch;
  stored.length = 0;
  failingFileName = "";
});
afterAll(() => dom.window.close());

function stubStorage() {
  globalThis.fetch = Object.assign(
    (_url, init) =>
      Promise.resolve(
        init.body.name === failingFileName
          ? new Response("", { status: 500 })
          : Response.json({ storageId: `storage-${init.body.name}` })
      ),
    { preconnect: originalFetch.preconnect }
  );
}

const choice = (label, value) => ({
  label,
  onChange: () => undefined,
  options: [{ label: value, value }],
  value,
});

async function mountEditor() {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      <PortalToastProvider>
        <PortalConfirmProvider>
          <CommercialFileUploadEditor
            destination="Q-0043, Sales"
            onUploadingChange={() => undefined}
            proposalDocAllowed={false}
            selectedSource={{
              code: "Q-0043",
              id: "query-1",
              label: "Q-0043",
              sourceType: "query",
              teamAreas: ["sales"],
            }}
            selectedTeamArea="sales"
            sourceChoice={choice("Upload source", "Q-0043")}
            teamChoice={choice("Upload team area", "Sales")}
          />
        </PortalConfirmProvider>
      </PortalToastProvider>
    )
  );
  return container;
}

async function chooseFiles(container, names, type = "application/pdf") {
  const input = container.querySelector('input[type="file"]');
  const files = names.map((name) => new dom.window.File(["x"], name, { type }));
  Object.defineProperty(input, "files", { configurable: true, value: files });
  await act(async () => input.dispatchEvent(new dom.window.Event("change", { bubbles: true })));
}

async function upload(container) {
  const button = [...container.querySelectorAll("button")].find((candidate) =>
    candidate.textContent.includes("Upload files")
  );
  await act(async () => button.click());
}

test("a retry after a partial batch failure uploads only the files that were not stored", async () => {
  stubStorage();
  const container = await mountEditor();
  await chooseFiles(container, ["itinerary.pdf", "rooming.pdf"]);
  failingFileName = "rooming.pdf";

  await upload(container);

  expect(stored).toEqual(["itinerary.pdf"]);
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(
    "Unable to upload rooming.pdf. Try again."
  );
  expect(container.textContent).toContain("1 file ready");
  expect(container.textContent).not.toContain("itinerary.pdf");

  failingFileName = "";
  await upload(container);

  expect(stored).toEqual(["itinerary.pdf", "rooming.pdf"]);
  expect(container.textContent).not.toContain("ready");
});

test("takes no words while the files go up, and keeps the note when that fails", async () => {
  let answer;
  globalThis.fetch = Object.assign(
    () =>
      new Promise((resolve) => {
        answer = resolve;
      }),
    { preconnect: originalFetch.preconnect }
  );
  const container = await mountEditor();
  const note = container.querySelector('[placeholder="Optional note or description"]');
  const open = () =>
    [...container.querySelectorAll('input:not([aria-hidden="true"]), [role="combobox"]')].filter(
      (field) => !field.matches(":disabled")
    ).length;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(note, "Draft 2");
    note.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
  await chooseFiles(container, ["itinerary.pdf"]);
  const before = open();
  await upload(container);
  expect(open()).toBe(0);
  await act(async () => answer(new Response("", { status: 500 })));
  expect(open()).toBe(before);
  expect(note.value).toBe("Draft 2");
});

test("refuses an SVG or HTML file before anything is uploaded", async () => {
  stubStorage();
  const container = await mountEditor();
  for (const [name, type] of [
    ["logo.svg", "image/svg+xml"],
    ["page.html", "text/html"],
  ]) {
    // biome-ignore lint/performance/noAwaitInLoops: each choice must render its refusal before the next.
    await chooseFiles(container, [name], type);
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      `${name} is not an allowed file type. Use PDF, Word, Excel, PowerPoint, images, or plain text.`
    );
    expect(container.textContent).not.toContain("ready");
  }
  expect(stored).toEqual([]);
});
