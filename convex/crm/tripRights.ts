import type { Doc } from "../_generated/dataModel";
import {
  canEditContractingRecord,
  canEditOperationsRecord,
  PERMISSIONS,
  type PortalAccess,
} from "./lib";
import { type TravellerGroupScope, travellerInGroupScope } from "./tourManagerGroupScope";

/**
 * Who changes the groups and the hotels of a trip. The commands refuse by these rules and the pages
 * offer their buttons by them (`tripSteps`), so no button ends in a refusal. Nobody gets a right here.
 */

/** One of these is needed for the groups of any trip. */
export const GROUP_PERMISSIONS = [PERMISSIONS.MANAGE_JOB_CARDS, PERMISSIONS.MANAGE_OPERATIONS];

/** Heads, and whom the Job Card names for Operations or Contracting, or as a helper. */
export const holdsGroupsOf = (access: PortalAccess, job: Doc<"jobCards">) =>
  canEditOperationsRecord(access, job) || canEditContractingRecord(access, job);

/** Groups belong to the whole trip, so who leads one group of it changes none. */
export const mayChangeGroups = (
  access: PortalAccess,
  job: Doc<"jobCards">,
  scope: TravellerGroupScope
) =>
  scope.kind === "jobCard" &&
  GROUP_PERMISSIONS.some((permission) => access.permissions.includes(permission)) &&
  holdsGroupsOf(access, job);

export const HOTEL_PERMISSION = PERMISSIONS.MANAGE_OPERATIONS;

/** A hotel for one group is that group's. One that names none is everybody's (`assertInGroup`). */
export const mayChangeHotelOf = (
  access: PortalAccess,
  scope: TravellerGroupScope,
  hotel: Pick<Doc<"hotels">, "travelBatchId">
) => access.permissions.includes(HOTEL_PERMISSION) && travellerInGroupScope(scope, hotel);
