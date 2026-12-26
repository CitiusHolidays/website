import {
  getPortalRouteDataDependencies,
  type PortalDataDependency,
} from "@/lib/portal/portalRouteManifest";
import { hasOwnKey } from "../runtimeValues";
import type { PortalDialogId } from "./portalDialogs";

export type { PortalDataDependency } from "@/lib/portal/portalRouteManifest";

/** The lists each dialog shows. A dialog that shows none says so with an empty entry. */
const DIALOG_DEPENDENCIES = {
  addJobCardCollaborator: ["jobCards", "team"],
  addProposalCollaborator: ["proposals", "team"],
  approvalDecide: [],
  assignContracting: ["queries", "team"],
  assignContractingOwner: ["jobCards", "team"],
  assignJobCardCreator: ["queries", "team"],
  assignOperationsOwner: ["jobCards", "team"],
  assignQueryTeams: ["queries", "team"],
  assignQueryTicketing: ["queries", "team"],
  assignTicketingOwner: ["jobCards", "team"],
  commercialFiles: [],
  expense: ["expenses", "jobCards"],
  expenseReject: [],
  flightExport: ["flightItinerary", "jobCards"],
  flightImport: ["flightItinerary", "jobCards"],
  hotel: ["hotels", "jobCards"],
  insuranceExport: ["jobCards"],
  invoice: ["invoices", "jobCards"],
  jobCard: ["jobCards", "queries", "proposals"],
  leave_create: ["leaves", "team"],
  passengerExport: ["jobCards"],
  passengerImport: ["jobCards"],
  passportExceptionsExport: ["jobCards"],
  passportExport: ["jobCards"],
  passportImport: ["jobCards"],
  pnr: ["pnrs", "jobCards"],
  proposal: ["proposals", "queries"],
  proposalAttachments: ["proposals"],
  proposalFinalizedPdf: ["proposals"],
  query: ["queries", "team"],
  queryAttachments: [],
  queryStatus: ["queries"],
  removeJobCardCollaborator: ["jobCards", "team"],
  removeProposalCollaborator: ["proposals", "team"],
  roomingExport: ["jobCards"],
  roomingImport: ["jobCards"],
  salesDecision: ["proposals", "queries"],
  seat: ["seats", "tickets", "pnrs", "travellers", "jobCards"],
  staff: ["team", "leaveHeadApproverCandidates"],
  ticket: ["tickets", "pnrs", "travellers", "jobCards"],
  tourManager: ["tourManagers", "jobCards", "team"],
  travelBatch: ["jobCards", "team"],
  traveller: ["travellers", "jobCards"],
  travellerExport: ["jobCards"],
  travellerImport: ["jobCards"],
  visa: ["visas", "travellers", "jobCards"],
  visa_create: ["visas", "travellers", "jobCards", "travellersWithoutVisa"],
  visaExport: ["jobCards"],
  visaImport: ["jobCards"],
} satisfies Record<PortalDialogId, readonly PortalDataDependency[]>;

/** A link can open a dialog by its id, or an approval, which opens in its own panel. */
const DEEP_LINK_DEPENDENCIES = {
  ...DIALOG_DEPENDENCIES,
  approval: ["approvals", "expenses"],
} satisfies Record<string, readonly PortalDataDependency[]>;

interface OpenDialog {
  deepLinkOpen?: string | null;
  modal?: string | null;
}

/** The lists the open dialog shows, whatever page is under it. */
export function getDialogDataDependencies({
  deepLinkOpen,
  modal,
}: OpenDialog): readonly PortalDataDependency[] {
  const modalDependencies =
    modal && hasOwnKey(DIALOG_DEPENDENCIES, modal) ? DIALOG_DEPENDENCIES[modal] : [];
  const deepLinkDependencies =
    deepLinkOpen && hasOwnKey(DEEP_LINK_DEPENDENCIES, deepLinkOpen)
      ? DEEP_LINK_DEPENDENCIES[deepLinkOpen]
      : [];
  return [...modalDependencies, ...deepLinkDependencies];
}

export function getPortalDataDependencies({
  view,
  ...dialog
}: OpenDialog & { view: string }): ReadonlySet<PortalDataDependency> {
  return new Set([...getPortalRouteDataDependencies(view), ...getDialogDataDependencies(dialog)]);
}
