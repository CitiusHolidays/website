/**
 * The way back. When the release before this one is put back, pages of this one stay open for a while,
 * and a Convex function refuses a whole call for one argument that it does not know. So what was added
 * since that release is named here, and
 * `olderServer.ts` sends the call again without it to a server that has no `comparesSaves`.
 *
 * `convex/everyFunction/released.convex.integration.ts` fails when an added argument is missing here,
 * and says how to renew this list at the next release.
 */
const SEEN = ["answersClash", "seen"];
const VERSION = ["seenVersion"];
export const ADDED_ARGUMENTS = new Map<string, readonly string[]>([
  ["crm/jobCards:assignContractingOwner", SEEN],
  ["crm/jobCards:assignOperationsOwner", SEEN],
  ["crm/officeCheckInAdmin:assignStaffOffice", SEEN],
  ["crm/officeCheckIns:correctTimes", SEEN],
  ["crm/officeCheckIns:deleteCheckIn", VERSION],
  ["crm/officeCheckIns:review", SEEN],
  ["crm/ops:createHotel", ["earlyCheckIn", "lateCheckout"]],
  ["crm/ops:removeHotel", VERSION],
  ["crm/ops:removeTourManager", VERSION],
  ["crm/passportActions:removePassport", VERSION],
  ["crm/queries:assignContracting", SEEN],
  ["crm/queries:assignQueryTicketing", SEEN],
  ["crm/ticketing:assignTicketingOwner", SEEN],
  ["crm/travellers:remove", VERSION],
  ["crm/travellers:removeMany", ["seenVersions"]],
  ["crm/travellers:updateCallingStatus", SEEN],
  ["crm/travellers:updateMany", ["seenValues"]],
  ["crm/visa:setMany", ["seenStatuses"]],
]);

/** A command that compared before, and now compares one field more: an older server refuses its name. */
export const ADDED_SEEN = new Map<string, readonly string[]>([
  ["crm/ops:updateTourManager", ["externalProfileId"]],
]);
