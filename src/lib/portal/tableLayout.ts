"use client";

import { useSyncExternalStore } from "react";
import { isRuntimeString } from "../runtimeValues";
import type { PortalGridColumn, PortalSortDirection } from "./portalDataGrid";

export interface TableSort {
  columnId: string;
  direction: PortalSortDirection;
}

/** What a saved layout says about a table: names of columns, and never a filter or a value. */
export interface TableLayout {
  /** Every column, in order. */
  columns: readonly string[];
  hidden: readonly string[];
  sort: TableSort | null;
}

type LayoutColumn = Pick<PortalGridColumn<never>, "hideable" | "id" | "kind">;

/** The record's name leads the row and its buttons end it, whatever a layout says. */
const isFixed = ({ kind }: Pick<LayoutColumn, "kind">) => kind === "identity" || kind === "action";

export const movableColumns = <Column extends Pick<LayoutColumn, "kind">>(
  columns: readonly Column[]
) => columns.filter((column) => !isFixed(column));

/**
 * The person's own columns in the chosen order. A name the table does not have is passed over, and a
 * column the order does not know keeps its usual place after the one before it.
 */
export function orderColumns<Column extends LayoutColumn>(
  columns: readonly Column[],
  order: readonly string[]
): Column[] {
  const movable = movableColumns(columns);
  const known = order.flatMap((id) => movable.find((column) => column.id === id) ?? []);
  if (known.length === 0) {
    return [...columns];
  }
  const placed = new Set(known);
  const ordered = [...placed];
  for (const [index, column] of movable.entries()) {
    if (!placed.has(column)) {
      const before = movable[index - 1];
      ordered.splice(before ? ordered.indexOf(before) + 1 : 0, 0, column);
    }
  }
  const next = ordered[Symbol.iterator]();
  return columns.map((column) => (isFixed(column) ? column : (next.next().value ?? column)));
}

/** The order after one column went one place up or down among those that can move. */
export function moveColumn(columns: readonly LayoutColumn[], id: string, by: -1 | 1): string[] {
  const ids = movableColumns(columns).map((column) => column.id);
  const from = ids.indexOf(id);
  const to = from + by;
  if (from < 0 || to < 0 || to >= ids.length) {
    return ids;
  }
  [ids[from], ids[to]] = [ids[to], ids[from]];
  return ids;
}

export const LAYOUT_GONE = "None of the columns of this layout is on this list any more.";

/** What a saved layout means for the columns this person has, or null when none of them is in it. */
export function fitLayout(
  columns: readonly (LayoutColumn & { sortable: boolean })[],
  { columns: order, hidden, sort }: TableLayout
) {
  const saved = new Set(order);
  const away = new Set(hidden);
  const known = movableColumns(columns).filter(({ id }) => saved.has(id));
  if (known.length === 0) {
    return null;
  }
  // A column made since the layout was saved follows its own default.
  const shown = Object.fromEntries(
    known.filter(({ hideable }) => hideable).map(({ id }) => [id, !away.has(id)])
  );
  const sorts =
    sort && shown[sort.columnId] !== false
      ? columns.some(({ id, sortable }) => sortable && id === sort.columnId)
      : false;
  return { order: [...order], shown, sort: sorts ? sort : null };
}

const ORDER_PREFIX = "portal-column-order:";
const NO_ORDER: readonly string[] = [];
const listeners = new Set<() => void>();
/** Holds the order for the visit, also when the browser refuses storage. */
const orders = new Map<string, readonly string[]>();

function readOrder(tableId: string): readonly string[] {
  const known = orders.get(tableId);
  if (known) {
    return known;
  }
  let order = NO_ORDER;
  try {
    const stored = JSON.parse(window.localStorage.getItem(ORDER_PREFIX + tableId) ?? "[]");
    order = Array.isArray(stored) ? stored.filter(isRuntimeString) : NO_ORDER;
  } catch {
    // Unreadable or refused: the table's own order.
  }
  orders.set(tableId, order);
  return order;
}

export function writeColumnOrder(tableId: string, order: readonly string[]) {
  orders.set(tableId, order);
  try {
    window.localStorage.setItem(ORDER_PREFIX + tableId, JSON.stringify(order));
  } catch {
    // Kept until the page is closed.
  }
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The order this person gave the table, remembered in this browser like the columns they chose. */
export function useColumnOrder(tableId: string | undefined) {
  return useSyncExternalStore(
    subscribe,
    () => (tableId ? readOrder(tableId) : NO_ORDER),
    () => NO_ORDER
  );
}

/** The table of the page, for the search window: it can change that table without leaving the page. */
export interface OpenTable {
  /** False when none of the layout's columns is on this table any more. */
  apply: (layout: TableLayout) => boolean;
  tableId: string;
}
let openTable: OpenTable | null = null;
const tableListeners = new Set<() => void>();

export function showOpenTable(table: OpenTable) {
  openTable = table;
  for (const listener of tableListeners) {
    listener();
  }
  return () => {
    if (openTable === table) {
      openTable = null;
    }
  };
}

export const useOpenTable = () =>
  useSyncExternalStore(
    (listener) => {
      tableListeners.add(listener);
      return () => {
        tableListeners.delete(listener);
      };
    },
    () => openTable,
    () => null
  );
