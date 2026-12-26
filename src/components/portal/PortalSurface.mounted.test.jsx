import { afterAll, beforeAll, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { Activity, act } from "react";
import { createRoot } from "react-dom/client";
import { PortalSurface } from "./PortalSurface";

const dom = new JSDOM("<!doctype html><html><body></body></html>");

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Node = dom.window.Node;
});

afterAll(() => dom.window.close());

test("the document carries the portal mark only while a portal route is on screen", async () => {
  const root = createRoot(document.createElement("div"));
  const marked = () => document.documentElement.hasAttribute("data-portal");
  const show = (mode) =>
    act(async () =>
      root.render(
        <Activity mode={mode}>
          <PortalSurface />
        </Activity>
      )
    );

  await show("visible");
  expect(marked()).toBe(true);
  // Cache Components hides the route it leaves instead of unmounting it.
  await show("hidden");
  expect(marked()).toBe(false);
  await show("visible");
  expect(marked()).toBe(true);
  await act(async () => root.unmount());
  expect(marked()).toBe(false);
});
