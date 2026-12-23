// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes the render-prop trigger.
"use client";

import { Columns3 } from "lucide-react";
import { useState } from "react";
import { PortalPopover } from "@/components/portal/PortalPopover";
import { Checkbox } from "@/components/ui/application-checkbox";

interface ColumnOption {
  id: string;
  label: string;
}

function ColumnToggle({
  column,
  onToggle,
  visible,
}: {
  column: ColumnOption;
  onToggle: (columnId: string) => void;
  visible: boolean;
}) {
  return (
    <Checkbox
      aria-label={`${column.label} column`}
      checked={visible}
      className="flex min-h-9 pointer-coarse:min-h-11 cursor-pointer items-center gap-2.5 rounded-lg px-2 text-brand-dark text-sm hover:bg-brand-light max-md:min-h-11"
      onCheckedChange={() => onToggle(column.id)}
    >
      {column.label}
    </Checkbox>
  );
}

/** Which optional columns a table shows. `className` hides it where the choice would change nothing. */
export function PortalColumnsMenu({
  className = "",
  columns,
  onToggle,
  visibleColumnIds,
}: {
  className?: string;
  columns: readonly ColumnOption[];
  onToggle: (columnId: string) => void;
  visibleColumnIds: ReadonlySet<string>;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className={className}>
      <PortalPopover
        align="right"
        aria-label="Columns"
        className="rounded-xl"
        contentClassName="flex max-h-[min(70vh,28rem)] min-w-56 flex-col overflow-y-auto p-1.5"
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
        {columns.map((column) => (
          <ColumnToggle
            column={column}
            key={column.id}
            onToggle={onToggle}
            visible={visibleColumnIds.has(column.id)}
          />
        ))}
      </PortalPopover>
    </div>
  );
}
