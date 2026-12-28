import type { Key } from "react";

interface AssignedQuery {
  contractingOwnerId?: string | null;
  id: Key;
  ticketingOwnerId?: string | null;
  ticketingScope?: string | null;
}

interface AssignTeamsForm {
  queryId: string;
  staffId?: string;
  ticketingScope?: string;
  ticketingStaffId?: string;
  [field: string]: string | undefined;
}

interface AssignTeamsTeamFields {
  staffId: string;
  ticketingScope: string;
  ticketingStaffId: string;
}

/** The team fields a Query shows in Assign teams; an unassigned or unknown Query shows blanks. */
function assignTeamsTeamFields(query?: AssignedQuery | null): AssignTeamsTeamFields {
  return {
    staffId: query?.contractingOwnerId ?? "",
    ticketingScope: query?.ticketingScope ?? "",
    ticketingStaffId: query?.ticketingOwnerId ?? "",
  };
}

/**
 * What Assign teams opens with: who already has the query. The form's own look-up needs a loaded
 * list of queries, which the pipeline and a record page do not have.
 */
export function assignTeamsForm(query: AssignedQuery) {
  const form: AssignTeamsForm = { queryId: String(query.id) };
  if (query.contractingOwnerId) {
    form.staffId = query.contractingOwnerId;
  }
  if (query.ticketingOwnerId) {
    form.ticketingStaffId = query.ticketingOwnerId;
  }
  if (query.ticketingScope) {
    form.ticketingScope = query.ticketingScope;
  }
  return form;
}

/**
 * Choosing another Query in an unsaved Assign teams form replaces the visible team with that
 * Query's own team (blanks when it has none or is not found in the loaded list).
 */
export function assignTeamsQueryPatch(queryId: string, queries: AssignedQuery[]) {
  const query = queries.find((candidate) => String(candidate.id) === String(queryId));
  return { queryId, ...assignTeamsTeamFields(query) };
}
