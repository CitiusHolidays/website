"use client";

import { createContext, use, useEffect, useId } from "react";
import type { RecordLink } from "@/lib/portal/recordLink";

interface OpenRecordOptions {
  /** Ids in the order the list shows them. Previous and Next follow it. */
  order?: readonly string[];
}

export interface RecordDrawerApi {
  /** The record in the drawer, or null. Mark its row with this. */
  current: RecordLink | null;
  openRecord: (link: RecordLink, options?: OpenRecordOptions) => void;
}

export const RecordDrawerContext = createContext<RecordDrawerApi>({
  current: null,
  openRecord: () => undefined,
});

/** For lists, boards and calendars: open a record, and know which one is open. */
export function useRecordDrawer() {
  return use(RecordDrawerContext);
}

export interface RecordFrameApi {
  /** Closes the drawer, asking first when something typed is not saved. */
  close: () => void;
  goNext: (() => void) | null;
  goPrevious: (() => void) | null;
  /** Puts focus back in the drawer when the part that held it was replaced. */
  keepFocus: () => void;
  /** "3 of 25", or empty when the record is not in the list. */
  position: string;
  /** Holds the drawer open while a save is running. */
  reportBusy: (source: string, busy: boolean) => void;
  /** The heading that names the drawer. */
  titleId: string;
}

/** Null when the document is a full page and has no drawer around it. */
export const RecordFrameContext = createContext<RecordFrameApi | null>(null);

export function useRecordFrame() {
  return use(RecordFrameContext);
}

export function useReportRecordBusy(busy: boolean) {
  const source = useId();
  const report = use(RecordFrameContext)?.reportBusy;
  useEffect(() => {
    report?.(source, busy);
    return () => report?.(source, false);
  }, [busy, report, source]);
}
