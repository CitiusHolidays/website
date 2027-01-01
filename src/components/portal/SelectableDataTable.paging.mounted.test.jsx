// biome-ignore-all lint/performance/noJsxPropsBind: Mounted contracts intentionally use inline callbacks to model consumer render props.

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act, useState } from "react";
import { createRoot } from "react-dom/client";

const noop = () => undefined;
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/portal/queries",
});

let PortalFilterActionsProvider;
let SelectableDataTable;
let WorkspacePagination;
let unmount = noop;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  for (const key of ["document", "HTMLElement", "Element", "Node", "Event", "MutationObserver"]) {
    globalThis[key] = dom.window[key];
  }
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  // Base UI picks its layout effects when it loads, so the document has to exist first.
  [{ PortalFilterActionsProvider }, { SelectableDataTable }, { WorkspacePagination }] =
    await Promise.all([
      import("@/components/portal/PortalFilterActions"),
      import("@/components/portal/SelectableDataTable"),
      import("@/components/portal/workspace/PortalWorkspaceHeader"),
    ]);
});

afterEach(() => unmount());
afterAll(() => dom.window.close());

const COLUMNS = [
  { id: "name", kind: "identity", label: "Name", render: (row) => row.id },
  { id: "rank", label: "Rank", render: (row) => row.rank, sortValue: (row) => row.rank },
];

/** Rows of one server page: `rank` runs backwards, so sorting by it puts later rows first. */
const serverRows = (from, count) =>
  Array.from({ length: count }, (_, index) => ({
    id: `row-${from + index}`,
    rank: 1000 - from - index,
  }));

/** A page as the workspace draws it: the list, then the page's own control under it. */
async function mountList({ chunks, table = true, ...props }) {
  let answer = noop;
  function List() {
    const [read, setRead] = useState(1);
    const [isLoadingMore, setLoading] = useState(false);
    let from = 1;
    const pages = chunks.map((count) => {
      const page = serverRows(from, count);
      from += count;
      return page;
    });
    const rows = pages.slice(0, read).flat();
    answer = () => {
      setLoading(false);
      setRead((current) => current + 1);
    };
    const pagination = {
      canLoadMore: read < chunks.length && !isLoadingMore,
      isLoadingMore,
      loadedCount: rows.length,
      loadMore: () => setLoading(true),
    };
    return (
      <PortalFilterActionsProvider clearAllFilters={noop} pagination={pagination}>
        {table ? (
          <SelectableDataTable
            columns={COLUMNS}
            columnsId="paged"
            empty="None"
            rows={rows}
            {...props}
          />
        ) : null}
        <WorkspacePagination pagination={pagination} />
      </PortalFilterActionsProvider>
    );
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<List />));
  unmount = async () => {
    unmount = noop;
    await act(async () => root.unmount());
    container.remove();
  };
  const buttons = () => [...container.querySelectorAll("button")];
  const named = (label) => buttons().find((button) => button.textContent.trim() === label);
  const press = (label) => act(async () => named(label).click());
  return {
    arrive: () => act(async () => answer()),
    container,
    named,
    pagers: () =>
      buttons().filter((button) =>
        ["Next", "Load more records", "Loading more…"].includes(button.textContent.trim())
      ),
    press,
    rowIds: () =>
      [...container.querySelectorAll("tbody tr")].map((row) => row.cells[0].textContent),
    status: () => container.querySelector('[role="status"]')?.textContent,
  };
}

const ids = (from, to) =>
  Array.from({ length: to - from + 1 }, (_, index) => `row-${from + index}`);

/** Presses the one paging control until it can do no more, and keeps what each page last showed. */
async function walk(list) {
  const pages = new Map();
  for (let step = 0; step < 40; step += 1) {
    pages.set(list.status().split("–")[0], list.rowIds());
    const [pager, ...others] = list.pagers();
    expect(others).toEqual([]);
    if (pager.textContent.trim() === "Next" && pager.getAttribute("aria-disabled") === "true") {
      return [...pages.values()].flat();
    }
    // biome-ignore lint/performance/noAwaitInLoops: each press depends on the page before it.
    await act(async () => pager.click());
    if (list.named("Loading more…")) {
      await list.arrive();
    }
  }
  throw new Error("The list never reached its end.");
}

describe("One paging control", () => {
  for (const [what, chunks] of [
    ["full pages and a part-full end", [50, 50, 30]],
    ["full pages to the very end", [50, 50]],
    ["part-full loads", [30, 45, 7, 60]],
    ["loads that bring nothing", [50, 0, 25, 0]],
  ]) {
    test(`shows every row once, in order: ${what}`, async () => {
      const total = chunks.reduce((sum, count) => sum + count, 0);
      expect(await walk(await mountList({ chunks }))).toEqual(ids(1, total));
    });
  }

  test("Next at the end of the loaded rows loads more and opens them", async () => {
    const list = await mountList({ chunks: [50, 20] });
    expect(list.status()).toBe("1–25 of 50 loaded so far");
    await list.press("Next");
    const next = list.named("Next");
    next.focus();
    await list.press("Next");
    expect(list.rowIds()).toEqual(ids(26, 50));
    expect(next.textContent).toBe("Loading more…");
    expect(document.activeElement).toBe(next);
    await list.press("Loading more…");
    await list.arrive();
    expect(list.rowIds()).toEqual(ids(51, 70));
    expect(list.status()).toBe("51–70 of 70");
    expect(document.activeElement).toBe(next);
    expect(next.getAttribute("aria-disabled")).toBe("true");
  });

  test("a part-full page fills up before the list moves on", async () => {
    const list = await mountList({ chunks: [30, 40] });
    await list.press("Next");
    expect(list.rowIds()).toEqual(ids(26, 30));
    await list.press("Load more records");
    await list.arrive();
    expect(list.rowIds()).toEqual(ids(26, 50));
  });

  test("going back while rows load is not undone when they arrive", async () => {
    const list = await mountList({ chunks: [50, 20] });
    await list.press("Next");
    await list.press("Next");
    await list.press("Previous");
    await list.arrive();
    expect(list.rowIds()).toEqual(ids(1, 25));
  });

  test("a sorted list starts again when loaded rows belong before those on screen", async () => {
    const list = await mountList({ chunks: [50, 20] });
    await list.press("Rank");
    expect(list.rowIds()[0]).toBe("row-50");
    await list.press("Next");
    await list.press("Load more records");
    await list.arrive();
    expect(list.rowIds()[0]).toBe("row-70");
    expect(list.status()).toBe("1–25 of 70");
  });

  test("a load that finds nothing says so", async () => {
    const list = await mountList({ chunks: [10, 0, 5], filtersActive: true });
    expect(list.status()).toBe("1–10 of 10 found so far");
    await list.press("Load more records");
    expect(list.status()).not.toContain("added none");
    await list.arrive();
    expect(list.status()).toBe("1–10 of 10 found so far; the last load added none");
  });

  test("an empty list loads from its own message, and only there", async () => {
    const list = await mountList({ chunks: [0, 3] });
    expect(list.pagers()).toHaveLength(1);
    await list.press("Load more records");
    expect(list.pagers()).toHaveLength(1);
    await list.arrive();
    expect(list.rowIds()).toEqual(ids(1, 3));
  });

  test("a page without a main table keeps the page's own control", async () => {
    const list = await mountList({ chunks: [50, 50], table: false });
    expect(list.named("Load more records")).toBeDefined();
    expect(list.pagers()).toHaveLength(1);
    expect(list.status()).toBeUndefined();
  });

  test("a short complete list has no control and no count", async () => {
    const list = await mountList({ chunks: [12] });
    expect(list.pagers()).toEqual([]);
    expect(list.status()).toBeUndefined();
  });
});
