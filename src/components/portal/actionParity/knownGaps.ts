/**
 * Where a screen and the server still differ, looked at one by one. A count is exact and may only go down: more
 * cases than this and the test fails. Take an entry out once its gap is closed. A flag that is wrong,
 * or a save open to who cannot see the record, never belongs here.
 */
interface KnownGap {
  count: number;
  gap: string;
  why: string;
}

export const KNOWN_GAPS: KnownGap[] = [
  // To connect: the row carries the flag, and the screen does not ask it yet.
  {
    count: 66,
    gap: "query.status: offered, but refused",
    why: "Offer Status by canUpdateStatus: buildContractingSurfaceStatusAction in src/lib/portal/contractingQueryActions.ts.",
  },
  {
    count: 4,
    gap: "query.delete: offered, but refused",
    why: "Offer Delete by canDelete, for a query with a proposal or a Job Card: src/lib/portal/queryDeletionAccess.ts and its callers QueryRowMenu, ContractingRowMenu and queryRecordModel.",
  },
  // Questions for the owner: the server allows more than the role is shown.
  {
    count: 27,
    gap: "query.delete: allowed, but hidden",
    why: "The server lets Director Cement delete any query. Either the server is too open or the screen too strict.",
  },
  {
    count: 6,
    gap: "approval.approve: allowed, but hidden",
    why: "Accounts and Accounts Head may decide for Finance, and the Approvals page shows them no buttons.",
  },
  { count: 6, gap: "approval.details: allowed, but hidden", why: "As approval.approve." },
  { count: 6, gap: "approval.reject: allowed, but hidden", why: "As approval.approve." },
  {
    count: 9,
    gap: "jobCard.edit: allowed, but hidden",
    why: "Operations staff may edit a Job Card they hold, and the screen shows Edit to who manages Job Cards.",
  },
  {
    count: 34,
    gap: "jobCard.share: allowed, but hidden",
    why: "Operations and Contracting staff may share a Job Card they hold. As jobCard.edit.",
  },
  // Meant: the server would take it, and there is nothing to gain by offering it.
  {
    count: 22,
    gap: "jobCard.move-on: allowed, but hidden",
    why: "No step follows Closed (4 cases). The others are Operations staff, as jobCard.edit.",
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
