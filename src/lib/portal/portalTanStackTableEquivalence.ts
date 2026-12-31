"use client";

import type { ReactNode } from "react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  type ColumnDef,
  columnVisibilityFeature,
  createPaginatedRowModel,
  createSortedRowModel,
  metaHelper,
  rowPaginationFeature,
  rowSelectionFeature,
  rowSortingFeature,
  tableFeatures,
  useTable,
} from "@/components/ui/foundation/table";
import { isRuntimeBoolean, isRuntimeNumber, isRuntimeString } from "../runtimeValues";
import { type LoadedRowOrder, pageAfterRowsChange } from "./paginatedRows";
import type { PortalGridColumn, PortalSortDirection, PortalSortValue } from "./portalDataGrid";
import { preparePortalColumns } from "./portalDataGrid";
import type { PortalPaginationControl } from "./portalRouteManifest";

export interface PortalTanStackRow {
  id: unknown;
}

export interface PortalTanStackColumnMeta<Row extends PortalTanStackRow = PortalTanStackRow> {
  portalColumn: PortalGridColumn<Row>;
}

// biome-ignore assist/source/useSortedKeys: TanStack v9 feature plugins must precede dependent row-model slots.
const portalTanStackColumnFeatures = tableFeatures({
  columnMeta: metaHelper<PortalTanStackColumnMeta>(),
  columnVisibilityFeature,
  rowPaginationFeature,
  paginatedRowModel: createPaginatedRowModel(),
  rowSelectionFeature,
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
});

const PORTAL_PAGE_SIZE = 25;

type PortalTanStackColumnDef<Row extends PortalTanStackRow> = ColumnDef<
  typeof portalTanStackColumnFeatures,
  Row,
  unknown
>;

function normalizePortalSortValue(value: PortalSortValue): PortalSortValue {
  return isRuntimeString(value) && value.trim() === "" ? undefined : (value ?? undefined);
}

function comparePortalSortValues(left: PortalSortValue, right: PortalSortValue): number {
  if (left === right) {
    return 0;
  }
  if (isRuntimeNumber(left) && isRuntimeNumber(right)) {
    return left - right;
  }
  if (isRuntimeBoolean(left) && isRuntimeBoolean(right)) {
    return Number(left) - Number(right);
  }
  return String(left).localeCompare(String(right), "en-IN", {
    numeric: true,
    sensitivity: "base",
  });
}

export function createPortalTanStackColumns<Row extends PortalTanStackRow>(
  columns: readonly PortalGridColumn<Row>[]
): PortalTanStackColumnDef<Row>[] {
  return preparePortalColumns(columns).map((portalColumn) => {
    const getSortValue = portalColumn.sortValue ?? portalColumn.semanticValue;
    const shared = {
      cell: ({ row }: { row: { original: Row } }): ReactNode => portalColumn.render(row.original),
      enableHiding: portalColumn.hideable === true,
      enableSorting: Boolean(getSortValue),
      header: portalColumn.label,
      id: portalColumn.id,
      // SAFETY: this module owns the TanStack meta object and writes the complete PortalTanStackColumnMeta shape.
      meta: { portalColumn } as PortalTanStackColumnMeta,
    };
    // SAFETY: both branches build the complete TanStack column contract from a validated portal column.
    return getSortValue
      ? // SAFETY: the accessor branch supplies the complete accessor-column contract expected by TanStack.
        ({
          ...shared,
          accessorFn: (row: Row) => normalizePortalSortValue(getSortValue(row)),
          sortDescFirst: false,
          sortFn: (left, right, columnId) =>
            comparePortalSortValues(left.getValue(columnId), right.getValue(columnId)),
          sortUndefined: "last",
        } as PortalTanStackColumnDef<Row>)
      : // SAFETY: the display-column branch needs no accessor and shared contains its complete contract.
        (shared as PortalTanStackColumnDef<Row>);
  });
}

/** Where a table's next rows come from when the server holds more than are loaded. */
export interface PortalTableMoreRows {
  canLoadMore?: boolean;
  isLoadingMore?: boolean;
  onLoadMore?: () => void;
  wholeList?: PortalPaginationControl["wholeList"];
}

/** A list's own paging as the table's props. */
export function moreRowsFrom(pagination: PortalPaginationControl | undefined): PortalTableMoreRows {
  return pagination
    ? {
        canLoadMore: pagination.canLoadMore,
        isLoadingMore: pagination.isLoadingMore,
        onLoadMore: pagination.loadMore,
        wholeList: pagination.wholeList,
      }
    : {};
}

/** What the table's one paging button does now. A sorted list, or a part-full page, only loads. */
export type PortalTableForwardAction = "end" | "load" | "loading" | "next";

export interface PortalTanStackEquivalenceModel<Row extends PortalTanStackRow> {
  allPageRowsSelected: boolean;
  clearSelection: () => void;
  currentPage: number;
  deleteSelected: (onBulkDelete: (ids: string[]) => boolean | Promise<boolean>) => Promise<boolean>;
  /** Moves to the next page, loading more rows first where the last page has been reached. */
  forward: () => void;
  forwardAction: PortalTableForwardAction;
  /** Someone asked for more rows and the answer held none for this list. */
  lastLoadAddedNone: boolean;
  /** The server holds rows past the loaded ones, or is sending them now. */
  moreToCome: boolean;
  /** The rows on this page, counted from 1 in the whole loaded list. */
  pageRange: { from: number; to: number };
  pageRows: Row[];
  selectedIds: string[];
  /** Ticked rows that are not on the page now: another page was opened, or the rows moved. */
  selectedOffPage: Row[];
  setPage: (page: number) => void;
  /** Sorts by one column, or by none. For a saved layout. */
  setSort: (sort: { columnId: string; direction: PortalSortDirection } | null) => void;
  somePageRowsSelected: boolean;
  sort: { columnId: string; direction: PortalSortDirection } | null;
  /** Every loaded row's id in the order the sort puts them. */
  sortedRowIds: () => string[];
  toggleColumn: (columnId: string) => void;
  togglePageSelection: () => void;
  toggleRow: (rowId: string) => void;
  toggleSort: (columnId: string) => void;
  totalPages: number;
  visibleColumnIds: string[];
  wholeList: PortalPaginationControl["wholeList"];
}

interface UsePortalTanStackTableEquivalenceInput<Row extends PortalTanStackRow> {
  columns: readonly PortalGridColumn<Row>[];
  /** Hands column visibility to the caller. Without it the table keeps its own, starting with all shown. */
  columnVisibility?: {
    onChange: (columnId: string, visible: boolean) => void;
    value: Record<string, boolean>;
  };
  moreRows?: PortalTableMoreRows;
  rows: readonly Row[];
  selectable?: boolean;
}

function forwardActionFor({
  moreRows,
  onLastPage,
  opensNextPage,
}: {
  moreRows: PortalTableMoreRows | undefined;
  onLastPage: boolean;
  opensNextPage: boolean;
}): PortalTableForwardAction {
  if (!onLastPage) {
    return "next";
  }
  if (moreRows?.isLoadingMore) {
    return "loading";
  }
  if (!moreRows?.canLoadMore) {
    return "end";
  }
  return opensNextPage ? "next" : "load";
}

export function usePortalTanStackTableEquivalence<Row extends PortalTanStackRow>({
  columns,
  columnVisibility,
  moreRows,
  rows,
  selectable = false,
}: UsePortalTanStackTableEquivalenceInput<Row>): PortalTanStackEquivalenceModel<Row> {
  const mappedColumns = createPortalTanStackColumns(columns);
  const table = useTable({
    autoResetPageIndex: false,
    columns: mappedColumns,
    data: rows,
    enableMultiSort: false,
    enableRowRangeSelection: false,
    enableRowSelection: selectable,
    enableSortingRemoval: true,
    enableSubRowSelection: false,
    features: portalTanStackColumnFeatures,
    getRowId: (row) => String(row.id),
    initialState: { pagination: { pageIndex: 0, pageSize: PORTAL_PAGE_SIZE } },
    sortDescFirst: false,
    state: columnVisibility ? { columnVisibility: columnVisibility.value } : undefined,
  });
  const getLatestTable = useEffectEvent(() => table);
  const readsWholeList = moreRows?.wholeList !== undefined;
  const readWholeListRef = useRef(false);
  const previousOrderRef = useRef<LoadedRowOrder | null>(null);
  const advanceRef = useRef(false);
  const [askedAt, setAskedAt] = useState<string | null>(null);
  const rowIds = rows.map((row) => String(row.id));
  const rowIdentity = rowIds.join("\0");
  const shownIdentity = table
    .getSortedRowModel()
    .rows.map((row) => row.id)
    .join("\0");

  useEffect(() => {
    const currentTable = getLatestTable();
    const previous = previousOrderRef.current;
    const currentRowIds = rowIdentity ? rowIdentity.split("\0") : [];
    const next = { loaded: currentRowIds, shown: shownIdentity ? shownIdentity.split("\0") : [] };
    previousOrderRef.current = next;
    if (previous?.loaded.join("\0") === rowIdentity) {
      return;
    }
    const { pageIndex } = currentTable.atoms.pagination.get();
    const nextPageIndex = pageAfterRowsChange({
      advance: advanceRef.current,
      // Rows that a list reads by itself must not send somebody back to its first page. The last of
      // them end the reading, so it is the reading before these rows that counts.
      keepsPage: readWholeListRef.current,
      next,
      pageIndex,
      pageSize: PORTAL_PAGE_SIZE,
      previous,
    });
    advanceRef.current = false;
    if (nextPageIndex !== pageIndex) {
      currentTable.setPageIndex(nextPageIndex);
    }
    const currentSelection = currentTable.atoms.rowSelection.get();
    const visibleRowIds = new Set(currentRowIds);
    const nextSelection = Object.fromEntries(
      Object.keys(currentSelection).flatMap((rowId) =>
        visibleRowIds.has(rowId) ? ([[rowId, true]] as const) : []
      )
    );
    if (Object.keys(nextSelection).length !== Object.keys(currentSelection).length) {
      currentTable.setRowSelection(nextSelection);
    }
  }, [rowIdentity, shownIdentity]);

  useEffect(() => {
    readWholeListRef.current = readsWholeList;
  }, [readsWholeList]);

  const isLoadingMore = moreRows?.isLoadingMore === true;
  useEffect(() => {
    // The load is over; rows that arrive on their own later must not turn the page.
    if (!isLoadingMore) {
      advanceRef.current = false;
    }
  }, [isLoadingMore]);

  const [sorting] = table.state.sorting;
  const totalPages = Math.max(1, table.getPageCount());
  const currentPage = Math.min(table.state.pagination.pageIndex + 1, totalPages);
  const opensNextPage = !sorting && rows.length > 0 && rows.length % PORTAL_PAGE_SIZE === 0;
  const forwardAction = forwardActionFor({
    moreRows,
    onLastPage: currentPage >= totalPages,
    opensNextPage,
  });
  const setPage = (page: number) => {
    advanceRef.current = false;
    table.setPageIndex(Math.min(Math.max(Math.trunc(page), 1), totalPages) - 1);
  };

  const pageRows = table.getPaginatedRowModel().rows;
  const pageRowIds = new Set(pageRows.map((row) => row.id));

  return {
    allPageRowsSelected: table.getIsAllPageRowsSelected(),
    clearSelection: () => table.resetRowSelection(true),
    currentPage,
    deleteSelected: async (onBulkDelete) => {
      const selectedIds = table.getSelectedRowIds();
      if (selectedIds.length === 0) {
        return false;
      }
      const deleted = await onBulkDelete(selectedIds);
      if (deleted) {
        table.resetRowSelection(true);
      }
      return deleted;
    },
    forward: () => {
      if (currentPage < totalPages) {
        setPage(currentPage + 1);
      } else if (forwardAction === "load" || forwardAction === "next") {
        advanceRef.current = opensNextPage;
        setAskedAt(rowIdentity);
        moreRows?.onLoadMore?.();
      }
    },
    forwardAction,
    lastLoadAddedNone: askedAt === rowIdentity && !isLoadingMore,
    moreToCome: isLoadingMore || moreRows?.canLoadMore === true,
    pageRange: {
      from: Math.min((currentPage - 1) * PORTAL_PAGE_SIZE + 1, rows.length),
      to: Math.min(currentPage * PORTAL_PAGE_SIZE, rows.length),
    },
    pageRows: pageRows.map((row) => row.original),
    selectedIds: table.getSelectedRowIds(),
    selectedOffPage: table
      .getSortedRowModel()
      .rows.filter((row) => row.getIsSelected() && !pageRowIds.has(row.id))
      .map((row) => row.original),
    setPage,
    setSort: (next) => {
      advanceRef.current = false;
      table.firstPage();
      table.setSorting(next ? [{ desc: next.direction === "desc", id: next.columnId }] : []);
    },
    somePageRowsSelected: table.getIsSomePageRowsSelected(),
    sort: sorting ? { columnId: sorting.id, direction: sorting.desc ? "desc" : "asc" } : null,
    sortedRowIds: () => table.getSortedRowModel().rows.map((row) => row.id),
    toggleColumn: (columnId) => {
      const column = table.getColumn(columnId);
      if (!column?.getCanHide()) {
        return;
      }
      if (column.getIsSorted()) {
        column.clearSorting();
      }
      if (columnVisibility) {
        columnVisibility.onChange(columnId, !column.getIsVisible());
      } else {
        column.toggleVisibility();
      }
    },
    togglePageSelection: () => table.toggleAllPageRowsSelected(),
    toggleRow: (rowId) => table.getRow(rowId, true).toggleSelected(),
    toggleSort: (columnId) => {
      advanceRef.current = false;
      table.firstPage();
      table.getColumn(columnId)?.toggleSorting(undefined, false);
    },
    totalPages,
    visibleColumnIds: table.getVisibleLeafColumns().map((column) => column.id),
    wholeList: moreRows?.wholeList,
  };
}
