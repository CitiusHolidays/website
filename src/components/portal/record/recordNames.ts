import type { PageRecordKind, RecordKind } from "@/lib/portal/recordLink";

export type SharedRecordKind = Exclude<RecordKind, PageRecordKind>;

/** The list each record belongs to and what one is called: known before the record's code has loaded. */
export const RECORD_NAMES = {
  approval: { area: "Approvals", noun: "approval" },
  expense: { area: "Expenses", noun: "expense" },
  hotel: { area: "Hotels", noun: "hotel" },
  invoice: { area: "Finance", noun: "invoice" },
  leave: { area: "Leave", noun: "leave request" },
  passport: { area: "Passport Documents", noun: "passport" },
  pnr: { area: "PNRs", noun: "PNR" },
  proposal: { area: "Proposals", noun: "proposal" },
  query: { area: "Queries", noun: "query" },
  rooming: { area: "Rooming", noun: "rooming entry" },
  seat: { area: "Seats", noun: "seat" },
  ticket: { area: "Tickets", noun: "ticket" },
  tourManager: { area: "Tour Managers", noun: "tour manager" },
  traveller: { area: "Travellers", noun: "traveller" },
  visa: { area: "Visa Tracking", noun: "visa record" },
} as const satisfies Record<SharedRecordKind, { area: string; noun: string }>;

export function isSharedRecordKind(kind: RecordKind): kind is SharedRecordKind {
  return kind in RECORD_NAMES;
}
