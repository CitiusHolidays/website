"use client";

import { useRecordDrawer } from "@/components/portal/record/recordDrawerContext";
import { SelectableDataTable } from "@/components/portal/SelectableDataTable";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import type { PortalGridAttention } from "@/lib/portal/portalDataGrid";
import { getTicketAttention } from "@/lib/portal/ticketListPresentation";
import type { PortalTicketListRow, TicketsViewProps } from "../../portalViewTypes";
import { ticketColumns } from "./ticketColumns";

/** An issued or refunded ticket has nothing open, so its row stays unmarked. */
function ticketRowAttention(row: PortalTicketListRow): PortalGridAttention | undefined {
  const attention = getTicketAttention(row.ticketStatus);
  if (!attention.tone) {
    return;
  }
  // "Cancelled" does not say what is left to do, so its reason stands without the word.
  return row.ticketStatus === "Cancelled"
    ? { ...attention, label: "Check whether a refund is due" }
    : { ...attention, repeats: ["status"] };
}

function ticketRowLabel(row: PortalTicketListRow) {
  return [row.travellerName, row.ticketNumber].filter(Boolean).join(", ") || "ticket";
}

/** The ticket table of All Tickets and of the Ticket Dashboard. */
export function TicketTable({
  columnsId,
  deleteItem,
  deleteSelected,
  filtersActive = false,
  has,
  jobCards,
  loadingRows,
  openModal,
  removeManyTickets,
  removeTicket,
  rows,
}: Omit<TicketsViewProps, "loading"> & {
  /** Which remembered column choice this table uses. */
  columnsId: string;
  loadingRows: number;
}) {
  const { current, openRecord } = useRecordDrawer();
  const canManage = has(P.MANAGE_TICKETING);
  const handleBulkDelete = async (ids: string[]) => {
    await deleteSelected(ids.length, "ticket", removeManyTickets, () => ({ ticketIds: ids }));
    return true;
  };
  return (
    <SelectableDataTable<PortalTicketListRow>
      columns={ticketColumns({ deleteItem, has, jobCards, openModal, removeTicket })}
      columnsId={columnsId}
      compact
      empty="No tickets yet."
      entityLabel="ticket"
      filtersActive={filtersActive}
      loadingRows={loadingRows}
      onBulkDelete={canManage ? handleBulkDelete : undefined}
      onOpenRow={(row, options) => openRecord({ id: String(row.id), kind: "ticket" }, options)}
      openRowId={current?.kind === "ticket" ? current.id : null}
      rowAttention={ticketRowAttention}
      rowLabel={ticketRowLabel}
      rows={rows}
      selectable={canManage}
    />
  );
}
