// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these local handlers; useCallback is redundant and React Doctor rejects it.
"use client";

import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Trash2 } from "lucide-react";
import type { AriaAttributes, CSSProperties, Key, MouseEvent, ReactNode } from "react";
import { memo, useState } from "react";
import { createPortal } from "react-dom";
import { HoldToDeleteButton } from "@/components/motion-ui/hold-to-delete";
import { SkeletonMobileCards, SkeletonTable } from "@/components/motion-ui/skeleton";
import { PortalAttentionMark } from "@/components/portal/PortalAttentionMark";
import { TableColumns } from "@/components/portal/PortalTableLayouts";
import {
  useMainTablePaging,
  usePortalFilterActions,
} from "@/components/portal/portalFilterActionsState";
import { RecordOpener } from "@/components/portal/RecordOpener";
import { ResponsiveDataCards } from "@/components/portal/ResponsiveDataCards";
import { SelectableDataTableFrame } from "@/components/portal/SelectableDataTableFrame";
import { Checkbox } from "@/components/ui/application-checkbox";
import { filterEmptyMessage } from "@/lib/portal/listFilters";
import { showListStart } from "@/lib/portal/listHeadHeight";
import { usePortalCardLayout, usePortalRowLayout } from "@/lib/portal/portalCardLayout";
import { usePortalColumnChoices } from "@/lib/portal/portalColumnChoices";
import {
  desktopPinnedColumnClass,
  type PortalGridAttention,
  type PortalGridColumn,
  type PortalSortDirection,
  type PortalSortState,
  preparePortalColumns,
} from "@/lib/portal/portalDataGrid";
import type { PortalPaginationControl } from "@/lib/portal/portalRouteManifest";
import {
  moreRowsFrom,
  type PortalTableMoreRows,
  type PortalTanStackEquivalenceModel,
  usePortalTanStackTableEquivalence,
} from "@/lib/portal/portalTanStackTableEquivalence";
import { usePortalToolbarSlot } from "@/lib/portal/portalToolbarSlotState";
import {
  focusRecordOpener,
  followRecordOpener,
  opensRecordFromClick,
} from "@/lib/portal/recordRowClick";
import { useSteadyActions, useSteadyRows, useSteadyValue } from "@/lib/portal/steadyValue";
import { orderColumns, useColumnOrder } from "@/lib/portal/tableLayout";
import { isRuntimeFunction, isRuntimeNumber, isRuntimeString } from "../../lib/runtimeValues";

type PortalRowTone = NonNullable<PortalGridAttention["tone"]>;

interface PortalDataRow {
  fullName?: string;
  id: Key;
  invoiceNumber?: string;
  jobCode?: string;
  queryCode?: string;
}

interface SelectableDataTableProps<Row extends PortalDataRow> {
  canLoadMore?: boolean;
  columns: readonly PortalGridColumn<Row>[];
  /**
   * Remembers which columns this person shows, in this browser. Give it to a screen's main table only:
   * it also decides whose Columns menu goes to the toolbar when a page has several tables, and which
   * table pages through the page's own list. Pass `onLoadMore` for a list with its own next rows.
   */
  columnsId?: string;
  /** Narrower side padding for a table with many columns. Rows keep the same height. */
  compact?: boolean;
  empty: string;
  entityLabel?: string;
  filtersActive?: boolean;
  isLoadingMore?: boolean;
  /** The row whose decision is being saved is dimmed until it leaves or the save is refused. */
  isSavingRow?: (row: Row) => boolean;
  /** Rows drawn while the list loads. Give a full page where one is expected, so nothing jumps. */
  loadingRows?: number;
  mobileCardIncludesActions?: boolean;
  mobileCardRender?: (row: Row) => ReactNode;
  onBulkDelete?: (ids: string[]) => boolean | Promise<boolean>;
  onLoadMore?: () => void;
  /**
   * Opens the record. Makes the identity cell a button and the rest of the row clickable. `order` holds
   * the ids as a sorted table shows them; pass it on so Previous and Next follow the screen.
   */
  onOpenRow?: (row: Row, options: { order?: readonly string[] }) => void;
  /** The record that is open now; its row stays marked. */
  openRowId?: string | null;
  rowAttention?: (row: Row) => PortalGridAttention | undefined;
  /**
   * For a record with its own page: rows become links to it, and the identity text lets the link take
   * the pointer, so it opens in a new tab as links do. Use this or `onOpenRow`, not both.
   */
  rowHref?: (row: Row) => string;
  rowLabel?: (row: Row) => string;
  rows?: readonly Row[];
  rowTone?: (row: Row) => PortalRowTone | undefined;
  scrollHints?: boolean;
  selectable?: boolean;
  tableClassName?: string;
}

const NO_ROWS: never[] = [];
const SHORT_TEXT_LENGTH = 24;
const ROW_NUMBER = new Intl.NumberFormat("en-IN");
const PAGING_BUTTON =
  "portal-small-btn aria-disabled:cursor-default aria-disabled:opacity-50 max-md:min-h-11";
/** A capped cell takes some of the spare width of a large screen. */
const CAPPED_CELL = "max-w-(--cell-max) truncate min-[1600px]:max-w-[calc(var(--cell-max)*1.75)]";
function columnAriaSort<Row>(
  column: PortalGridColumn<Row>,
  sort: PortalSortState | null
): AriaAttributes["aria-sort"] {
  if (!(column.sortValue || column.semanticValue)) {
    return;
  }
  if (sort?.columnId !== column.id) {
    return "none";
  }
  return sort.direction === "asc" ? "ascending" : "descending";
}

function SortIndicator({
  active,
  direction,
}: {
  active: boolean;
  direction?: PortalSortDirection;
}) {
  if (!active) {
    return (
      <ArrowUpDown
        aria-hidden
        className="opacity-0 pointer-coarse:opacity-45 group-hover/sort:opacity-60 group-focus-visible/sort:opacity-60"
        size={13}
      />
    );
  }
  return direction === "asc" ? (
    <ArrowUp aria-hidden size={13} />
  ) : (
    <ArrowDown aria-hidden size={13} />
  );
}

function GridHeaderCell<Row>({
  column,
  compact,
  copy,
  onSort,
  sort,
}: {
  column: PortalGridColumn<Row>;
  compact: boolean;
  copy: boolean;
  onSort: (columnId: string) => void;
  sort: PortalSortState | null;
}) {
  const handleSort = (event: MouseEvent<HTMLElement>) => {
    onSort(column.id);
    showListStart(event.currentTarget);
  };
  return (
    <th
      aria-sort={columnAriaSort(column, sort)}
      className={`h-10 whitespace-nowrap border-brand-border border-b ${compact ? "px-2.5" : "px-3"} py-0.5 font-medium text-[length:var(--portal-meta-size)] text-brand-muted ${column.align === "right" ? "text-right" : "text-left"} ${desktopPinnedColumnClass(column.kind, "header", column.sticky)} ${column.headerClassName || ""}`}
      style={column.width ? { minWidth: column.width } : undefined}
    >
      {column.sortValue || column.semanticValue ? (
        <button
          className={`group/sort -mx-1.5 inline-flex min-h-9 pointer-coarse:min-h-11 items-center gap-1 rounded-md px-1.5 hover:text-brand-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-citius-blue focus-visible:-outline-offset-2 ${column.align === "right" ? "flex-row-reverse" : ""} ${sort?.columnId === column.id ? "text-brand-dark" : ""}`}
          onClick={handleSort}
          tabIndex={copy ? -1 : undefined}
          type="button"
        >
          {column.label}
          <SortIndicator active={sort?.columnId === column.id} direction={sort?.direction} />
        </button>
      ) : (
        column.label
      )}
    </th>
  );
}

const LOAD_LABELS = { load: "Load more records", loading: "Loading more…" };

function LoadMoreButton({
  isLoadingMore,
  onLoadMore,
}: {
  isLoadingMore: boolean;
  onLoadMore?: () => void;
}) {
  if (!onLoadMore) {
    return null;
  }
  return (
    <button
      aria-busy={isLoadingMore || undefined}
      aria-disabled={isLoadingMore || undefined}
      className={PAGING_BUTTON}
      onClick={isLoadingMore ? undefined : onLoadMore}
      type="button"
    >
      {isLoadingMore ? LOAD_LABELS.loading : LOAD_LABELS.load}
    </button>
  );
}

export function ListEmptyState({
  isLoadingMore = false,
  label,
  onClear,
  onLoadMore,
}: {
  isLoadingMore?: boolean;
  label: string;
  onClear?: () => void;
  onLoadMore?: () => void;
}) {
  return (
    <div className="rounded-xl border border-brand-border bg-white px-6 py-12 text-center text-brand-muted text-sm">
      <p>{label}</p>
      {onClear || onLoadMore ? (
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <LoadMoreButton isLoadingMore={isLoadingMore} onLoadMore={onLoadMore} />
          {onClear ? (
            <button className="portal-small-btn bg-white" onClick={onClear} type="button">
              Clear filters
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Which rows are on screen. "Loaded so far" and "found so far" say the total is not the whole list. */
function pageRangeText({
  filtersActive,
  moreToCome,
  range,
  total,
  wholeList,
}: {
  filtersActive: boolean;
  moreToCome: boolean;
  range: { from: number; to: number };
  total: number;
  wholeList: PortalTableMoreRows["wholeList"];
}): string {
  const [from, to, all] = [range.from, range.to, total].map((value) => ROW_NUMBER.format(value));
  if (wholeList === "loading") {
    return `${from}–${to}, still loading the rest`;
  }
  if (wholeList === "limited") {
    return `${from}–${to} of the first ${all}. There are more: search for a name, or load more on the last page`;
  }
  const text = `${from}–${to} of ${all}`;
  if (!moreToCome) {
    return text;
  }
  return `${text} ${filtersActive ? "found" : "loaded"} so far`;
}

/**
 * The table's one paging control. Buttons that cannot act stay focusable (aria-disabled), so pressing
 * Next while rows load, or reaching the end, never drops the keyboard's place.
 */
function TablePaginationFooter<Row extends PortalDataRow>({
  filtersActive,
  table,
  total,
}: {
  filtersActive: boolean;
  table: PortalTanStackEquivalenceModel<Row>;
  total: number;
}) {
  const { currentPage, forwardAction, lastLoadAddedNone, moreToCome, totalPages } = table;
  if (totalPages <= 1 && !moreToCome && !lastLoadAddedNone) {
    return null;
  }
  const loads = forwardAction === "load" || forwardAction === "loading";
  const atEnd = forwardAction === "end";
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <span
        aria-live="polite"
        className="mr-1 text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums max-sm:mr-0 max-sm:w-full max-sm:text-right"
        role="status"
      >
        {pageRangeText({
          filtersActive,
          moreToCome,
          range: table.pageRange,
          total,
          wholeList: table.wholeList,
        })}
        {lastLoadAddedNone ? "; the last load added none" : ""}
      </span>
      {totalPages > 1 ? (
        <button
          aria-disabled={currentPage <= 1 || undefined}
          aria-label="Previous page"
          className={PAGING_BUTTON}
          onClick={() => table.setPage(currentPage - 1)}
          type="button"
        >
          <ChevronLeft aria-hidden size={14} />
          Previous
        </button>
      ) : null}
      <button
        aria-busy={forwardAction === "loading" || undefined}
        aria-disabled={atEnd || forwardAction === "loading" || undefined}
        aria-label={loads ? undefined : "Next page"}
        className={PAGING_BUTTON}
        onClick={table.forward}
        type="button"
      >
        {loads ? LOAD_LABELS[forwardAction] : "Next"}
        {loads ? null : <ChevronRight aria-hidden size={14} />}
      </button>
    </div>
  );
}

function LoadingPanel({ columnCount, rowCount }: { columnCount: number; rowCount?: number }) {
  return (
    <div className="space-y-3">
      <SkeletonMobileCards />
      <div className="hidden md:block">
        <SkeletonTable columnCount={columnCount} rowCount={rowCount} />
      </div>
    </div>
  );
}

function BulkActionBar({
  disabled,
  offPageLabels,
  selectedCount,
  entityLabel,
  onDeleteSelected,
  onClear,
}: {
  disabled: boolean;
  entityLabel: string;
  /** The ticked rows that the page does not show, by name, so nobody is deleted unseen. */
  offPageLabels: string[];
  onClear: () => void;
  onDeleteSelected: () => boolean | Promise<boolean | undefined> | undefined;
  selectedCount: number;
}) {
  const [holdKey, setHoldKey] = useState(0);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-portal-accent-soft px-3 py-2">
      <span
        aria-atomic="true"
        aria-live="polite"
        className="font-medium text-citius-blue text-sm tabular-nums"
        role="status"
      >
        {selectedCount} {entityLabel}
        {selectedCount === 1 ? "" : "s"} selected
      </span>
      <div className="flex flex-wrap gap-2">
        <button className="portal-small-btn" onClick={onClear} type="button">
          Clear
        </button>
        <HoldToDeleteButton
          className="min-h-8 px-3.5 text-xs"
          data-testid="portal-bulk-delete-hold"
          disabled={disabled}
          key={holdKey}
          onConfirm={() => {
            Promise.resolve(onDeleteSelected()).then((ok) => {
              if (ok === false) {
                setHoldKey((current) => current + 1);
              }
            });
          }}
        >
          <Trash2 size={13} />
          Hold to delete selected
        </HoldToDeleteButton>
      </div>
      {offPageLabels.length > 0 ? (
        <section
          aria-label="Selected, not on this page"
          className="max-h-[40dvh] w-full overflow-y-auto text-[length:var(--portal-meta-size)] text-brand-dark"
        >
          {offPageLabels.length} selected, not on this page: {offPageLabels.join(", ")}
        </section>
      ) : null}
    </div>
  );
}

function selectionLabelFor<Row extends PortalDataRow>(
  row: Row,
  rowLabel?: (row: Row) => string
): string {
  if (isRuntimeFunction(rowLabel)) {
    return rowLabel(row);
  }
  return String(row.fullName || row.queryCode || row.jobCode || row.invoiceNumber || row.id);
}

function RowSelectionCheckbox({
  disabled,
  label,
  onToggle,
  rowId,
  selected,
}: {
  disabled: boolean;
  label: string;
  onToggle: (rowId: string) => void;
  rowId: string;
  selected: boolean;
}) {
  return (
    <Checkbox
      aria-label={`Select ${label}`}
      checked={selected}
      className="flex size-11 shrink-0 cursor-pointer items-center justify-center"
      data-row-id={rowId}
      disabled={disabled}
      onCheckedChange={() => onToggle(rowId)}
    />
  );
}

/**
 * Plain text never runs past two lines, and a short value breaks only in a column with its own `width`,
 * which sets it as supporting text so two lines sit easily in a 48px row.
 * Figures are right-aligned and are neither wrapped nor cut.
 */
function CellText({ cut, text, wrap }: { cut: boolean; text: string; wrap: boolean }) {
  if (cut) {
    return (
      <span className="block truncate" title={text}>
        {text}
      </span>
    );
  }
  if (wrap) {
    return (
      <span
        className="wrap-anywhere line-clamp-2 text-[length:var(--portal-meta-size)] leading-[1.125rem]"
        title={text}
      >
        {text}
      </span>
    );
  }
  return text.length <= SHORT_TEXT_LENGTH || !text.includes(" ") ? (
    <span className="whitespace-nowrap">{text}</span>
  ) : (
    <span className="line-clamp-2 min-w-40" title={text}>
      {text}
    </span>
  );
}

function cellContent<Row>(column: PortalGridColumn<Row>, row: Row): ReactNode {
  const content = column.render(row) ?? (column.label ? "-" : null);
  if (column.align === "right" || !(isRuntimeString(content) || isRuntimeNumber(content))) {
    return content;
  }
  return (
    <CellText
      cut={column.maxWidth !== undefined}
      text={String(content)}
      wrap={column.width !== undefined}
    />
  );
}

function cellSize<Row>({
  maxWidth,
  width,
}: PortalGridColumn<Row>): CSSProperties & { "--cell-max"?: string } {
  return { "--cell-max": maxWidth ? `${maxWidth}px` : undefined, minWidth: width };
}

function cellClassName<Row>(column: PortalGridColumn<Row>, compact: boolean): string {
  return [
    "h-12 border-brand-border border-b py-[3px] text-brand-dark text-sm group-last/row:border-b-0",
    compact ? "px-2.5" : "px-3",
    column.align === "right" ? "whitespace-nowrap text-right tabular-nums" : "text-left",
    column.maxWidth ? CAPPED_CELL : "",
    desktopPinnedColumnClass(column.kind, "cell", column.sticky),
    column.cellClassName ?? "",
  ].join(" ");
}

function SelectableTableHead<Row extends PortalDataRow>({
  columns,
  compact,
  copy = false,
  selectable,
  selectionDisabled,
  table,
}: {
  columns: readonly PortalGridColumn<Row>[];
  compact: boolean;
  /** The second drawing of the names that stays on screen over a wide table; the keyboard skips it. */
  copy?: boolean;
  selectable: boolean;
  selectionDisabled: boolean;
  table: PortalTanStackEquivalenceModel<Row>;
}) {
  return (
    <thead className="sticky in-data-wide:top-auto top-(--portal-column-names-top) z-20">
      <tr className="bg-white">
        {selectable ? (
          <th className="w-11 border-brand-border border-b pl-1.5">
            <Checkbox
              aria-label="Select all visible rows"
              checked={table.allPageRowsSelected}
              className="flex pointer-coarse:size-11 size-10 cursor-pointer items-center justify-center"
              disabled={selectionDisabled}
              indeterminate={table.somePageRowsSelected && !table.allPageRowsSelected}
              onCheckedChange={table.togglePageSelection}
              tabIndex={copy ? -1 : undefined}
            />
          </th>
        ) : null}
        {columns.map((column) => (
          <GridHeaderCell
            column={column}
            compact={compact}
            copy={copy}
            key={column.id}
            onSort={table.toggleSort}
            sort={table.sort}
          />
        ))}
      </tr>
    </thead>
  );
}

function TableRow<Row extends PortalDataRow>({
  columns,
  compact,
  href,
  onOpenRow,
  onToggleRow,
  open,
  row,
  rowAttention,
  rowTone,
  saving,
  selectable,
  selected,
  selectionDisabled,
  title,
}: Pick<SelectableDataTableProps<Row>, "rowAttention" | "rowTone"> & {
  columns: readonly PortalGridColumn<Row>[];
  compact: boolean;
  href?: string;
  onOpenRow?: (row: Row) => void;
  onToggleRow: (rowId: string) => void;
  open: boolean;
  row: Row;
  saving: boolean;
  selectable: boolean;
  selected: boolean;
  selectionDisabled: boolean;
  title: string;
}) {
  const attention = attentionOf(row, rowAttention, rowTone);
  const identityId = (columns.find((column) => column.kind === "identity") ?? columns[0])?.id;
  const opens = Boolean(href || onOpenRow);
  const openFromRow = (event: MouseEvent<HTMLTableRowElement>) => {
    if (!opensRecordFromClick(event)) {
      return;
    }
    focusRecordOpener(event.currentTarget);
    if (href) {
      followRecordOpener(event.currentTarget);
    } else {
      onOpenRow?.(row);
    }
  };
  const marked = open || selected;
  return (
    <tr
      aria-current={open || undefined}
      className={`group/row ${marked ? "bg-portal-accent-soft" : "bg-white"} ${opens ? "portal-press-row cursor-pointer" : ""} ${opens && !marked ? "hover:bg-brand-light" : ""} ${saving ? "portal-saving" : ""}`}
      data-attention={attention?.tone}
      onClick={opens ? openFromRow : undefined}
    >
      {selectable ? (
        <td className="w-11 border-brand-border border-b pl-1.5 group-last/row:border-b-0">
          <RowSelectionCheckbox
            disabled={selectionDisabled}
            label={title}
            onToggle={onToggleRow}
            rowId={String(row.id)}
            selected={selected}
          />
        </td>
      ) : null}
      {columns.map((column) => {
        const isIdentity = column.id === identityId;
        return (
          <td
            className={`${cellClassName(column, compact)} ${isIdentity && column.sticky === "none" ? "relative" : ""}`}
            data-kind={column.kind}
            key={column.id}
            style={column.width || column.maxWidth ? cellSize(column) : undefined}
          >
            {isIdentity && opens ? (
              <RecordOpener
                href={href}
                id={String(row.id)}
                label={title}
                onOpen={() => onOpenRow?.(row)}
                open={open}
              />
            ) : null}
            {isIdentity && (attention || opens) ? (
              <div
                className={`relative flex w-fit max-w-full items-center gap-1 ${href ? "pointer-events-none [&_button]:pointer-events-auto" : ""}`}
              >
                <div className="min-w-0">{cellContent(column, row)}</div>
                {attention ? <PortalAttentionMark attention={attention} /> : null}
              </div>
            ) : (
              cellContent(column, row)
            )}
          </td>
        );
      })}
    </tr>
  );
}

/**
 * A row is drawn again only when its own record, its state or the columns change. The reason for its
 * mark is worked out inside, because a new one from outside on each draw would redraw every row.
 */
// SAFETY: memo() keeps the props but drops the type parameter; this puts it back.
const SelectableTableRow = memo(TableRow) as typeof TableRow;

function shownByDefault<Row>({ defaultHidden }: PortalGridColumn<Row>, cards: boolean): boolean {
  return defaultHidden === "table" ? cards : !defaultHidden;
}

function shownColumnIds<Row>(
  columns: readonly PortalGridColumn<Row>[],
  choices: Readonly<Record<string, boolean>>,
  cards: boolean
): Record<string, boolean> {
  return Object.fromEntries(
    columns
      .filter((column) => column.hideable)
      .map((column) => [column.id, choices[column.id] ?? shownByDefault(column, cards)])
  );
}

function emptyMessage(
  empty: string,
  filtersActive: boolean,
  moreToLoad: boolean,
  isReadingOn: boolean
): string {
  if (isReadingOn) {
    return "Still loading the rest of the list.";
  }
  if (!moreToLoad) {
    return filterEmptyMessage({ defaultMessage: empty, filtersActive });
  }
  // The first pages can hold only records this person may not see, so "none yet" is not known.
  return filtersActive
    ? "Nothing in the records loaded so far matches. Load more records to keep looking, or clear the filters."
    : "Nothing to show in the records read so far. Load more records to keep looking.";
}

/** Why the list is empty, and the way on. `loadsRows` is off for a table that cannot load rows itself. */
function NoRows<Row extends PortalDataRow>({
  empty,
  filtersActive,
  loadsRows,
  table,
}: {
  empty: string;
  filtersActive: boolean;
  loadsRows: boolean;
  table: PortalTanStackEquivalenceModel<Row>;
}) {
  const { clearAllFilters, moreToLoad = false } = usePortalFilterActions();
  const moreToCome = loadsRows ? table.moreToCome : undefined;
  return (
    <ListEmptyState
      isLoadingMore={table.forwardAction === "loading"}
      label={emptyMessage(
        empty,
        filtersActive,
        moreToCome ?? moreToLoad,
        table.wholeList === "loading"
      )}
      onClear={filtersActive ? clearAllFilters : undefined}
      onLoadMore={moreToCome ? table.forward : undefined}
    />
  );
}

/** The next rows a table may ask for: its own source, or the page's list for the main table. */
function moreRowsFor({
  canLoadMore,
  isLoadingMore,
  main,
  onLoadMore,
  pagination,
}: PortalTableMoreRows & {
  main: boolean;
  pagination: PortalPaginationControl | undefined;
}): PortalTableMoreRows | undefined {
  if (canLoadMore !== undefined || onLoadMore) {
    return { canLoadMore, isLoadingMore, onLoadMore };
  }
  return main && pagination ? moreRowsFrom(pagination) : undefined;
}

/** Opens a row's record with the order on screen, so Next in the drawer follows a sorted list. */
function rowOpener<Row extends PortalDataRow>(
  onOpenRow: SelectableDataTableProps<Row>["onOpenRow"],
  table: PortalTanStackEquivalenceModel<Row>
): (row: Row) => void {
  return (row) => onOpenRow?.(row, { order: table.sort ? table.sortedRowIds() : undefined });
}

/** The choice of columns, for a list that has some to choose from. */
/** What can be done with the ticked rows. Deleting is held back while the rows are changing. */
function selectedRowsBar<Row extends PortalDataRow>({
  entityLabel,
  onBulkDelete,
  rowLabel,
  rowsUpdating,
  table,
}: Pick<SelectableDataTableProps<Row>, "onBulkDelete" | "rowLabel"> & {
  entityLabel: string;
  rowsUpdating: boolean;
  table: PortalTanStackEquivalenceModel<Row>;
}) {
  const selectedCount = table.selectedIds.length;
  if (selectedCount === 0) {
    return null;
  }
  return (
    <BulkActionBar
      disabled={rowsUpdating}
      entityLabel={entityLabel}
      offPageLabels={table.selectedOffPage.map((row) => selectionLabelFor(row, rowLabel))}
      onClear={table.clearSelection}
      onDeleteSelected={() =>
        rowsUpdating || !onBulkDelete ? false : table.deleteSelected(onBulkDelete)
      }
      selectedCount={selectedCount}
    />
  );
}

/** The reason a row needs attention; a list that only gives a tone gets a plain label. */
function attentionOf<Row extends PortalDataRow>(
  row: Row,
  rowAttention: SelectableDataTableProps<Row>["rowAttention"],
  rowTone: SelectableDataTableProps<Row>["rowTone"]
): PortalGridAttention | undefined {
  const attention = rowAttention?.(row);
  if (attention) {
    return attention;
  }
  const tone = rowTone?.(row);
  return tone ? { label: `Attention: ${tone}`, tone } : undefined;
}

export function SelectableDataTable<Row extends PortalDataRow>({
  rows,
  columns,
  columnsId,
  empty,
  compact = false,
  mobileCardRender,
  selectable = false,
  entityLabel = "record",
  onBulkDelete,
  rowLabel,
  filtersActive = false,
  mobileCardIncludesActions = false,
  tableClassName = "",
  rowAttention,
  rowHref,
  rowTone,
  canLoadMore,
  isLoadingMore,
  isSavingRow,
  loadingRows,
  onLoadMore,
  onOpenRow,
  openRowId,
  scrollHints = true,
}: SelectableDataTableProps<Row>) {
  const { pagination, rowsUpdating = false } = usePortalFilterActions();
  const main = columnsId !== undefined;
  useMainTablePaging(main);
  const moreRows = moreRowsFor({ canLoadMore, isLoadingMore, main, onLoadMore, pagination });
  const steadyRows = useSteadyRows(rows ?? NO_ROWS);
  const order = useColumnOrder(columnsId);
  const orderedColumns = orderColumns(columns, order);
  const gridColumns = preparePortalColumns(orderedColumns);
  const hideableColumns = gridColumns.filter((column) => column.hideable);
  const { choices, choose, replace } = usePortalColumnChoices(columnsId);
  const cards = usePortalCardLayout();
  const layout = usePortalRowLayout();
  const toolbarSlot = usePortalToolbarSlot({
    main,
    wanted: hideableColumns.length > 0,
  });
  const table = usePortalTanStackTableEquivalence({
    columns: orderedColumns,
    columnVisibility: { onChange: choose, value: shownColumnIds(gridColumns, choices, cards) },
    moreRows,
    rows: steadyRows,
    selectable,
  });
  const visibleColumnIds = new Set(table.visibleColumnIds);
  const visibleGridColumns = useSteadyValue(
    gridColumns.filter((column) => visibleColumnIds.has(column.id))
  );
  const { pageRows } = table;
  const selectedIds = new Set(table.selectedIds);
  const { openRow, toggleRow } = useSteadyActions({
    openRow: rowOpener(onOpenRow, table),
    toggleRow: table.toggleRow,
  });
  const opener = onOpenRow ? openRow : undefined;
  const isOpen = (row: Row) => openRowId !== undefined && String(row.id) === openRowId;

  const attentionFor = (row: Row) => attentionOf(row, rowAttention, rowTone);

  const renderSelectionControl = (row: Row, selected: boolean) => (
    <RowSelectionCheckbox
      disabled={rowsUpdating}
      label={selectionLabelFor(row, rowLabel)}
      onToggle={toggleRow}
      rowId={String(row.id)}
      selected={selected}
    />
  );

  // A hand-written phone card lists its own facts, so the choice would change nothing there.
  const noChoice = hideableColumns.length === 0 || (cards && mobileCardRender !== undefined);
  const columnsMenu = noChoice ? null : (
    <TableColumns
      choose={replace}
      columns={gridColumns}
      columnsId={columnsId}
      table={table}
      visibleColumnIds={visibleColumnIds}
    />
  );
  const slottedMenu = toolbarSlot ? createPortal(columnsMenu, toolbarSlot) : null;

  if (!rows) {
    return (
      <>
        {slottedMenu}
        <LoadingPanel
          columnCount={Math.min(Math.max(visibleGridColumns.length, 4), 8)}
          rowCount={loadingRows}
        />
      </>
    );
  }
  if (rows.length === 0) {
    return (
      <>
        {slottedMenu}
        <NoRows
          empty={empty}
          filtersActive={filtersActive}
          loadsRows={moreRows !== undefined}
          table={table}
        />
      </>
    );
  }

  const tableClasses = `portal-record-table min-w-full border-separate border-spacing-0 ${tableClassName}`;
  const headProps = {
    columns: visibleGridColumns,
    compact,
    selectable,
    selectionDisabled: rowsUpdating,
    table,
  };

  return (
    <>
      {/* First in every state of the table: a form that its menu opened stays when the rows go. */}
      {slottedMenu}
      <div className="space-y-3">
        <SelectableDataTableFrame
          bulkBar={
            selectable
              ? selectedRowsBar({ entityLabel, onBulkDelete, rowLabel, rowsUpdating, table })
              : null
          }
          cards={
            layout === "table" ? null : (
              <ResponsiveDataCards
                appendColumnActions={!mobileCardIncludesActions}
                columns={visibleGridColumns}
                isOpen={isOpen}
                isSaving={isSavingRow}
                isSelected={(row) => selectedIds.has(String(row.id))}
                mobileCardRender={mobileCardRender}
                onOpenRow={opener}
                rowAttention={attentionFor}
                rowHref={rowHref}
                rows={pageRows}
                rowTitle={(row) => selectionLabelFor(row, rowLabel)}
                selectionControl={selectable ? renderSelectionControl : undefined}
              />
            )
          }
          contentKey={`${layout}:${pageRows.length}:${table.visibleColumnIds.join()}`}
          controls={toolbarSlot ? null : columnsMenu}
          headCopy={<SelectableTableHead {...headProps} copy />}
          scrollHints={scrollHints}
          tableClassName={tableClasses}
          waiting={rowsUpdating && main}
        >
          {layout === "cards" ? null : (
            <table className={tableClasses}>
              <SelectableTableHead {...headProps} />
              <tbody>
                {pageRows.map((row) => (
                  <SelectableTableRow
                    columns={visibleGridColumns}
                    compact={compact}
                    href={rowHref?.(row)}
                    key={row.id}
                    onOpenRow={opener}
                    onToggleRow={toggleRow}
                    open={isOpen(row)}
                    row={row}
                    rowAttention={rowAttention}
                    rowTone={rowTone}
                    saving={isSavingRow?.(row) ?? false}
                    selectable={selectable}
                    selected={selectedIds.has(String(row.id))}
                    selectionDisabled={rowsUpdating}
                    title={selectionLabelFor(row, rowLabel)}
                  />
                ))}
              </tbody>
            </table>
          )}
        </SelectableDataTableFrame>
        <TablePaginationFooter filtersActive={filtersActive} table={table} total={rows.length} />
      </div>
    </>
  );
}
