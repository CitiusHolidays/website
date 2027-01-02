// biome-ignore-all lint/performance/noJsxPropsBind: Mounted contracts intentionally use inline callbacks to model consumer render props.

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { drawBothRowLayouts } from "@/components/portal/rowLayoutTestDom";
import { queriesFrom } from "../../../test-helpers/queriesFrom";

const noop = () => undefined;
// The Columns menu of a page's main table asks for its saved layouts, and there are none here.
const NO_LAYOUTS = [];
mock.module("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useMutation: () => noop,
  useQueries: queriesFrom(() => NO_LAYOUTS),
  useQuery: () => NO_LAYOUTS,
}));
mock.module("@/components/portal/PortalConfirmDialog", () => ({ usePortalConfirm: () => ({}) }));
mock.module("@/components/portal/PortalToast", () => ({ usePortalToast: () => ({}) }));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/portal/queries",
});

let PortalFilterActionsProvider;
let PortalToolbarSlot;
let SelectableDataTable;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  for (const key of [
    "document",
    "HTMLElement",
    "Element",
    "Node",
    "Event",
    "MouseEvent",
    "PointerEvent",
    "KeyboardEvent",
    "MutationObserver",
  ]) {
    globalThis[key] = dom.window[key];
  }
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  // Base UI picks its layout effects when it loads, so the document has to exist first.
  [{ PortalFilterActionsProvider }, { PortalToolbarSlot }, { SelectableDataTable }] =
    await Promise.all([
      import("@/components/portal/PortalFilterActions"),
      import("@/components/portal/PortalToolbarSlot"),
      import("@/components/portal/SelectableDataTable"),
    ]);
});

afterEach(() => window.localStorage.clear());
afterAll(() => dom.window.close());

const ROWS = [
  { client: "Alpha", id: "q-1", owner: "Nina", queryCode: "Q-0001" },
  { client: "Bravo", id: "q-2", owner: "Omar", queryCode: "Q-0002" },
];
const COLUMNS = [
  {
    id: "query",
    kind: "identity",
    label: "Query",
    render: (row) => row.queryCode,
    sortValue: (row) => row.queryCode,
  },
  { hideable: true, id: "client", label: "Client", maxWidth: 200, render: (row) => row.client },
  {
    defaultHidden: true,
    hideable: true,
    id: "owner",
    label: "Owner",
    render: (row) => row.owner,
    sortValue: (row) => row.owner,
  },
  {
    id: "action",
    kind: "action",
    label: "Action",
    render: (row) => <button type="button">Edit {row.queryCode}</button>,
  },
];

async function mount(element) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(element));
  return {
    container,
    headers: () => [...container.querySelectorAll("th")].map((cell) => cell.textContent.trim()),
    rerender: (next) => act(async () => root.render(next)),
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

const click = (node, init) =>
  act(async () => {
    if (init) {
      node.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init }));
    } else {
      node.click();
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

const columnsButton = (scope = document) =>
  [...scope.querySelectorAll("button")].find((button) => button.textContent.trim() === "Columns");

async function toggleColumn(label) {
  await click(columnsButton());
  await click(document.querySelector(`[role="checkbox"][aria-label="${label} column"]`));
  await click(columnsButton());
}

const WASH = /amber|attention/u;

describe("Record table columns", () => {
  test("A default-hidden column starts out of the table and the cards, and the menu brings it back", async () => {
    const view = await mount(<SelectableDataTable columns={COLUMNS} empty="None" rows={ROWS} />);
    expect(view.headers()).toEqual(["Query", "Client", "Action"]);
    expect(view.container.textContent).not.toContain("Nina");

    await toggleColumn("Owner");
    expect(view.headers()).toEqual(["Query", "Client", "Owner", "Action"]);
    await drawBothRowLayouts();
    expect(view.container.querySelector(".md\\:hidden").textContent).toContain("Nina");
    await view.unmount();
  });

  test("A fact that another cell shows can start hidden in the table and keep its line on a phone card", async () => {
    const columns = COLUMNS.map((column) =>
      column.id === "owner" ? { ...column, defaultHidden: "table" } : column
    );
    const table = <SelectableDataTable columns={columns} empty="None" rows={ROWS} />;
    const desktop = await mount(table);
    expect(desktop.headers()).toEqual(["Query", "Client", "Action"]);
    await desktop.unmount();

    window.matchMedia = (media) => ({
      addEventListener: noop,
      matches: media.includes("max-width: 767"),
      removeEventListener: noop,
    });
    const phone = await mount(table);
    const cards = phone.container.querySelector(".portal-record-cards");
    expect(cards.textContent).toContain("Nina");
    await toggleColumn("Owner");
    expect(cards.textContent).not.toContain("Nina");
    await phone.unmount();
    window.matchMedia = undefined;
  });

  test("A phone card starts with the same columns as the table", async () => {
    const desktop = await mount(<SelectableDataTable columns={COLUMNS} empty="None" rows={ROWS} />);
    const shown = desktop.headers();
    await desktop.unmount();
    window.matchMedia = (media) => ({
      addEventListener: noop,
      matches: media.includes("max-width: 767"),
      removeEventListener: noop,
    });
    const phone = await mount(<SelectableDataTable columns={COLUMNS} empty="None" rows={ROWS} />);
    await drawBothRowLayouts();
    expect(phone.headers()).toEqual(shown);
    expect(phone.container.querySelector(".portal-record-cards").textContent).not.toContain("Nina");
    await phone.unmount();
    window.matchMedia = undefined;
  });

  test("A table with a columnsId remembers the choice; one without forgets it", async () => {
    const remembered = (
      <SelectableDataTable columns={COLUMNS} columnsId="queries" empty="None" rows={ROWS} />
    );
    const first = await mount(remembered);
    await toggleColumn("Owner");
    await toggleColumn("Client");
    expect(first.headers()).toEqual(["Query", "Owner", "Action"]);
    await first.unmount();

    const second = await mount(remembered);
    expect(second.headers()).toEqual(["Query", "Owner", "Action"]);
    await second.unmount();

    const other = await mount(<SelectableDataTable columns={COLUMNS} empty="None" rows={ROWS} />);
    expect(other.headers()).toEqual(["Query", "Client", "Action"]);
    await other.unmount();
  });

  test("Unreadable saved columns fall back to the defaults", async () => {
    window.localStorage.setItem("portal-columns:broken", "{not json");
    const view = await mount(
      <SelectableDataTable columns={COLUMNS} columnsId="broken" empty="None" rows={ROWS} />
    );
    expect(view.headers()).toEqual(["Query", "Client", "Action"]);
    await view.unmount();
  });

  test("Hiding a sorted column clears its sort", async () => {
    const view = await mount(<SelectableDataTable columns={COLUMNS} empty="None" rows={ROWS} />);
    await toggleColumn("Owner");
    const owner = [...view.container.querySelectorAll("th button")].find((button) =>
      button.textContent.includes("Owner")
    );
    await click(owner);
    await click(owner);
    expect(view.container.querySelector("tbody tr").textContent).toContain("Q-0002");
    await toggleColumn("Owner");
    expect(view.container.querySelector("tbody tr").textContent).toContain("Q-0001");
    await view.unmount();
  });

  test("The menu moves into the toolbar when there is one, and back when it goes", async () => {
    const page = (withToolbar) => (
      <>
        <header>{withToolbar ? <PortalToolbarSlot /> : null}</header>
        <main>
          <SelectableDataTable columns={COLUMNS} empty="None" rows={ROWS} />
        </main>
      </>
    );
    const view = await mount(page(true));
    const part = (name) => view.container.querySelector(name);
    const hasMenu = (name) => columnsButton(part(name)) !== undefined;
    expect(["header", "main"].map(hasMenu)).toEqual([true, false]);

    await click(columnsButton(part("header")));
    await click(document.querySelector('[role="checkbox"][aria-label="Client column"]'));
    expect(view.headers()).toEqual(["Query", "Action"]);

    await view.rerender(page(false));
    expect(["header", "main"].map(hasMenu)).toEqual([false, true]);
    await view.unmount();
  });

  test("Among several tables only the screen's main one may use the toolbar", async () => {
    const page = (mainId) => (
      <>
        <header>
          <PortalToolbarSlot />
        </header>
        <aside>
          <SelectableDataTable columns={COLUMNS} empty="None" rows={ROWS} />
        </aside>
        <main>
          <SelectableDataTable columns={COLUMNS} columnsId={mainId} empty="None" rows={ROWS} />
        </main>
      </>
    );
    const view = await mount(page());
    const placement = () =>
      ["header", "aside", "main"].map(
        (name) => columnsButton(view.container.querySelector(name)) !== undefined
      );
    expect(placement()).toEqual([false, true, true]);
    await view.rerender(page("flights"));
    expect(placement()).toEqual([true, true, false]);
    await view.unmount();
  });
});

describe("Opening a record from its row", () => {
  const table = (props) => (
    <SelectableDataTable columns={COLUMNS} empty="None" rows={ROWS} selectable {...props} />
  );
  const row = (view, index = 0) => view.container.querySelectorAll("tbody tr")[index];

  test("The identity cell holds a real button, and the row opens the same record", async () => {
    const opened = [];
    const view = await mount(table({ onOpenRow: (record) => opened.push(record.id) }));
    const opener = row(view).querySelector('button[aria-label="Open Q-0001"]');
    await click(opener);
    expect(opened).toEqual(["q-1"]);

    await click(row(view, 1).querySelectorAll("td")[2]);
    expect(opened).toEqual(["q-1", "q-2"]);
    expect(document.activeElement.getAttribute("aria-label")).toBe("Open Q-0002");
    await view.unmount();
  });

  test("Row controls, modified clicks and text selection do not open the record", async () => {
    const opened = [];
    const view = await mount(table({ onOpenRow: (record) => opened.push(record.id) }));
    const [, , cell] = row(view).querySelectorAll("td");
    await click([...row(view).querySelectorAll("button")].at(-1));
    expect(opened).toEqual([]);
    await click(row(view).querySelector('[role="checkbox"]'));
    expect(opened).toEqual([]);
    await click(cell, { metaKey: true });
    expect(opened).toEqual([]);
    const range = document.createRange();
    range.selectNodeContents(cell);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
    expect(window.getSelection().isCollapsed).toBe(false);
    await click(cell);
    window.getSelection().removeAllRanges();
    expect(opened).toEqual([]);
    await view.unmount();
  });

  test("The open record is marked in the table and the cards", async () => {
    const view = await mount(table({ onOpenRow: noop, openRowId: "q-2" }));
    await drawBothRowLayouts();
    expect(row(view, 1).getAttribute("aria-current")).toBe("true");
    expect(row(view, 0).getAttribute("aria-current")).toBeNull();
    expect(view.container.querySelectorAll('.md\\:hidden [aria-current="true"]')).toHaveLength(1);
    await view.unmount();
  });

  test("The row's one button names its record, so closing it returns focus to that row", async () => {
    const view = await mount(table({ onOpenRow: noop, openRowId: "q-2" }));
    const [first, second] = [0, 1].map((index) => row(view, index));
    expect(first.querySelectorAll("[data-record-opener]")).toHaveLength(1);
    expect(first.querySelector('[data-record-opener="q-1"]').ariaCurrent).toBeFalsy();
    const openButton = second.querySelector('button[data-record-opener="q-2"]');
    expect(openButton.getAttribute("aria-current")).toBe("true");
    await view.unmount();
  });

  test("Opening from a sorted table hands over the order on screen; unsorted follows the list", async () => {
    const opened = [];
    const view = await mount(
      table({ onOpenRow: (record, options) => opened.push([record.id, options.order]) })
    );
    await click(row(view).querySelector("[data-record-opener]"));
    const sort = [...view.container.querySelectorAll("th button")].find(
      (button) => button.textContent.trim() === "Query"
    );
    await click(sort);
    await click(sort);
    await click(row(view).querySelector("[data-record-opener]"));
    expect(opened).toEqual([
      ["q-1", undefined],
      ["q-2", ["q-2", "q-1"]],
    ]);
    await view.unmount();
  });

  test("Phone cards open the record too", async () => {
    const opened = [];
    const view = await mount(table({ onOpenRow: (record) => opened.push(record.id) }));
    await drawBothRowLayouts();
    await click(view.container.querySelector('.md\\:hidden button[aria-label="Open Q-0001"]'));
    expect(opened).toEqual(["q-1"]);
    await view.unmount();
  });

  test("Without onOpenRow a row is not interactive", async () => {
    const view = await mount(table());
    expect(view.container.querySelector('button[aria-label^="Open"]')).toBeNull();
    expect(view.container.querySelector(".portal-press-row")).toBeNull();
    await view.unmount();
  });

  test("A row lights up under the mouse only when pressing it opens a record", async () => {
    const classesOf = async (props) => {
      const view = await mount(table(props));
      const { className } = view.container.querySelector("tbody tr");
      await view.unmount();
      return className.split(" ");
    };
    const opening = await classesOf({ onOpenRow: noop });
    expect(opening).toContain("hover:bg-brand-light");
    expect(opening).toContain("cursor-pointer");
    const plain = await classesOf({});
    expect(plain.filter((name) => name.startsWith("hover:"))).toEqual([]);
    expect(plain).not.toContain("cursor-pointer");
  });

  test("A row or card that opens nothing has no hand, lights up nowhere and answers no press", async () => {
    const view = await mount(table());
    await drawBothRowLayouts();
    const cards = [...view.container.querySelectorAll(".md\\:hidden *")];
    const lines = [...view.container.querySelectorAll("tbody tr")];
    expect(lines).toHaveLength(ROWS.length);
    expect(cards.some((node) => node.textContent.includes("Q-0001"))).toBe(true);
    const looks = [...lines, ...cards]
      // The room around a tick box is pressed for the tick, and opens nothing.
      .filter(
        (node) =>
          !(
            node.closest("button, a, input, label") ||
            node.querySelector(':scope > [role="checkbox"], :scope > input')
          )
      )
      .flatMap((node) => [...node.classList]);
    expect(
      looks.filter(
        (name) =>
          name === "cursor-pointer" || name.startsWith("hover:") || name.startsWith("portal-press")
      )
    ).toEqual([]);
    await view.unmount();
  });

  test("Only a row or card that opens a record answers a press", async () => {
    const view = await mount(table({ onOpenRow: noop }));
    await drawBothRowLayouts();
    const pressed = [...view.container.querySelectorAll(".portal-press-row")];
    expect(pressed.filter((node) => node.matches("tbody tr"))).toHaveLength(ROWS.length);
    expect(pressed.filter((node) => node.closest(".md\\:hidden"))).toHaveLength(ROWS.length);
    await view.unmount();
  });
});

describe("Ticked and waiting rows", () => {
  const table = ({ rowsUpdating = false, ...props } = {}) => (
    <PortalFilterActionsProvider clearAllFilters={noop} rowsUpdating={rowsUpdating}>
      <SelectableDataTable
        columns={COLUMNS}
        columnsId="queries"
        empty="None"
        rows={ROWS}
        selectable
        {...props}
      />
    </PortalFilterActionsProvider>
  );

  test("The bulk bar comes after the rows, outside their scroll box, and goes with the ticks", async () => {
    const view = await mount(table());
    const bar = () => view.container.querySelector(".portal-bulk-bar");
    const rows = view.container.querySelector("section");
    const before = [...view.container.querySelector(".portal-record-frame").children];
    expect(bar()).toBeNull();
    await click(view.container.querySelector('tbody [role="checkbox"]'));
    expect(bar().textContent).toContain("1 record selected");
    expect(rows.contains(bar())).toBe(false);
    expect([...view.container.querySelector(".portal-record-frame").children]).toEqual([
      ...before,
      bar(),
    ]);
    await click([...bar().querySelectorAll("button")].find((b) => b.textContent === "Clear"));
    expect(bar()).toBeNull();
    await view.unmount();
  });

  test("Rows wait only while their replacements load, never by the row", async () => {
    const waiting = ({ container }) => [...container.querySelectorAll(".portal-waiting")];
    const view = await mount(table());
    expect(waiting(view)).toHaveLength(0);
    await view.rerender(table({ rowsUpdating: true }));
    expect(waiting(view)).toHaveLength(2);
    expect(waiting(view).some((node) => node.matches("tr, td"))).toBe(false);
    await view.rerender(table());
    expect(waiting(view)).toHaveLength(0);
    await view.rerender(table({ columnsId: undefined, rowsUpdating: true }));
    expect(waiting(view)).toHaveLength(0);
    await view.unmount();
  });
});

describe("Attention", () => {
  test("A row that needs attention carries one mark with its reason and no wash", async () => {
    const view = await mount(
      <SelectableDataTable
        columns={COLUMNS}
        empty="None"
        rowAttention={(record) =>
          record.id === "q-1" ? { label: "Ticketing scope pending", tone: "warning" } : undefined
        }
        rows={ROWS}
      />
    );
    await drawBothRowLayouts();
    const [first, second] = view.container.querySelectorAll("tbody tr");
    expect(first.querySelector("td button").getAttribute("aria-label")).toBe(
      "Needs attention: Ticketing scope pending"
    );
    expect(first.className).not.toMatch(WASH);
    expect(second.querySelector('button[aria-label^="Needs attention"]')).toBeNull();
    expect(view.container.querySelector(".md\\:hidden").textContent).toContain(
      "Ticketing scope pending"
    );
    await view.unmount();
  });
});

describe("A press on the attention mark", () => {
  const rowAttention = () => ({ label: "Ticketing scope pending", tone: "warning" });
  const reason = () => document.querySelector('[role="dialog"][aria-label="Needs attention"]');
  /** What a browser sends for one press; a key sends a click without detail. */
  const press = async (node, pointerType, init) => {
    if (pointerType) {
      await act(async () =>
        node.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType }))
      );
    }
    await click(node, { detail: pointerType ? 1 : 0, ...init });
  };
  const mountList = async (props) => {
    const opened = [];
    const view = await mount(
      <SelectableDataTable
        columns={COLUMNS}
        empty="None"
        onOpenRow={({ id }) => opened.push(id)}
        rowAttention={rowAttention}
        rows={ROWS}
        {...props}
      />
    );
    const [, row] = view.container.querySelectorAll("tbody tr");
    return { mark: row.querySelector('[aria-label^="Needs attention"]'), opened, row, view };
  };

  test("With a mouse it opens the record once, and the row's opener holds focus", async () => {
    const { mark, opened, row, view } = await mountList();
    await press(mark, "mouse");
    expect(opened).toEqual(["q-2"]);
    expect(reason()).toBeNull();
    expect(document.activeElement).toBe(row.querySelector("[data-record-opener]"));
    await view.unmount();
  });

  test("With a mouse and a modifier key it does nothing, like the rest of the row", async () => {
    const { mark, opened, view } = await mountList();
    await press(mark, "mouse", { metaKey: true });
    expect(opened).toEqual([]);
    expect(reason()).toBeNull();
    await view.unmount();
  });

  test("A tap opens the reason", async () => {
    const { mark, opened, view } = await mountList();
    await press(mark, "touch");
    expect(reason().textContent).toBe("Ticketing scope pending");
    expect(opened).toEqual([]);
    await view.unmount();
  });

  test("Enter opens the reason, after a mouse press too", async () => {
    const { mark, opened, view } = await mountList();
    await press(mark, "mouse");
    await press(mark);
    expect(reason().textContent).toBe("Ticketing scope pending");
    expect(opened).toEqual(["q-2"]);
    await view.unmount();
  });

  test("In a row that opens nothing, a mouse click still shows the reason", async () => {
    const { mark, view } = await mountList({ onOpenRow: undefined });
    await press(mark, "mouse");
    expect(reason().textContent).toBe("Ticketing scope pending");
    await view.unmount();
  });
});

describe("A fact is written once on a phone card", () => {
  const columns = [
    ...COLUMNS.slice(0, 2),
    { id: "scope", label: "Scope", render: () => "Scope pending" },
    { id: "status", kind: "status", label: "Status", render: () => "Pending" },
  ];
  test("A grey reason is a note, in the table and on the card", async () => {
    const reason = "Outstanding balance: due 4 Mar 2027";
    const view = await mount(
      <SelectableDataTable
        columns={columns}
        empty="None"
        rowAttention={() => ({ label: reason, tone: "neutral" })}
        rows={ROWS.slice(0, 1)}
      />
    );
    expect(view.container.querySelector("tbody td button").getAttribute("aria-label")).toBe(
      `Note: ${reason}`
    );
    await drawBothRowLayouts();
    const cards = view.container.querySelector(".portal-record-cards").textContent;
    expect(cards).toContain(`Note: ${reason}`);
    expect(cards).not.toContain("Needs attention");
    await view.unmount();
  });

  const card = async (attention) => {
    const view = await mount(
      <SelectableDataTable
        columns={columns}
        empty="None"
        rowAttention={() => attention}
        rows={ROWS.slice(0, 1)}
      />
    );
    await drawBothRowLayouts();
    const text = view.container.querySelector(".portal-record-cards").textContent;
    await view.unmount();
    return text;
  };

  test("The note takes the place of the line that says the same", async () => {
    const text = await card({ label: "Ticketing scope pending", repeats: ["scope"] });
    expect(text).toContain("Ticketing scope pending");
    expect(text).not.toContain("Scope pending");
    expect(text).toContain("Alpha");
  });

  test("The status in the corner takes the place of a note that says the same", async () => {
    const text = await card({ label: "Pending decision", repeats: ["status"] });
    expect(text).toContain("Pending");
    expect(text).not.toContain("Pending decision");
    expect(text).toContain("Scope pending");
  });

  test("A note that says something new stands beside both", async () => {
    const text = await card({ label: "Costing not started" });
    for (const fact of ["Costing not started", "Scope pending", "Pending"]) {
      expect(text).toContain(fact);
    }
  });
});

describe("Counts and empty results", () => {
  const empty = (props, moreToLoad) => (
    <PortalFilterActionsProvider clearAllFilters={noop} moreToLoad={moreToLoad}>
      <SelectableDataTable columns={COLUMNS} empty="None" filtersActive rows={[]} {...props} />
    </PortalFilterActionsProvider>
  );

  test("A filter that hides every loaded row says so while the page can load more", async () => {
    const view = await mount(empty({}, true));
    expect(view.container.textContent).toContain("Nothing in the records loaded so far matches.");
    expect(view.container.textContent).toContain("Load more records to keep looking");
    expect(view.container.textContent).not.toContain("No matches.");
    await view.rerender(empty({}, false));
    expect(view.container.textContent).toContain("No matches. Adjust or clear filters.");
    await view.unmount();
  });

  test("An empty first page is not called an empty list while the page can load more", async () => {
    const view = await mount(empty({ filtersActive: false }, true));
    expect(view.container.textContent).toContain("Nothing to show in the records read so far.");
    expect(view.container.textContent).toContain("Load more records to keep looking");
    expect(view.container.textContent).not.toContain("None");
    await view.rerender(empty({ filtersActive: false }, false));
    expect(view.container.textContent).toContain("None");
    await view.unmount();
  });

  test("A table with its own Load more says the same", async () => {
    const loads = [];
    const view = await mount(empty({ canLoadMore: true, onLoadMore: () => loads.push("more") }));
    expect(view.container.textContent).toContain("Nothing in the records loaded so far matches.");
    await click(
      [...view.container.querySelectorAll("button")].find(
        (button) => button.textContent === "Load more records"
      )
    );
    expect(loads).toEqual(["more"]);
    await view.unmount();
  });

  test("A complete list says which of its rows are on screen", async () => {
    const rows = Array.from({ length: 30 }, (_, index) => ({
      id: `r-${index}`,
      queryCode: `R${index}`,
    }));
    const view = await mount(<SelectableDataTable columns={COLUMNS} empty="None" rows={rows} />);
    expect(view.container.textContent).toContain("1–25 of 30");
    expect(view.container.textContent).not.toContain("so far");
    await view.unmount();
  });
});
