import type { ReactNode } from "react";

export type PortalGridColumnKind = "action" | "data" | "identity" | "status";
export type PortalGridAlignment = "left" | "right";
export type PortalGridMobilePresentation = "action" | "hidden" | "primary" | "secondary" | "status";
export type PortalGridSticky = "left" | "none" | "right";
export type PortalSortDirection = "asc" | "desc";
export type PortalSortValue = boolean | number | string | null | undefined;

export interface PortalGridAttention {
  label: string;
  /** Columns that state this same fact, so a phone card writes it once. */
  repeats?: readonly string[];
  /** `neutral` is a note worth reading that asks for nothing yet. */
  tone?: "danger" | "info" | "neutral" | "warning";
}

export interface PortalGridColumn<Row> {
  align?: PortalGridAlignment;
  cellClassName?: string;
  /**
   * Starts hidden, in the table and on phone cards alike. The column stays in the Columns menu, so this
   * also makes it hideable. `"table"` is only for a fact that another cell of the table already shows:
   * the table hides the column and a card lists it on a line of its own.
   */
  defaultHidden?: boolean | "table";
  headerClassName?: string;
  hideable?: boolean;
  id: string;
  kind?: PortalGridColumnKind;
  label: string;
  /**
   * Widest the desktop cell may grow, in pixels, or 1.75 times that from 1600px. Longer text is cut with
   * an ellipsis. Not for money.
   */
  maxWidth?: number;
  mobile?: PortalGridMobilePresentation;
  mobileLabel?: string;
  priority?: number;
  render: (row: Row) => ReactNode;
  semanticValue?: (row: Row) => PortalSortValue;
  sortValue?: (row: Row) => PortalSortValue;
  sticky?: PortalGridSticky;
  /** Narrowest the cell may get, in pixels. Plain text then wraps to a second line before that. */
  width?: number;
}

export interface PortalSortState {
  columnId: string;
  direction: PortalSortDirection;
}

function defaultMobilePresentation(kind: PortalGridColumnKind): PortalGridMobilePresentation {
  if (kind === "identity") {
    return "primary";
  }
  if (kind === "status") {
    return "status";
  }
  if (kind === "action") {
    return "action";
  }
  return "secondary";
}

function defaultPriority(kind: PortalGridColumnKind): number {
  if (kind === "identity") {
    return 0;
  }
  if (kind === "status") {
    return 10;
  }
  if (kind === "data") {
    return 50;
  }
  return 100;
}

function defaultSticky(kind: PortalGridColumnKind): PortalGridSticky {
  if (kind === "identity") {
    return "left";
  }
  if (kind === "action") {
    return "right";
  }
  return "none";
}

export function preparePortalColumns<Row>(
  columns: readonly PortalGridColumn<Row>[]
): PortalGridColumn<Row>[] {
  const usedIds = new Set<string>();
  return columns.map((column) => {
    const id = column.id.trim();
    if (!id) {
      throw new Error("Portal grid column ids must not be empty");
    }
    if (usedIds.has(id)) {
      throw new Error(`Duplicate portal grid column id: ${id}`);
    }
    usedIds.add(id);
    const kind = column.kind ?? "data";
    const mobile = column.mobile ?? defaultMobilePresentation(kind);
    const hideable = column.hideable || Boolean(column.defaultHidden);
    if ((kind === "identity" || kind === "action") && (hideable || mobile === "hidden")) {
      throw new Error(`Critical portal grid column cannot be hidden: ${id}`);
    }
    return {
      ...column,
      hideable,
      id,
      kind,
      mobile,
      priority: column.priority ?? defaultPriority(kind),
      sticky: column.sticky ?? defaultSticky(kind),
    };
  });
}

/**
 * Pinned cells take the row's own background, so hover, selection and the open row need no colour of
 * their own here. A hairline appears only while other columns are scrolled underneath.
 */
const PINNED_CLASSES = {
  left: "sticky left-0 min-w-32 bg-inherit group-data-[more-left]/table:shadow-[inset_-1px_0_0_var(--color-brand-border)]",
  // One pixel past the edge: a cell of fractional width leaves its last pixel to the text under it.
  right:
    "sticky -right-px bg-inherit group-data-[more-right]/table:shadow-[inset_1px_0_0_var(--color-brand-border)]",
} as const;

export function desktopPinnedColumnClass(
  kind: PortalGridColumnKind | undefined,
  surface: "cell" | "header",
  sticky: PortalGridSticky = defaultSticky(kind ?? "data")
): string {
  return sticky === "none"
    ? ""
    : `${PINNED_CLASSES[sticky]} ${surface === "header" ? "z-20" : "z-10"}`;
}
