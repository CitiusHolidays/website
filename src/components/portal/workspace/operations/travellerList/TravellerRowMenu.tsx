import { Mail } from "lucide-react";
import { QueryRowActions } from "@/components/portal/QueryRowActions";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { buildThankYouDraft } from "@/lib/portal/guestContactPresentation";
import type { PortalTravellerListRow, TravellersViewProps } from "../../portalViewTypes";
import { DeleteButton, EditButton } from "../../portalWorkspaceListUi";
import { travellerFormFields } from "./travellerForm";

export type TravellerRowMenuProps = Pick<
  TravellersViewProps,
  "deleteItem" | "has" | "openModal" | "removeTraveller"
>;

/** Edit, then the rest in the menu. Nothing at all when this person can do nothing with the row. */
export function travellerRowMenu(
  row: PortalTravellerListRow,
  { deleteItem, has, openModal, removeTraveller }: TravellerRowMenuProps
) {
  const canManage = has(P.MANAGE_TRAVELLERS);
  const draft = buildThankYouDraft(row);
  if (!(canManage || draft)) {
    return false;
  }
  const edit = () => openModal("traveller", travellerFormFields(row));
  const remove = () => {
    deleteItem(row.fullName, removeTraveller, { travellerId: String(row.id) });
  };
  return (
    <QueryRowActions
      label={row.fullName}
      overflowActions={[
        draft ? (
          <a href={draft} key="thank-you">
            <Mail aria-hidden="true" size={14} />
            <span>Draft thank-you email</span>
          </a>
        ) : null,
        canManage ? (
          <DeleteButton
            className="portal-danger-btn"
            key="delete"
            label={row.fullName}
            onClick={remove}
            type="button"
          />
        ) : null,
      ]}
      primaryAction={
        canManage ? (
          <EditButton
            aria-label={`Edit ${row.fullName}`}
            className="portal-small-btn"
            onClick={edit}
          />
        ) : null
      }
    />
  );
}
