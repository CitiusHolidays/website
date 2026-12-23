import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { buildThankYouDraft } from "@/lib/portal/guestContactPresentation";
import { travellerColumns } from "../../workspace/operations/travellerList/travellerColumns";
import { travellerFormFields } from "../../workspace/operations/travellerList/travellerForm";
import { passportRowAttention } from "../../workspace/portalOperationsHelpers";
import type { PortalTravellerListRow } from "../../workspace/portalViewTypes";
import { columnFacts } from "../columnFacts";
import { JobCardFact } from "../JobCardFact";
import type { RecordAction, RecordMenuAction } from "../RecordDocument";
import { deleteRecordAction } from "../recordDelete";
import type { RecordWorkspace } from "../recordTypes";
import { rowIds } from "../useRecordRow";

export function travellerListOrder(workspace: RecordWorkspace) {
  return rowIds(workspace.filteredTravellers);
}

/** What stops this traveller, in the words the list marks the row with. */
export function travellerAttention(row: PortalTravellerListRow) {
  return [
    { id: "job", label: row.jobCode },
    {
      id: "consent",
      label: row.isMinor
        ? `Minor, consent ${row.parentalConsent ? "received" : "pending"}`
        : undefined,
    },
    { id: "passport", label: passportRowAttention(row)?.label },
  ];
}

/** Every column of the list, in groups. The list leaves out what this person may not see. */
export function travellerSections(row: PortalTravellerListRow, workspace: RecordWorkspace) {
  const { deleteItem, has, jobCards, openModal, removeTraveller } = workspace;
  const columns = travellerColumns({
    deleteItem,
    has,
    jobCards: jobCards ?? [],
    openModal,
    removeTraveller,
  });
  const facts = (...ids: string[]) =>
    columnFacts(columns, row, ids, {
      values: { job: <JobCardFact has={has} row={row} /> },
      wide: ["email", "guardian", "notes"],
    });
  return [
    {
      facts: facts("job", "travel-batch", "travel-date", "tour-manager", "hub", "room", "notes"),
      title: "Trip",
    },
    {
      facts: facts("tm-call", "visa", "ticket", "passport", "passport-expiry"),
      title: "Progress",
    },
    {
      facts: facts("name", "surname", "given-name", "gender", "food", "guardian"),
      title: "Traveller",
    },
    { facts: facts("cell-number", "promotional-permission", "email"), title: "Contact" },
  ];
}

/** Edit, the thank-you email and Delete, for those who have them in the row. */
export function travellerActions(row: PortalTravellerListRow, workspace: RecordWorkspace) {
  const { deleteItem, has, openModal, removeTraveller } = workspace;
  const canManage = has(P.MANAGE_TRAVELLERS);
  const draft = buildThankYouDraft(row);
  const main: RecordAction = {
    id: "edit",
    label: "Edit traveller",
    onSelect: () => openModal("traveller", travellerFormFields(row)),
  };
  const menu: RecordMenuAction[] = [];
  if (draft) {
    menu.push({ href: draft, id: "thank-you", label: "Draft thank-you email" });
  }
  if (canManage) {
    menu.push(
      deleteRecordAction({
        args: { travellerId: String(row.id) },
        deleteItem,
        label: "Delete traveller",
        name: row.fullName,
        remove: removeTraveller,
      })
    );
  }
  return { main: canManage ? main : null, menu };
}
