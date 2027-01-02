import { CONTRACTING_TEAM_ROLES, TICKETING_TEAM_ROLES } from "./constants.js";

const TEAMS = {
  accounts: ["Accounts", "Accounts Head"],
  contracting: CONTRACTING_TEAM_ROLES,
  operations: ["Operations", "Operations Head", "Operations Cement"],
  ticketing: TICKETING_TEAM_ROLES,
};

/**
 * Whom the server takes when a Job Card is assigned directly: nobody whose only role in the team is a
 * Cement one. A Query, and a Travel in Series group, take those too.
 */
const DIRECT_ON_JOB_CARD = {
  assignContractingOwner: { contracting: ["Contracting", "Contracting Head"] },
  assignOperationsOwner: { operations: ["Operations", "Operations Head"] },
};

/** The roles of the people a form offers for each team, which are the ones its save accepts. */
export function assigneeRoles(modal) {
  return { ...TEAMS, ...DIRECT_ON_JOB_CARD[modal] };
}
