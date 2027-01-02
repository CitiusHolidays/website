import type { PageRecordKind, RecordKind } from "@/lib/portal/recordLink";

export type SharedRecordKind = Exclude<RecordKind, PageRecordKind>;

/** The list each record belongs to and what one is called: known before the record's code has loaded. */
export const RECORD_NAMES = {
  approval: { area: "Approvals", noun: "approval" },
  expense: { area: "Expenses", noun: "expense" },
  invoice: { area: "Finance", noun: "invoice" },
  leave: { area: "Leave", noun: "leave request" },
  pnr: { area: "PNRs", noun: "PNR" },
  proposal: { area: "Proposals", noun: "proposal" },
  query: { area: "Queries", noun: "query" },
  seat: { area: "Seats", noun: "seat" },
  ticket: { area: "Tickets", noun: "ticket" },
} as const satisfies Record<SharedRecordKind, { area: string; noun: string }>;

export function isSharedRecordKind(kind: RecordKind): kind is SharedRecordKind {
  return kind in RECORD_NAMES;
}

const PAGE_RECORD_NOUNS = {
  inboundIntent: "lead",
  tourFeedback: "tour",
  trip: "trip",
} as const satisfies Record<PageRecordKind, string>;

/** What one record of any kind is called. */
export function recordNoun(kind: RecordKind): string {
  return isSharedRecordKind(kind) ? RECORD_NAMES[kind].noun : PAGE_RECORD_NOUNS[kind];
}
