import { afterAll, beforeAll, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import PipelineLoading from "@/app/portal/pipeline/loading";

const dom = new JSDOM("<!doctype html><html><body></body></html>");

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Node = dom.window.Node;
});

afterAll(() => dom.window.close());

test("The route loads as the shared head and a column of cards per stage", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(<PipelineLoading />));
  expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
  expect(container.querySelector('[role="status"]').textContent).toBe("Loading Pipeline View");
  expect(container.querySelector('[data-testid="queries-loading-toolbar"]')).not.toBeNull();
  expect(container.querySelectorAll("[data-loading-column]")).toHaveLength(5);
  expect(container.querySelectorAll("[data-skeleton-card]")).toHaveLength(15);
  await act(async () => root.unmount());
});
