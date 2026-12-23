import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { until } from "@/components/portal/portalTestWaits";
import { lateCode } from "@/lib/portal/lateCode";

/** The open part of the Traveller app, over code that comes, waits or fails as the test says. */

const nothing = () => undefined;
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citius.test/portal/job-cards/job-1?tab=app&part=photo",
});
const PLACE = {
  full: false,
  jobCardId: "job-1",
  jobCode: "JC/1",
  jobName: "Himgiri",
  page: false,
  part: "photo",
  title: "Photo",
};
const CODE = { default: () => <p>The part itself</p> };
const realFetch = globalThis.fetch;

let parts;
let root;
let host;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  for (const name of ["document", "Element", "Event", "HTMLElement", "MutationObserver", "Node"]) {
    globalThis[name] = dom.window[name];
  }
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  dom.window.matchMedia = () => ({
    addEventListener: nothing,
    matches: false,
    removeEventListener: nothing,
  });
  mock.module("next/navigation", () => ({
    usePathname: () => "/portal/job-cards/job-1",
    useRouter: () => ({ push: nothing, replace: nothing }),
    useSearchParams: () => new URLSearchParams(),
  }));
  const loaded = await Promise.all([
    import("react-dom/client"),
    import("./OpenPart"),
    import("./partPlace"),
  ]);
  parts = Object.assign({}, ...loaded);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  globalThis.fetch = realFetch;
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});

async function open(late) {
  host = document.body.appendChild(document.createElement("div"));
  root = parts.createRoot(host);
  const { OpenPart, PartPlaceContext } = parts;
  const seen = [];
  const watcher = new MutationObserver(() => seen.push(host.innerHTML));
  watcher.observe(host, { childList: true, subtree: true });
  await act(async () =>
    root.render(
      <PartPlaceContext value={PLACE}>
        <OpenPart late={late} title="Photo" />
      </PartPlaceContext>
    )
  );
  watcher.disconnect();
  return seen.join("");
}
const waiting = () => host.querySelector('[data-testid="part-waiting"]');
const press = (label) =>
  act(async () =>
    [...host.querySelectorAll("button")].find((one) => one.textContent === label).click()
  );

test("a part whose code is here is drawn in the first render", async () => {
  const late = lateCode(() => Promise.resolve(CODE));
  await late.ahead();
  const seen = await open(late);
  expect(host.textContent).toBe("The part itself");
  expect(seen).not.toContain("part-waiting");
});

test("a part waits in its own shape and is drawn as soon as its code comes", async () => {
  let come;
  await open(
    lateCode(
      () =>
        new Promise((resolve) => {
          come = resolve;
        })
    )
  );
  expect(waiting()).not.toBeNull();
  await act(async () => come(CODE));
  expect(host.textContent).toBe("The part itself");
});

test("code that does not come says so, Try again loads it, and a new release asks for a reload", async () => {
  let fails = true;
  const load = () => (fails ? Promise.reject(new Error("Failed to fetch")) : Promise.resolve(CODE));
  await open(lateCode(load));
  expect(host.querySelector('[role="alert"]').textContent).toContain("Photo could not be loaded");
  expect(host.textContent).toContain(
    "Check your connection and try again. Nothing in it was changed."
  );

  // The server answers, so the file itself is gone.
  globalThis.fetch = async () => new Response("");
  await press("Try again");
  await until(() => host.textContent.includes("Reload the page to go on."));
  expect(host.querySelector("button").textContent).toBe("Reload page");
  await act(async () => root.unmount());
  host.remove();

  await open(lateCode(load));
  fails = false;
  await press("Try again");
  expect(host.textContent).toBe("The part itself");
});
