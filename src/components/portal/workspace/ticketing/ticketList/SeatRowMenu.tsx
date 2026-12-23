import { QueryRowActions } from "@/components/portal/QueryRowActions";
import type { PortalSeatListRow, SeatViewProps } from "../../portalViewTypes";
import { DeleteButton, EditButton } from "../../portalWorkspaceListUi";
import { seatFormFields } from "./rowForms";

/** Edit, and Delete in the menu. */
export function SeatRowMenu({
  deleteItem,
  openModal,
  removeSeatAllocation,
  row,
}: Pick<SeatViewProps, "deleteItem" | "openModal" | "removeSeatAllocation"> & {
  row: PortalSeatListRow;
}) {
  const name = `seat ${row.seatNumber}`;
  const edit = () => openModal("seat", seatFormFields(row));
  const remove = () => {
    deleteItem(name, removeSeatAllocation, { seatAllocationId: String(row.id) });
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
