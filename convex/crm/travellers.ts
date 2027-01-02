import { type PaginationOptions, paginationOptsValidator } from "convex/server";
import { ConvexError, type Infer, type ObjectType, v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internalMutation, mutation, query } from "../_generated/server";
import {
  endInviteOnEmailChange,
  endInviteOnPhoneChange,
  endTravellerAppAccess,
} from "../customerTripInvites";
import { forgetConsentTurns } from "../lib/customerAppConsent";
import { forgetTravellerPhones } from "../lib/customerPhoneConsent";
import { forgetHeldTraveller } from "../lib/customerTripAccessHolds";
import { guestContactArgs, guestContactPatch } from "../lib/guestContacts";
import { resolveRoomCategory } from "../lib/roomTypes";
import { roomTypeValidator } from "../lib/roomTypeValidators";
import type { RuntimeObject } from "../lib/runtimeValues";
import { isRuntimeString, propertiesWhen } from "../lib/runtimeValues";
import { appSurfaceValidator, requireConnectTrip } from "./appPilot";
import { listSet, PENDING_VISA_STATUSES } from "./figureLists";
import { scheduleCrmMetricSync } from "./financeMetricSync";
import { roomsOfPeople } from "./hotelTexts";
import { completeJobCardDeletionWorker, failJobCardDeletionOperation } from "./jobCardDeletion";
import {
  assertBulkDeleteMutationBatch,
  assertDateExists,
  canSeeAllCementRecords,
  canSeeJobCardRecord,
  createActivity,
  deleteEntityNotifications,
  deleteStorageFile,
  flushDeferredNotificationCleanup,
  hasRole,
  isDefined,
  isDirectorOrAdmin,
  type JobCardRecordGrant,
  PERMISSIONS,
  type PortalAccess,
  portalDateRangeValidator,
  requireAnyPermission,
  requireStaff,
  shouldApplyCementScope,
} from "./lib";
import { choose, type MarkedField, pressesOf, startPress } from "./lib/changeMarks";
import { insertWithE2eOwnership, patchWithE2eOwnership } from "./lib/e2eOwnership";
import { deleteFeedbackResponse } from "./lib/feedbackResponseDeletion";
import { stillNotRecorded } from "./lib/notRecordedFields";
import {
  passportCheckStatusValidator,
  type TravellerPassportCheck,
  travellerPassportCheck,
} from "./lib/passportCheckRules";
import { checkPassportName } from "./lib/passportNameExtraction";
import {
  assertListSearchReady,
  buildTravellerListSearchText,
  markListSearchDirty,
} from "./listSearch";
import { loadMetricTotals } from "./metricAggregates";
import type { MetricValues } from "./metricTypes";
import {
  deletedCountResultValidator,
  roomCountSummaryResultValidator,
  travellerIdResultValidator,
  travellerLinkValidator,
  travellerListPageResultValidator,
  travellerListRowResultValidator,
} from "./operationsReturnContracts";
import {
  applyCrmCreatedAtIndexRange,
  applyCrmCursorFilters,
  compactPageItems,
  loadRowsByIdInBatches,
  mapInBoundedBatches,
  paginateRanges,
} from "./paginationPolicy";
import {
  endPassportCheckOnRename,
  forgetVisaDeskNote,
  passportDetailsOf,
} from "./passportDetailsWrite";
import { classifyPassportExpiryUrgency, normalizePassportExpiryDate } from "./passportExpiry";
import {
  canReadPassportExpiryInStaffWorkspace,
  canReadPassportInStaffWorkspace,
  holdsPassportExpiryAuthority,
  holdsPassportReadAuthority,
} from "./passportPolicy";
import { forgetScannedDetails } from "./passportScanRowDetails";
import { forgetKeptOf } from "./personalHashKept";
import { leaveRoomOfGroup } from "./roomPlaces";
import {
  assertNotChangedSince,
  assertStillAsSeen,
  type SeenValues,
  seenDate,
  seenFlag,
  seenLink,
  seenMutation,
  seenText,
  seenVersionArgs,
  versionOf,
} from "./seenValues";
import { staffValuesAfter, typedValues } from "./staffValues";
import { releaseIssuedSeats } from "./ticketStatusPolicy";
import {
  assertInGroup,
  assertTravellersInGroup,
  requireWritableJob,
  resolveTravellerAccess,
  resolveTravellerGroupScope,
  type TravellerGroupScope,
  travellerInGroupScope,
} from "./tourManagerGroupScope";
import {
  logParentalConsentChange,
  parentalConsentDecisionFor,
  publicParentalConsent,
} from "./travellerGuardianConsent";
import { MAX_GUARDIANS, parentalConsentNoteProblem } from "./travellerGuardianPolicy";
import {
  assertGuardianSet,
  clearGuardianLinksTo,
  guardianIdsOf,
  guardianOptionsFor,
  guardianSlotsPatch,
  guardiansInScope,
  minorsCoveredBy,
  travellerGuardianFacts,
} from "./travellerGuardians";
import { loadDepartureCounts, syncTravellerCounts } from "./tripCounts";
import { forgetTripPassports } from "./tripPassportErase";
import {
  TRAVELLER_FIELDS_NOT_ON_PASSPORT,
  travellerNotRecordedFieldValidator,
} from "./tripPassportTables";

export const foodPreferenceValidator = v.union(
  v.literal("Veg"),
  v.literal("Non-Veg"),
  v.literal("Jain"),
  v.literal("Vegan")
);

export const paymentTypeValidator = v.union(
  v.literal("Company Paid"),
  v.literal("Self Paid"),
  v.literal("Upgraded Self Paid")
);

export const guestTypeValidator = v.union(
  v.literal("Employee"),
  v.literal("Client"),
  v.literal("VIP")
);

export function buildTravellerListSource(
  ctx: QueryCtx,
  args: { createdAtFrom?: number; createdAtTo?: number },
  search: string | undefined,
  normalizedJobCardId: Id<"jobCards"> | null
) {
  if (search) {
    return ctx.db
      .query("travellers")
      .withSearchIndex("search_list", (q) => q.search("listSearchText", search));
  }
  if (normalizedJobCardId) {
    return ctx.db
      .query("travellers")
      .withIndex("by_jobCardId_createdAt", (q) =>
        applyCrmCreatedAtIndexRange(q.eq("jobCardId", normalizedJobCardId), args)
      )
      .order("desc");
  }
  return ctx.db
    .query("travellers")
    .withIndex("by_createdAt", (q) => applyCrmCreatedAtIndexRange(q, args))
    .order("desc");
}

async function normalizeTravelBatchForJob(
  ctx: QueryCtx | MutationCtx,
  jobCardId: Id<"jobCards">,
  rawId?: string
) {
  const value = String(rawId ?? "").trim();
  if (!value) {
    return { travelBatch: null, travelBatchId: undefined };
  }
  const travelBatchId = ctx.db.normalizeId("travelBatches", value);
  if (!travelBatchId) {
    throw new ConvexError("Invalid Travel Batch id");
  }
  const batch = await ctx.db.get("travelBatches", travelBatchId);
  if (!batch || String(batch.jobCardId) !== String(jobCardId)) {
    throw new ConvexError("Travel Batch must belong to the selected Job Card");
  }
  return { travelBatch: batch, travelBatchId };
}

function travellerText<Value extends string>(value: Value | null | undefined): Value | "" {
  return value ?? "";
}

function travellerFlag(value: boolean | undefined) {
  return value ?? false;
}

interface TravelBatchLabel {
  batchCode?: string;
  batchReference?: string;
}

interface PublicPassportState {
  hasPassportScan: boolean;
  /** Blank for a caller who may not open this traveller's passport. */
  passportCheckStatus: TravellerPassportCheck | "";
  passportExpiryDate: string;
  passportPictureMissing: boolean;
}

const publicTraveller = (
  traveller: Doc<"travellers">,
  job: Doc<"jobCards">,
  travelBatch: TravelBatchLabel | null,
  passport: PublicPassportState
) => ({
  arrivingEarly: travellerFlag(traveller.arrivingEarly),
  biometricAppointmentDate: travellerText(traveller.biometricAppointmentDate),
  callingStatus: traveller.callingStatus,
  cancellation: travellerFlag(traveller.cancellation),
  changedBy: pressesOf(traveller),
  clientName: travellerText(job?.clientName),
  contactNo: traveller.contactNo ?? "",
  createdAt: new Date(traveller.createdAt).toISOString(),
  domesticTravelRequired: travellerFlag(traveller.domesticTravelRequired),
  email: traveller.email ?? "",
  extensionOfTour: travellerFlag(traveller.extensionOfTour),
  foodPreference: traveller.foodPreference,
  fullName: traveller.fullName,
  gender: travellerText(traveller.gender),
  givenName: travellerText(traveller.givenName),
  guestCompanions: travellerText(traveller.guestCompanions),
  guestType: traveller.guestType,
  hasPassportScan: passport.hasPassportScan,
  hotelAllocation: travellerText(traveller.hotelAllocation),
  id: traveller._id,
  jobCardId: traveller.jobCardId,
  jobCode: travellerText(job?.jobCode),
  lastMinuteDrop: travellerFlag(traveller.lastMinuteDrop),
  marketingConsent: traveller.marketingConsent ?? "not_recorded",
  marketingConsentNote: traveller.marketingConsentNote ?? "",
  marketingConsentRecordedAt: traveller.marketingConsentRecordedAt ?? null,
  marketingConsentRecordedBy: traveller.marketingConsentRecordedBy ?? "",
  notRecordedFields: traveller.notRecordedFields ?? [],
  parentalConsent: publicParentalConsent(traveller),
  passportCheckStatus: passport.passportCheckStatus,
  passportExpiryDate: passport.passportExpiryDate,
  /** Its number is typed and there is no picture of it. */
  passportPictureMissing: passport.passportPictureMissing,
  passportStatus: travellerText(traveller.passportStatus),
  paymentType: traveller.paymentType,
  // Storage is widened during the room-type migration. Keep the public
  // contract canonical even if a legacy row is read before its page runs.
  roomType: resolveRoomCategory(traveller.roomType) ?? "Twin",
  specialRequests: travellerText(traveller.specialRequests),
  surname: travellerText(traveller.surname),
  ticketStatus: traveller.ticketStatus,
  travelBatchCode: travellerText(travelBatch?.batchCode),
  travelBatchId: travellerText(traveller.travelBatchId),
  travelBatchReference: travellerText(travelBatch?.batchReference),
  travelDate: travellerText(traveller.travelDate),
  travelHub: travellerText(traveller.travelHub),
  travelStartDate: travellerText(job?.travelStartDate),
  updatedAt: new Date(traveller.updatedAt).toISOString(),
  version: versionOf(traveller),
  visaRequired: traveller.visaRequired,
  visaStatus: traveller.visaStatus,
});

/**
 * The passport scan flag and the staff check follow Staff Workspace passport access; the expiry
 * date also reaches Ticketing (see `passportPolicy`). A Tour Manager-only grant gets all three
 * blank; `passportStatus`
 * stays, because it is a status word the tour manager app already shows.
 */
function scopedPublicTraveller(
  access: PortalAccess,
  grant: JobCardRecordGrant,
  traveller: Doc<"travellers">,
  job: Doc<"jobCards">,
  travelBatch: TravelBatchLabel | null
) {
  const canReadPassport = canReadPassportInStaffWorkspace(access, grant);
  return publicTraveller(traveller, job, travelBatch, {
    hasPassportScan: canReadPassport && (traveller.hasPassportScan ?? false),
    passportCheckStatus: canReadPassport ? travellerPassportCheck(traveller) : "",
    passportExpiryDate: canReadPassportExpiryInStaffWorkspace(access, grant)
      ? (traveller.passportExpiryDate ?? "")
      : "",
    passportPictureMissing: canReadPassport && traveller.passportPictureMissing === true,
  });
}

interface TravellerCreateArgs {
  arrivingEarly?: boolean;
  biometricAppointmentDate?: string;
  contactNo?: string;
  domesticTravelRequired?: boolean;
  email?: string;
  extensionOfTour?: boolean;
  foodPreference: Doc<"travellers">["foodPreference"];
  fullName: string;
  gender?: string;
  givenName?: string;
  guestCompanions?: string;
  guestType: Doc<"travellers">["guestType"];
  hotelAllocation?: string;
  jobCardId: string;
  marketingConsent?: "not_recorded" | "granted" | "withdrawn";
  marketingConsentNote?: string;
  passportStatus?: string;
  paymentType: Doc<"travellers">["paymentType"];
  roomType: Doc<"travellers">["roomType"];
  specialRequests?: string;
  surname?: string;
  travelBatchId?: string;
  travelDate?: string;
  travelHub?: string;
  visaRequired: boolean;
}

type TravellerUpdateArgs = Partial<Omit<TravellerCreateArgs, "jobCardId">> & {
  travellerId: string;
};

const CONSENT_WORDS = {
  granted: "Granted",
  not_recorded: "Not recorded",
  withdrawn: "Withdrawn",
} as const;

function ageGroupWords(isMinor: boolean | undefined) {
  if (isMinor === undefined) {
    return "";
  }
  return isMinor ? "Minor" : "Adult";
}

/**
 * The guardians this person's form shows, and the ids to save: a guardian in a group they may not
 * see is neither named to them nor dropped by their change, and cannot be chosen.
 */
async function guardianChangeInScope(
  ctx: MutationCtx,
  traveller: Doc<"travellers">,
  args: { guardianTravellerIds?: string[]; seen?: SeenValues },
  scope: TravellerGroupScope
) {
  const compares = args.seen && "guardianTravellerIds" in args.seen;
  if (args.guardianTravellerIds) {
    await assertTravellersInGroup(ctx, scope, ...args.guardianTravellerIds);
  }
  if (!compares && (scope.kind === "jobCard" || !args.guardianTravellerIds)) {
    return { save: args.guardianTravellerIds, shown: guardianIdsOf(traveller) };
  }
  const { hidden, shown } = await guardiansInScope(ctx, traveller, scope);
  const chosen = new Set(args.guardianTravellerIds);
  const clashes =
    chosen.size + hidden.length > MAX_GUARDIANS || hidden.some(({ isMinor }) => isMinor === true);
  if (scope.kind === "batches" && chosen.size > 0 && chosen.size <= MAX_GUARDIANS && clashes) {
    // The usual reasons would be about a guardian this person does not see.
    throw new ConvexError(
      "This traveller's guardians cannot be changed here. Ask Operations of this trip."
    );
  }
  return {
    save: args.guardianTravellerIds && [
      ...new Set([...chosen, ...hidden.map(({ _id }) => String(_id))]),
    ],
    shown: shown.map(({ _id }) => _id),
  };
}

/** What the traveller's form shows, with the same stand-ins `publicTraveller` gives it. */
function seenTravellerFields(
  traveller: Doc<"travellers">,
  shownGuardianIds: readonly Id<"travellers">[]
) {
  const consent = publicParentalConsent(traveller);
  const marketingConsent = traveller.marketingConsent ?? "not_recorded";
  const isGuess = (field: NonNullable<typeof traveller.notRecordedFields>[number]) =>
    traveller.notRecordedFields?.includes(field) ?? false;
  return {
    arrivingEarly: seenFlag("Arriving Early", traveller.arrivingEarly),
    biometricAppointmentDate: seenDate("Biometric Date", traveller.biometricAppointmentDate),
    contactNo: seenText("Guest cell number", traveller.contactNo),
    domesticTravelRequired: seenFlag("Domestic Travel Required", traveller.domesticTravelRequired),
    email: seenText("Guest email", traveller.email),
    extensionOfTour: seenFlag("Extension of Tour", traveller.extensionOfTour),
    foodPreference: {
      ...seenText("Food Preference", traveller.foodPreference),
      isGuess: isGuess("foodPreference"),
    },
    fullName: seenText("Full Name", traveller.fullName),
    gender: seenText("Gender", traveller.gender),
    givenName: seenText("Given Name", traveller.givenName),
    guardianTravellerIds: {
      label: "Parent / guardian",
      value: shownGuardianIds.map(String),
    },
    guestCompanions: seenText("Guests travelling with", traveller.guestCompanions),
    guestType: {
      ...seenText("Guest Type", traveller.guestType),
      isGuess: isGuess("guestType"),
    },
    hotelAllocation: seenText("Hotel Allocation", traveller.hotelAllocation),
    isMinor: {
      label: "Age group",
      value: traveller.isMinor ?? null,
      words: ageGroupWords(traveller.isMinor),
    },
    marketingConsent: {
      label: "Promotional email permission",
      value: marketingConsent,
      words: CONSENT_WORDS[marketingConsent],
    },
    marketingConsentNote: seenText(
      "Consent evidence or withdrawal note",
      traveller.marketingConsentNote
    ),
    parentalConsentNote: seenText("Consent note", consent?.note),
    parentalConsentReceived: seenFlag("Parental consent", consent !== null),
    passportStatus: seenText("Passport Status", traveller.passportStatus),
    paymentType: {
      ...seenText("Payment Type", traveller.paymentType),
      isGuess: isGuess("paymentType"),
    },
    roomType: seenText("Room Type", resolveRoomCategory(traveller.roomType) ?? "Twin"),
    specialRequests: seenText("Special Requests", traveller.specialRequests),
    surname: seenText("Surname", traveller.surname),
    travelBatchId: seenLink(
      "Travel in Series",
      traveller.travelBatchId,
      traveller.travelBatchReference
    ),
    travelDate: seenDate("Travel Date", traveller.travelDate),
    travelHub: seenText("Travel Hub", traveller.travelHub),
    visaRequired: seenFlag("Visa Required", traveller.visaRequired),
  };
}

function buildTravellerCreateRow(
  args: TravellerCreateArgs,
  access: PortalAccess,
  job: Doc<"jobCards">,
  jobCardId: Id<"jobCards">,
  travelBatch: Doc<"travelBatches"> | null,
  travelBatchId: Id<"travelBatches"> | undefined,
  now: number
) {
  const visaStatus: "Not Required" | "Not Started" = args.visaRequired
    ? "Not Started"
    : "Not Required";
  return {
    jobCardId,
    ...guestContactPatch(args, access.authUserId ?? "unknown", now),
    ...propertiesWhen(travelBatchId, () => ({ travelBatchId })),
    arrivingEarly: travellerFlag(args.arrivingEarly),
    biometricAppointmentDate: travellerText(args.biometricAppointmentDate),
    callingStatus: "Pending" as const,
    cancellation: false,
    createdAt: now,
    createdBy: access.authUserId ?? "unknown",
    domesticTravelRequired: travellerFlag(args.domesticTravelRequired),
    extensionOfTour: travellerFlag(args.extensionOfTour),
    foodPreference: args.foodPreference,
    fullName: args.fullName.trim(),
    gender: travellerText(args.gender).trim(),
    givenName: travellerText(args.givenName).trim(),
    guestCompanions: travellerText(args.guestCompanions).trim(),
    guestType: args.guestType,
    hasPassportScan: false,
    hotelAllocation: travellerText(args.hotelAllocation).trim(),
    lastMinuteDrop: false,
    listSearchText: buildTravellerListSearchText(args, {
      jobCode: job.jobCode,
      travelBatchReference: travelBatch?.batchReference,
    }),
    passportStatus: travellerText(args.passportStatus) || "Pending",
    paymentType: args.paymentType,
    roomType: args.roomType,
    specialRequests: travellerText(args.specialRequests).trim(),
    surname: travellerText(args.surname).trim(),
    ticketStatus: "Pending Issue" as const,
    travelBatchCode: travellerText(travelBatch?.batchCode),
    travelBatchReference: travellerText(travelBatch?.batchReference),
    travelDate: travellerText(args.travelDate),
    travelHub: travellerText(args.travelHub).trim(),
    updatedAt: now,
    visaRequired: args.visaRequired,
    visaStatus,
  };
}

function addOptionalTravellerFields(patch: RuntimeObject, args: TravellerUpdateArgs) {
  const trimmedFields = [
    "fullName",
    "surname",
    "givenName",
    "travelHub",
    "guestCompanions",
    "specialRequests",
    "passportStatus",
    "hotelAllocation",
    "gender",
  ] as const;
  for (const field of trimmedFields) {
    const value = args[field];
    if (isRuntimeString(value)) {
      patch[field] = value.trim();
    }
  }
  const directFields = [
    "foodPreference",
    "guestType",
    "paymentType",
    "roomType",
    "domesticTravelRequired",
    "biometricAppointmentDate",
    "travelDate",
    "extensionOfTour",
    "arrivingEarly",
  ] as const;
  for (const field of directFields) {
    const value = args[field];
    if (value !== undefined) {
      patch[field] = value;
    }
  }
}

function addVisaRequirementPatch(
  patch: RuntimeObject,
  args: TravellerUpdateArgs,
  traveller: Doc<"travellers">
) {
  if (args.visaRequired === undefined) {
    return;
  }
  patch.visaRequired = args.visaRequired;
  if (!args.visaRequired) {
    patch.visaStatus = "Not Required";
    return;
  }
  patch.visaStatus = traveller.visaStatus === "Not Required" ? "Not Started" : traveller.visaStatus;
}

interface GuardianChangeArgs {
  guardianTravellerIds?: string[];
  isMinor?: boolean | null;
}

async function loadRequestedGuardians(ctx: MutationCtx, rawIds: readonly string[]) {
  const ids = rawIds.map((rawId) => {
    const id = ctx.db.normalizeId("travellers", rawId.trim());
    if (!id) {
      throw new ConvexError("Invalid guardian id");
    }
    return id;
  });
  return { docs: await Promise.all(ids.map((id) => ctx.db.get("travellers", id))), ids };
}

/**
 * Applies a manual minor/guardian edit (ADR 0018). A minor has up to two guardians, each an
 * adult Traveller on the same Job Card and never the minor themself; a minor cannot become
 * someone's guardian, and a traveller who is no longer a minor keeps no guardian links. Setting
 * the guardians (an empty list clears them) retires any pending spreadsheet references.
 */
async function addGuardianPatch(
  ctx: MutationCtx,
  traveller: Doc<"travellers">,
  args: GuardianChangeArgs,
  patch: RuntimeObject,
  scope: TravellerGroupScope
) {
  const touchesAge = args.isMinor !== undefined;
  const touchesGuardians = args.guardianTravellerIds !== undefined;
  if (!(touchesAge || touchesGuardians)) {
    return;
  }
  const nextIsMinor = touchesAge ? (args.isMinor ?? undefined) : traveller.isMinor;
  if (touchesAge) {
    patch.isMinor = nextIsMinor;
  }
  if (nextIsMinor === true && traveller.isMinor !== true) {
    const covered = await minorsCoveredBy(ctx, traveller._id);
    if (!covered.every((minor) => travellerInGroupScope(scope, minor))) {
      throw new ConvexError(
        "This traveller's age group cannot be changed here. Ask Operations of this trip."
      );
    }
    if (covered.length > 0) {
      throw new ConvexError(
        `This traveller is the guardian of ${covered.length === 1 ? "a minor" : `${covered.length} minors`}; unlink them before marking this traveller as a minor`
      );
    }
  }
  let nextGuardianIds = guardianIdsOf(traveller);
  if (args.guardianTravellerIds !== undefined) {
    const requested = await loadRequestedGuardians(ctx, args.guardianTravellerIds);
    assertGuardianSet(traveller, nextIsMinor, requested.docs);
    nextGuardianIds = requested.ids;
    patch.guardianImportReferences = undefined;
  }
  Object.assign(patch, guardianSlotsPatch(nextIsMinor === true ? nextGuardianIds : []));
}

/** The "Parental consent received" mark (ADR 0018): set or clear it; a note is optional. */
const parentalConsentArgs = {
  parentalConsentNote: v.optional(v.string()),
  parentalConsentReceived: v.optional(v.boolean()),
};

interface ParentalConsentArgs {
  parentalConsentNote?: string;
  parentalConsentReceived?: boolean;
}

/**
 * Decides the consent mark for a manual edit against the traveller's next minor status. A
 * minor's mark is cleared when they stop being a minor; recording it for anyone else is refused.
 */
function parentalConsentForEdit(
  access: PortalAccess,
  current: Doc<"travellers">["parentalConsent"],
  nextIsMinor: boolean | undefined,
  args: ParentalConsentArgs,
  now: number
) {
  const noteProblem = parentalConsentNoteProblem(args.parentalConsentNote);
  if (noteProblem) {
    throw new ConvexError(noteProblem);
  }
  const decision = parentalConsentDecisionFor(
    access,
    current,
    nextIsMinor,
    args.parentalConsentReceived === undefined
      ? undefined
      : { note: args.parentalConsentNote, received: args.parentalConsentReceived },
    now
  );
  if (decision.refused) {
    throw new ConvexError(
      "Parental consent can be recorded only for a minor. Set the age group to Minor first."
    );
  }
  return decision;
}

async function syncTravellerVisaRecord(
  ctx: MutationCtx,
  args: TravellerUpdateArgs,
  access: PortalAccess,
  travellerId: Id<"travellers">,
  patch: RuntimeObject,
  now: number
) {
  if (args.visaRequired === undefined && args.biometricAppointmentDate === undefined) {
    return;
  }
  const visaRecord = await ctx.db
    .query("visaRecords")
    .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
    .unique();
  if (!visaRecord) {
    return;
  }
  const visaPatch: RuntimeObject = {
    updatedAt: now,
    updatedBy: access.authUserId ?? "unknown",
  };
  if (args.visaRequired !== undefined) {
    visaPatch.status = patch.visaStatus;
  }
  if (args.biometricAppointmentDate !== undefined) {
    visaPatch.appointmentDate = args.biometricAppointmentDate;
  }
  await patchWithE2eOwnership(ctx, "visaRecords", visaRecord._id, visaPatch);
  await scheduleCrmMetricSync(ctx, "visaRecords", String(visaRecord._id));
}

/** As many trips as the Operations lists read at once. */
const TRIPS_PER_LIST = 1000;

/** The trips a list goes through one after the other, or one null for a list that names none. */
function tripsOfList(
  ctx: QueryCtx,
  args: { jobCardId?: string; jobCardIds?: string[]; show?: string },
  search: string | undefined
) {
  if (args.jobCardIds === undefined) {
    return [null];
  }
  const { length } = args.jobCardIds;
  if (search || args.jobCardId || args.show || length === 0 || length > TRIPS_PER_LIST) {
    throw new ConvexError(`Choose 1 to ${TRIPS_PER_LIST} trips, without a search`);
  }
  return args.jobCardIds.map((rawId) => {
    const id = ctx.db.normalizeId("jobCards", rawId);
    if (!id) {
      throw new ConvexError("Invalid Job Card id");
    }
    return id;
  });
}

/** The travellers of the visa records that wait for the office, as `visa.list` with `show: "pending"`. */
async function pageOfPendingVisas(
  ctx: QueryCtx,
  access: PortalAccess,
  args: { createdAtFrom?: number; createdAtTo?: number; paginationOpts: PaginationOptions }
) {
  if (!access.permissions.includes(PERMISSIONS.VIEW_VISA)) {
    throw new ConvexError("FORBIDDEN");
  }
  const records = await paginateRanges(
    PENDING_VISA_STATUSES.map((status) =>
      ctx.db
        .query("visaRecords")
        .withIndex("by_status_and_createdAt", (q) =>
          applyCrmCreatedAtIndexRange(q.eq("status", status), args)
        )
        .order("desc")
    ),
    args.paginationOpts
  );
  const travellers = await mapInBoundedBatches(records.page, ({ travellerId }) =>
    ctx.db.get("travellers", travellerId)
  );
  return { ...records, page: compactPageItems(travellers) };
}

export const listPage = query({
  args: {
    callingStatus: v.optional(v.string()),
    createdAtFrom: v.optional(v.number()),
    createdAtTo: v.optional(v.number()),
    jobCardId: v.optional(v.string()),
    /** The people of these trips only, one trip after the other in this order. */
    jobCardIds: v.optional(v.array(v.string())),
    paginationOpts: paginationOptsValidator,
    passportCheckStatus: v.optional(passportCheckStatusValidator),
    passportExpiryUrgency: v.optional(
      v.union(
        v.literal("critical"),
        v.literal("expired"),
        v.literal("ok"),
        v.literal("unknown"),
        v.literal("warning")
      )
    ),
    /** `missing`: a number typed or imported, and no picture of the passport. `there`: all others. */
    passportPicture: v.optional(v.union(v.literal("missing"), v.literal("there"))),
    passportReferenceDate: v.optional(v.string()),
    passportStatus: v.optional(v.string()),
    roomType: v.optional(roomTypeValidator),
    search: v.optional(v.string()),
    /** The people behind a figure of the home page. `visaPending` goes by the visa records, as it does. */
    show: v.optional(
      v.union(
        v.literal("detailsMissing"),
        v.literal("visaPending"),
        v.literal("visaNotReady"),
        v.literal("withoutHotel"),
        v.literal("withoutPassport"),
        v.literal("withoutTourManager")
      )
    ),
    surface: appSurfaceValidator,
    ticketStatus: v.optional(v.string()),
    visaStatus: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.VIEW_TRAVELLERS);
    if (args.passportExpiryUrgency && !holdsPassportExpiryAuthority(access.roles)) {
      throw new ConvexError("FORBIDDEN");
    }
    if ((args.passportCheckStatus || args.passportPicture) && !holdsPassportReadAuthority(access)) {
      throw new ConvexError("FORBIDDEN");
    }
    if (args.surface) {
      await requireConnectTrip(ctx, access, args.jobCardId);
    }
    const normalizedJobCardId = args.jobCardId
      ? ctx.db.normalizeId("jobCards", args.jobCardId)
      : null;
    if (args.jobCardId && !normalizedJobCardId) {
      throw new ConvexError("Invalid Job Card id");
    }
    const search = args.search?.trim();
    const tripIds = tripsOfList(ctx, args, search);
    await assertListSearchReady(ctx, "travellers", search);
    const { passportCheckStatus, passportPicture } = args;
    const withPicture = (source: ReturnType<typeof buildTravellerListSource>) =>
      passportPicture
        ? source.filter((q) =>
            passportPicture === "missing"
              ? q.eq(q.field("passportPictureMissing"), true)
              : q.neq(q.field("passportPictureMissing"), true)
          )
        : source;
    const withCheckStatus = (source: ReturnType<typeof buildTravellerListSource>) =>
      passportCheckStatus
        ? source.filter((q) => {
            const stored = q.eq(q.field("passportCheckStatus"), passportCheckStatus);
            // A row from before the copy said "pending": the rule of `travellerPassportCheck`.
            return passportCheckStatus === "pending"
              ? q.or(
                  q.and(stored, q.neq(q.field("passportDetailsOnly"), true)),
                  q.and(
                    q.eq(q.field("passportCheckStatus"), undefined),
                    q.neq(q.field("passportDetailsOnly"), true),
                    q.or(
                      q.eq(q.field("hasPassportScan"), true),
                      q.gt(q.field("passportExpiryDate"), "")
                    )
                  )
                )
              : stored;
          })
        : source;
    const narrow = (source: ReturnType<typeof buildTravellerListSource>) =>
      applyCrmCursorFilters(withPicture(withCheckStatus(source)), {
        createdAtFrom: search ? args.createdAtFrom : undefined,
        createdAtTo: search ? args.createdAtTo : undefined,
        equals: {
          callingStatus: args.callingStatus,
          ...propertiesWhen(search && normalizedJobCardId, () => ({
            jobCardId: String(normalizedJobCardId),
          })),
          passportStatus: args.passportStatus,
          roomType: args.roomType,
          ticketStatus: args.ticketStatus,
          visaStatus: args.visaStatus,
        },
      });
    const loadPage = () =>
      paginateRanges(
        args.show === "withoutHotel" && !(search || normalizedJobCardId)
          ? // No hotel is stored as an empty one, or not at all.
            [undefined, ""].map((hotelAllocation) =>
              narrow(
                ctx.db
                  .query("travellers")
                  .withIndex("by_hotelAllocation_and_createdAt", (q) =>
                    applyCrmCreatedAtIndexRange(q.eq("hotelAllocation", hotelAllocation), args)
                  )
                  .order("desc")
              )
            )
          : tripIds.map((tripId) =>
              narrow(buildTravellerListSource(ctx, args, search, normalizedJobCardId ?? tripId))
            ),
        args.paginationOpts
      );
    const sourcePage =
      args.show === "visaPending" ? await pageOfPendingVisas(ctx, access, args) : await loadPage();
    const set = listSet("travellers", args.show);
    const jobs = await loadRowsByIdInBatches(
      ctx,
      "jobCards",
      sourcePage.page.map((traveller) => traveller.jobCardId),
      sourcePage.page.length
    );
    const jobById = new Map(jobs.map((job) => [String(job._id), job]));
    const linkedQueries = await loadRowsByIdInBatches(
      ctx,
      "queries",
      jobs.flatMap((job) => (job.queryId ? [job.queryId] : [])),
      jobs.length
    );
    const queryById = new Map(linkedQueries.map((row) => [String(row._id), row]));
    const accessByJobId = new Map(
      await Promise.all(
        jobs.map(
          async (job) =>
            [
              String(job._id),
              await resolveTravellerAccess(
                ctx,
                access,
                job,
                job.queryId ? queryById.get(String(job.queryId)) : null
              ),
            ] as const
        )
      )
    );
    const withVisaRecord = new Set(
      args.show === "visaNotReady"
        ? await mapInBoundedBatches(sourcePage.page, async ({ _id }) => {
            const record = await ctx.db
              .query("visaRecords")
              .withIndex("by_travellerId", (q) => q.eq("travellerId", _id))
              .first();
            return record?.travellerId;
          })
        : []
    );
    const visibleRows = sourcePage.page.flatMap((traveller) => {
      const job = jobById.get(String(traveller.jobCardId));
      const jobAccess = accessByJobId.get(String(traveller.jobCardId));
      const tourManagerAssigned = Boolean(job?.tourManagerName || job?.tourManagerId);
      const hasVisaRecord = withVisaRecord.has(traveller._id);
      if (set && !set.holds({ ...traveller, hasVisaRecord, tourManagerAssigned }, "")) {
        return [];
      }
      if (!(job && jobAccess && travellerInGroupScope(jobAccess.scope, traveller))) {
        return [];
      }
      return [{ job, jobAccess, traveller }];
    });
    const rooms = await roomsOfPeople(
      ctx,
      visibleRows.map(({ traveller }) => traveller)
    );
    const readable = await mapInBoundedBatches(
      visibleRows,
      async ({ job, jobAccess, traveller }) => ({
        ...scopedPublicTraveller(
          access,
          jobAccess.grant,
          traveller,
          job,
          traveller.travelBatchId
            ? {
                batchCode: traveller.travelBatchCode,
                batchReference: traveller.travelBatchReference,
              }
            : null
        ),
        ...(await travellerGuardianFacts(ctx, traveller, jobAccess.scope)),
        room: rooms.get(traveller._id) ?? "",
      })
    );
    // A row whose check the caller may not see must not answer the filter either.
    const page = readable.filter(
      (traveller) =>
        (!passportCheckStatus || traveller.passportCheckStatus === passportCheckStatus) &&
        (!passportPicture || traveller.passportCheckStatus !== "")
    );
    if (args.passportExpiryUrgency) {
      const referenceDate = normalizePassportExpiryDate(args.passportReferenceDate);
      if (!referenceDate) {
        throw new ConvexError("A valid passport reference date is required");
      }
      const urgency = args.passportExpiryUrgency;
      return {
        ...sourcePage,
        page: page.filter(
          (traveller) =>
            classifyPassportExpiryUrgency({
              expiryDate: traveller.passportExpiryDate,
              referenceDate,
              travelDate: traveller.travelStartDate || traveller.travelDate,
            }) === urgency
        ),
      };
    }
    return { ...sourcePage, page };
  },
  returns: travellerListPageResultValidator,
});

function canUseGlobalRoomingAggregate(access: PortalAccess) {
  if (shouldApplyCementScope(access)) {
    return canSeeAllCementRecords(access);
  }
  return (
    isDirectorOrAdmin(access) ||
    [
      "Accounts",
      "Accounts Head",
      "Contracting Head",
      "Finance",
      "Head of Ticketing",
      "Operations Head",
    ].some((role) => hasRole(access, role))
  );
}

function mergeRoomMetricValues(target: MetricValues, source: MetricValues) {
  for (const [key, value] of Object.entries(source)) {
    target[key] = (target[key] ?? 0) + value;
  }
  return target;
}

function roomTypeCounts(values: MetricValues) {
  const prefix = "travellers.roomType.";
  const suffix = ".assignments";
  return Object.entries(values)
    .flatMap(([key, assignments]) =>
      key.startsWith(prefix) && key.endsWith(suffix) && assignments > 0
        ? [{ assignments, roomType: key.slice(prefix.length, -suffix.length) }]
        : []
    )
    .sort((left, right) => left.roomType.localeCompare(right.roomType));
}

export const getRoomCountSummary = query({
  args: {
    dateRange: portalDateRangeValidator,
    jobCardId: v.optional(v.string()),
    jobCardPageComplete: v.boolean(),
    visibleJobCardIds: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    if (args.visibleJobCardIds.length > 100) {
      throw new ConvexError("Room Count can summarize at most 100 visible Job Cards per page");
    }
    const access = await requireStaff(ctx, PERMISSIONS.VIEW_TRAVELLERS);
    // One Job Card picked: its own totals only, whatever else the page has loaded.
    const requestedIds = args.jobCardId
      ? [args.jobCardId]
      : Array.from(new Set(args.visibleJobCardIds));
    const normalizedIds = requestedIds.map((rawId) => {
      const id = ctx.db.normalizeId("jobCards", rawId);
      if (!id) {
        throw new ConvexError("Invalid Job Card id");
      }
      return id;
    });
    const jobs = await loadRowsByIdInBatches(
      ctx,
      "jobCards",
      normalizedIds,
      Math.max(1, normalizedIds.length)
    );
    const linkedQueries = await loadRowsByIdInBatches(
      ctx,
      "queries",
      jobs.flatMap((job) => (job.queryId ? [job.queryId] : [])),
      Math.max(1, jobs.length)
    );
    const queryById = new Map(linkedQueries.map((row) => [String(row._id), row]));
    const visibleJobs = jobs.filter((job) =>
      canSeeJobCardRecord(access, job, job.queryId ? queryById.get(String(job.queryId)) : null)
    );
    if (args.jobCardId && !visibleJobs.some((job) => String(job._id) === args.jobCardId)) {
      throw new ConvexError("FORBIDDEN");
    }
    const dateRange = args.dateRange ?? undefined;
    const jobAggregates = await mapInBoundedBatches(
      visibleJobs,
      async (job) => ({
        aggregate: await loadMetricTotals(ctx, `job:${String(job._id)}`, dateRange),
        extraBeds: (await loadDepartureCounts(ctx, job._id)).reduce(
          (sum, group) => sum + group.extraBeds,
          0
        ),
        job,
      }),
      8
    );
    const selectedJob = args.jobCardId
      ? visibleJobs.find((job) => String(job._id) === args.jobCardId)
      : null;
    const useGlobal = !selectedJob && canUseGlobalRoomingAggregate(access);
    const globalAggregate = useGlobal
      ? await loadMetricTotals(ctx, shouldApplyCementScope(access) ? "cement" : "all", dateRange)
      : null;
    const totals = globalAggregate
      ? globalAggregate.values
      : jobAggregates.reduce<MetricValues>(
          (values, entry) => mergeRoomMetricValues(values, entry.aggregate.values),
          {}
        );
    let scope: "all-visible" | "selected-job" | "visible-job-page" = "visible-job-page";
    if (selectedJob) {
      scope = "selected-job";
    } else if (useGlobal) {
      scope = "all-visible";
    }
    return {
      breakdownComplete: Boolean(selectedJob || args.jobCardPageComplete),
      complete:
        (globalAggregate?.complete ?? true) &&
        jobAggregates.every((entry) => entry.aggregate.complete),
      jobBreakdown: jobAggregates.map(({ aggregate, extraBeds, job }) => ({
        assignments: aggregate.values["travellers.roomingAssignments"] ?? 0,
        clientName: job.clientName,
        extraBeds,
        id: job._id,
        jobCode: job.jobCode,
        roomTypes: roomTypeCounts(aggregate.values),
      })),
      roomTypes: roomTypeCounts(totals),
      scope,
      totalAssignments: totals["travellers.roomingAssignments"] ?? 0,
      updatedAt: Math.max(
        globalAggregate?.updatedAt ?? 0,
        ...jobAggregates.map((entry) => entry.aggregate.updatedAt)
      ),
    };
  },
  returns: roomCountSummaryResultValidator,
});

async function passportVersionOf(ctx: QueryCtx, travellerId: Id<"travellers">) {
  const passport = await passportDetailsOf(ctx, travellerId);
  return passport ? versionOf(passport) : "";
}

export const getListRow = query({
  args: {
    travellerId: v.string(),
  },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.VIEW_TRAVELLERS);
    const travellerId = ctx.db.normalizeId("travellers", args.travellerId);
    if (!travellerId) {
      return null;
    }
    const traveller = await ctx.db.get("travellers", travellerId);
    if (!traveller) {
      return null;
    }
    const job = await ctx.db.get("jobCards", traveller.jobCardId);
    if (!job) {
      return null;
    }
    const linkedQuery = job.queryId ? await ctx.db.get("queries", job.queryId) : null;
    const jobAccess = await resolveTravellerAccess(ctx, access, job, linkedQuery);
    if (!(jobAccess && travellerInGroupScope(jobAccess.scope, traveller))) {
      return null;
    }
    const travelBatch = traveller.travelBatchId
      ? {
          batchCode: traveller.travelBatchCode,
          batchReference: traveller.travelBatchReference,
        }
      : null;
    return {
      ...scopedPublicTraveller(access, jobAccess.grant, traveller, job, travelBatch),
      ...(await travellerGuardianFacts(ctx, traveller, jobAccess.scope)),
      passportVersion: canReadPassportInStaffWorkspace(access, jobAccess.grant)
        ? await passportVersionOf(ctx, traveller._id)
        : "",
      room: (await roomsOfPeople(ctx, [traveller])).get(traveller._id) ?? "",
    };
  },
  returns: travellerListRowResultValidator,
});

/** Adults on the traveller's Job Card that Operations may pick as the minor's guardian. */
export const listGuardianOptions = query({
  args: { travellerId: v.string() },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TRAVELLERS);
    const travellerId = ctx.db.normalizeId("travellers", args.travellerId);
    const traveller = travellerId ? await ctx.db.get("travellers", travellerId) : null;
    const job = traveller ? await ctx.db.get("jobCards", traveller.jobCardId) : null;
    if (!(traveller && job)) {
      return [];
    }
    const linkedQuery = job.queryId ? await ctx.db.get("queries", job.queryId) : null;
    const jobAccess = await resolveTravellerAccess(ctx, access, job, linkedQuery);
    if (!(jobAccess && travellerInGroupScope(jobAccess.scope, traveller))) {
      return [];
    }
    return await guardianOptionsFor(ctx, traveller, jobAccess.scope);
  },
  returns: v.array(travellerLinkValidator),
});

export const create = mutation({
  args: {
    ...guestContactArgs,
    arrivingEarly: v.optional(v.boolean()),
    biometricAppointmentDate: v.optional(v.string()),
    domesticTravelRequired: v.optional(v.boolean()),
    extensionOfTour: v.optional(v.boolean()),
    foodPreference: foodPreferenceValidator,
    fullName: v.string(),
    gender: v.optional(v.string()),
    givenName: v.optional(v.string()),
    guardianTravellerIds: v.optional(v.array(v.string())),
    guestCompanions: v.optional(v.string()),
    guestType: guestTypeValidator,
    hotelAllocation: v.optional(v.string()),
    isMinor: v.optional(v.union(v.boolean(), v.null())),
    jobCardId: v.string(),
    /** Fields the form does not ask for and only fills in: nobody typed them, so they are not staff's. */
    notAsked: v.optional(v.array(travellerNotRecordedFieldValidator)),
    ...parentalConsentArgs,
    passportStatus: v.optional(v.string()),
    paymentType: paymentTypeValidator,
    roomType: roomTypeValidator,
    specialRequests: v.optional(v.string()),
    surname: v.optional(v.string()),
    travelBatchId: v.optional(v.string()),
    travelDate: v.optional(v.string()),
    travelHub: v.optional(v.string()),
    visaRequired: v.boolean(),
  },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TRAVELLERS);
    const jobCardId = ctx.db.normalizeId("jobCards", args.jobCardId);
    if (!jobCardId) {
      throw new ConvexError("Invalid Job Card id");
    }
    const job = await ctx.db.get("jobCards", jobCardId);
    if (!job) {
      throw new ConvexError("Job Card not found");
    }
    const linkedQuery = job.queryId ? await ctx.db.get("queries", job.queryId) : null;
    const scope = await resolveTravellerGroupScope(ctx, access, job, linkedQuery);
    if (!scope) {
      throw new ConvexError("FORBIDDEN");
    }
    assertInGroup(scope, { travelBatchId: args.travelBatchId?.trim() });
    await assertTravellersInGroup(ctx, scope, ...(args.guardianTravellerIds ?? []));
    if (!args.fullName.trim()) {
      throw new ConvexError("Traveller name is required");
    }
    assertDateExists("Travel Date", args.travelDate);
    assertDateExists("Biometric Date", args.biometricAppointmentDate);
    const { travelBatch, travelBatchId } = await normalizeTravelBatchForJob(
      ctx,
      jobCardId,
      args.travelBatchId
    );

    const now = Date.now();
    const travellerRow = buildTravellerCreateRow(
      args,
      access,
      job,
      jobCardId,
      travelBatch,
      travelBatchId,
      now
    );
    const isMinor = args.isMinor === true || args.isMinor === false ? args.isMinor : undefined;
    const consent = parentalConsentForEdit(access, undefined, isMinor, args, now);
    const typedRow = {
      ...travellerRow,
      ...propertiesWhen(isMinor !== undefined, () => ({ isMinor })),
    };
    const notAsked = args.notAsked ?? [];
    const id = await insertWithE2eOwnership(ctx, "travellers", {
      ...typedRow,
      // SAFETY: only the fields a sheet has too are read, and the row holds them as they are saved.
      importedValues: typedValues(typedRow as Doc<"travellers">, [
        ...notAsked,
        // The status follows from "visa needed", and an unticked box is no answer.
        ...(notAsked.includes("visaRequired") ? ["visaStatus"] : []),
        ...(args.domesticTravelRequired ? [] : ["domesticTravelRequired"]),
      ]),
      ...propertiesWhen(consent.next, () => ({ parentalConsent: consent.next })),
    });
    if (args.guardianTravellerIds?.length) {
      const inserted = await ctx.db.get("travellers", id);
      if (inserted) {
        const guardianPatch: RuntimeObject = {};
        await addGuardianPatch(
          ctx,
          inserted,
          { guardianTravellerIds: args.guardianTravellerIds },
          guardianPatch,
          scope
        );
        await patchWithE2eOwnership(ctx, "travellers", id, guardianPatch);
      }
    }
    await markListSearchDirty(ctx, "travellers", String(id));
    await scheduleCrmMetricSync(ctx, "travellers", String(id));

    const [visaRecordId] = await Promise.all([
      insertWithE2eOwnership(ctx, "visaRecords", {
        createdAt: now,
        jobCardId,
        status: travellerRow.visaStatus,
        travellerId: id,
        updatedAt: now,
        updatedBy: access.authUserId ?? "unknown",
      }),
      createActivity(ctx, access, {
        action: "created",
        entityId: id,
        entityType: "traveller",
        message: `${args.fullName.trim()} added to ${job.jobCode}`,
      }),
    ]);
    await logParentalConsentChange(ctx, access, { fullName: args.fullName, id }, consent.change);
    await scheduleCrmMetricSync(ctx, "visaRecords", String(visaRecordId));
    return { id };
  },
  returns: travellerIdResultValidator,
});

/**
 * The write every traveller edit shares: rebuild the list search text from the edited row, patch
 * it, end the passport check if the name changed, and queue the search and metric refreshes.
 * Callers check authority first.
 */
async function writeTravellerEdit(
  ctx: MutationCtx,
  traveller: Doc<"travellers">,
  patch: RuntimeObject,
  searchContext: { jobCode: string | undefined; travelBatchReference: string | undefined }
) {
  patch.listSearchText = buildTravellerListSearchText({ ...traveller, ...patch }, searchContext);
  await patchWithE2eOwnership(ctx, "travellers", traveller._id, {
    ...patch,
    ...(await endPassportCheckOnRename(ctx, traveller._id, patch)),
  });
  await markListSearchDirty(ctx, "travellers", String(traveller._id));
  await scheduleCrmMetricSync(ctx, "travellers", String(traveller._id));
}

/** Fills in what a passport tells about a traveller who is on the list; the caller checked access. */
export async function fillTravellerFromPassport(
  ctx: MutationCtx,
  traveller: Doc<"travellers">,
  job: Doc<"jobCards">,
  patch: Partial<Doc<"travellers">>
) {
  await writeTravellerEdit(
    ctx,
    traveller,
    { ...patch, updatedAt: Date.now() },
    { jobCode: job.jobCode, travelBatchReference: traveller.travelBatchReference }
  );
}

/**
 * Adds a traveller a passport was read for (ADR 0023), through the same row as one staff add. What no
 * passport tells holds the stand-ins an import uses, named in `notRecordedFields`. The caller has
 * checked the authority on the Job Card, and `names` passed the passport name validator.
 */
export async function addTravellerFromPassport(
  ctx: MutationCtx,
  access: PortalAccess,
  job: Doc<"jobCards">,
  input: {
    gender: string;
    isMinor: boolean | undefined;
    names: { fullName: string; givenNames: string; surname: string };
    travelBatch: Doc<"travelBatches"> | null;
  }
) {
  const now = Date.now();
  const { gender, isMinor, names, travelBatch } = input;
  const row = buildTravellerCreateRow(
    {
      foodPreference: "Veg",
      fullName: names.fullName,
      gender,
      givenName: names.givenNames,
      guestType: "Client",
      jobCardId: job._id,
      paymentType: "Company Paid",
      roomType: "Twin",
      surname: names.surname,
      travelDate: job.travelStartDate,
      visaRequired: true,
    },
    access,
    job,
    job._id,
    travelBatch,
    travelBatch?._id,
    now
  );
  const actor = { authUserId: access.authUserId };
  const travellerId = await insertWithE2eOwnership(
    ctx,
    "travellers",
    {
      ...row,
      ...propertiesWhen(isMinor !== undefined, () => ({ isMinor })),
      notRecordedFields: [...TRAVELLER_FIELDS_NOT_ON_PASSPORT],
    },
    actor
  );
  const visaRecordId = await insertWithE2eOwnership(
    ctx,
    "visaRecords",
    {
      createdAt: now,
      jobCardId: job._id,
      status: row.visaStatus,
      travellerId,
      updatedAt: now,
      updatedBy: access.authUserId ?? "unknown",
    },
    actor
  );
  await markListSearchDirty(ctx, "travellers", String(travellerId));
  await scheduleCrmMetricSync(ctx, "travellers", String(travellerId));
  await scheduleCrmMetricSync(ctx, "visaRecords", String(visaRecordId));
  return { travellerId, visaRecordId };
}

/**
 * Sets a traveller's given name, surname and full name through the same write as a traveller
 * edit. Used by the Passport Name Scan after a staff member confirms a name; the caller has
 * already checked traveller and passport authority on this traveller's Job Card. The names pass
 * the passport name validator before the traveller or the activity message is written.
 */
export async function applyTravellerNames(
  ctx: MutationCtx,
  access: PortalAccess,
  traveller: Doc<"travellers">,
  job: Doc<"jobCards">,
  names: { givenNames: string; surname: string }
) {
  const checked = checkPassportName(names.givenNames, names.surname);
  if (!checked.ok) {
    throw new ConvexError("Traveller name is not a valid passport name");
  }
  const { fullName } = checked;
  await writeTravellerEdit(
    ctx,
    traveller,
    {
      fullName,
      givenName: checked.givenNames,
      surname: checked.surname,
      updatedAt: Date.now(),
    },
    { jobCode: job.jobCode, travelBatchReference: traveller.travelBatchReference }
  );
  await createActivity(ctx, access, {
    action: "updated",
    entityId: traveller._id,
    entityType: "traveller",
    message: `${fullName} name confirmed from passport scan`,
  });
}

export const callingStatusValidator = v.union(
  v.literal("Pending"),
  v.literal("Done"),
  v.literal("No response")
);

const travellerEditArgs = {
  ...guestContactArgs,
  arrivingEarly: v.optional(v.boolean()),
  biometricAppointmentDate: v.optional(v.string()),
  domesticTravelRequired: v.optional(v.boolean()),
  extensionOfTour: v.optional(v.boolean()),
  foodPreference: v.optional(foodPreferenceValidator),
  fullName: v.optional(v.string()),
  gender: v.optional(v.string()),
  givenName: v.optional(v.string()),
  guardianTravellerIds: v.optional(v.array(v.string())),
  guestCompanions: v.optional(v.string()),
  guestType: v.optional(guestTypeValidator),
  hotelAllocation: v.optional(v.string()),
  isMinor: v.optional(v.union(v.boolean(), v.null())),
  ...parentalConsentArgs,
  passportStatus: v.optional(v.string()),
  paymentType: v.optional(paymentTypeValidator),
  roomType: v.optional(roomTypeValidator),
  specialRequests: v.optional(v.string()),
  surname: v.optional(v.string()),
  travelBatchId: v.optional(v.string()),
  travelDate: v.optional(v.string()),
  travelHub: v.optional(v.string()),
  travellerId: v.string(),
  visaRequired: v.optional(v.boolean()),
};

/** The name a mark has for a field of `MANY_FIELDS`: a sheet names the group in another way. */
const markOfSheetField = (field: ManyFieldName): MarkedField =>
  field === "travelBatch" ? "travelBatchId" : field;

/** One edit of one traveller, as the person form saves it. */
export async function editTraveller(
  ctx: MutationCtx,
  access: PortalAccess,
  args: ObjectType<typeof travellerEditArgs> & { seen?: SeenValues },
  chose: readonly ManyFieldName[] = []
) {
  const travellerId = ctx.db.normalizeId("travellers", args.travellerId);
  if (!travellerId) {
    throw new ConvexError("Invalid traveller id");
  }
  const traveller = await ctx.db.get("travellers", travellerId);
  if (!traveller) {
    throw new ConvexError("Traveller not found");
  }
  const { job, scope } = await requireWritableJob(ctx, access, traveller.jobCardId);
  assertInGroup(scope, traveller, {
    travelBatchId: args.travelBatchId?.trim() ?? traveller.travelBatchId,
  });
  if (args.fullName !== undefined && !args.fullName.trim()) {
    throw new ConvexError("Traveller name is required");
  }
  const guardians = await guardianChangeInScope(ctx, traveller, args, scope);
  assertStillAsSeen(args, seenTravellerFields(traveller, guardians.shown));

  const now = Date.now();
  const patch: RuntimeObject = {
    ...guestContactPatch(args, access.authUserId ?? "unknown", now, traveller),
    updatedAt: now,
  };
  if (args.travelBatchId !== undefined) {
    const normalized = await normalizeTravelBatchForJob(
      ctx,
      traveller.jobCardId,
      args.travelBatchId
    );
    patch.travelBatchId = normalized.travelBatchId;
  }
  addOptionalTravellerFields(patch, args);
  addVisaRequirementPatch(patch, args, traveller);
  if (traveller.notRecordedFields) {
    patch.notRecordedFields = stillNotRecorded(traveller, args);
  }
  await addGuardianPatch(
    ctx,
    traveller,
    { guardianTravellerIds: guardians.save, isMinor: args.isMinor },
    patch,
    scope
  );
  const consent = parentalConsentForEdit(
    access,
    traveller.parentalConsent,
    // SAFETY: addGuardianPatch writes isMinor only as a boolean or undefined.
    "isMinor" in patch ? (patch.isMinor as boolean | undefined) : traveller.isMinor,
    args,
    now
  );
  if (consent.change) {
    patch.parentalConsent = consent.next;
  }
  // SAFETY: both operands are travelBatches IDs produced by Convex validators or the stored traveller row.
  // An empty group was given too: it clears the group, and its name with it.
  const nextTravelBatchId = (
    "travelBatchId" in patch ? patch.travelBatchId : traveller.travelBatchId
  ) as Id<"travelBatches"> | undefined;
  const nextTravelBatch = nextTravelBatchId
    ? await ctx.db.get("travelBatches", nextTravelBatchId)
    : null;
  patch.travelBatchCode = nextTravelBatch?.batchCode ?? "";
  patch.travelBatchReference = nextTravelBatch?.batchReference ?? "";
  patch.importedValues = staffValuesAfter(traveller, patch, chose);
  // SAFETY: the patch holds traveller fields under the names of the schema.
  Object.assign(patch, await leaveRoomOfGroup(ctx, traveller, patch as Partial<Doc<"travellers">>));
  for (const field of chose) {
    choose(ctx, travellerId, markOfSheetField(field));
  }
  await endInviteOnEmailChange(ctx, access, { job, nextEmail: args.email, traveller });
  await endInviteOnPhoneChange(ctx, access, { job, nextPhone: args.contactNo, traveller });
  await writeTravellerEdit(ctx, traveller, patch, {
    jobCode: job.jobCode,
    travelBatchReference: nextTravelBatch?.batchReference,
  });

  await syncTravellerVisaRecord(ctx, args, access, travellerId, patch, now);

  await createActivity(ctx, access, {
    action: "updated",
    entityId: travellerId,
    entityType: "traveller",
    message: `${(args.fullName ?? traveller.fullName).trim()} updated`,
  });
  await logParentalConsentChange(
    ctx,
    access,
    { fullName: args.fullName ?? traveller.fullName, id: travellerId },
    consent.change
  );
  return { id: travellerId };
}

export const update = seenMutation({
  args: travellerEditArgs,
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TRAVELLERS);
    return await editTraveller(ctx, access, args);
  },
  returns: travellerIdResultValidator,
});

/** Travellers one call changes together. */
export const TRAVELLERS_AT_ONCE = 25;

/** What `updateMany` changes of the values a sheet has too, by the name an import knows them by. */
const MANY_FIELDS = [
  { arg: "foodPreference", field: "foodPreference" },
  { arg: "guestType", field: "guestType" },
  { arg: "paymentType", field: "paymentType" },
  { arg: "roomType", field: "roomType" },
  { arg: "travelBatchId", field: "travelBatch" },
  { arg: "travelHub", field: "travelHub" },
] as const;

type ManyFieldName = (typeof MANY_FIELDS)[number]["field"];

/** Whether one of these values is new for the traveller, also one they had that nobody had recorded. */
function isNewFor(
  traveller: Doc<"travellers"> | null,
  values: Partial<Record<(typeof MANY_FIELDS)[number]["arg"] | "callingStatus", string>>
) {
  const before = new Map(Object.entries(traveller ?? {}));
  return Object.entries(values).some(
    ([field, value]) =>
      value !== undefined &&
      (value !== (before.get(field) ?? "") ||
        traveller?.notRecordedFields?.some((name) => name === field))
  );
}

/** What a traveller has of what is being changed. Empty for a value that nobody recorded. */
function recordedValue(
  traveller: Doc<"travellers">,
  values: Partial<Record<(typeof MANY_FIELDS)[number]["arg"] | "callingStatus", string>>
) {
  const stored = new Map(Object.entries(traveller));
  const field = Object.entries(values).find(([, value]) => value !== undefined)?.[0] ?? "";
  const isGuess = traveller.notRecordedFields?.some((name) => name === field);
  return isGuess ? "" : String(stored.get(field) ?? "");
}

/** The same value for several travellers, each checked and recorded like an edit of that one alone. */
export const updateMany = mutation({
  args: {
    callingStatus: v.optional(callingStatusValidator),
    foodPreference: v.optional(foodPreferenceValidator),
    guestType: v.optional(guestTypeValidator),
    paymentType: v.optional(paymentTypeValidator),
    /** The press this part belongs to, for its way back (`putBack`). */
    press: v.optional(v.string()),
    roomType: v.optional(roomTypeValidator),
    /**
     * What the screen showed of the field for each of them, empty for a value nobody had recorded. Who has
     * another one by now keeps it and is in `left`. A page that sends none writes over it, as before.
     */
    seenValues: v.optional(v.record(v.string(), v.string())),
    travelBatchId: v.optional(v.string()),
    travelHub: v.optional(v.string()),
    travellerIds: v.array(v.string()),
  },
  handler: async (ctx, { callingStatus, press, seenValues, travellerIds, ...typed }) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TRAVELLERS);
    const ids = [...new Set(travellerIds)];
    if (ids.length === 0 || ids.length > TRAVELLERS_AT_ONCE) {
      throw new ConvexError(`Choose 1 to ${TRAVELLERS_AT_ONCE} people at a time.`);
    }
    // As it is saved: "Delhi " is no other place than "Delhi".
    const fields = { ...typed, travelHub: typed.travelHub?.trim() };
    const hasFields = Object.values(fields).some(isDefined);
    // Who already has the value was chosen with the others, so it is staff's for them too.
    const chose = MANY_FIELDS.filter(({ arg }) => fields[arg] !== undefined).map(
      ({ field }) => field
    );
    const left: { travellerId: Id<"travellers">; value: string }[] = [];
    const wanted = Object.values({ ...fields, callingStatus }).find(isDefined);
    // In turn: the people of one trip share its rooms and its saved counts.
    const changed = await mapInBoundedBatches(
      ids,
      async (travellerId) => {
        const id = ctx.db.normalizeId("travellers", travellerId);
        const traveller = id && (await ctx.db.get("travellers", id));
        const seen = seenValues?.[travellerId];
        if (traveller && seen !== undefined) {
          const { scope } = await requireWritableJob(ctx, access, traveller.jobCardId);
          assertInGroup(scope, traveller);
          const now = recordedValue(traveller, { ...fields, callingStatus });
          if (now !== seen && now !== wanted) {
            left.push({ travellerId: traveller._id, value: now });
            return [];
          }
        }
        const isNew = isNewFor(traveller, { ...fields, callingStatus });
        // Who has it already got it from somebody else: it is chosen again, and no part of this press.
        startPress(ctx, isNew ? press : undefined);
        if (hasFields) {
          await editTraveller(ctx, access, { ...fields, travellerId }, chose);
        }
        if (callingStatus) {
          await setCallingStatus(ctx, access, { callingStatus, travellerId });
        }
        return isNew && id ? [id] : [];
      },
      1
    );
    return { changed: ids.length - left.length, changedIds: changed.flat(), left };
  },
  returns: v.object({
    changed: v.number(),
    /** Those who had something else, or a value nobody had recorded. The others got it from somebody else. */
    changedIds: v.array(v.id("travellers")),
    /** Whom somebody else gave another value since the screen showed them. Nothing changed for them. */
    left: v.array(v.object({ travellerId: v.id("travellers"), value: v.string() })),
  }),
});

export async function setCallingStatus(
  ctx: MutationCtx,
  access: PortalAccess,
  args: {
    callingStatus: Infer<typeof callingStatusValidator>;
    seen?: SeenValues;
    travellerId: string;
  }
) {
  const travellerId = ctx.db.normalizeId("travellers", args.travellerId);
  if (!travellerId) {
    throw new ConvexError("Invalid traveller id");
  }
  const traveller = await ctx.db.get("travellers", travellerId);
  if (!traveller) {
    throw new ConvexError("Traveller not found");
  }
  const { scope } = await requireWritableJob(ctx, access, traveller.jobCardId);
  assertInGroup(scope, traveller);
  assertStillAsSeen(args, { callingStatus: seenText("Welcome call", traveller.callingStatus) });
  choose(ctx, travellerId, "callingStatus");
  await patchWithE2eOwnership(ctx, "travellers", travellerId, {
    callingStatus: args.callingStatus,
    updatedAt: Date.now(),
  });
  await createActivity(ctx, access, {
    action: "calling_status_updated",
    entityId: travellerId,
    entityType: "traveller",
    message: `Traveller calling status set to ${args.callingStatus}`,
  });
  return { id: travellerId };
}

export const updateCallingStatus = seenMutation({
  args: { callingStatus: callingStatusValidator, travellerId: v.string() },
  handler: async (ctx, args) => {
    const access = await requireAnyPermission(ctx, [
      PERMISSIONS.MANAGE_TRAVELLERS,
      PERMISSIONS.MANAGE_TOUR_MANAGERS,
    ]);
    return await setCallingStatus(ctx, access, args);
  },
  returns: travellerIdResultValidator,
});

export async function deleteTravellerRecord(
  ctx: MutationCtx,
  access: PortalAccess,
  travellerId: Id<"travellers">,
  seenVersion?: string
) {
  const traveller = await ctx.db.get("travellers", travellerId);
  if (!traveller) {
    throw new ConvexError("Traveller not found");
  }
  const { scope } = await requireWritableJob(ctx, access, traveller.jobCardId);
  assertInGroup(scope, traveller);
  assertNotChangedSince(
    traveller,
    seenVersion,
    "This person was changed meanwhile, so they were not deleted. Look again, then delete them if they should still go."
  );
  if (scope.kind === "batches") {
    // Deleting a guardian also edits their minors, who can travel in another group.
    const minors = await minorsCoveredBy(ctx, travellerId);
    if (!minors.every((minor) => travellerInGroupScope(scope, minor))) {
      throw new ConvexError("You cannot delete this traveller. Ask Operations of this trip.");
    }
  }

  // Read before the cleanup below deletes them: their numbers find the scan rows they came from.
  const passports = await ctx.db
    .query("passportDetails")
    .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
    .take(CASCADE_DELETE_PAGE_SIZE);
  await Promise.all([
    clearGuardianLinksTo(ctx, travellerId, { authUserId: access.authUserId }),
    createActivity(ctx, access, {
      action: "deleted",
      entityId: travellerId,
      entityType: "traveller",
      message: `${traveller.fullName} deleted`,
    }),
    deleteEntityNotifications(ctx, "traveller", travellerId),
    endTravellerAppAccess(ctx, travellerId),
    forgetHeldTraveller(ctx, travellerId),
    ctx.db.delete("travellers", travellerId),
    forgetConsentTurns(ctx, traveller.jobCardId, [travellerId]),
    forgetKeptOf(ctx, [travellerId]),
    forgetScannedDetails(ctx, { guestLeaves: true, passports, traveller }),
    forgetTravellerPhones(ctx, traveller),
    forgetTripPassports(ctx, travellerId),
    forgetVisaDeskNote(ctx, travellerId),
    ctx.scheduler.runAfter(0, internal.crm.travellers.continueTravellerCleanup, {
      mode: "all",
      stage: "passportDetails",
      travellerId: String(travellerId),
    }),
  ]);
  await syncTravellerCounts(ctx, travellerId);
  await markListSearchDirty(ctx, "travellers", String(travellerId));
  await scheduleCrmMetricSync(ctx, "travellers", String(travellerId));
}

const travellerCleanupStageValidator = v.union(
  v.literal("customerParentalConsents"),
  v.literal("customerTripInvites"),
  v.literal("mealPreferences"),
  v.literal("passportDetails"),
  v.literal("roomingListEntries"),
  v.literal("seatAllocations"),
  v.literal("tickets"),
  v.literal("travelerFeedbackResponses"),
  v.literal("travellerChecklistStates"),
  v.literal("visaRecords")
);
type TravellerCleanupStage =
  | "customerParentalConsents"
  | "customerTripInvites"
  | "mealPreferences"
  | "passportDetails"
  | "roomingListEntries"
  | "seatAllocations"
  | "tickets"
  | "travelerFeedbackResponses"
  | "travellerChecklistStates"
  | "visaRecords";
const ALL_TRAVELLER_CLEANUP_STAGES: TravellerCleanupStage[] = [
  "passportDetails",
  "visaRecords",
  "tickets",
  "seatAllocations",
  "mealPreferences",
  "roomingListEntries",
  "travelerFeedbackResponses",
  "travellerChecklistStates",
  "customerTripInvites",
  "customerParentalConsents",
];
const PRIVATE_TRAVELLER_CLEANUP_STAGES: TravellerCleanupStage[] = [
  "passportDetails",
  "mealPreferences",
];
const CASCADE_DELETE_PAGE_SIZE = 32;
const travellerCleanupResultValidator = v.object({
  complete: v.boolean(),
  deleted: v.number(),
});

/** A minor's consents go with the minor: they cover the minor's trip, not the guardian's. */
async function nextCleanupRows(
  ctx: MutationCtx,
  stage: TravellerCleanupStage,
  travellerId: Id<"travellers">
) {
  if (stage === "customerParentalConsents") {
    return await ctx.db
      .query(stage)
      .withIndex("by_minorTravellerId_and_recordedAt", (q) => q.eq("minorTravellerId", travellerId))
      .take(CASCADE_DELETE_PAGE_SIZE);
  }
  if (stage === "customerTripInvites") {
    return await ctx.db
      .query(stage)
      .withIndex("by_travellerId_and_createdAt", (q) => q.eq("travellerId", travellerId))
      .take(CASCADE_DELETE_PAGE_SIZE);
  }
  return await ctx.db
    .query(stage)
    .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
    .take(CASCADE_DELETE_PAGE_SIZE);
}

export const continueTravellerCleanup = internalMutation({
  args: {
    mode: v.union(v.literal("all"), v.literal("private")),
    operationId: v.optional(v.id("jobCardDeletionOperations")),
    stage: travellerCleanupStageValidator,
    travellerId: v.string(),
    workerId: v.optional(v.id("jobCardDeletionWorkers")),
  },
  handler: async (ctx, args) => {
    try {
      const travellerId = ctx.db.normalizeId("travellers", args.travellerId);
      if (!travellerId) {
        throw new Error("Invalid traveller cleanup identity");
      }
      const rows = await nextCleanupRows(ctx, args.stage, travellerId);
      const notifications: Array<{ entityId: string; entityType: string }> = [];
      await Promise.all(
        rows.map(async (row) => {
          if (args.stage === "passportDetails" && "storageId" in row) {
            await deleteStorageFile(ctx, row.storageId, "passport scan");
          }
          if (args.stage === "tickets") {
            notifications.push({ entityId: String(row._id), entityType: "ticket" });
          }
          if ("photoCount" in row) {
            await deleteFeedbackResponse(ctx, row);
            return;
          }
          await ctx.db.delete(args.stage, row._id);
          if (args.stage === "passportDetails") {
            await forgetKeptOf(ctx, [row._id]);
          }
          if (args.stage === "tickets" || args.stage === "visaRecords") {
            await scheduleCrmMetricSync(ctx, args.stage, String(row._id));
          }
        })
      );
      if (args.stage === "tickets") {
        await releaseIssuedSeats(
          ctx,
          rows.flatMap((row) => ("ticketStatus" in row ? [row] : [])),
          Date.now()
        );
      }
      if (notifications.length > 0) {
        await flushDeferredNotificationCleanup(ctx, notifications);
      }
      const stages =
        args.mode === "private" ? PRIVATE_TRAVELLER_CLEANUP_STAGES : ALL_TRAVELLER_CLEANUP_STAGES;
      const stageIndex = stages.indexOf(args.stage);
      const nextStage =
        rows.length === CASCADE_DELETE_PAGE_SIZE ? args.stage : stages[stageIndex + 1];
      if (nextStage) {
        await ctx.scheduler.runAfter(0, internal.crm.travellers.continueTravellerCleanup, {
          ...args,
          stage: nextStage,
        });
      } else if (args.operationId && args.workerId) {
        await completeJobCardDeletionWorker(ctx, args.operationId, args.workerId);
      }
      return { complete: !nextStage, deleted: rows.length };
    } catch (error) {
      if (args.operationId) {
        await failJobCardDeletionOperation(ctx, args.operationId, error);
        return { complete: false, deleted: 0 };
      }
      throw error;
    }
  },
  returns: travellerCleanupResultValidator,
});

export const remove = mutation({
  args: {
    ...seenVersionArgs,
    travellerId: v.string(),
  },
  handler: async (ctx, args) => {
    const travellerId = ctx.db.normalizeId("travellers", args.travellerId);
    if (!travellerId) {
      throw new ConvexError("Invalid traveller id");
    }
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TRAVELLERS);
    await deleteTravellerRecord(ctx, access, travellerId, args.seenVersion);
    return { id: travellerId };
  },
  returns: travellerIdResultValidator,
});

/** Nobody of them goes when one was changed since the screen showed them, so this comes before the first. */
async function assertNobodyChangedSince(
  ctx: MutationCtx,
  access: PortalAccess,
  ids: readonly Id<"travellers">[],
  seenVersions: Readonly<Record<string, string>>
) {
  await mapInBoundedBatches(ids, async (id) => {
    const traveller = await ctx.db.get("travellers", id);
    if (!traveller) {
      return;
    }
    const { scope } = await requireWritableJob(ctx, access, traveller.jobCardId);
    assertInGroup(scope, traveller);
    assertNotChangedSince(
      traveller,
      seenVersions[id],
      "Some of these people were changed meanwhile, so they were not deleted. Look again, then delete them if they should still go."
    );
  });
}

export const removeMany = mutation({
  args: {
    /** As `seenVersion`, for each of them. */
    seenVersions: v.optional(v.record(v.string(), v.string())),
    travellerIds: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_TRAVELLERS);
    assertBulkDeleteMutationBatch(args.travellerIds.length);
    const ids: Id<"travellers">[] = [];
    for (const raw of args.travellerIds) {
      const travellerId = ctx.db.normalizeId("travellers", raw);
      if (!travellerId) {
        throw new ConvexError("Invalid traveller id");
      }
      ids.push(travellerId);
    }
    if (args.seenVersions) {
      await assertNobodyChangedSince(ctx, access, ids, args.seenVersions);
    }
    // One at a time: deleting a guardian also edits their minors, who can be in the same batch.
    await mapInBoundedBatches(
      ids,
      async (travellerId) => await deleteTravellerRecord(ctx, access, travellerId),
      1
    );
    return { deletedCount: ids.length };
  },
  returns: deletedCountResultValidator,
});
