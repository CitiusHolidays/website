/**
 * Where a screen and the server still differ, looked at one by one. A count is exact
 * and may only go down. Take an entry out once its gap is closed. A flag that is wrong,
 * or a save open to who cannot see the record, never belongs here.
 */
interface KnownGap {
  count: number;
  gap: string;
  why: string;
}

export const KNOWN_GAPS: KnownGap[] = [
  // Meant: the refusal tells staff what to do first.
  {
    count: 6,
    gap: "query.delete: offered, but refused",
    why: "A query with a proposal or a Job Card: pressing Delete says which to unlink first. To hide it instead, ask canDelete in src/lib/portal/queryDeletionAccess.ts.",
  },
  // Questions for the owner: the server allows more than the role is shown.
  {
    count: 34,
    gap: "jobCard.share: allowed, but hidden",
    why: "Operations and Contracting staff may share a Job Card they hold, and the screen shows Share to who manages Job Cards.",
  },
  // Meant: the server would take it, and there is nothing to gain by offering it.
  {
    count: 8,
    gap: "jobCard.move-on: allowed, but hidden",
    why: "No step follows Closed.",
  },
  {
    count: 110,
    gap: "jobCard.unshare: allowed, but hidden",
    why: "Offered only when the Job Card is shared with somebody.",
  },
  {
    count: 12,
    gap: "approval.delete: allowed, but hidden",
    why: "An open request is decided first and can be deleted after that.",
  },
  {
    count: 38,
    gap: "query.assign: allowed, but hidden",
    why: "Heads are offered it once Sales has handed the query over.",
  },
  {
    count: 49,
    gap: "query.submit: allowed, but hidden",
    why: "A query that was handed over is not offered for a second time.",
  },
];
