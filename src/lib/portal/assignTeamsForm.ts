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
