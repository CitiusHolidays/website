import type { CSSProperties } from "react";

/*
 * No "use client" here: a page draws its grey body on the server, and marking this file would make each
 * such page download it at first open.
 */

function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

function placeholderKeys(prefix: string, count: number): string[] {
  return Array.from({ length: count }, (_, index) => `${prefix}-${index + 1}`);
}

export interface SkeletonProps {
  className?: string;
  style?: CSSProperties;
}

/** The one way a block waits: a slow pulse, and still for staff who asked for less motion. */
export function Skeleton({ className, style }: SkeletonProps) {
  return (
    <div
      className={cx("rounded-md bg-brand-light motion-safe:animate-pulse", className)}
      style={style}
    />
  );
}

export interface SkeletonTableProps {
  columnCount?: number;
  rowCount?: number;
}

/** The row draws its cells: a page's data holds this table several times, so a cell must be next to nothing. */
const TABLE_ROW =
  "grid items-center gap-6 border-brand-border border-b px-3 *:rounded-md *:bg-brand-light";

/** Draws the record table's own sizes: a 40px header and 48px rows. One pulse serves every cell. */
export function SkeletonTable({ columnCount = 4, rowCount = 4 }: SkeletonTableProps) {
  const columnKeys = placeholderKeys("column", columnCount);
  const rowKeys = placeholderKeys("row", rowCount);
  return (
    <div
      aria-busy="true"
      aria-label="Loading records"
      className="overflow-hidden rounded-xl border border-brand-border bg-white motion-safe:animate-pulse"
      role="progressbar"
    >
      <div
        className={`h-10 *:h-3 *:w-3/5 ${TABLE_ROW}`}
        data-skeleton-row
        style={{ gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))` }}
      >
        {columnKeys.map((columnKey) => (
          <div key={columnKey} />
        ))}
      </div>
      {rowKeys.map((rowKey) => (
        <div
          className={`h-12 *:h-4 last:border-b-0 ${TABLE_ROW}`}
          data-skeleton-row
          key={rowKey}
          style={{ gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))` }}
        >
          {columnKeys.map((columnKey) => (
            <div key={columnKey} />
          ))}
        </div>
      ))}
    </div>
  );
}

export function SkeletonMobileCards({ count = 3 }: { count?: number }) {
  const cardKeys = placeholderKeys("mobile", count);
  return (
    <div className="space-y-3 md:hidden">
      {cardKeys.map((cardKey) => (
        <div className="rounded-2xl border border-brand-border bg-white p-4" key={cardKey}>
          <Skeleton className="h-4 w-2/5" />
          <Skeleton className="mt-3 h-5 w-4/5" />
          <div className="mt-5 grid grid-cols-2 gap-3">
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
          </div>
        </div>
      ))}
    </div>
  );
}
