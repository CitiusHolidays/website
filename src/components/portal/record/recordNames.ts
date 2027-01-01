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
