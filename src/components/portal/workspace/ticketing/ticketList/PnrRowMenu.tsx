import { QueryRowActions } from "@/components/portal/QueryRowActions";
import type { PnrViewProps, PortalPnrListRow } from "../../portalViewTypes";
import { DeleteButton, EditButton } from "../../portalWorkspaceListUi";
import { pnrFormFields } from "./rowForms";

/** Edit, and Delete in the menu. */
export function PnrRowMenu({
  deleteItem,
  openModal,
  removePnr,
  row,
}: Pick<PnrViewProps, "deleteItem" | "openModal" | "removePnr"> & { row: PortalPnrListRow }) {
  const edit = () => openModal("pnr", pnrFormFields(row));
  const remove = () => {
    deleteItem(row.pnrCode, removePnr, { pnrId: String(row.id) });
  };
  return (
    <QueryRowActions
      label={row.pnrCode}
      overflowActions={[
        <DeleteButton
          className="portal-danger-btn"
          key="delete"
          label={row.pnrCode}
          onClick={remove}
          type="button"
        />,
      ]}
      primaryAction={
        <EditButton
          aria-label={`Edit ${row.pnrCode}`}
          className="portal-small-btn"
          onClick={edit}
        />
      }
    />
  );
}
