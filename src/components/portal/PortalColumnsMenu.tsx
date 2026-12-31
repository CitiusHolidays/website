// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes the render-prop trigger.
"use client";

import { ArrowDown, ArrowUp, Columns3 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { PortalPopover } from "@/components/portal/PortalPopover";
import { Checkbox } from "@/components/ui/application-checkbox";

interface ColumnOption {
  hideable?: boolean;
  id: string;
  label: string;
}

const ROW_HEIGHT = "min-h-9 pointer-coarse:min-h-11 max-md:min-h-11";
const MOVE_BUTTON =
  "inline-flex size-8 pointer-coarse:size-11 items-center justify-center rounded-md text-brand-muted hover:bg-brand-light hover:text-brand-dark focus-visible:outline-2 focus-visible:outline-citius-blue disabled:opacity-30";

function ColumnRow({
  column,
  onMove,
  onToggle,
  place,
  visible,
}: {
  column: ColumnOption;
  onMove?: (columnId: string, by: -1 | 1) => void;
  onToggle: (columnId: string) => void;
  place: { first: boolean; last: boolean };
  visible: boolean;
}) {
  const { hideable, id, label } = column;
  return (
    <li className="flex items-center gap-1">
      {hideable ? (
        <Checkbox
          aria-label={`${label} column`}
          checked={visible}
          className={`flex ${ROW_HEIGHT} min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-lg px-2 text-brand-dark text-sm hover:bg-brand-light`}
          onCheckedChange={() => onToggle(id)}
        >
          {label}
        </Checkbox>
      ) : (
        <span
          className={`flex ${ROW_HEIGHT} min-w-0 flex-1 items-center py-1 pr-2 pl-9 text-brand-muted text-sm`}
        >
          {label}
          <span className="sr-only">, always shown</span>
        </span>
      )}
      {onMove ? (
        <span className="flex shrink-0">
          <button
            aria-label={`Move ${label} earlier`}
            className={MOVE_BUTTON}
            disabled={place.first}
            onClick={() => onMove(id, -1)}
            type="button"
          >
            <ArrowUp aria-hidden size={14} />
          </button>
          <button
            aria-label={`Move ${label} later`}
            className={MOVE_BUTTON}
            disabled={place.last}
            onClick={() => onMove(id, 1)}
            type="button"
          >
            <ArrowDown aria-hidden size={14} />
          </button>
        </span>
      ) : null}
    </li>
  );
}

/** Which columns a table shows and in which order, then `footer`. It closes itself for a form. */
export function PortalColumnsMenu({
  columns,
  footer,
  onMove,
  onToggle,
  visibleColumnIds,
}: {
  columns: readonly ColumnOption[];
  footer?: (close: () => void) => ReactNode;
  onMove?: (columnId: string, by: -1 | 1) => void;
  onToggle: (columnId: string) => void;
  visibleColumnIds: ReadonlySet<string>;
}) {
  const [open, setOpen] = useState(false);
  return (
    <PortalPopover
      align="right"
      aria-label="Columns"
      className="rounded-xl"
      contentClassName="flex max-h-[min(70vh,34rem,var(--available-height))] min-w-64 flex-col p-1.5"
      focusFirst
      onOpenChange={setOpen}
      open={open}
      trigger={(props) => (
        <button {...props} className="portal-small-btn" type="button">
          <Columns3 aria-hidden size={15} />
          Columns
        </button>
      )}
    >
      <ul className="min-h-24 flex-1 overflow-y-auto">
        {columns.map((column, index) => (
          <ColumnRow
            column={column}
            key={column.id}
            onMove={onMove}
            onToggle={onToggle}
            place={{ first: index === 0, last: index === columns.length - 1 }}
            visible={visibleColumnIds.has(column.id)}
          />
        ))}
      </ul>
      {footer?.(() => setOpen(false))}
    </PortalPopover>
  );
}
