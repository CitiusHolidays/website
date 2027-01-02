import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { isPlainValue } from "../lib/keyedHashFormat";
import { propertiesWhen } from "../lib/runtimeValues";
import { invalidateDocumentPreviewSource } from "./documentPreviewLifecycle";
import { createActivity, type PortalAccess } from "./lib";
import { patchWithE2eOwnership } from "./lib/e2eOwnership";
import {
  nextPassportCheckRevision,
  passportFieldsProblem,
  passportVerificationProblem,
} from "./lib/passportCheckRules";
import {
  decidePassport,
  namesComeClose,
  type PassportReading,
  type TripTraveller,
} from "./lib/passportDecision";
import type { PassportFields } from "./lib/passportFields";
import { passportFileName } from "./lib/passportFileType";
import { nameTokens } from "./lib/passportNameMatching";
import { isAddedUntouched, isExpiryUntouched } from "./lib/untouchedByStaff";
import { jobCardRecordsWithNumber } from "./passportCheck";
import {
  passportDetailsOf,
  planPassportWrite,
  readPassportPayload,
  savePassportDetails,
  storedDetailsOf,
  travellerWithoutPassport,
} from "./passportDetailsWrite";
import { forgetKeptOf } from "./personalHashKept";
import { rebuiltNumber } from "./personalHashRebuild";
import { indiaCalendarDate } from "./referenceTimePolicy";
import { logParentalConsentChange, NO_MINOR_STATUS } from "./travellerGuardianConsent";
import { minorReferenceDate, resolveMinorStatus } from "./travellerGuardianPolicy";
import { guardianIdsOf, minorsCoveredBy } from "./travellerGuardians";
import {
  addTravellerFromPassport,
  deleteTravellerRecord,
  fillTravellerFromPassport,
} from "./travellers";
import { isCleared, moveFile, NO_READING } from "./tripPassportState";

/**
 * What a passport file does to a traveller, and how that is taken back (ADR 0023). Every write goes
 * through the same functions as a scan or an upload by staff, so details stay encrypted, start as
 * "Not checked", and a name or a value a person entered is never replaced without them.
 */
const GENDER = new Map([
  ["F", "Female"],
  ["M", "Male"],
]);

/** More travellers than this on one Job Card: a passport waits for a person. */
export const MATCH_LIMIT = 1500;

type File = Doc<"tripPassportFiles">;

/** Where a traveller's stored details come from, as `decidePassport` asks it. */
async function sourceOf(
  ctx: MutationCtx,
  details: Doc<"passportDetails"> | null,
  travellerId: Id<"travellers">
): Promise<TripTraveller<Id<"travellers">>["source"]> {
  const files = await ctx.db
    .query("tripPassportFiles")
    .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
    .take(20);
  // Details somebody changed since are theirs, not the passport's.
  const file = files.find((row) => row.undo && row.undo.revision === details?.checkRevision);
  if (!file) {
    return "other";
  }
  return file.outcome === "created" ? "made_from_passport" : "completed_from_passport";
}

/** Decides one reading against the trip as it stands in this very transaction. */
export async function decideForTrip(
  ctx: MutationCtx,
  jobCardId: Id<"jobCards">,
  reading: PassportReading
) {
  const travellers = await ctx.db
    .query("travellers")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .take(MATCH_LIMIT + 1);
  if (travellers.length > MATCH_LIMIT) {
    return { candidates: [], fields: [], kind: "wait" as const, reason: "trip_too_large" as const };
  }
  const job = await ctx.db.get("jobCards", jobCardId);
  const { dateOfBirth, number } = reading.details;
  const holders = new Set(
    (number ? await jobCardRecordsWithNumber(ctx, jobCardId, number) : []).map(
      (details) => details.travellerId
    )
  );
  const tokens = nameTokens(reading.givenNames, reading.surname);
  // Only these can matter to the decision, so only their details are opened.
  const near = travellers.filter(
    (traveller) =>
      !traveller.retentionAnonymisedAt &&
      (holders.has(traveller._id) ||
        namesComeClose(
          tokens,
          nameTokens(traveller.fullName, traveller.givenName, traveller.surname)
        ))
  );
  const known = await Promise.all(
    near.map(async (traveller): Promise<TripTraveller<Id<"travellers">>> => {
      const details = await passportDetailsOf(ctx, traveller._id);
      return {
        details: details ? await readPassportPayload(details.encryptedPayload) : {},
        fullName: traveller.fullName,
        gender: traveller.gender,
        givenName: traveller.givenName,
        hasPicture: Boolean(details?.storageId),
        id: traveller._id,
        isMinor: traveller.isMinor,
        source: await sourceOf(ctx, details, traveller._id),
        surname: traveller.surname,
        verified: details?.checkStatus === "verified",
        wouldBeMinor: job
          ? await minorStatus(ctx, job, traveller.travelBatchId, dateOfBirth)
          : undefined,
      };
    })
  );
  return decidePassport(reading, known);
}

export interface PassportToApply {
  /** The ciphertext, and the fields it holds; it may hold none. */
  details: { ciphertext: string; fields: PassportFields };
  /** The stored and the read details in one payload, made by the action that can encrypt. */
  mergedPayload?: string;
  names: { fullName: string; givenNames: string; surname: string };
  target:
    | { kind: "complete"; traveller: Doc<"travellers"> }
    | { kind: "create"; travelBatch: Doc<"travelBatches"> | null };
}

export type ApplyResult =
  | {
      kind: "applied";
      /** Why a passport a person settled still counts as not checked; null when it is checked. */
      notCheckedBecause: string | null;
      travellerId: Id<"travellers">;
    }
  | { kind: "needsMerge"; storedPayload: string }
  | { kind: "unreadable" };

async function minorStatus(
  ctx: MutationCtx,
  job: Doc<"jobCards">,
  travelBatchId: Id<"travelBatches"> | undefined,
  birthDate: string | undefined
) {
  const batch = travelBatchId ? await ctx.db.get("travelBatches", travelBatchId) : null;
  return resolveMinorStatus(
    { birthDate },
    minorReferenceDate(batch?.travelStartDate, job.travelStartDate, Date.now())
  );
}

/** The fields the passport fills in on a listed traveller; whatever a person entered stays. */
async function blanksFilled(
  ctx: MutationCtx,
  job: Doc<"jobCards">,
  traveller: Doc<"travellers">,
  input: Pick<PassportToApply, "details" | "names">
) {
  const { details, names } = input;
  const isMinor =
    traveller.isMinor ??
    (await minorStatus(ctx, job, traveller.travelBatchId, details.fields.dateOfBirth));
  const coversMinors =
    isMinor === true && traveller.isMinor === undefined
      ? (await minorsCoveredBy(ctx, traveller._id)).length > 0
      : false;
  return {
    gender: traveller.gender || GENDER.get(details.fields.sex ?? "") || traveller.gender,
    givenName: traveller.givenName || names.givenNames,
    // A guardian who turns out to be a child is for a person to sort out.
    isMinor: coversMinors ? undefined : isMinor,
    surname: traveller.surname || names.surname,
  };
}

/** Whoever dropped it, marked as automatic in the activity log when no person decided. */
function loggedAs(access: PortalAccess, automatic: boolean): PortalAccess {
  return automatic ? { ...access, name: `Automatic, passport dropped by ${access.name}` } : access;
}

interface ApplyInput extends PassportToApply {
  access: PortalAccess;
  /** The person who decided, when it was not automatic. */
  decidedBy?: Id<"staffUsers">;
  file: File;
  job: Doc<"jobCards">;
}

/** The details to store, or why not yet. */
async function detailsToSave(input: ApplyInput, existing: Doc<"passportDetails"> | null) {
  const { decidedBy, details, file } = input;
  const incoming = await storedDetailsOf(details.ciphertext, details.fields, file.driveFileId);
  const asRead = { details: incoming, kind: "save" as const, warnings: file.detailsWarnings };
  if (!existing) {
    return asRead;
  }
  const plan = await planPassportWrite({
    existing,
    incoming,
    mergedPayload: input.mergedPayload,
    verified: false,
  });
  switch (plan.kind) {
    case "needsMerge":
      return { kind: "needsMerge" as const, storedPayload: plan.storedPayload };
    case "unreadable":
      // A person looked at the picture, so what they confirmed replaces what nobody can open.
      return decidedBy ? asRead : { kind: "unreadable" as const };
    case "keep":
      return { details: plan.details, kind: "save" as const, warnings: existing.checkWarnings };
    default:
      return { ...asRead, details: plan.details };
  }
}

/** Adds the traveller, or fills in what is blank on the one there is. */
async function writeTraveller(ctx: MutationCtx, input: ApplyInput) {
  const { access, details, job, names, target } = input;
  if (target.kind === "create") {
    const { travelBatch } = target;
    const { travellerId, visaRecordId } = await addTravellerFromPassport(ctx, access, job, {
      gender: GENDER.get(details.fields.sex ?? "") ?? "",
      isMinor: await minorStatus(ctx, job, travelBatch?._id, details.fields.dateOfBirth),
      names,
      travelBatch,
    });
    return { before: {}, travellerId, visaRecordId };
  }
  const { traveller } = target;
  await fillTravellerFromPassport(
    ctx,
    traveller,
    job,
    await blanksFilled(ctx, job, traveller, { details, names })
  );
  return { before: filledFields(traveller), travellerId: traveller._id };
}

/** The fields a passport can fill in, as this traveller has them. */
function filledFields(traveller: Doc<"travellers"> | null) {
  return {
    gender: traveller?.gender,
    givenName: traveller?.givenName,
    isMinor: traveller?.isMinor,
    passportStatus: traveller?.passportStatus,
    surname: traveller?.surname,
  };
}

/**
 * The rebuild of old number hashes (`personalHashRebuild`) does not come to this copy, and an undo after
 * it would bring a plain one back. So the copy has the hash as the rebuild would make it.
 */
async function detailsForUndo(ctx: QueryCtx, existing: Doc<"passportDetails"> | null) {
  if (!existing) {
    return;
  }
  const { checkWarnings, driveFileId, encryptedPayload, expiryDate, fileName, mimeType } = existing;
  const { lastFour, passportNumberHash } = {
    lastFour: existing.lastFour,
    passportNumberHash: existing.passportNumberHash,
    ...(existing.passportNumberHash && isPlainValue(existing.passportNumberHash)
      ? (await rebuiltNumber(ctx, existing)).patch
      : undefined),
  };
  return {
    checkWarnings,
    driveFileId,
    encryptedPayload,
    expiryDate,
    fileName,
    lastFour,
    mimeType,
    passportNumberHash,
  };
}

/**
 * A person settled this passport with its picture beside it, which is the staff check (owner,
 * 31 December 2026). It holds to the same three conditions as the check window: every field that
 * must be there, dates that can be, and a number nobody else on the trip has.
 */
async function checkBy(
  ctx: MutationCtx,
  input: ApplyInput,
  encryptedPayload: string,
  existing: Doc<"passportDetails"> | null
) {
  const { access, decidedBy, job, target } = input;
  if (!decidedBy) {
    return { notCheckedBecause: null };
  }
  const now = Date.now();
  const fields = (await readPassportPayload(encryptedPayload)) ?? {};
  const problem =
    passportFieldsProblem(fields, indiaCalendarDate(now)) ?? passportVerificationProblem(fields);
  if (problem) {
    return { notCheckedBecause: problem };
  }
  const holders = await jobCardRecordsWithNumber(ctx, job._id, fields.number ?? "");
  const self = target.kind === "complete" ? target.traveller._id : null;
  if (holders.some(({ travellerId }) => travellerId !== self)) {
    return { notCheckedBecause: "Another traveller on this trip has the same passport number." };
  }
  return {
    check: {
      checkedAt: now,
      checkedBy: decidedBy,
      checkedByName: access.name,
      checkRevision: nextPassportCheckRevision(existing, now),
      checkStatus: "verified" as const,
    },
    notCheckedBecause: null,
  };
}

/**
 * What an automatic reading leaves on the traveller, so that nobody is reminded of it before staff
 * looked. An expiry date somebody recorded before stays theirs, and so do its reminders.
 */
function readByItself(before: Doc<"travellers"> | null, at: number) {
  if (!before) {
    return { added: true, at };
  }
  return before.passportExpiryDate && !isExpiryUntouched(before)
    ? undefined
    : { added: isAddedUntouched(before), at };
}

async function markReadByItself(ctx: MutationCtx, input: ApplyInput, after: Doc<"travellers">) {
  const { decidedBy, target } = input;
  await patchWithE2eOwnership(ctx, "travellers", after._id, {
    passportReadByItself: decidedBy
      ? undefined
      : readByItself(target.kind === "complete" ? target.traveller : null, after.updatedAt),
  });
}

/**
 * Gives a file's passport to a traveller: details, names where blank, the picture where there is
 * none. All in one transaction with the file's own move to done and with what undo needs. The caller
 * has checked the authority and decided the target.
 */
export async function applyPassport(ctx: MutationCtx, input: ApplyInput): Promise<ApplyResult> {
  const { access, decidedBy, file, job, target } = input;
  const existing =
    target.kind === "complete" ? await passportDetailsOf(ctx, target.traveller._id) : null;
  const plan = await detailsToSave(input, existing);
  if (plan.kind !== "save") {
    return plan;
  }
  const { before, travellerId, visaRecordId } = await writeTraveller(ctx, input);
  // What a person compared is this picture, so theirs takes the place of the one there was.
  const tookCopy = Boolean(file.storageId && (decidedBy || !existing?.storageId));
  // Reread: filling in a name may have ended a staff check and moved the revision.
  const current = existing && (await ctx.db.get("passportDetails", existing._id));
  const { check, notCheckedBecause } = await checkBy(
    ctx,
    input,
    plan.details.encryptedPayload,
    current
  );
  await invalidateDocumentPreviewSource(ctx, "passport", String(travellerId));
  await savePassportDetails(ctx, {
    check,
    createdBy: access.authUserId || "unknown",
    details: {
      ...plan.details,
      driveFileId: tookCopy || !current?.driveFileId ? file.driveFileId : current.driveFileId,
    },
    existing: current,
    file:
      tookCopy && file.storageId
        ? {
            fileName: passportFileName(file.mimeType),
            mimeType: file.mimeType,
            storageId: file.storageId,
          }
        : undefined,
    now: Date.now(),
    travellerId,
    warnings: plan.warnings,
  });
  const [saved, after, detailsBefore] = await Promise.all([
    passportDetailsOf(ctx, travellerId),
    ctx.db.get("travellers", travellerId),
    detailsForUndo(ctx, existing),
  ]);
  const isNew = target.kind === "create";
  if (after) {
    await markReadByItself(ctx, input, after);
  }
  await moveFile(ctx, file, {
    ...NO_READING,
    attempts: 0,
    dueAt: Date.now(),
    failureCode: undefined,
    outcome: isNew ? "created" : "completed",
    // Why it had waited is still true when somebody takes this back.
    reason: file.reason,
    reasonFields: file.reasonFields,
    renameDue: true,
    settledBy: decidedBy,
    status: "done",
    ...propertiesWhen(tookCopy, () => ({ storageId: existing?.storageId })),
    travellerId,
    undo: {
      after: filledFields(after),
      before,
      detailsBefore,
      revision: saved?.checkRevision ?? 0,
      storageId: tookCopy ? file.storageId : undefined,
      tookCopy,
      travellerUpdatedAt: after?.updatedAt ?? 0,
      visaRecordId,
    },
  });
  await createActivity(ctx, loggedAs(access, !decidedBy), {
    action: isNew ? "created" : "updated",
    entityId: travellerId,
    entityType: "traveller",
    message: isNew
      ? `${after?.fullName} added to ${job.jobCode} from a passport`
      : `${after?.fullName} completed from a passport`,
    metadata: { automatic: !decidedBy, source: "trip_passport" },
  });
  return { kind: "applied", notCheckedBecause, travellerId };
}

/** Whether anything but its own passport and first visa record hangs on a traveller we made. */
async function hasMoreOnIt(
  ctx: MutationCtx,
  traveller: Doc<"travellers">,
  undo: NonNullable<File["undo"]>
) {
  const { _id: travellerId } = traveller;
  if (traveller.updatedAt !== undo.travellerUpdatedAt) {
    return true;
  }
  const perTraveller = [
    "tickets",
    "seatAllocations",
    "mealPreferences",
    "travelerFeedbackResponses",
    "travellerChecklistStates",
  ] as const;
  const [visas, invite, minors, files, places, ...rows] = await Promise.all([
    ctx.db
      .query("visaRecords")
      .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
      .take(2),
    ctx.db
      .query("customerTripInvites")
      .withIndex("by_travellerId_and_createdAt", (q) => q.eq("travellerId", travellerId))
      .first(),
    minorsCoveredBy(ctx, travellerId),
    ctx.db
      .query("tripPassportFiles")
      .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
      .take(2),
    ctx.db
      .query("roomingListEntries")
      .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
      .take(2),
    ...perTraveller.map((table) =>
      ctx.db
        .query(table)
        .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
        .first()
    ),
  ]);
  const visaIsOurs = visas.every(
    (visa) => visa._id === undo.visaRecordId && visa.updatedAt === visa.createdAt
  );
  // A room they were given automatically is nobody's work, and goes with them.
  const hasStaffRoom = places.some(
    ({ notes, placedBy, sharingWith }) => placedBy !== "automatic" || notes || sharingWith
  );
  return (
    !visaIsOurs ||
    Boolean(invite) ||
    minors.length > 0 ||
    files.length > 1 ||
    hasStaffRoom ||
    rows.some(Boolean)
  );
}

export type UndoResult =
  | "changed_since"
  | "copy_gone"
  | "kept_traveller"
  | "left_trip"
  | "nothing_to_undo"
  | "undone";

/** Gives a traveller back the passport details and picture they had before a file's, or none. */
async function detailsAsBefore(
  ctx: MutationCtx,
  {
    details,
    file,
    undo,
  }: { details: Doc<"passportDetails">; file: File; undo: NonNullable<File["undo"]> }
) {
  const { before, detailsBefore } = undo;
  if (detailsBefore) {
    const { checkWarnings, driveFileId, fileName, mimeType, ...stored } = detailsBefore;
    if (undo.tookCopy) {
      // Back to the picture they had, or to none.
      await patchWithE2eOwnership(ctx, "passportDetails", details._id, {
        fileName,
        mimeType,
        storageId: file.storageId,
      });
    }
    await savePassportDetails(ctx, {
      createdBy: details.createdBy,
      details: { ...stored, driveFileId },
      existing: await ctx.db.get("passportDetails", details._id),
      now: Date.now(),
      travellerId: details.travellerId,
      warnings: checkWarnings,
    });
  } else {
    await ctx.db.delete("passportDetails", details._id);
    await forgetKeptOf(ctx, [details._id]);
    await travellerWithoutPassport(ctx, details.travellerId, before.passportStatus);
  }
}

/** The traveller had no passport before this file's, and still has its picture. */
function isOnlyThisPassport(details: Doc<"passportDetails">, undo: NonNullable<File["undo"]>) {
  return (
    undo.storageId !== undefined && details.storageId === undo.storageId && !undo.detailsBefore
  );
}

/** A guardian or a parental consent on record. No passport sets one, so staff or their sheet did. */
const hasParentOnRecord = (traveller: Doc<"travellers">) =>
  traveller.parentalConsent !== undefined ||
  guardianIdsOf(traveller).length > 0 ||
  (traveller.guardianImportReferences ?? []).length > 0;

/** Whether the birth date a traveller had before this passport, and has again now, is an adult's. */
async function wasAdultBefore(
  ctx: MutationCtx,
  job: Doc<"jobCards">,
  traveller: Doc<"travellers">,
  { detailsBefore }: NonNullable<File["undo"]>
) {
  const fields = detailsBefore && (await readPassportPayload(detailsBefore.encryptedPayload));
  return (await minorStatus(ctx, job, traveller.travelBatchId, fields?.dateOfBirth)) === false;
}

/**
 * Gives a traveller back the name, gender and age they had, where nobody changed it since. Who has a
 * guardian or a consent on record stays a minor with them: that is staff's own word for it, and both
 * exist only on a minor (ADR 0018). When their birth date from before is an adult's, all three go.
 */
async function nameAsBefore(
  ctx: MutationCtx,
  access: PortalAccess,
  travellerId: Id<"travellers">,
  job: Doc<"jobCards">,
  undo: NonNullable<File["undo"]>
) {
  const current = await ctx.db.get("travellers", travellerId);
  if (!current) {
    return;
  }
  const { after, before } = undo;
  const staysMinor = hasParentOnRecord(current) && !(await wasAdultBefore(ctx, job, current, undo));
  const restored = (["gender", "givenName", "isMinor", "surname"] as const).filter(
    (field) =>
      current[field] === after[field] &&
      before[field] !== after[field] &&
      !(field === "isMinor" && staysMinor)
  );
  if (restored.length === 0) {
    return;
  }
  const endsMinor = current.isMinor === true && restored.includes("isMinor");
  await fillTravellerFromPassport(ctx, current, job, {
    ...propertiesWhen(endsMinor, () => NO_MINOR_STATUS),
    ...Object.fromEntries(restored.map((field) => [field, before[field]])),
  });
  await logParentalConsentChange(
    ctx,
    access,
    { fullName: current.fullName, id: travellerId },
    endsMinor && current.parentalConsent ? "cleared_not_minor" : null
  );
}

/** Takes a file's passport back from its traveller, who is then as they were before it. */
export async function undoPassport(
  ctx: MutationCtx,
  input: {
    access: PortalAccess;
    /**
     * The passport goes even when staff changed or checked its details since: they are this
     * passport's. Not when the traveller had others before, or has another picture now.
     */
    evenIfChanged?: boolean;
    file: File;
    job: Doc<"jobCards">;
    /** Also when the passport made them and nothing else hangs on them. */
    keepTraveller: boolean;
  }
): Promise<UndoResult> {
  const { access, evenIfChanged = false, file, job, keepTraveller } = input;
  const waiting = {
    attempts: 0,
    outcome: undefined,
    // Why it had waited stays, for it may speak against somebody having it. What a person decided
    // without one stays without, which counts as in doubt.
    reason: file.reason ?? (file.settledBy ? undefined : ("undone" as const)),
    renameDue: undefined,
    status: "waiting" as const,
    travellerId: undefined,
    undo: undefined,
  };
  const { travellerId, undo } = file;
  if (isCleared(file)) {
    return "copy_gone";
  }
  if (file.status === "dismissed" || (file.status === "done" && file.outcome === "same_passport")) {
    // What was read is still on it.
    await moveFile(ctx, file, waiting);
    return "undone";
  }
  const traveller = travellerId ? await ctx.db.get("travellers", travellerId) : null;
  if (!(file.status === "done" && traveller && undo)) {
    return "nothing_to_undo";
  }
  if (traveller.jobCardId !== job._id) {
    return "left_trip";
  }
  const details = await passportDetailsOf(ctx, traveller._id);
  const isChanged = details?.checkRevision !== undo.revision;
  if (!details || (isChanged && !(evenIfChanged && isOnlyThisPassport(details, undo)))) {
    return "changed_since";
  }
  const reading = await readPassportPayload(details.encryptedPayload);
  const storageId = undo.tookCopy ? details.storageId : file.storageId;
  const remove =
    !(keepTraveller || isChanged) &&
    file.outcome === "created" &&
    !(await hasMoreOnIt(ctx, traveller, undo));
  await invalidateDocumentPreviewSource(ctx, "passport", String(traveller._id));
  const { detailsBefore } = undo;
  await detailsAsBefore(ctx, { details, file, undo });
  // The passport's details go back to the file, so nobody has to read it again.
  await moveFile(ctx, file, {
    ...waiting,
    ...propertiesWhen(reading && !detailsBefore && details.encryptedPayload, () => ({
      detailsCiphertext: details.encryptedPayload,
      detailsWarnings: details.checkWarnings,
    })),
    givenNames: traveller.givenName,
    storageId,
    surname: traveller.surname,
  });
  await createActivity(ctx, access, {
    action: "passport_undone",
    entityId: traveller._id,
    entityType: "traveller",
    message: `Passport taken back from ${traveller.fullName} on ${job.jobCode}`,
    metadata: { source: "trip_passport" },
  });
  if (remove) {
    await deleteTravellerRecord(ctx, access, traveller._id);
    return "undone";
  }
  if (file.outcome === "created") {
    return "kept_traveller";
  }
  await nameAsBefore(ctx, access, traveller._id, job, undo);
  return "undone";
}
