import { afterAll, afterEach, beforeAll, expect, spyOn, test } from "bun:test";
import { JSDOM } from "jsdom";
import { Activity, act, startTransition, useEffect, useState } from "react";
import { until } from "../../portalTestWaits";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citius.test/portal/passport",
});
const ASHA = { fullName: "Asha Rao", id: "traveller-1" };
const RAVI = { fullName: "Ravi Kumar", id: "traveller-2" };
const STORED = "Passport scan uploaded and encrypted successfully.";
const parts = {};
/** Every scan on its way, and how storing it ends. */
const sent = [];
let choose;
let quiet;
let unmount = () => undefined;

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
    import("../../PortalConfirmDialog"),
    import("../../PortalToast"),
    import("./PassportUpload"),
  ]);
  Object.assign(parts, ...loaded);
  spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ storageId: "scan" }));
  // A refused scan is also written to the console.
  quiet = spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => unmount());
afterAll(() => {
  quiet.mockRestore();
  globalThis.fetch.mockRestore();
  dom.window.close();
});

const store = (args) =>
  new Promise((resolve, reject) => {
    sent.push({ args, reject, resolve });
  });
const uploadAddress = async () => "https://files.example.test/upload";

function Passports() {
  const [traveller, setTraveller] = useState(null);
  useEffect(() => {
    choose = setTraveller;
  }, []);
  return (
    <parts.PassportUpload
      encryptAndStorePassport={store}
      generateUploadUrl={uploadAddress}
      onClose={() => setTraveller(null)}
      traveller={traveller}
    />
  );
}

async function openPage(page = <Passports />) {
  sent.length = 0;
  const container = document.createElement("div");
  document.body.append(container);
  const root = parts.createRoot(container);
  const show = (mode) =>
    act(async () =>
      root.render(
        <parts.PortalToastProvider>
          <parts.PortalConfirmProvider>
            <Activity mode={mode}>{page}</Activity>
          </parts.PortalConfirmProvider>
        </parts.PortalToastProvider>
      )
    );
  await show("visible");
  unmount = async () => {
    await act(async () => root.unmount());
    container.remove();
    document.body.replaceChildren();
  };
  return show;
}

/** The window that is open, not one that is still on its way out. */
const openWindow = () =>
  document.querySelector('[role="dialog"]:not([data-ending-style]):not([data-closed])');
const numberField = () => openWindow()?.querySelector("#passport-number");
const notices = () =>
  [...document.querySelectorAll("[data-sonner-toast]")].map((notice) => notice.textContent).join();

async function openFor(traveller) {
  await act(async () => choose({ ...traveller }));
  await until(() => openWindow()?.textContent.includes(traveller.fullName));
}
async function upload() {
  const input = openWindow().querySelector('input[type="file"]');
  Object.defineProperty(input, "files", {
    configurable: true,
    value: [new File(["x"], "scan.pdf", { type: "application/pdf" })],
  });
  // jsdom reads its own list of files for `required`, which a test cannot fill.
  input.required = false;
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
  const form = openWindow().closest("form") ?? openWindow().querySelector("form");
  await act(async () =>
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
  );
  await act(async () => until(() => sent.length > 0));
}
async function closeByHeader() {
  const close = [...openWindow().querySelectorAll("button")].find(
    (button) => button.textContent.trim() === "Close"
  );
  await act(async () => close.click());
  await until(() => !openWindow());
}
function typeNumber(value) {
  const field = numberField();
  const { set } = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
  act(() => {
    set.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const end = (finish) =>
  act(async () => {
    finish(sent[0]);
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
const land = () => end(({ resolve }) => resolve(null));
const fail = () => end(({ reject }) => reject(new Error("Sample service unavailable")));

test.each([
  ["the same traveller", ASHA],
  ["another traveller", RAVI],
])(
  "A scan whose window was closed leaves the next one, for %s, open with its text",
  async (_who, next) => {
    await openPage();
    await openFor(ASHA);
    await upload();
    await closeByHeader();
    await openFor(next);
    typeNumber("Z1234567");
    await land();
    await until(() => notices().includes(STORED));
    expect(notices()).toContain(STORED);
    expect(numberField()?.value).toBe("Z1234567");
  }
);

test("A scan that fails after its window was closed says whose it was, and not in the next window", async () => {
  await openPage();
  await openFor(ASHA);
  await upload();
  await closeByHeader();
  await openFor(RAVI);
  await fail();
  await until(() => notices() !== "");
  expect(notices()).toContain("Asha Rao: Sample service unavailable");
  expect(openWindow().textContent).toContain("Ravi Kumar");
  expect(openWindow().textContent).not.toContain("Sample service unavailable");
});

test("A scan that fails in its open window says so there only", async () => {
  await openPage();
  await openFor(ASHA);
  await upload();
  await fail();
  expect(openWindow().textContent).toContain("Sample service unavailable");
  expect(notices()).toBe("");
});

test("A scan that ends while its page is away gives a notice, and its window is right on return", async () => {
  const show = await openPage();
  await openFor(ASHA);
  await upload();
  await show("hidden");
  await fail();
  await until(() => notices() !== "");
  expect(notices()).toContain("Asha Rao: Sample service unavailable");
  await show("visible");
  await until(openWindow);
  expect(openWindow().textContent).toContain("Sample service unavailable");
  sent.length = 0;
  await upload();
  await show("hidden");
  await land();
  await until(() => notices().includes(STORED));
  await show("visible");
  await until(() => !openWindow());
  expect(openWindow()).toBeNull();
});

test("A link pressed while a scan is on its way is followed at once", async () => {
  let go;
  function Router() {
    const [page, setPage] = useState("passport");
    // The app's router moves inside a transition, as here.
    useEffect(() => {
      go = () => startTransition(() => setPage("home"));
    }, []);
    return (
      <>
        <p id="page">{page}</p>
        <Activity mode={page === "passport" ? "visible" : "hidden"}>
          <Passports />
        </Activity>
      </>
    );
  }
  await openPage(<Router />);
  await openFor(ASHA);
  await upload();
  await act(async () => go());
  expect(document.querySelector("#page").textContent).toBe("home");
  await fail();
  await until(() => notices() !== "");
  expect(notices()).toContain("Asha Rao: Sample service unavailable");
});
