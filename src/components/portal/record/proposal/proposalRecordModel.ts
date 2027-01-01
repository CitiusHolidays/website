import { formatMoney } from "@convex/lib/money";
import { formatDisplayDate } from "@/lib/formatDate";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { getProposalAttention } from "@/lib/portal/proposalListPresentation";
import type { PortalProposalListRow } from "../../workspace/portalViewTypes";
import { linkedQueryCount, previewQueries } from "../../workspace/proposalList/linkedQueryPreview";
import { proposalActions } from "../../workspace/proposalList/proposalActions";
import type { MissingFact } from "../missingFact";
import type { RecordAction, RecordChip } from "../RecordDocument";
import type { RecordFact } from "../RecordSection";
import { deleteRecordAction } from "../recordDelete";
import type { RecordWorkspace } from "../recordTypes";
import { rowIds } from "../useRecordRow";

export function proposalListOrder(workspace: RecordWorkspace) {
  return rowIds(workspace.filteredProposals);
}

/** The server gives one proposal to either of these. */
export function canReadProposal({ canFetch, has }: Pick<RecordWorkspace, "canFetch" | "has">) {
  return Boolean(canFetch) && (has(P.VIEW_PROPOSALS) || has(P.MANAGE_JOB_CARDS));
}

/** Zero means that the price was never entered. */
const price = (value: number | undefined) => (value ? formatMoney(value) : "");
const day = (value: string | null | undefined) => (value ? formatDisplayDate(value) : "");

export function proposalChips(row: PortalProposalListRow): RecordChip[] {
  const count = linkedQueryCount(row);
  const [query] = previewQueries(row);
  return [
    { id: "price", label: row.sellingPrice ? `${price(row.sellingPrice)} per person` : "" },
    { id: "queries", label: count > 1 ? `${count} queries` : query?.queryCode },
    { id: "pax", label: count === 1 && query?.paxCount ? `${query.paxCount} pax` : "" },
  ].filter((chip) => chip.label);
}

export function priceFacts(row: PortalProposalListRow): RecordFact[] {
  const { taxRate } = row;
  return [
    { id: "selling", label: "Selling", value: price(row.sellingPrice) },
    { id: "cost", label: "Cost", value: price(row.costPrice) },
    { id: "land", label: "Land", value: price(row.landCostPerPax) },
    { id: "airfare", label: "Airfare", value: price(row.airfarePerPax) },
    { id: "visa", label: "Visa", value: price(row.visaCostPerPax) },
    {
      id: "tax",
      label: "Tax",
      value: taxRate === null || taxRate === undefined ? "" : `${taxRate}%`,
    },
  ];
}

export function progressFacts(row: PortalProposalListRow): RecordFact[] {
  return [
    { id: "progress", label: "Progress", value: getProposalAttention(row).label },
    { id: "prepared", label: "Prepared by", value: row.preparedBy || "Not recorded" },
    { id: "created", label: "Created", value: day(row.createdAt) },
    { id: "sent", label: "Sales Handoff", value: day(row.sentToSalesAt) },
    { id: "client", label: "Client Delivery", value: day(row.sentToClientAt) },
    {
      id: "edit",
      label: "Last Edit",
      value: [row.lastEditedByName, day(row.lastEditedAt)].filter(Boolean).join(" · "),
    },
    { id: "version", label: "Version", value: row.proposalRevision },
  ];
}

/** The row's actions: while a linked query waits, the next step is Sales; everything else leads with its files. */
export function proposalRecordActions(row: PortalProposalListRow, workspace: RecordWorkspace) {
  const { edit, invite, openFiles, sendsToSales, unshare } = proposalActions(row, workspace);
  const files: RecordAction = { id: "files", label: "Files", onSelect: openFiles };
  if (!workspace.has(P.MANAGE_PROPOSALS)) {
    return { main: files, menu: [], openFiles };
  }
  const [send, ...later] = sendsToSales.map(
    ({ forQuery, queryId, send: sendForQuery }): RecordAction => ({
      id: `send-${queryId}`,
      label: `Send to Sales${forQuery}`,
      onSelect: async () => {
        await sendForQuery();
      },
      pendingLabel: "Sending…",
    })
  );
  const menu: (RecordAction | null)[] = [
    ...later,
    send ? files : null,
    edit ? { id: "edit", label: "Edit proposal", onSelect: edit } : null,
    invite
      ? { id: "invite", label: "Invite Cont.", onSelect: invite, spoken: "Invite Contracting" }
      : null,
    unshare ? { id: "unshare", label: "Unshare", onSelect: unshare } : null,
    row.canDelete
      ? deleteRecordAction({
          args: { proposalId: String(row.id) },
          deleteItem: workspace.deleteItem,
          label: "Delete proposal",
          name: row.proposalCode ?? "",
          remove: workspace.removeProposal,
        })
      : null,
  ];
  return { main: send ?? files, menu: menu.filter((item) => item !== null), openFiles };
}

/** What staff ask for next, the first one first. */
export function missingFacts(row: PortalProposalListRow): MissingFact[] {
  return [
    {
      actionLabel: "Add price",
      id: "price",
      message: "The selling price is not set.",
      missing: !row.sellingPrice,
    },
    {
      actionLabel: "Add itinerary",
      id: "itinerary",
      message: "There is no itinerary yet.",
      missing: !row.itinerarySummary?.trim(),
    },
  ];
}
