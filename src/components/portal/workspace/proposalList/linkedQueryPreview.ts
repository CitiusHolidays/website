import type { PortalProposalListRow } from "../portalViewTypes";

/** The linked queries the row carries: the first few, or the one it was made from. */
export function previewQueries({ query, queryPreview }: PortalProposalListRow) {
  if (queryPreview?.length) {
    return queryPreview;
  }
  return query ? [query] : [];
}

/** How many queries the proposal answers. The row carries the first few; the rest only as a number. */
export function linkedQueryCount(row: PortalProposalListRow): number {
  return Math.max(row.linkedQueryCount ?? 0, previewQueries(row).length);
}
