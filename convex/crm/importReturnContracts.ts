import { paginationResultValidator } from "convex/server";
import { v } from "convex/values";

/** Minors linked to a sheet-named guardian, and the references left unresolved (ADR 0018). */
export const guardianImportLinkResultValidator = v.object({
  linked: v.number(),
  warnings: v.array(
    v.object({
      fullName: v.string(),
      message: v.string(),
      sourceRowNumber: v.optional(v.number()),
      sourceSheet: v.optional(v.string()),
      travellerId: v.optional(v.id("travellers")),
    })
  ),
});

const valueDifferenceValidator = v.object({
  field: v.string(),
  label: v.string(),
  saved: v.string(),
  seen: v.string(),
  sheet: v.string(),
});
/** The Job Card's own groups, to choose from when the sheet calls them something else. */
const groupsOnJobCardValidator = v.array(v.object({ code: v.string(), label: v.string() }));
const groupsNotFoundValidator = v.array(v.object({ guests: v.number(), name: v.string() }));

const importPreviewRowFields = {
  /** `refuse`: the import will not save the row, for the reason in `message`. */
  action: v.union(v.literal("create"), v.literal("refuse"), v.literal("update")),
  /** Values of the last upload that nobody touched since: the row brings new ones. */
  changes: v.optional(v.array(valueDifferenceValidator)),
  /** A fingerprint of each saved value the row can write; the upload brings them back. */
  check: v.optional(v.record(v.string(), v.string())),
  /** Saved values the sheet has others for: they stay unless the sheet's are chosen. */
  differences: v.optional(v.array(valueDifferenceValidator)),
  id: v.string(),
  /** The guest this row once added was deleted by staff. */
  isRemoved: v.optional(v.boolean()),
  /** The guest has all of the row already. */
  isUnchanged: v.optional(v.boolean()),
  /** Why the row is refused, or what it does to the guest's saved passport details. */
  message: v.optional(v.string()),
  /** Room, group and hub as they are saved after the upload, while the saved values stay. */
  saved: v.optional(
    v.object({ roomType: v.string(), travelBatchCode: v.string(), travelHub: v.string() })
  ),
  travellerId: v.union(v.id("travellers"), v.null()),
  travellerName: v.string(),
};
export const passengerImportPreviewResultValidator = v.object({
  /** Groups of a traveller master that are not Travel Batches of the Job Card. */
  groupsNotFound: groupsNotFoundValidator,
  groupsOnJobCard: groupsOnJobCardValidator,
  roomSummary: v.record(v.string(), v.number()),
  rows: v.array(v.object(importPreviewRowFields)),
});
/** The preview as the import itself reads it, with how each row found its guest. */
export const passengerImportMatchesValidator = v.object({
  groupsNotFound: v.optional(groupsNotFoundValidator),
  groupsOnJobCard: v.optional(groupsOnJobCardValidator),
  guestsWithNumberOnSheet: v.array(v.id("travellers")),
  roomSummary: v.record(v.string(), v.number()),
  rows: v.array(
    v.object({
      ...importPreviewRowFields,
      basis: v.union(v.literal("importKey"), v.literal("name"), v.literal("passport")),
      sameNameTravellerIds: v.array(v.id("travellers")),
    })
  ),
  /** When set there are no rows yet: open these guests' details first, and ask again. */
  unopenedGuests: v.optional(v.array(v.id("travellers"))),
});

const importErrorValidator = v.object({
  id: v.string(),
  kind: v.union(v.literal("retryable"), v.literal("terminal")),
  message: v.string(),
});
const importRowResultValidator = v.object({
  disposition: v.union(
    v.literal("created"),
    v.literal("updated"),
    v.literal("failed"),
    v.literal("leftOut")
  ),
  fullName: v.string(),
  id: v.string(),
  message: v.optional(v.string()),
  sourceRowNumber: v.optional(v.number()),
  sourceSheet: v.optional(v.string()),
});

export const passengerImportCommitResultValidator = v.object({
  accepted: v.number(),
  batches: v.array(
    v.object({
      batchId: v.string(),
      errors: v.array(importErrorValidator),
      status: v.string(),
    })
  ),
  completed: v.boolean(),
  created: v.number(),
  failed: v.number(),
  guardianLinks: guardianImportLinkResultValidator,
  /** Rows whose guest staff deleted; no failure. */
  leftOut: v.number(),
  operationId: v.id("passengerImportOperations"),
  processed: v.number(),
  remaining: v.number(),
  roomSummary: v.record(v.string(), v.number()),
  rowResults: v.array(importRowResultValidator),
  total: v.number(),
  updated: v.number(),
});

export const passengerImportOperationValidator = v.object({
  batchTotal: v.number(),
  completedAt: v.optional(v.number()),
  completedBatches: v.number(),
  created: v.number(),
  errorSummary: v.object({ retryable: v.number(), terminal: v.number() }),
  failed: v.number(),
  id: v.id("passengerImportOperations"),
  importKinds: v.array(v.string()),
  jobCardId: v.id("jobCards"),
  processed: v.number(),
  remaining: v.number(),
  roomSummary: v.record(v.string(), v.number()),
  stalled: v.boolean(),
  startedAt: v.number(),
  status: v.union(v.literal("running"), v.literal("completed"), v.literal("partial")),
  total: v.number(),
  updated: v.number(),
  updatedAt: v.number(),
});

export const passengerImportOperationListValidator = v.array(passengerImportOperationValidator);

export const passengerExportOperationResultValidator = v.object({
  operationId: v.id("passengerExportOperations"),
});

export const passengerExportOperationValidator = v.object({
  commandId: v.string(),
  completedAt: v.optional(v.number()),
  errorCode: v.optional(v.string()),
  exportKind: v.string(),
  fileName: v.optional(v.string()),
  id: v.id("passengerExportOperations"),
  jobCardId: v.id("jobCards"),
  rowsProcessed: v.number(),
  stalled: v.boolean(),
  startedAt: v.number(),
  status: v.union(
    v.literal("running"),
    v.literal("completed"),
    v.literal("failed"),
    v.literal("expired")
  ),
  updatedAt: v.number(),
  verifiedPassportsOnly: v.boolean(),
});

export const passengerExportOperationListValidator = v.array(passengerExportOperationValidator);

export const passengerExportPassportCountsValidator = v.object({
  complete: v.boolean(),
  correctionRequired: v.number(),
  expiredOrTooClose: v.number(),
  noPassport: v.number(),
  notChecked: v.number(),
  notTravelling: v.number(),
  total: v.number(),
  verified: v.number(),
});

export const passengerExportDownloadValidator = v.object({
  fileName: v.string(),
  url: v.string(),
});

export const flightImportResultValidator = v.object({
  createdGroups: v.number(),
  createdSegments: v.number(),
  totalGroups: v.number(),
  totalSegments: v.number(),
  updatedGroups: v.number(),
  updatedSegments: v.number(),
});

const flightSegmentOutputValidator = v.object({
  airline: v.string(),
  arriveTime: v.string(),
  dateLabel: v.string(),
  departTime: v.string(),
  destination: v.string(),
  duration: v.string(),
  flightNumber: v.string(),
  id: v.id("flightSegments"),
  importKey: v.string(),
  origin: v.string(),
  transit: v.string(),
});
const flightItineraryOutputValidator = v.object({
  airline: v.string(),
  arrivalDate: v.string(),
  clientName: v.string(),
  departureDate: v.string(),
  id: v.id("flightGroups"),
  importKey: v.string(),
  jobCardId: v.id("jobCards"),
  jobCode: v.string(),
  name: v.string(),
  route: v.string(),
  segments: v.array(flightSegmentOutputValidator),
  sourceGroupIndex: v.number(),
  sourceSheet: v.string(),
  travelBatchCode: v.string(),
  travelBatchId: v.string(),
  travelBatchReference: v.string(),
  updatedAt: v.string(),
});
export const flightItineraryListResultValidator = v.array(flightItineraryOutputValidator);
export const flightItineraryListPageResultValidator = paginationResultValidator(
  flightItineraryOutputValidator
);
