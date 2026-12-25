import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MoreRows } from "./TravelWorkspaceUi";

const dom = new JSDOM("<!doctype html><html><body></body></html>");
let root: Root;
let container: HTMLElement;
let finishLoad: () => void;

beforeAll(() => {
  Object.assign(globalThis, {
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    Node: dom.window.Node,
    window: dom.window,
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});
afterAll(() => dom.window.close());

/** A list whose loads end, one by one, on these totals. */
function List({ totals }: { totals: number[] }) {
  const [step, setStep] = useState(0);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    finishLoad = () => {
      setStep(step + 1);
      setLoading(false);
    };
  }, [step]);
  const isLast = step === totals.length - 1;
  const settled = isLast ? "Exhausted" : "CanLoadMore";
  return (
    <MoreRows
      label="Load more Job Cards"
      noun={["Job Card", "Job Cards"]}
      page={{
        loadMore: () => setLoading(true),
        results: Array.from({ length: totals[step] ?? 0 }),
        status: loading ? "LoadingMore" : settled,
      }}
    />
  );
}

async function draw(totals: number[]) {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<List totals={totals} />));
}
const status = () => container.querySelector('[role="status"]')?.textContent;
const button = () => container.querySelector("button");
const press = () => act(async () => button()?.click());
const arrive = () => act(async () => finishLoad());

test("Every press on Load more changes the count under a closed list", async () => {
  await draw([6, 13, 27, 28]);
  expect(status()).toBe("6 Job Cards loaded so far");
  await press();
  expect(button()?.textContent).toBe("Loading more…");
  await arrive();
  expect(status()).toBe("13 Job Cards loaded so far");
  await press();
  await arrive();
  expect(status()).toBe("27 Job Cards loaded so far");
  await press();
  await arrive();
  expect(status()).toBe("All 28 Job Cards loaded");
  expect(button()).toBeNull();
});

test("A load that brings nothing to see goes on to the next by itself", async () => {
  await draw([1, 1, 1, 4, 5]);
  expect(status()).toBe("1 Job Card loaded so far");
  await press();
  await arrive();
  expect(button()?.textContent).toBe("Loading more…");
  await arrive();
  expect(button()?.textContent).toBe("Loading more…");
  await arrive();
  // It found some, so it waits for the next press.
  expect(status()).toBe("4 Job Cards loaded so far");
  expect(button()?.textContent).toBe("Load more Job Cards");
});

test("A list that gets shorter later loads nothing by itself", async () => {
  await draw([6, 13, 6, 6]);
  await press();
  await arrive();
  expect(status()).toBe("13 Job Cards loaded so far");
  // Records were taken away, back to the number at the press.
  await arrive();
  expect(status()).toBe("6 Job Cards loaded so far");
  expect(button()?.textContent).toBe("Load more Job Cards");
});

test("A list that came whole shows no button and no count", async () => {
  await draw([3]);
  expect(container.textContent).toBe("");
});
