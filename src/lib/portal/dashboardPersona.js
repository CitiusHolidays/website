import { PORTAL_PERMISSIONS as P } from "./constants";

/** @typedef {'sales' | 'contracting' | 'operations' | 'ticketing' | 'finance' | 'director' | 'hr'} DashboardPersonaId */

/** @typedef {'attention' | 'away' | 'changes' | 'costing' | 'counts' | 'decisions' | 'departures' | 'leave' | 'needs' | 'overdue' | 'payments' | 'pipeline' | 'queues' | 'readiness' | 'split' | 'team' | 'tickets' | 'trend' | 'workflow' | 'workload'} HomeBlockId */

/**
 * What each home shows, most urgent first. A row of two sits side by side on a wide screen and
 * stacks on a narrow one; when one of the two has nothing to show, the other takes the full width.
 * @type {Record<DashboardPersonaId, HomeBlockId[][]>}
 */
const HOME_ROWS = {
  contracting: [["costing"], ["counts"], ["pipeline"], ["attention"], ["changes"]],
  director: [
    ["decisions"],
    ["counts"],
    ["trend", "split"],
    ["departures"],
    ["attention", "queues"],
    ["readiness", "tickets"],
    ["workflow", "team"],
    ["changes", "workload"],
  ],
  finance: [
    ["overdue"],
    ["payments"],
    ["decisions"],
    ["counts"],
    ["trend"],
    ["attention", "queues"],
    ["departures"],
  ],
  hr: [["leave"], ["decisions"], ["away"]],
  operations: [["departures"], ["queues", "attention"], ["counts"], ["changes"]],
  sales: [["needs"], ["counts"], ["pipeline"], ["trend", "split"], ["attention"], ["departures"]],
  ticketing: [["departures"], ["queues", "attention"], ["changes"]],
};

/** Every permission a block needs. A home leaves the block out when one is missing. */
const BLOCK_PERMISSIONS = {
  attention: [],
  away: [P.VIEW_LEAVE],
  changes: [P.VIEW_ACTIVITY],
  costing: [P.VIEW_CONTRACTING],
  counts: [],
  decisions: [P.VIEW_APPROVALS],
  departures: [P.VIEW_JOB_CARDS],
  leave: [P.VIEW_LEAVE],
  needs: [P.VIEW_QUERIES],
  overdue: [P.VIEW_FINANCE],
  payments: [P.MANAGE_FINANCE],
  pipeline: [P.VIEW_QUERIES],
  queues: [],
  readiness: [P.VIEW_TRAVELLERS],
  split: [P.VIEW_QUERIES],
  team: [P.VIEW_TEAM],
  tickets: [P.VIEW_TICKETING],
  trend: [],
  workflow: [],
  workload: [P.VIEW_TEAM],
};

/** Finance follows the money; every other home with a trend follows confirmed orders. */
export function homeTrendMeasure(personaId) {
  return personaId === "finance" ? "invoices" : "confirmed";
}

function canShowBlock(id, personaId, has) {
  if (id === "trend") {
    return has(homeTrendMeasure(personaId) === "invoices" ? P.VIEW_FINANCE : P.VIEW_QUERIES);
  }
  return BLOCK_PERMISSIONS[id].every(has);
}

/**
 * The rows of one person's home, without the blocks they may not read and without empty rows.
 * @param {DashboardPersonaId} personaId
 * @param {(permission: string) => boolean} has
 */
export function resolveHomeRows(personaId, has) {
  return HOME_ROWS[personaId]
    .map((row) => row.filter((id) => canShowBlock(id, personaId, has)))
    .filter((row) => row.length > 0);
}

/**
 * @param {(permission: string) => boolean} has
 * @returns {DashboardPersonaId}
 */
export function resolveDashboardPersona(has) {
  const deptViews = [
    has(P.VIEW_QUERIES),
    has(P.VIEW_CONTRACTING),
    has(P.VIEW_JOB_CARDS),
    has(P.VIEW_TICKETING),
    has(P.VIEW_FINANCE),
  ].filter(Boolean).length;
  const hasDirectorScope = has(P.VIEW_REPORTS) && deptViews >= 3;

  if (hasDirectorScope) {
    return "director";
  }

  if (
    has(P.MANAGE_LEAVE) &&
    has(P.VIEW_APPROVALS) &&
    !has(P.VIEW_QUERIES) &&
    !has(P.VIEW_JOB_CARDS)
  ) {
    return "hr";
  }

  if (has(P.MANAGE_CONTRACTING) && has(P.VIEW_CONTRACTING)) {
    return "contracting";
  }

  if (has(P.MANAGE_TICKETING) && has(P.VIEW_TICKETING)) {
    return "ticketing";
  }

  if (has(P.MANAGE_FINANCE) && has(P.VIEW_FINANCE)) {
    return "finance";
  }

  if (has(P.MANAGE_OPERATIONS) || has(P.MANAGE_TRAVELLERS)) {
    return "operations";
  }

  if (has(P.VIEW_CONTRACTING) && !has(P.VIEW_QUERIES)) {
    return "contracting";
  }

  return "sales";
}
