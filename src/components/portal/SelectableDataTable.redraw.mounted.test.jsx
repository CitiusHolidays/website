import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citius.test/portal/tickets",
});
const drawn = [];
let SelectableDataTable;
let createRoot;
let unmount = async () => undefined;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  for (const key of ["document", "HTMLElement", "Element", "Node", "Event", "MouseEvent"]) {
    globalThis[key] = dom.window[key];
  }
  globalThis.PointerEvent = dom.window.PointerEvent ?? dom.window.MouseEvent;
  globalThis.MutationObserver = dom.window.MutationObserver;
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  // Base UI picks its layout effects when it loads, so the document has to exist first.
  [{ createRoot }, { SelectableDataTable }] = await Promise.all([
    import("react-dom/client"),
    import("@/components/portal/SelectableDataTable"),
  ]);
});
afterEach(() => unmount());
afterAll(() => dom.window.close());

/** A ticket's own fact, and the date of the Job Card it is linked to. */
const columnsWith = (dates) => [
  {
    id: "traveller",
    kind: "identity",
    label: "Traveller",
    render: (row) => {
      drawn.push(row.id);
      return row.name;
    },
  },
  { id: "date", label: "Travel date", render: (row) => dates[row.job] },
];
const FIRST = columnsWith({ a: "5 March", b: "6 March" });
const ROWS = [
  { id: "1", job: "a", name: "Asha" },
  { id: "2", job: "b", name: "Bela" },
  { id: "3", job: "b", name: "Chetan" },
];

async function openTable(props) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const draw = async (next) => {
    drawn.length = 0;
    await act(async () =>
      root.render(
        <SelectableDataTable columns={FIRST} empty="None" rows={ROWS} selectable {...next} />
      )
    );
    return [...new Set(drawn)];
  };
  unmount = async () => {
    unmount = async () => undefined;
    await act(async () => root.unmount());
    container.remove();
  };
  expect(await draw(props)).toEqual(["1", "2", "3"]);
  return {
    container,
    draw,
    rows: () => [...container.querySelectorAll("tbody tr")].map((row) => row.textContent),
  };
}

test("A new answer that says the same draws no row again", async () => {
  const table = await openTable();
  expect(await table.draw({ rows: structuredClone(ROWS) })).toEqual([]);
});

test("Only the record that changed is drawn again", async () => {
  const table = await openTable();
  const rows = structuredClone(ROWS);
  rows[1].name = "Bela Kapoor";
  expect(await table.draw({ rows })).toEqual(["2"]);
  expect(table.rows()[1]).toContain("Bela Kapoor");
});

test("A change in a linked record shows, though no row says anything new", async () => {
  const table = await openTable();
  await table.draw({ columns: columnsWith({ a: "5 March", b: "9 April" }) });
  expect(table.rows()).toEqual(["Asha5 March", "Bela9 April", "Chetan9 April"]);
});

test("A reason for attention that changes elsewhere shows on the row", async () => {
  const table = await openTable();
  const late = (row) => (row.id === "2" ? { label: "Overdue", tone: "red" } : undefined);
  await table.draw({ rowAttention: late });
  const marked = () =>
    [...table.container.querySelectorAll("tbody tr")].map((row) => row.dataset.attention);
  expect(marked()).toEqual([undefined, "red", undefined]);
  await table.draw({ rowAttention: () => undefined });
  expect(marked()).toEqual([undefined, undefined, undefined]);
});

test("Ticking a row draws that row alone, and the tick stays with it", async () => {
  const table = await openTable();
  const box = () => table.container.querySelector('tbody [role="checkbox"][data-row-id="2"]');
  drawn.length = 0;
  await act(async () => box().click());
  expect([...new Set(drawn)]).toEqual(["2"]);
  expect(box().getAttribute("aria-checked")).toBe("true");
});

describe("One drawing of the rows", () => {
  /** A window whose width the test changes. */
  function resizable(startWidth) {
    const listeners = new Set();
    let width = startWidth;
    window.matchMedia = (media) => ({
      addEventListener: (_type, listener) => listeners.add(listener),
      get matches() {
        return media.includes("max-width: 767") && width < 768;
      },
      removeEventListener: (_type, listener) => listeners.delete(listener),
    });
    return {
      listeners,
      resizeTo: (next) => {
        width = next;
        return act(() => Promise.all([...listeners].map((listener) => listener())));
      },
    };
  }
  const drawings = ({ container }) => ({
    cards: container.querySelectorAll(".portal-record-cards > div").length,
    rows: container.querySelectorAll("tbody tr").length,
  });
  const ticked = ({ container }) =>
    [...container.querySelectorAll('[role="checkbox"][aria-checked="true"][data-row-id]')].map(
      (box) => box.dataset.rowId
    );
  const paper = (type) => act(async () => window.dispatchEvent(new window.Event(type)));
  afterEach(() => {
    window.matchMedia = undefined;
  });

  test("The table is drawn on a wide screen, the cards on a phone, and a tick survives the change", async () => {
    const screen = resizable(1024);
    const table = await openTable();
    expect(drawings(table)).toEqual({ cards: 0, rows: 3 });
    await act(async () => table.container.querySelector('[data-row-id="2"]').click());
    expect(ticked(table)).toEqual(["2"]);
    await screen.resizeTo(390);
    expect(drawings(table)).toEqual({ cards: 3, rows: 0 });
    expect(ticked(table)).toEqual(["2"]);
    await screen.resizeTo(1440);
    expect(drawings(table)).toEqual({ cards: 0, rows: 3 });
    expect(ticked(table)).toEqual(["2"]);
    await unmount();
    expect(screen.listeners.size).toBe(0);
  });

  test("Paper gets both, because its own width decides which one shows", async () => {
    resizable(1024);
    const table = await openTable();
    await paper("beforeprint");
    expect(drawings(table)).toEqual({ cards: 3, rows: 3 });
    await paper("afterprint");
    expect(drawings(table)).toEqual({ cards: 0, rows: 3 });
  });
});
