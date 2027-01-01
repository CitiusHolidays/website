import { purposeOf } from "@/components/portal/workspace/admin/approvalList/approvalFacts";
import { canActOnExpenses } from "@/components/portal/workspace/admin/expenseList/expenseFacts";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { canDecideApprovals } from "@/lib/portal/permissions";
import { leadsWithAction, listedQuery } from "./query/listedQuery";
import type { RecordPreview } from "./RecordDocument";
import type { SharedRecordKind } from "./recordNames";
import type { RecordWorkspace } from "./recordTypes";
import { listedRow } from "./useRecordRow";

type ReadPreview = (id: string, workspace: RecordWorkspace) => RecordPreview | undefined;

/** Room for the buttons a record will have, for someone who may act on it. */
const both = (allowed: boolean) => (allowed ? "menu and main" : undefined);
const menu = (allowed: boolean) => (allowed ? "menu" : undefined);

/**
 * What a loaded row already says about its record: its name and the room its state and buttons take.
 * Every page loads this, so the badge itself comes with the record: its code is 8 KB.
 */
const PREVIEWS = {
  approval: (id, { approvals, has }) => {
    const row = listedRow(approvals, id);
    return row
      ? {
          code: row.requestCode,
          hasState: true,
          reserved:
            row.status === "Pending"
              ? both(canDecideApprovals(has) && row.canDecide !== false)
              : menu(has(P.APPROVE_EXPENSES)),
          title: purposeOf(row) || row.requestCode,
        }
      : undefined;
  },
  expense: (id, { expenses, has }) => {
    const row = listedRow(expenses, id);
    return row
      ? {
          code: `${row.category} expense`,
          hasState: true,
          reserved: both(
            canActOnExpenses(has) &&
              Boolean(
                row.canEdit || row.canSubmit || row.canApproveManager || row.canApproveFinance
              )
          ),
          title: row.particulars?.trim() || `${row.category} expense`,
        }
      : undefined;
  },
  invoice: (id, { has, invoices }) => {
    const row = listedRow(invoices, id);
    return row
      ? {
          code: row.invoiceNumber,
          hasState: true,
          reserved: both(has(P.MANAGE_FINANCE)),
          title: row.invoiceNumber,
        }
      : undefined;
  },
  leave: (id, { has, leaves }) => {
    const row = listedRow(leaves, id);
    return row
      ? {
          code: row.staffName,
          hasState: true,
          reserved: both(has(P.MANAGE_LEAVE) || Boolean(row.canReject)),
          title: row.staffName,
        }
      : undefined;
  },
  pnr: (id, { has, pnrs }) => {
    const row = listedRow(pnrs, id);
    return row
      ? {
          code: row.pnrCode,
          hasState: Boolean(row.status),
          reserved: both(has(P.MANAGE_TICKETING)),
          title: row.pnrCode,
        }
      : undefined;
  },
  proposal: (id, { proposals }) => {
    const row = listedRow(proposals, id);
    return row
      ? {
          code: row.proposalCode ?? "",
          hasState: true,
          // Everyone who reads a proposal has its files as the main button.
          reserved: "menu and main",
          title: row.clientName || row.proposalCode || "Proposal",
        }
      : undefined;
  },
  query: (id, workspace) => {
    const row = listedQuery(workspace, id);
    return row?.queryCode && row.clientName
      ? {
          code: row.queryCode,
          hasState: true,
          reserved: leadsWithAction(row, workspace) ? "menu and main" : "menu",
          title: row.clientName,
        }
      : undefined;
  },
  seat: (id, { has, seats }) => {
    const row = listedRow(seats, id);
    return row
      ? {
          code: `Seat ${row.seatNumber}`,
          hasState: true,
          reserved: both(has(P.MANAGE_TICKETING)),
          title: `Seat ${row.seatNumber}`,
        }
      : undefined;
  },
  ticket: (id, { has, ticketDashboard, tickets }) => {
    const row = listedRow(tickets, id) ?? listedRow(ticketDashboard?.preview, id);
    return row
      ? {
          code: row.ticketNumber || "No ticket number",
          hasState: true,
          reserved: both(has(P.MANAGE_TICKETING)),
          title: row.travellerName || "Unassigned",
        }
      : undefined;
  },
} satisfies Record<SharedRecordKind, ReadPreview>;

/** Undefined when the page's list does not hold the record. */
export function recordPreview(
  { id, kind }: { id: string; kind: SharedRecordKind },
  workspace: RecordWorkspace
) {
  const readPreview: ReadPreview = PREVIEWS[kind];
  return readPreview(id, workspace);
}
