import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { createRequire } from "node:module";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citius.test/portal/leave",
});
const VIEW_TEXT = "The leave requests";
let createRoot;
let hydrateRoot;
let LeaveView;
let codeArrives;
let mounted = [];

const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const LOOK_EVERY_MS = 5;
/**
 * Milliseconds waited until this is so; React's own clock runs, as it would without `act`. It adds up the waits and not
 * the time of day, so that a busy machine, where each wait takes longer, does not count against the page.
 */
async function timeUntil(isSo) {
  let waited = 0;
  while (!isSo() && waited < 1000) {
    // biome-ignore lint/performance/noAwaitInLoops: It looks again and again until it is so.
    await pause(LOOK_EVERY_MS);
    waited += LOOK_EVERY_MS;
  }
  return waited;
}

beforeAll(async () => {
  for (const key of ["document", "Element", "Event", "HTMLElement", "Node"]) {
    globalThis[key] = dom.window[key];
  }
  globalThis.window = dom.window;
  // The bundler swaps `next/dynamic` for this implementation in the App Router.
  const appDynamic = createRequire(import.meta.url)("next/dist/shared/lib/app-dynamic");
  mock.module("next/dynamic", () => ({ default: appDynamic.default }));
  const codeCame = new Promise((resolve) => {
    codeArrives = resolve;
  });
  mock.module("@/components/portal/workspace/admin/LeaveView", async () => {
    await codeCame;
    return { LeaveView: ({ note }) => <p>{`${VIEW_TEXT} ${note}`}</p> };
  });
  ({ createRoot, hydrateRoot } = await import("react-dom/client"));
  ({ LeaveView } = await import("@/components/portal/workspace/portalLazyViews"));
});

afterEach(() => {
  for (const { container, root } of mounted) {
    root.unmount();
    container.remove();
  }
  mounted = [];
});

afterAll(() => {
  mock.restore();
  dom.window.close();
});

function open(html) {
  const container = document.createElement("div");
  document.body.append(container);
  const page = <LeaveView note="of June" />;
  const errors = [];
  let root;
  if (html) {
    container.innerHTML = html;
    root = hydrateRoot(container, page, { onRecoverableError: (error) => errors.push(error) });
  } else {
    root = createRoot(container);
    root.render(page);
  }
  mounted.push({ container, root });
  return { container, errors, text: () => container.textContent };
}

test("A page answers the press with its loading panel, and is there as soon as its code is", async () => {
  const page = open();
  expect(await timeUntil(() => page.container.childElementCount > 0)).toBeLessThan(100);
  expect(page.text()).not.toContain(VIEW_TEXT);
  codeArrives();
  // React would hold a Suspense boundary's content back until 300 ms after its fallback showed.
  expect(await timeUntil(() => page.text().includes(VIEW_TEXT))).toBeLessThan(150);
  expect(page.text()).toBe(`${VIEW_TEXT} of June`);
});

test("With its code there, a page opens without its loading panel", async () => {
  const { flushSync } = await import("react-dom");
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  mounted.push({ container, root });
  flushSync(() => root.render(<LeaveView note="of July" />));
  expect(container.textContent).toBe(`${VIEW_TEXT} of July`);
});

test("A page that came as HTML from the server keeps it", async () => {
  const { renderToReadableStream } = await import("react-dom/server");
  const stream = await renderToReadableStream(<LeaveView note="of May" />);
  await stream.allReady;
  const html = await new Response(stream).text();
  expect(html).toContain(`${VIEW_TEXT} of May`);
  const page = open(html.replace("of May", "of June"));
  const drawn = page.container.querySelector("p");
  await pause(50);
  expect(page.errors).toEqual([]);
  expect(page.container.querySelector("p")).toBe(drawn);
});

test("Try again opens a page whose code failed, also after it failed once more", async () => {
  const { Component } = await import("react");
  const { default: dynamic } = await import("next/dynamic");
  const { lateCode } = await import("@/lib/portal/lateCode");
  const { lateView } = await import("./lateView");
  let line = "down";
  const load = () =>
    line === "up"
      ? Promise.resolve(() => <p>{VIEW_TEXT}</p>)
      : Promise.reject(new Error("The line is down"));
  const View = lateView({
    FromServer: dynamic(load),
    Loading: () => <p>Loading</p>,
    late: lateCode(load),
  });
  // biome-ignore lint/style/useReactFunctionComponents: React catches errors only in a class.
  class ErrorScreen extends Component {
    state = { failed: false };
    static getDerivedStateFromError() {
      return { failed: true };
    }
    render() {
      return this.state.failed ? (
        <button onClick={() => this.setState({ failed: false })} type="button">
          Try again
        </button>
      ) : (
        <View />
      );
    }
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container, { onCaughtError: () => undefined });
  mounted.push({ container, root });
  const failed = () => container.textContent === "Try again";
  const tryAgain = () =>
    container
      .querySelector("button")
      .dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  root.render(<ErrorScreen />);
  expect(await timeUntil(failed)).toBeLessThan(900);
  tryAgain();
  await timeUntil(() => container.textContent === "Loading");
  expect(await timeUntil(failed)).toBeLessThan(900);
  line = "up";
  tryAgain();
  expect(await timeUntil(() => container.textContent === VIEW_TEXT)).toBeLessThan(900);
});
