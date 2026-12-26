import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { act, Profiler, Suspense } from "react";
import { createRoot } from "react-dom/client";
import PortalWorkspace from "@/components/portal/PortalWorkspace";
import { PageBodyLoadingContext } from "@/components/portal/portalLoadingStore";
import WorkspacePage from "@/components/portal/WorkspacePage";
import {
  PortalPartLoading,
  PortalViewLoading,
} from "@/components/portal/workspace/portalAdminHelpers";
import { PORTAL_ROUTES } from "@/lib/portal/portalRouteManifest";
import PortalEntry from "./PortalEntry";

const PAGE_FILE = /(?:^|\/)page\.(?:js|tsx)$/;
const PAGE_NAME = /page\.(?:js|tsx)$/;
const WORKSPACE = /<(?:PortalWorkspace|WorkspacePage)\b/;
const PORTAL = fileURLToPath(new URL(".", import.meta.url));
/** Every page whose content is a view that loads its code on its own. */
const PAGES = readdirSync(PORTAL, { recursive: true })
  .map(String)
  .filter((file) => PAGE_FILE.test(file))
  .filter((file) => readFileSync(`${PORTAL}${file}`, "utf8").match(WORKSPACE))
  .map((file) => file.replace(PAGE_NAME, ""))
  .sort();

const loadingOf = (folder) =>
  ["js", "tsx"].map((type) => `${PORTAL}${folder}loading.${type}`).find((file) => existsSync(file));

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/portal",
});
let unmount = () => undefined;

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Node = dom.window.Node;
});
afterAll(() => dom.window.close());

async function draw(element) {
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () =>
    root.render(<SearchParamsContext value={new URLSearchParams()}>{element}</SearchParamsContext>)
  );
  unmount = () => act(async () => root.unmount());
  return container;
}

async function htmlOf(element) {
  const { innerHTML } = await draw(element);
  await unmount();
  return innerHTML;
}

describe("A portal page that waits for its own code", () => {
  test("Is every page in the list of portal routes", async () => {
    const pages = await Promise.all(PAGES.map((folder) => import(`${PORTAL}${folder}page`)));
    const views = pages.map(({ default: Page }) => Page().props.view);
    expect(views.sort()).toEqual(Object.keys(PORTAL_ROUTES).sort());
  });

  test.each(PAGES)("/portal/%s keeps a grey body of its own shape", async (folder) => {
    const { default: Page } = await import(`${PORTAL}${folder}page`);
    const loading = loadingOf(folder);
    let page = Page();
    let route;
    if (loading) {
      const { default: Loading } = await import(loading);
      route = await htmlOf(<Loading />);
    } else {
      // Without a loading.js the page brings its own place to wait in, or the sign-in shell returns.
      expect(page.type).toBe(WorkspacePage);
      page = WorkspacePage(page.props);
      expect(page.type).toBe(Suspense);
      route = await htmlOf(page.props.fallback);
      page = page.props.children;
    }
    expect(page.type).toBe(PortalWorkspace);

    const { bodyLoading = null } = page.props;
    const code = await htmlOf(
      <PageBodyLoadingContext value={bodyLoading}>
        <PortalViewLoading />
      </PageBodyLoadingContext>
    );
    expect(code).not.toBe(await htmlOf(<PortalPartLoading />));
    const body = await htmlOf(bodyLoading);
    expect(body).not.toBe("");
    // The same body stands there while the page is on its way and while its code is.
    expect(route).toContain(body);
    expect(code).toContain(body);
  });

  test("A part inside a page does not draw the page's body", async () => {
    const view = await draw(
      <PageBodyLoadingContext value={<p>the page</p>}>
        <PortalPartLoading />
      </PageBodyLoadingContext>
    );
    expect(view.textContent).toBe("");
    expect(view.querySelector('[aria-busy="true"]')).not.toBeNull();
    await unmount();
  });
});

test("The workspace starts early only once the page has loaded, not when it is parsed", async () => {
  let state = "interactive";
  Object.defineProperty(document, "readyState", { configurable: true, get: () => state });
  let draws = 0;
  const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
  await draw(
    <Profiler
      id="entry"
      onRender={() => {
        draws += 1;
      }}
    >
      <PortalEntry fallback={<p>shell</p>}>
        <p>workspace</p>
      </PortalEntry>
    </Profiler>
  );
  await settle();
  const before = draws;
  await act(async () => document.dispatchEvent(new window.Event("DOMContentLoaded")));
  await settle();
  expect(draws).toBe(before);

  state = "complete";
  await act(async () => window.dispatchEvent(new window.Event("load")));
  await settle();
  expect(draws).toBeGreaterThan(before);
  await unmount();
  Reflect.deleteProperty(document, "readyState");
});
