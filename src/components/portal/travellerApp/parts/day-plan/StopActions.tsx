// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { ArrowRightLeft, Copy, type LucideIcon, Trash2 } from "lucide-react";
import { useState } from "react";
import { PortalActionMenu } from "@/components/portal/PortalActionMenu";
import { shortDate } from "./planWords";
import type { NumberedPlanDay } from "./shownPlan";

const ITEM =
  "flex min-h-10 w-full items-center gap-3 rounded-lg px-3 py-2 text-left font-medium text-brand-dark text-sm data-[highlighted]:bg-brand-light pointer-coarse:min-h-11";

interface MenuEntry {
  detail?: string;
  id: string;
  label: string;
  onSelect: () => void;
}

function EntryMenu({
  entries,
  icon: Icon,
  label,
  name,
}: {
  entries: readonly MenuEntry[];
  icon: LucideIcon;
  label: string;
  /** Says for whom, for someone who hears the button alone. */
  name: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <PortalActionMenu
      aria-label={`${label}: ${name}`}
      contentClassName="flex w-max min-w-52 max-w-full flex-col gap-0.5 p-1.5"
      fitContent
      onOpenChange={setOpen}
      open={open}
      trigger={(props) => (
        <button
          {...props}
          aria-label={`${label}: ${name}`}
          className="portal-quiet-btn mr-0! gap-1.5 text-sm!"
          type="button"
        >
          <Icon aria-hidden size={16} />
          {label}
        </button>
      )}
    >
      {entries.map(({ detail, id, label: words, onSelect }) => (
        <button className={ITEM} key={id} onClick={onSelect} type="button">
          <span className="min-w-0 flex-1 truncate">{words}</span>
          {detail ? (
            <span className="font-normal text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
              {detail}
            </span>
          ) : null}
        </button>
      ))}
    </PortalActionMenu>
  );
}

/** What can be done with a whole stop. All that dragging does is here too. */
export function StopActions({
  days,
  index,
  name,
  onCopy,
  onMove,
  onRemove,
  stopCount,
  today,
}: {
  days: readonly NumberedPlanDay[];
  /** The stop's place in its day. */
  index: number;
  name: string;
  onCopy: (dayKey: string) => void;
  onMove: (dayKey: string, index?: number) => void;
  onRemove: () => void;
  stopCount: number;
  /** The key of the day the stop is on. */
  today: string;
}) {
  const others = days.filter(({ key }) => key !== today);
  const toDays = (choose: (dayKey: string) => void): MenuEntry[] =>
    others.map(({ date, day, key, title }) => ({
      detail: shortDate(date),
      id: key,
      label: `Day ${day}${title ? `, ${title}` : ""}`,
      onSelect: () => choose(key),
    }));
  const moves: MenuEntry[] = [
    ...(index > 0
      ? [{ id: "up", label: "Up in this day", onSelect: () => onMove(today, index - 1) }]
      : []),
    ...(index < stopCount - 1
      ? [{ id: "down", label: "Down in this day", onSelect: () => onMove(today, index + 1) }]
      : []),
    ...toDays((dayKey) => onMove(dayKey)),
  ];
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3">
      <button
        className="portal-quiet-btn -ml-[0.6rem] gap-1.5 text-sm!"
        onClick={onRemove}
        type="button"
      >
        <Trash2 aria-hidden size={16} />
        Remove stop
      </button>
      <div className="-mr-[0.6rem] @max-[24rem]/stop:-ml-[0.6rem] flex flex-wrap">
        {moves.length > 0 ? (
          <EntryMenu entries={moves} icon={ArrowRightLeft} label="Move" name={name} />
        ) : null}
        {others.length > 0 ? (
          <EntryMenu entries={toDays(onCopy)} icon={Copy} label="Copy to another day" name={name} />
        ) : null}
      </div>
    </div>
  );
}
