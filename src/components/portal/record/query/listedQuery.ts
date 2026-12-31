import type { Key } from "react";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { buildContractingSurfaceStatusAction } from "@/lib/portal/contractingQueryActions";
import { canShowAssignQueryTeamsButton } from "@/lib/portal/permissions";
import { buildQueryStatusAction } from "@/lib/portal/queryStatusAction";
import type { RecordWorkspace } from "../recordTypes";
import { listedRow } from "../useRecordRow";

export function listedQueries(workspace: RecordWorkspace) {
  switch (workspace.view) {
    case "accounts-job-cards":
      return workspace.filteredAccountsQueries;
    case "contracting":
      return workspace.filteredContractingQueries;
    default:
      return workspace.filteredQueries;
  }
}

interface ListedQuery {
  clientName?: string;
  leadStage?: string;
  queryCode?: string;
  salesStatus?: string;
  submittedToContractingAt?: string | null;
  ticketingScope?: string;
}

/** What the page's loaded row says about a query, before the query itself is read. */
export function listedQuery(workspace: RecordWorkspace, id: string): ListedQuery | undefined {
  const rows: readonly ({ id: Key } & ListedQuery)[] | undefined =
    workspace.boardRows ?? listedQueries(workspace);
  return listedRow(rows, id);
}

/** Whether `queryActions` will give this row's query a main button. */
export function leadsWithAction(row: ListedQuery, { access, has }: RecordWorkspace) {
  if (has(P.MANAGE_QUERIES)) {
    return !row.submittedToContractingAt || buildQueryStatusAction(row, has) !== null;
  }
  return (
    canShowAssignQueryTeamsButton(access, row) ||
    buildContractingSurfaceStatusAction(row, has) !== null
  );
}
