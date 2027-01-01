/**
 * Where a screen and the server still differ, looked at one by one. A count is exact
 * and may only go down. Take an entry out once its gap is closed.
 * The owner decides what a role is shown, so a button never goes or comes to close a gap here. A flag that is wrong,
 * or a save open to who cannot see the record, never belongs here.
 */
interface KnownGap {
  count: number;
  gap: string;
  why: string;
}

export const KNOWN_GAPS: KnownGap[] = [
  // Offered, and the refusal says what has to happen first.
  {
    count: 10,
    gap: "invoice.delete: offered, but refused",
    why: "An open payment link is cancelled first (5). An invoice with a payment by link stays (5).",
  },
  {
    count: 12,
    gap: "jobCard.delete: offered, but refused",
    why: "As invoice.delete, for who may delete Job Cards: an open link (6), a payment by link (6).",
  },
  {
    count: 6,
    gap: "query.delete: offered, but refused",
    why: "Its proposals (3) or Job Card (3) are deleted or unlinked first.",
  },
  // Offered by the role, and refused to who does not hold the Job Card. Questions for the owner.
  {
    count: 10,
    gap: "jobCard.share: offered, but refused",
    why: "Accounts (7) and Accounts Head (3) are shown Share on every Job Card, and the server takes it from its SPOCs, collaborators and heads.",
  },
  {
    count: 13,
    gap: "jobCard.travel-batch: offered, but refused",
    why: "The same for Accounts (7), Accounts Head (3) and Operations staff who do not hold the Job Card (3).",
  },
  // The test does not try trips yet. Found by hand, and counted once the actions on a trip are in it.
  {
    count: 1,
    gap: "trip.drop-passports: offered, but refused",
    why: "Somebody who is both Operations and Tour Manager is offered the drop on a trip they only lead, and the server takes it from who holds the Job Card.",
  },
  // Accepted, and not shown to the role. Questions for the owner.
  {
    count: 34,
    gap: "jobCard.share: allowed, but hidden",
    why: "Share is shown to who manages Job Cards. Contracting and Operations staff may share one they hold (18), and Contracting Head any (16).",
  },
  // Nothing to gain by showing it.
  {
    count: 110,
    gap: "jobCard.unshare: allowed, but hidden",
    why: "The Job Card is shared with nobody (107). On a shared one, Contracting, Contracting Head and Operations may unshare and are not shown it, as with Share (3).",
  },
  {
    count: 8,
    gap: "jobCard.move-on: allowed, but hidden",
    why: "The Job Card is closed, and no step follows.",
  },
  {
    count: 12,
    gap: "approval.delete: allowed, but hidden",
    why: "An open request is decided first, and can be deleted after that.",
  },
  {
    count: 38,
    gap: "query.assign: allowed, but hidden",
    why: "Heads are shown it once Sales has handed the query over (18). Sales and Sales Head are shown it only before that, while the server still takes a first team from them afterwards (20).",
  },
  {
    count: 49,
    gap: "query.submit: allowed, but hidden",
    why: "The query is with Contracting already, and is not handed over twice.",
  },
];
