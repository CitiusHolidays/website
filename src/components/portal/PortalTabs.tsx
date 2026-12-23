"use client";

import type { ComponentProps, ReactNode } from "react";
import { useEffect, useRef } from "react";
import { Tabs } from "@/components/ui/foundation/base";
import { isRuntimeNumber } from "../../lib/runtimeValues";
import { SEGMENT_TRACK, SEGMENT_TRACK_WIDE, segmentStyle } from "./segmentStyle";

export interface PortalTabItem {
  count?: number;
  disabled?: boolean;
  id: string;
  label: string;
}

interface PortalTabsProps {
  ariaLabel: string;
  /** True while what a tab opened has the whole page: its head leads back, so the tabs step aside. */
  barHidden?: boolean;
  children: ReactNode;
  className?: string;
  items: readonly PortalTabItem[];
  /** "line": the main parts of a record's own page, under its name. "segment": views inside a page. */
  look?: "line" | "segment";
  onValueChange: (value: string) => void;
  panelClassName?: string;
  selectionMode?: "automatic" | "manual";
  value: string;
  /** Shares the whole width between the tabs, for a switch inside a narrow panel. */
  wide?: boolean;
}

function PortalTabButton({ disabled = false, ...props }: ComponentProps<typeof Tabs.Tab>) {
  const ref = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    // Base UI keeps disabled composite tabs focusable. The established Staff
    // facade instead skips them, so preserve the native disabled state and let
    // Base UI's roving-focus engine detect it without taking over keyboard logic.
    if (ref.current) {
      ref.current.disabled = disabled;
    }
  }, [disabled]);

  return <Tabs.Tab disabled={disabled} ref={ref} {...props} />;
}

/** The line runs from edge to edge of the page, and on a phone the tabs share its width. */
const LINE_TRACK =
  "-mx-4 flex gap-6 border-brand-border border-b px-4 max-md:gap-0 max-md:px-0 sm:-mx-6 sm:px-6";
const LINE_TAB =
  "portal-press relative -mb-px inline-flex min-h-11 items-center justify-center border-b-2 font-medium text-sm max-md:flex-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-citius-blue focus-visible:-outline-offset-2 data-disabled:cursor-not-allowed data-disabled:opacity-50";

function lineTabStyle(selected: boolean) {
  return `${LINE_TAB} ${
    selected
      ? "border-citius-blue text-citius-blue"
      : "border-transparent text-brand-muted hover:text-brand-dark"
  }`;
}

export function PortalTabs({
  ariaLabel,
  barHidden = false,
  children,
  className = "",
  items,
  look = "segment",
  onValueChange,
  panelClassName = "mt-4",
  selectionMode = "automatic",
  value,
  wide = false,
}: PortalTabsProps) {
  const handleValueChange = (nextValue: string) => onValueChange(nextValue);
  const segmentTrack = wide ? SEGMENT_TRACK_WIDE : SEGMENT_TRACK;

  return (
    <Tabs.Root className={className} onValueChange={handleValueChange} value={value}>
      <Tabs.List
        activateOnFocus={selectionMode === "automatic"}
        aria-label={ariaLabel}
        className={look === "line" ? LINE_TRACK : segmentTrack}
        hidden={barHidden}
        loopFocus
      >
        {items.map((item) => {
          const selected = value === item.id;
          return (
            <PortalTabButton
              className={
                look === "line" ? lineTabStyle(selected) : `${segmentStyle(selected)} px-3 text-sm`
              }
              data-tab-id={item.id}
              disabled={item.disabled}
              key={item.id}
              value={item.id}
            >
              {item.label}
              {isRuntimeNumber(item.count) ? (
                <span className="ml-1.5 text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
                  {item.count}
                </span>
              ) : null}
            </PortalTabButton>
          );
        })}
      </Tabs.List>
      <div className={`relative grid grid-cols-1 ${panelClassName}`}>
        {items.map((item) => {
          const selected = value === item.id;
          return (
            <Tabs.Panel
              className="col-start-1 row-start-1"
              keepMounted
              key={item.id}
              value={item.id}
            >
              {selected ? children : null}
            </Tabs.Panel>
          );
        })}
      </div>
    </Tabs.Root>
  );
}
