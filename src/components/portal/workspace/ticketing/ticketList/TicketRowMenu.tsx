import { QueryRowActions } from "@/components/portal/QueryRowActions";
import type { PortalTicketListRow, TicketsViewProps } from "../../portalViewTypes";
import { DeleteButton, EditButton } from "../../portalWorkspaceListUi";
import { ticketFormFields } from "./rowForms";

type TicketRowMenuProps = Pick<TicketsViewProps, "deleteItem" | "openModal" | "removeTicket"> & {
  row: PortalTicketListRow;
};

/** Edit, and Delete in the menu. */
export function TicketRowMenu({ deleteItem, openModal, removeTicket, row }: TicketRowMenuProps) {
  const name = row.ticketNumber || row.travellerName || "ticket";
  const edit = () => openModal("ticket", ticketFormFields(row));
  const remove = () => {
    deleteItem(row.ticketNumber || "ticket", removeTicket, { ticketId: String(row.id) });
  };
  return (
    <QueryRowActions
      label={name}
      overflowActions={[
        <DeleteButton
          className="portal-danger-btn"
          key="delete"
          label={name}
          onClick={remove}
          type="button"
        />,
      ]}
      primaryAction={
        <EditButton aria-label={`Edit ${name}`} className="portal-small-btn" onClick={edit} />
      }
    />
  );
}
