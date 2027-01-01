import { hasOwnKey } from "../runtimeValues";
import { PORTAL_PERMISSIONS as P } from "./constants";
import {
  type JobCardOwnerInput,
  type JobCardOwnerKind,
  missingJobCardOwners,
} from "./jobCardListPresentation";
import {
  canAssignContracting,
  canAssignOperations,
  canAssignTicketing,
  getPermissionsForRoles,
} from "./permissions";

const ACCOUNTS_ROLES = new Set(["Accounts", "Accounts Head"]);

/** Accounts manages Job Cards to open them, and nothing else this person is lets them manage one. */
function managesAsAccountsOnly(
  access: { permissions?: readonly string[]; roles?: readonly string[] } | null | undefined
) {
  const roles = access?.roles ?? [];
  const others = roles.filter((role) => !ACCOUNTS_ROLES.has(role));
  return (
    others.length < roles.length && !getPermissionsForRoles(others).includes(P.MANAGE_JOB_CARDS)
  );
}

/** What a person may do to a Job Card, from its row and from its page. */
export interface JobCardActionVisibility {
  assignContracting: boolean;
  assignOps: boolean;
  assignTicketing: boolean;
  canManage: boolean;
  canManageTravelBatches: boolean;
  /** Shown sharing and series actions only on a Job Card they hold, such as one shared with them. */
  sharesOnlyHeld: boolean;
}

/** The one rule for both places: the list's rows and the Job Card's page. */
export function jobCardActionVisibility(
  access: { permissions?: readonly string[]; roles?: readonly string[] } | null | undefined
): JobCardActionVisibility {
  const has = (permission: string) => Boolean(access?.permissions?.includes(permission));
  const canManage = has(P.MANAGE_JOB_CARDS);
  const assignOps = Boolean(canAssignOperations(access));
  return {
    assignContracting: Boolean(canAssignContracting(access)) || assignOps,
    assignOps,
    assignTicketing: Boolean(canAssignTicketing(access)),
    canManage,
    canManageTravelBatches: canManage || has(P.MANAGE_OPERATIONS),
    sharesOnlyHeld: canManage && !has(P.MANAGE_OPERATIONS) && managesAsAccountsOnly(access),
  };
}

/**
 * Edit and the next step follow the server's answer for this Job Card: its Operations SPOC holds it
 * without managing Job Cards. A server older than the page sends no answer; then the role decides.
 * Share, Unshare, Add Travel Batch and Edit on a series follow the role, but for Accounts (owner,
 * 1 January 2027): the server takes them from who may edit this Job Card.
 */
export function jobCardHolderActions(
  job: { canEdit?: boolean; canMoveOn?: boolean },
  {
    canManage,
    canManageTravelBatches,
    sharesOnlyHeld,
  }: Pick<JobCardActionVisibility, "canManage" | "canManageTravelBatches" | "sharesOnlyHeld">
) {
  const refused = sharesOnlyHeld && job.canEdit === false;
  return {
    addTravelBatch: canManageTravelBatches && !refused,
    edit: job.canEdit ?? canManage,
    editSeries: canManageTravelBatches && !refused,
    moveOn: job.canMoveOn ?? canManage,
    share: canManage && !refused,
    unshare: canManage && !refused,
  };
}

export const JOB_CARD_OWNER_KINDS = ["Contracting", "Operations", "Ticketing"] as const;

/** The form that assigns each owner, and who may open it. */
export const JOB_CARD_ASSIGN = {
  Contracting: {
    allowed: "assignContracting",
    modal: "assignContractingOwner",
    team: "Contracting",
  },
  Operations: { allowed: "assignOps", modal: "assignOperationsOwner", team: "Ops" },
  Ticketing: { allowed: "assignTicketing", modal: "assignTicketingOwner", team: "Ticketing" },
} as const satisfies Record<
  JobCardOwnerKind,
  { allowed: keyof JobCardActionVisibility; modal: string; team: string }
>;

/** The step after each status. A card never moves back, and nothing follows Closed. */
const NEXT_STATUS = {
  "In Operations": "Ready for Departure",
  "On Tour": "Closed",
  Open: "In Operations",
  "Ready for Departure": "On Tour",
} as const;

export function nextJobCardStatus(status: string | undefined) {
  const current = status ?? "";
  return hasOwnKey(NEXT_STATUS, current) ? NEXT_STATUS[current] : null;
}

/** Closing takes a tour off the active lists and has no way back here, so it is asked first. */
export function jobCardCloseQuestion(jobCode: string) {
  return {
    confirmLabel: "Close Job Card",
    message: `${jobCode} leaves the active tours and the lists of work to do. Its records stay. You cannot reopen it from here.`,
    title: `Close ${jobCode}?`,
  };
}

/** The owner a Job Card asks for: the first one missing that this person may assign. */
export function jobCardOwnerToAssign(
  job: JobCardOwnerInput & { status?: string },
  visibility: JobCardActionVisibility
) {
  return job.status === "Closed"
    ? undefined
    : missingJobCardOwners(job).find((kind) => visibility[JOB_CARD_ASSIGN[kind].allowed]);
}

/**
 * Everything the deletion removes (convex/crm/jobCardDeletion), in the words the pages use. The test
 * beside this file fails when the deletion gets a step that is not named here.
 */
const DELETED_WITH_JOB_CARD = [
  "Travellers: all travellers and Travel in Series groups, passport records, passport name scans, visa records, meal preferences and parental consents",
  "Travel: flight groups, flight segments, PNRs, tickets, seats, hotels, rooming entries, vendors and additional services",
  "Tour: tour manager assignments, itineraries and day plans, event flows, checklist tasks, headcounts and announcements",
  "Traveller app: app invites, records of access taken away, trip photos, contacts and the travellers' checklist",
  "After the tour: post-tour report, post-tour feedback, traveller feedback, feedback links and feedback photos",
  "Accounts: invoices, and expenses with their proofs and approvals",
  "Also: the Job Card's files and notifications",
];

/** Google lets the CRM delete only what it put there, so the sentence promises no more. */
const DELETED_IN_DRIVE =
  "Google Drive: the trip's folder and the passports in it. A file somebody else put there can stay, and then the folder stays too";

export function jobCardDeleteMessage(jobCode: string, hasTripFolder = false) {
  const groups = [...DELETED_WITH_JOB_CARD, ...(hasTripFolder ? [DELETED_IN_DRIVE] : [])];
  return `Delete ${jobCode}? This will also delete everything linked to it:\n${groups.map((group) => `• ${group}`).join("\n")}\nThis cannot be undone.`;
}
