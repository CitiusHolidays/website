import { ConvexError } from "convex/values";
import type { Id } from "../../_generated/dataModel";
import { CEMENT_QUERY_TYPES, CEMENT_ROLES, PERMISSIONS } from "./rolePolicy";
import {
  hasRole,
  isAdminDirectorOrRole,
  isDirectorOrAdmin,
  isExternalTourManagerAccess,
  type PortalAccess,
} from "./staffAccess";

export function canSeeAllPortalRecords(access: PortalAccess) {
  return isDirectorOrAdmin(access);
}

export function canSeeDepartmentRecords(access: PortalAccess, headRoles: string[] = []) {
  return canSeeAllPortalRecords(access) || headRoles.some((role) => hasRole(access, role));
}

export function ownsAuthRecord(access: PortalAccess, ownerId?: string | null) {
  return Boolean(ownerId && access.authUserId && ownerId === access.authUserId);
}

export function ownsStaffRecord(access: PortalAccess, ownerId?: string | null) {
  return Boolean(ownerId && access.staffId && ownerId === access.staffId);
}

function includesAccessStaffId(access: PortalAccess, staffIds?: unknown[] | null) {
  if (!(access.staffId && Array.isArray(staffIds))) {
    return false;
  }
  return staffIds.some((staffId) => String(staffId) === String(access.staffId));
}

export function isCollaborator(access: PortalAccess, collaboratorStaffIds?: unknown[] | null) {
  return includesAccessStaffId(access, collaboratorStaffIds);
}

/**
 * True when the actor holds the Tour Manager role and their staff identity has an
 * active ("Assigned") Tour Manager assignment on the Job Card. `assignedTourManagerStaffIds` is derived from
 * `tourManagerAssignments` by `syncJobCardTourManagerVisibility`; it survives a
 * later assignment overwriting the single denormalised `tourManagerName`.
 */
function isAssignedTourManagerStaff(
  access: PortalAccess,
  assignedTourManagerStaffIds?: unknown[] | null
) {
  return (
    hasRole(access, "Tour Manager") && includesAccessStaffId(access, assignedTourManagerStaffIds)
  );
}

/**
 * Person-name comparison key: Unicode NFKC, internal whitespace collapsed, case folded. An empty
 * name never matches.
 */
export function personNameKey(value?: string | null) {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Tour Manager grant on a Job Card. Staff identities decide first. The legacy name match is a
 * fallback for the Tour Manager role only, and only while the Job Card has no assigned staff
 * Tour Manager: a namesake never rides on someone else's assignment. Once
 * `legacyTourManagerNames` is derived it is the only name source, so the name of an external
 * profile (also copied into `tourManagerName`) never grants scope. Until a Job Card is synced the
 * `tourManagerName` match stays, pending the assigned-staff backfill
 * (docs/migrations/job-card-assigned-tour-manager-staff-ids.md).
 */
export function ownsTourManagerJobCard(
  access: PortalAccess,
  job: {
    assignedTourManagerStaffIds?: unknown[] | null;
    externalTourManagerStaffIds?: unknown[] | null;
    legacyTourManagerNames?: string[] | null;
    tourManagerName?: string | null;
  }
) {
  if (isExternalTourManagerAccess(access)) {
    // An external tour manager's login reaches a Job Card only through its own assignment,
    // recorded in its own list; employee lists and names never apply to it.
    return isAssignedTourManagerStaff(access, job.externalTourManagerStaffIds);
  }
  if (isAssignedTourManagerStaff(access, job.assignedTourManagerStaffIds)) {
    return true;
  }
  // Only employee assignments end the legacy name route; an external login never does.
  if (!hasRole(access, "Tour Manager") || (job.assignedTourManagerStaffIds?.length ?? 0) > 0) {
    return false;
  }
  if (Array.isArray(job.legacyTourManagerNames)) {
    const key = personNameKey(access.name);
    return Boolean(key) && job.legacyTourManagerNames.includes(key);
  }
  return ownsNamedRecord(access, job.tourManagerName);
}

export function ownsNamedRecord(access: PortalAccess, ownerName?: string | null) {
  const key = personNameKey(ownerName);
  return Boolean(key) && key === personNameKey(access.name);
}

export function hasCementRole(access: PortalAccess) {
  return CEMENT_ROLES.some((role) => hasRole(access, role));
}

export function isCementQueryType(queryType?: string | null) {
  return CEMENT_QUERY_TYPES.some((candidate) => candidate === String(queryType ?? ""));
}

export function shouldApplyCementScope(access: PortalAccess) {
  return hasCementRole(access) && !isDirectorOrAdmin(access);
}

export function canSeeAllCementRecords(access: PortalAccess) {
  return shouldApplyCementScope(access) && hasRole(access, "Director Cement");
}

export function assertCementQueryTypeAllowed(access: PortalAccess, queryType: string) {
  if (shouldApplyCementScope(access) && !isCementQueryType(queryType)) {
    throw new ConvexError("Cement roles can only work with Cement query types");
  }
}

export function contractingNotifyRolesForQueryType(queryType: string) {
  return isCementQueryType(queryType)
    ? ["Contracting", "Contracting Head", "Contracting Cement"]
    : ["Contracting", "Contracting Head"];
}

export interface QueryVisibilityRecord {
  _id?: Id<"queries">;
  contractingOwnerId?: string | null;
  contractingOwnerName?: string | null;
  contractingStatus?: string | null;
  createdBy?: string | null;
  queryType?: string | null;
  salesOwnerId?: string | null;
  salesOwnerName?: string | null;
  salesStatus?: string | null;
  ticketingOwnerId?: string | null;
  ticketingOwnerName?: string | null;
  ticketingScope?: string | null;
}

export function canSeeQueryRecord(access: PortalAccess, query: QueryVisibilityRecord) {
  if (isExternalTourManagerAccess(access)) {
    return false;
  }
  if (shouldApplyCementScope(access)) {
    if (!isCementQueryType(query.queryType)) {
      return false;
    }
    if (canSeeAllCementRecords(access)) {
      return true;
    }
  } else {
    if (
      canSeeDepartmentRecords(access, [
        "Sales Head",
        "Contracting Head",
        "Operations Head",
        "Head of Ticketing",
        "Accounts Head",
      ])
    ) {
      return true;
    }
    if (
      (hasRole(access, "Accounts") ||
        hasRole(access, "Accounts Head") ||
        hasRole(access, "Finance")) &&
      (query.salesStatus === "Order Confirmed" || query.contractingStatus === "Order Confirmed")
    ) {
      return true;
    }
  }
  return (
    ownsAuthRecord(access, query.createdBy) ||
    ownsAuthRecord(access, query.salesOwnerId) ||
    ownsStaffRecord(access, query.contractingOwnerId) ||
    ownsStaffRecord(access, query.ticketingOwnerId) ||
    ownsNamedRecord(access, query.salesOwnerName) ||
    ownsNamedRecord(access, query.contractingOwnerName) ||
    ownsNamedRecord(access, query.ticketingOwnerName)
  );
}

export interface ProposalVisibilityRecord {
  _id?: Id<"proposals">;
  collaboratorStaffIds?: unknown[] | null;
  createdBy?: string | null;
  preparedBy?: string | null;
  queryId?: Id<"queries"> | null;
}

export function canSeeProposalRecord(
  access: PortalAccess,
  proposal: ProposalVisibilityRecord,
  linkedQuery?: QueryVisibilityRecord | QueryVisibilityRecord[] | null
) {
  if (isExternalTourManagerAccess(access)) {
    return false;
  }
  let linkedQueries: QueryVisibilityRecord[] = [];
  if (Array.isArray(linkedQuery)) {
    linkedQueries = linkedQuery.filter((query): query is QueryVisibilityRecord => Boolean(query));
  } else if (linkedQuery) {
    linkedQueries = [linkedQuery];
  }
  if (shouldApplyCementScope(access)) {
    const cementQueries = linkedQueries.filter((query) => isCementQueryType(query.queryType));
    if (cementQueries.length === 0) {
      return false;
    }
    if (canSeeAllCementRecords(access)) {
      return true;
    }
  } else {
    if (
      canSeeDepartmentRecords(access, [
        "Sales Head",
        "Contracting Head",
        "Operations Head",
        "Head of Ticketing",
        "Accounts Head",
      ])
    ) {
      return true;
    }
    if (
      (hasRole(access, "Accounts") || hasRole(access, "Accounts Head")) &&
      linkedQueries.some(
        (query) =>
          query.salesStatus === "Order Confirmed" || query.contractingStatus === "Order Confirmed"
      )
    ) {
      return true;
    }
  }
  return (
    ownsAuthRecord(access, proposal.createdBy) ||
    ownsNamedRecord(access, proposal.preparedBy) ||
    isCollaborator(access, proposal.collaboratorStaffIds) ||
    linkedQueries.some((query) => canSeeQueryRecord(access, query))
  );
}

export interface JobCardVisibilityRecord {
  _id?: Id<"jobCards">;
  assignedTourManagerStaffIds?: unknown[] | null;
  collaboratorStaffIds?: unknown[] | null;
  contractingOwnerId?: string | null;
  contractingOwnerName?: string | null;
  createdBy?: string | null;
  externalTourManagerStaffIds?: unknown[] | null;
  legacyTourManagerNames?: string[] | null;
  operationsOwnerId?: string | null;
  operationsOwnerName?: string | null;
  queryId?: Id<"queries"> | null;
  queryType?: string | null;
  ticketingOwnerId?: string | null;
  ticketingOwnerName?: string | null;
  tourManagerName?: string | null;
}

/** The actor's roles alone open every Job Card, whatever the record or its linked query says. */
export function canSeeEveryJobCard(access: PortalAccess) {
  if (isExternalTourManagerAccess(access) || shouldApplyCementScope(access)) {
    return false;
  }
  return (
    canSeeDepartmentRecords(access, ["Contracting Head", "Operations Head", "Head of Ticketing"]) ||
    hasRole(access, "Accounts") ||
    hasRole(access, "Finance")
  );
}

/**
 * How the actor reaches a Job Card. "office" covers department, ownership, collaborator and
 * linked-query access. "tourManager" means the only route is a Tour Manager assignment (or the
 * legacy `tourManagerName` match), which narrows traveller and passport access to the actor's
 * own group. `null` means the Job Card is not visible.
 */
export type JobCardRecordGrant = "office" | "tourManager";

export function jobCardRecordGrant(
  access: PortalAccess,
  job: JobCardVisibilityRecord,
  linkedQuery?: QueryVisibilityRecord | null
): JobCardRecordGrant | null {
  if (isExternalTourManagerAccess(access)) {
    // No office route (owner, collaborator, name or linked query) ever applies to an external
    // tour manager's login: only their own staff-id assignment, narrowed to their group.
    return ownsTourManagerJobCard(access, job) ? "tourManager" : null;
  }
  if (canSeeEveryJobCard(access)) {
    return "office";
  }
  const queryType = linkedQuery?.queryType ?? job.queryType ?? "";
  if (shouldApplyCementScope(access)) {
    if (!isCementQueryType(queryType)) {
      return null;
    }
    if (canSeeAllCementRecords(access)) {
      return "office";
    }
  }
  if (
    ownsAuthRecord(access, job.createdBy) ||
    ownsStaffRecord(access, job.contractingOwnerId) ||
    ownsStaffRecord(access, job.operationsOwnerId) ||
    ownsStaffRecord(access, job.ticketingOwnerId) ||
    isCollaborator(access, job.collaboratorStaffIds) ||
    ownsNamedRecord(access, job.contractingOwnerName) ||
    ownsNamedRecord(access, job.operationsOwnerName) ||
    ownsNamedRecord(access, job.ticketingOwnerName) ||
    (linkedQuery ? canSeeQueryRecord(access, linkedQuery) : false)
  ) {
    return "office";
  }
  return ownsTourManagerJobCard(access, job) ? "tourManager" : null;
}

export function canSeeJobCardRecord(
  access: PortalAccess,
  job: JobCardVisibilityRecord,
  linkedQuery?: QueryVisibilityRecord | null
) {
  return jobCardRecordGrant(access, job, linkedQuery) !== null;
}

export interface ContractingEditRecord {
  collaboratorStaffIds?: unknown[] | null;
  contractingOwnerId?: string | null;
  contractingOwnerName?: string | null;
}

export function canEditContractingRecord(access: PortalAccess, record: ContractingEditRecord) {
  return (
    isAdminDirectorOrRole(access, ["Contracting Head", "Operations Head"]) ||
    ownsStaffRecord(access, record.contractingOwnerId) ||
    ownsNamedRecord(access, record.contractingOwnerName) ||
    isCollaborator(access, record.collaboratorStaffIds)
  );
}

type ProposalEditQuery = ContractingEditRecord & {
  ticketingOwnerId?: string | null;
  ticketingOwnerName?: string | null;
};

export function canEditProposalRecord(
  access: PortalAccess,
  proposal: ContractingEditRecord,
  linkedQueries: ProposalEditQuery[] = []
) {
  if (canEditContractingRecord(access, proposal)) {
    return true;
  }
  if (linkedQueries.some((query) => canEditContractingRecord(access, query))) {
    return true;
  }
  return linkedQueries.some(
    (query) =>
      ownsStaffRecord(access, query.ticketingOwnerId) ||
      ownsNamedRecord(access, query.ticketingOwnerName)
  );
}

export interface OperationsEditRecord {
  collaboratorStaffIds?: unknown[] | null;
  operationsOwnerId?: string | null;
  operationsOwnerName?: string | null;
}

export function canEditOperationsRecord(access: PortalAccess, record: OperationsEditRecord) {
  return (
    isAdminDirectorOrRole(access, ["Operations Head"]) ||
    ownsStaffRecord(access, record.operationsOwnerId) ||
    ownsNamedRecord(access, record.operationsOwnerName) ||
    isCollaborator(access, record.collaboratorStaffIds)
  );
}

export function editorPatch(access: PortalAccess, timestamp = Date.now()) {
  return {
    lastEditedAt: timestamp,
    lastEditedBy: access.authUserId ?? access.email,
    lastEditedByName: access.name,
    updatedAt: timestamp,
  };
}

interface JobCardLinkedRecord {
  jobCardId?: Id<"jobCards"> | null;
}

export interface CementPortalRecords<
  TQuery extends QueryVisibilityRecord = QueryVisibilityRecord,
  TProposal extends ProposalVisibilityRecord = ProposalVisibilityRecord,
  TJob extends JobCardVisibilityRecord = JobCardVisibilityRecord,
  TTraveller extends JobCardLinkedRecord = JobCardLinkedRecord,
  TTicket extends JobCardLinkedRecord = JobCardLinkedRecord,
  TVisa extends JobCardLinkedRecord = JobCardLinkedRecord,
  TInvoice extends JobCardLinkedRecord = JobCardLinkedRecord,
> {
  invoices: TInvoice[];
  jobCards: TJob[];
  proposalQueryLinks?: Array<{ proposalId: Id<"proposals">; queryId: Id<"queries"> }>;
  proposals: TProposal[];
  queries: TQuery[];
  tickets: TTicket[];
  travellers: TTraveller[];
  visas: TVisa[];
}

export function applyPortalRecordScope<
  TQuery extends QueryVisibilityRecord,
  TProposal extends ProposalVisibilityRecord,
  TJob extends JobCardVisibilityRecord,
  TTraveller extends JobCardLinkedRecord,
  TTicket extends JobCardLinkedRecord,
  TVisa extends JobCardLinkedRecord,
  TInvoice extends JobCardLinkedRecord,
>(
  access: PortalAccess,
  records: CementPortalRecords<TQuery, TProposal, TJob, TTraveller, TTicket, TVisa, TInvoice>
): CementPortalRecords<TQuery, TProposal, TJob, TTraveller, TTicket, TVisa, TInvoice> {
  const permissionSet = new Set(access.permissions);
  const queryById = new Map(records.queries.map((query) => [String(query._id), query]));
  const proposalLinksByProposalId = new Map<string, TQuery[]>();
  for (const link of records.proposalQueryLinks ?? []) {
    const linkedQuery = queryById.get(String(link.queryId));
    if (!linkedQuery) {
      continue;
    }
    const bucket = proposalLinksByProposalId.get(String(link.proposalId)) ?? [];
    bucket.push(linkedQuery);
    proposalLinksByProposalId.set(String(link.proposalId), bucket);
  }

  const visibleQueries = permissionSet.has(PERMISSIONS.VIEW_QUERIES)
    ? records.queries.filter((query) => canSeeQueryRecord(access, query))
    : [];
  const visibleJobCards = permissionSet.has(PERMISSIONS.VIEW_JOB_CARDS)
    ? records.jobCards.filter((job) => {
        const linkedQuery = job.queryId ? queryById.get(String(job.queryId)) : undefined;
        return canSeeJobCardRecord(access, job, linkedQuery);
      })
    : [];
  const visibleJobIds = new Set(visibleJobCards.map((job) => String(job._id)));
  const visibleProposals = permissionSet.has(PERMISSIONS.VIEW_PROPOSALS)
    ? records.proposals.filter((proposal) => {
        const linkedQueries = [...(proposalLinksByProposalId.get(String(proposal._id)) ?? [])];
        const legacyLinkedQuery = proposal.queryId
          ? queryById.get(String(proposal.queryId))
          : undefined;
        if (
          legacyLinkedQuery &&
          !linkedQueries.some((query) => String(query._id) === String(legacyLinkedQuery._id))
        ) {
          linkedQueries.push(legacyLinkedQuery);
        }
        return canSeeProposalRecord(access, proposal, linkedQueries);
      })
    : [];

  return {
    invoices: permissionSet.has(PERMISSIONS.VIEW_FINANCE)
      ? records.invoices.filter(
          (invoice) => !invoice.jobCardId || visibleJobIds.has(String(invoice.jobCardId))
        )
      : [],
    jobCards: visibleJobCards,
    proposals: visibleProposals,
    queries: visibleQueries,
    tickets: permissionSet.has(PERMISSIONS.VIEW_TICKETING)
      ? records.tickets.filter((ticket) => visibleJobIds.has(String(ticket.jobCardId)))
      : [],
    travellers: permissionSet.has(PERMISSIONS.VIEW_TRAVELLERS)
      ? records.travellers.filter((traveller) => visibleJobIds.has(String(traveller.jobCardId)))
      : [],
    visas: permissionSet.has(PERMISSIONS.VIEW_VISA)
      ? records.visas.filter((visa) => visibleJobIds.has(String(visa.jobCardId)))
      : [],
  };
}

export function applyCementPortalScope<
  TQuery extends QueryVisibilityRecord,
  TProposal extends ProposalVisibilityRecord,
  TJob extends JobCardVisibilityRecord,
  TTraveller extends JobCardLinkedRecord,
  TTicket extends JobCardLinkedRecord,
  TVisa extends JobCardLinkedRecord,
  TInvoice extends JobCardLinkedRecord,
>(
  access: PortalAccess,
  records: CementPortalRecords<TQuery, TProposal, TJob, TTraveller, TTicket, TVisa, TInvoice>
): CementPortalRecords<TQuery, TProposal, TJob, TTraveller, TTicket, TVisa, TInvoice> {
  if (!shouldApplyCementScope(access)) {
    return records;
  }

  const queryById = new Map(records.queries.map((query) => [String(query._id), query]));
  const proposalLinksByProposalId = new Map<string, TQuery[]>();
  for (const link of records.proposalQueryLinks ?? []) {
    const linkedQuery = queryById.get(String(link.queryId));
    if (!linkedQuery) {
      continue;
    }
    const bucket = proposalLinksByProposalId.get(String(link.proposalId)) ?? [];
    bucket.push(linkedQuery);
    proposalLinksByProposalId.set(String(link.proposalId), bucket);
  }
  const visibleQueries = records.queries.filter((query) => canSeeQueryRecord(access, query));
  const visibleJobCards = records.jobCards.filter((job) => {
    const linkedQuery = job.queryId ? queryById.get(String(job.queryId)) : undefined;
    return canSeeJobCardRecord(access, job, linkedQuery);
  });
  const visibleJobIds = new Set(visibleJobCards.map((job) => String(job._id)));
  const visibleProposals = records.proposals.filter((proposal) => {
    const linkedQueries = [...(proposalLinksByProposalId.get(String(proposal._id)) ?? [])];
    const legacyLinkedQuery = proposal.queryId
      ? queryById.get(String(proposal.queryId))
      : undefined;
    if (
      legacyLinkedQuery &&
      !linkedQueries.some((query) => String(query._id) === String(legacyLinkedQuery._id))
    ) {
      linkedQueries.push(legacyLinkedQuery);
    }
    return canSeeProposalRecord(access, proposal, linkedQueries);
  });

  return {
    invoices: records.invoices.filter(
      (invoice) => !invoice.jobCardId || visibleJobIds.has(String(invoice.jobCardId))
    ),
    jobCards: visibleJobCards,
    proposals: visibleProposals,
    queries: visibleQueries,
    tickets: records.tickets.filter((ticket) => visibleJobIds.has(String(ticket.jobCardId))),
    travellers: records.travellers.filter((traveller) =>
      visibleJobIds.has(String(traveller.jobCardId))
    ),
    visas: records.visas.filter((visa) => visibleJobIds.has(String(visa.jobCardId))),
  };
}
