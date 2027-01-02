import { formatDisplayDate, isoDayFromDisplayDate } from "@/lib/formatDate";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import type { PortalFlightItineraryGroup, PortalPnrListRow } from "../../workspace/portalViewTypes";
import { pnrFormFields } from "../../workspace/ticketing/ticketList/rowForms";
import type { MissingFact } from "../missingFact";
import type { RecordAction, RecordChip } from "../RecordDocument";
import { deleteRecordAction } from "../recordDelete";
import type { RecordWorkspace } from "../recordTypes";
import { rowIds } from "../useRecordRow";

export function pnrListOrder(workspace: RecordWorkspace) {
  return rowIds(workspace.filteredPnrs);
}

export function pnrChips(row: PortalPnrListRow): RecordChip[] {
  return [
    { id: "airline", label: row.airline },
    { id: "route", label: row.route },
    { id: "fare", label: row.fareType },
  ].filter((chip) => chip.label);
}

/** The imported flights this PNR books, when its group is among the loaded ones. */
export function pnrFlights(
  row: PortalPnrListRow,
  groups: readonly PortalFlightItineraryGroup[] | undefined
) {
  const group = row.flightGroupId
    ? groups?.find((candidate) => String(candidate.id) === row.flightGroupId)
    : undefined;
  return (group?.segments ?? []).map((segment) => {
    const day = isoDayFromDisplayDate(segment.dateLabel);
    return {
      id: segment.id,
      times: [segment.departTime, segment.arriveTime].filter(Boolean).join(" – "),
      title: [segment.flightNumber, `${segment.origin} to ${segment.destination}`]
        .filter(Boolean)
        .join(" · "),
      when: day ? formatDisplayDate(day) : segment.dateLabel,
    };
  });
}

/** Edit and Delete, for those who have them in the row. */
export function pnrActions(row: PortalPnrListRow, workspace: RecordWorkspace) {
  const { deleteItem, has, openModal, removePnr } = workspace;
  if (!has(P.MANAGE_TICKETING)) {
    return { main: null, menu: [] };
  }
  const main: RecordAction = {
    id: "edit",
    label: "Edit PNR",
    onSelect: () => openModal("pnr", pnrFormFields(row)),
  };
  const remove = deleteRecordAction({
    args: { pnrId: String(row.id) },
    deleteItem,
    label: "Delete PNR",
    name: row.pnrCode,
    remove: removePnr,
  });
  return { main, menu: [remove] };
}

/** What staff ask for next, the first one first. */
export function missingFacts(row: PortalPnrListRow): MissingFact[] {
  return [
    {
      actionLabel: "Add route",
      id: "route",
      message: "The route is not set.",
      missing: !row.route,
    },
    {
      actionLabel: "Add airline",
      id: "airline",
      message: "The airline is not set.",
      missing: !row.airline,
    },
  ];
}
