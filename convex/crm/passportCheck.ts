import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internalMutation, internalQuery, mutation, query } from "../_generated/server";
import { literalUnion } from "../lib/literalValidators";
import { hashPassportNumber } from "../lib/passportPayloadCrypto";
import { currentNumberHash } from "./earlierImportValues";
import { createActivity, PERMISSIONS } from "./lib";
import {
  assertPassportDatesExist,
  NOT_ONLY_DATES,
  nextPassportCheckRevision,
  type PassportCheckStatus,
  passportCheckDecisionValidator,
  passportCheckRevision,
  passportCheckStatusValidator,
  passportCorrectionReasonValidator,
  passportFieldsValidator,
  pendingPassportCheck,
  shownTravellerNameValidator,
} from "./lib/passportCheckRules";
import {
  canBePassportNumber,
  PASSPORT_DETAIL_FIELDS,
  type PassportDetailField,
  type PassportFields,
  passportFieldWords,
  passportLastFour,
  storedLastFours,
} from "./lib/passportFields";
import { portalFileRateLimitedError } from "./lib/portalFileDownloadLimit";
import { isTravelling } from "./lib/travellerCounting";
import { sameTravellerName } from "./lib/travellerNames";
import { requirePassportTraveller } from "./passport";
import {
  forgetVisaDeskNote,
  passportDetailsOf,
  readPassportPayload,
  savePassportDetails,
  saveVisaDeskNote,
  storedDetailsOf,
  visaDeskNoteOf,
} from "./passportDetailsWrite";
import { PASSPORT_DATE_STATES, passportDateState } from "./passportExpiry";
import { passportDetailWarningValidator } from "./passportNameScanValidators";
import { canScanPassportNamesInStaffWorkspace } from "./passportPolicy";
import { consumePortalFileDownloadWindow } from "./rateLimitMaintenance";
import { assertReferenceDate, indiaCalendarDate } from "./referenceTimePolicy";
import { groupDays } from "./tripSteps";

/**
 * The staff check of a traveller's passport details (ADR 0022). Opening it decrypts the details
 * for a caller who may open the scan, and leaves an access record in the same transaction. The
 * decision comes from `passportCheckActions`, which validates and encrypts the fields; this module
 * then checks, in one transaction with the write, everything that can change under a reviewer:
 * their authority, the name and the revision they reviewed and the numbers on the Job Card.
 */

const STALE_CHECK =
  "This passport changed while you were checking it. Open it again and check the new details.";
const STALE_NAME =
  "The traveller's name changed while you were checking this passport. Open it again and check the name and the details.";
const CHANGED_MEANWHILE =
  "This passport changed meanwhile. Look at its dates again before you note the visa desk's check.";
const NOTHING_TO_CHECK = "This traveller has no passport scan or details to check yet.";

/** How many records with one last four are looked at before the Job Card's own guests are. */
const SAME_LAST_FOUR_LIMIT = 100;
/** The guests of one Job Card that a search for a number looks through. */
const JOB_CARD_GUEST_LIMIT = 1500;

type NumberFacts = Pick<Doc<"passportDetails">, "lastFour" | "passportNumberHash">;

/** Whether a record holds the number with this hash, however and whenever it was stored. */
async function holdsNumber(details: Doc<"passportDetails">, passportNumberHash: string) {
  if ((await currentNumberHash(details.passportNumberHash)) === passportNumberHash) {
    return true;
  }
  const number = (await readPassportPayload(details.encryptedPayload))?.number;
  return number !== undefined && (await hashPassportNumber(number)) === passportNumberHash;
}

/**
 * The records with this last four, in every form older versions stored it, or null when a value is
 * shared by so many that they are not worth reading.
 */
async function recordsWithLastFour(ctx: MutationCtx, lastFour: string) {
  const found = await Promise.all(
    storedLastFours(lastFour).map((stored) =>
      ctx.db
        .query("passportDetails")
        .withIndex("by_lastFour", (q) => q.eq("lastFour", stored))
        .take(SAME_LAST_FOUR_LIMIT)
    )
  );
  return found.some((records) => records.length === SAME_LAST_FOUR_LIMIT) ? null : found.flat();
}

/** The records of the Job Card's own guests with this last four. */
async function guestRecordsWithLastFour(
  ctx: MutationCtx,
  jobCardId: Id<"jobCards">,
  lastFour: string
) {
  const guests = await ctx.db
    .query("travellers")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .take(JOB_CARD_GUEST_LIMIT);
  const records = await Promise.all(guests.map(({ _id }) => passportDetailsOf(ctx, _id)));
  const lastFours = new Set(storedLastFours(lastFour));
  return records.flatMap((record) =>
    record && lastFours.has(record.lastFour ?? "") ? [record] : []
  );
}

/**
 * Another traveller on the same Job Card whose passport has this number, or null. The hash alone
 * does not find records from before numbers were hashed, or hashed with their spaces, so the search
 * goes by the last four and compares the numbers themselves. The same person may travel on many
 * Job Cards, each with a record of their own.
 */
async function duplicateOnJobCard(
  ctx: MutationCtx,
  traveller: Doc<"travellers">,
  { lastFour, passportNumberHash }: NumberFacts
) {
  if (!(lastFour && passportNumberHash)) {
    return null;
  }
  const candidates =
    (await recordsWithLastFour(ctx, lastFour)) ??
    (await guestRecordsWithLastFour(ctx, traveller.jobCardId, lastFour));
  for (const details of candidates) {
    // biome-ignore lint/performance/noAwaitInLoops: the search ends at the first guest it finds.
    if (details.travellerId !== traveller._id && (await holdsNumber(details, passportNumberHash))) {
      const other = await ctx.db.get("travellers", details.travellerId);
      if (other?.jobCardId === traveller.jobCardId) {
        return { fullName: other.fullName, id: other._id };
      }
    }
  }
  return null;
}

/** Every guest of the Job Card whose stored passport has this number, whenever it was stored. */
export async function jobCardRecordsWithNumber(
  ctx: MutationCtx,
  jobCardId: Id<"jobCards">,
  number: string
) {
  const lastFour = passportLastFour(number);
  const passportNumberHash = await hashPassportNumber(number);
  const candidates =
    (await recordsWithLastFour(ctx, lastFour)) ??
    (await guestRecordsWithLastFour(ctx, jobCardId, lastFour));
  const holding = await Promise.all(
    candidates.map(async (details) =>
      (await holdsNumber(details, passportNumberHash)) ? details : null
    )
  );
  return holding.filter((details) => details !== null);
}

/**
 * What the duplicate search needs of a stored record. A word such as "NA" is nobody's number; one
 * that cannot be opened is searched by what is stored beside it.
 */
async function searchableNumber(
  details: Doc<"passportDetails"> | null,
  number: string | undefined,
  unreadable: boolean
): Promise<NumberFacts> {
  if (unreadable) {
    return {
      lastFour: details?.lastFour,
      passportNumberHash: await currentNumberHash(details?.passportNumberHash),
    };
  }
  return number && canBePassportNumber(number)
    ? { lastFour: passportLastFour(number), passportNumberHash: await hashPassportNumber(number) }
    : {};
}

/** Whether the caller may decide a check, by the authority that uploads and scans passports. */
function mayDecide({
  access,
  grant,
}: Pick<Awaited<ReturnType<typeof requirePassportTraveller>>, "access" | "grant">) {
  return (
    access.permissions.includes(PERMISSIONS.MANAGE_VISA) &&
    canScanPassportNamesInStaffWorkspace(access, grant)
  );
}

/**
 * Opens one traveller's passport details for the staff check. A mutation, not a query, so the
 * details are never returned without the access record being written.
 */
export const openPassportCheck = mutation({
  args: { travellerId: v.string() },
  handler: async (ctx, args) => {
    const caller = await requirePassportTraveller(ctx, args.travellerId, PERMISSIONS.VIEW_VISA);
    const { access, details, traveller } = caller;
    const limit = await consumePortalFileDownloadWindow(ctx, access.authUserId ?? "");
    if (!limit.allowed) {
      throw portalFileRateLimitedError(limit.retryAfterSeconds);
    }
    const fields = details ? await readPassportPayload(details.encryptedPayload) : {};
    const number = await searchableNumber(details, fields?.number, fields === null);
    const status: PassportCheckStatus = details?.checkStatus ?? "pending";
    const [checker, duplicateTraveller] = await Promise.all([
      details?.checkedBy ? ctx.db.get("staffUsers", details.checkedBy) : null,
      duplicateOnJobCard(ctx, traveller, number),
    ]);
    await createActivity(ctx, access, {
      action: "passport_details_opened",
      entityId: traveller._id,
      entityType: "passport",
      message: "Passport details opened",
      metadata: { operation: "check", sourceType: "passport" },
    });
    return {
      canDecide: mayDecide(caller),
      checkedAt: details?.checkedAt ?? null,
      checkedByName: checker?.name ?? details?.checkedByName ?? "",
      detailsUnreadable: fields === null,
      driveFileId: details?.storageId ? null : (details?.driveFileId ?? null),
      duplicateTraveller,
      fields: fields ?? {},
      fullName: traveller.fullName,
      givenNames: traveller.givenName ?? "",
      hasScan: Boolean(details?.storageId),
      reason: details?.checkReason ?? null,
      revision: passportCheckRevision(details),
      status,
      surname: traveller.surname ?? "",
      travellerId: traveller._id,
      warnings: details?.checkWarnings ?? [],
    };
  },
  returns: v.object({
    canDecide: v.boolean(),
    checkedAt: v.union(v.number(), v.null()),
    checkedByName: v.string(),
    /** Stored details exist but cannot be decrypted; a decision replaces them. */
    detailsUnreadable: v.boolean(),
    /**
     * The scan in Google Drive that the details were read from, when the CRM stores no scan. Drive
     * itself decides who may open it.
     */
    driveFileId: v.union(v.string(), v.null()),
    duplicateTraveller: v.union(
      v.object({ fullName: v.string(), id: v.id("travellers") }),
      v.null()
    ),
    fields: passportFieldsValidator,
    fullName: v.string(),
    givenNames: v.string(),
    hasScan: v.boolean(),
    reason: v.union(passportCorrectionReasonValidator, v.null()),
    revision: v.number(),
    status: passportCheckStatusValidator,
    surname: v.string(),
    travellerId: v.id("travellers"),
    warnings: v.array(passportDetailWarningValidator),
  }),
});

/** Whoever may decide a check may correct its two dates, and nobody else. */
async function requireDatesEditor(ctx: QueryCtx | MutationCtx, travellerId: string) {
  const caller = await requirePassportTraveller(ctx, travellerId, PERMISSIONS.MANAGE_VISA);
  if (!(caller.access.staffId && mayDecide(caller))) {
    throw new ConvexError("FORBIDDEN");
  }
  return caller;
}

/** What `passportCheckActions.savePassportDates` merges the two dates into: ciphertext only. */
export const detailsForDates = internalQuery({
  args: { revision: v.number(), travellerId: v.string() },
  handler: async (ctx, args) => {
    const { details } = await requireDatesEditor(ctx, args.travellerId);
    if (details && args.revision !== passportCheckRevision(details)) {
      throw new ConvexError(STALE_CHECK);
    }
    if (!(details && (await readPassportPayload(details.encryptedPayload)))) {
      throw new ConvexError(NOT_ONLY_DATES);
    }
    return details.encryptedPayload;
  },
  returns: v.string(),
});

const DATE_FIELDS = ["issueDate", "expiryDate"] as const;

/**
 * Saves the two dates of a passport that `passportCheckActions.savePassportDates` merged and
 * encrypted. It decides nothing about the check: a passport to correct stays one, and every other one
 * waits to be compared, as after any change of its details.
 */
export const recordPassportDates = internalMutation({
  args: { encryptedPayload: v.string(), revision: v.number(), travellerId: v.string() },
  handler: async (ctx, args) => {
    const {
      access,
      details: existing,
      traveller,
    } = await requireDatesEditor(ctx, args.travellerId);
    if (!existing || args.revision !== passportCheckRevision(existing)) {
      throw new ConvexError(STALE_CHECK);
    }
    const [stored, next] = await Promise.all([
      readPassportPayload(existing.encryptedPayload),
      readPassportPayload(args.encryptedPayload),
    ]);
    const changed = PASSPORT_DETAIL_FIELDS.filter((field) => stored?.[field] !== next?.[field]);
    const dates = DATE_FIELDS.filter((field) => changed.includes(field));
    if (!(stored && next) || changed.length !== dates.length) {
      throw new ConvexError(NOT_ONLY_DATES);
    }
    const now = Date.now();
    const pending = pendingPassportCheck(existing, now);
    const { checkedAt, checkedBy, checkedByName, checkReason, checkStatus } = existing;
    const check = { ...pending, checkWarnings: existing.checkWarnings };
    await savePassportDetails(ctx, {
      check:
        checkStatus === "correction_required"
          ? { ...check, checkedAt, checkedBy, checkedByName, checkReason, checkStatus }
          : check,
      createdBy: access.authUserId || "unknown",
      details: await storedDetailsOf(args.encryptedPayload, next, existing.driveFileId),
      existing,
      now,
      travellerId: traveller._id,
    });
    await createActivity(ctx, access, {
      action: "passport_dates_corrected",
      entityId: traveller._id,
      entityType: "passport",
      message: `Passport ${passportFieldWords(dates)} corrected`,
      metadata: { fields: dates.join(",") },
    });
    return pending.checkRevision;
  },
  returns: v.number(),
});

const NO_NEW_PASSPORT_NEEDED =
  "This passport is not one that has ended or ends soon. Open the whole passport check to change its details.";

/** All that a new passport changes. What else is saved belongs to the person. */
const NEW_PASSPORT_FIELDS = new Set<PassportDetailField>([
  "number",
  "issueDate",
  "expiryDate",
  "placeOfIssue",
]);

/**
 * Saves the new passport that `passportCheckActions.saveNewPassport` checked, merged and encrypted. What
 * the old one left behind ends with it: a decision, the doubts of its scan, and that the details were read
 * from a file in Google Drive. Its picture stays, compared with nothing.
 */
export const recordNewPassport = internalMutation({
  args: {
    encryptedPayload: v.string(),
    /** The person read a colleague's newer details, which may be of a passport that lasts, and decided. */
    overNewer: v.optional(v.boolean()),
    revision: v.number(),
    travellerId: v.string(),
  },
  handler: async (ctx, args) => {
    const {
      access,
      details: existing,
      traveller,
    } = await requireDatesEditor(ctx, args.travellerId);
    if (!existing || args.revision !== passportCheckRevision(existing)) {
      throw new ConvexError(STALE_CHECK);
    }
    const [stored, next] = await Promise.all([
      readPassportPayload(existing.encryptedPayload),
      readPassportPayload(args.encryptedPayload),
    ]);
    const today = indiaCalendarDate(Date.now());
    if (
      stored &&
      !(args.overNewer || needsNewPassport(await stateOnTrip(ctx, traveller, stored, today)))
    ) {
      throw new ConvexError(NO_NEW_PASSPORT_NEEDED);
    }
    const isOnlyNew = PASSPORT_DETAIL_FIELDS.every(
      (field) => NEW_PASSPORT_FIELDS.has(field) || stored?.[field] === next?.[field]
    );
    if (!(stored && next && isOnlyNew && next.number && next.issueDate && next.expiryDate)) {
      throw new ConvexError(NOT_ONLY_DATES);
    }
    const details = await storedDetailsOf(args.encryptedPayload, next, undefined);
    const duplicate = await duplicateOnJobCard(ctx, traveller, details);
    if (duplicate) {
      // Returned, not thrown: an error is logged, and a name must not be.
      return { duplicateOf: duplicate.fullName };
    }
    const now = Date.now();
    const check = pendingPassportCheck(existing, now);
    await savePassportDetails(ctx, {
      check,
      createdBy: access.authUserId || "unknown",
      details,
      existing,
      now,
      travellerId: traveller._id,
    });
    await createActivity(ctx, access, {
      action: "passport_replaced",
      entityId: traveller._id,
      entityType: "passport",
      message: "New passport entered",
      metadata: { fields: "number,issueDate,expiryDate" },
    });
    return check.checkRevision;
  },
  returns: v.union(v.number(), v.object({ duplicateOf: v.string() })),
});

/** How a passport stands to the trip of its holder, as To do has it. Null where To do is silent. */
async function stateOnTrip(
  ctx: QueryCtx,
  traveller: Doc<"travellers">,
  { issueDate }: PassportFields,
  today: string
) {
  const [job, batch] = await Promise.all([
    ctx.db.get("jobCards", traveller.jobCardId),
    traveller.travelBatchId ? ctx.db.get("travelBatches", traveller.travelBatchId) : null,
  ]);
  const { endDate, startDate } = job ? groupDays(job, batch) : {};
  const lastDay = startDate && (endDate ?? startDate);
  return lastDay && isTravelling(traveller)
    ? passportDateState({
        expiryDate: traveller.passportExpiryDate,
        issueDate,
        lastDay,
        today,
      })
    : null;
}
type StateOnTrip = Awaited<ReturnType<typeof stateOnTrip>>;

/** The two rules the server keeps and the screen is told (`getPassportChoices`). */
const isForVisaDesk = (state: StateOnTrip) => state === "endingSoon";
const needsNewPassport = (state: StateOnTrip) =>
  state === "ended" || state === "endingSoon" || state === "endsBeforeTripOver";

const NOT_FOR_VISA_DESK =
  "This can be noted only for a passport that lasts until the trip is over and ends less than six months after it. Look at the dates again.";

/**
 * Notes that the visa desk checked a passport that ends soon after the trip, for the very passport the
 * person had on screen. It changes no visa and no check. `at` is the moment of the note that stands, also
 * when a colleague was first.
 */
export const noteVisaDeskCheck = mutation({
  args: {
    /** The revision `getPassportChoices` gave with the passport on screen. */
    revision: v.number(),
    travellerId: v.string(),
  },
  handler: async (ctx, args) => {
    const { access, details, traveller } = await requireDatesEditor(ctx, args.travellerId);
    if (!(details && access.staffId) || args.revision !== passportCheckRevision(details)) {
      throw new ConvexError(CHANGED_MEANWHILE);
    }
    const fields = await readPassportPayload(details.encryptedPayload);
    if (!fields) {
      throw new ConvexError(NOT_ONLY_DATES);
    }
    const today = indiaCalendarDate(Date.now());
    if (!isForVisaDesk(await stateOnTrip(ctx, traveller, fields, today))) {
      throw new ConvexError(NOT_FOR_VISA_DESK);
    }
    const noted = await visaDeskNoteOf(ctx, details);
    if (noted) {
      return { at: noted.at, changed: false };
    }
    const at = Date.now();
    // Neither the person nor the passport gets a new `updatedAt`: they are as they were.
    await saveVisaDeskNote(ctx, {
      at,
      by: access.staffId,
      byName: access.name,
      jobCardId: traveller.jobCardId,
      revision: args.revision,
      travellerId: traveller._id,
    });
    await createActivity(ctx, access, {
      action: "visa_desk_checked",
      entityId: traveller._id,
      entityType: "passport",
      message: "Visa desk checked the passport",
    });
    return { at, changed: true };
  },
  returns: v.object({ at: v.number(), changed: v.boolean() }),
});

/** Takes one such note off again: the one of that moment, and none a colleague made since. */
export const removeVisaDeskCheck = mutation({
  args: { at: v.number(), travellerId: v.string() },
  handler: async (ctx, args) => {
    const { access, details, traveller } = await requireDatesEditor(ctx, args.travellerId);
    if (!details || (await visaDeskNoteOf(ctx, details))?.at !== args.at) {
      return { changed: false };
    }
    await forgetVisaDeskNote(ctx, traveller._id);
    await createActivity(ctx, access, {
      action: "visa_desk_check_removed",
      entityId: traveller._id,
      entityType: "passport",
      message: "Visa desk check taken off",
    });
    return { changed: true };
  },
  returns: v.object({ changed: v.boolean() }),
});

/**
 * What To do says of this passport and what the reader may do about it, by the very rules of the saves, so
 * that no screen offers what the server refuses. Null for whoever reads no passports, and where none is
 * saved. `today` is the office date.
 */
export const getPassportChoices = query({
  args: { today: v.string(), travellerId: v.string() },
  handler: async (ctx, args) => {
    const today = assertReferenceDate(args.today);
    let caller: Awaited<ReturnType<typeof requirePassportTraveller>>;
    try {
      caller = await requirePassportTraveller(ctx, args.travellerId, PERMISSIONS.VIEW_VISA);
    } catch (error) {
      if (error instanceof ConvexError && error.data === "FORBIDDEN") {
        return null;
      }
      throw error;
    }
    const { access, details, traveller } = caller;
    if (!details) {
      return null;
    }
    const fields = await readPassportPayload(details.encryptedPayload);
    const state = await stateOnTrip(ctx, traveller, fields ?? {}, today);
    const mayChange = Boolean(access.staffId) && mayDecide(caller);
    const noted = await visaDeskNoteOf(ctx, details);
    const by = noted && (await ctx.db.get("staffUsers", noted.by));
    return {
      canNote: mayChange && fields !== null && !noted && isForVisaDesk(state),
      canReplace: mayChange && fields !== null && needsNewPassport(state),
      canTakeOff: mayChange && noted !== null,
      isReadable: fields !== null,
      noted: noted
        ? { at: noted.at, byName: by?.name ?? noted.byName, day: indiaCalendarDate(noted.at) }
        : null,
      revision: passportCheckRevision(details),
      // What the visa desk checked needs nobody any more.
      state: state === "fine" || (noted && isForVisaDesk(state)) ? null : state,
    };
  },
  returns: v.union(
    v.object({
      canNote: v.boolean(),
      canReplace: v.boolean(),
      canTakeOff: v.boolean(),
      /** The saved details can be opened. Without them nothing can be noted or replaced. */
      isReadable: v.boolean(),
      noted: v.union(v.object({ at: v.number(), byName: v.string(), day: v.string() }), v.null()),
      revision: v.number(),
      state: v.union(literalUnion(PASSPORT_DATE_STATES), v.null()),
    }),
    v.null()
  ),
});

/** Records a decision `passportCheckActions.decidePassportCheck` validated and encrypted. */
export const recordPassportDecision = internalMutation({
  args: {
    decision: passportCheckDecisionValidator,
    encryptedPayload: v.string(),
    expiryDate: v.optional(v.string()),
    /** Whether the reviewed set holds any field at all. */
    hasFields: v.boolean(),
    /** Whether a date in it is no real day. A correction may keep such a date, not bring one in. */
    hasUnrealDate: v.optional(v.boolean()),
    lastFour: v.optional(v.string()),
    passportNumberHash: v.optional(v.string()),
    reason: v.optional(passportCorrectionReasonValidator),
    revision: v.number(),
    shownName: shownTravellerNameValidator,
    travellerId: v.string(),
  },
  handler: async (ctx, args) => {
    const caller = await requirePassportTraveller(ctx, args.travellerId, PERMISSIONS.MANAGE_VISA);
    const { access, details: existing, traveller } = caller;
    const checkedBy = access.staffId;
    if (!(checkedBy && mayDecide(caller))) {
      throw new ConvexError("FORBIDDEN");
    }
    // The name first: it is what the reviewer has to see, also when the revision moved with it.
    const { fullName, givenNames: givenName, surname } = args.shownName;
    if (!sameTravellerName(traveller, { fullName, givenName, surname })) {
      throw new ConvexError(STALE_NAME);
    }
    if (args.revision !== passportCheckRevision(existing)) {
      throw new ConvexError(STALE_CHECK);
    }
    if (!(existing || args.hasFields)) {
      throw new ConvexError(NOTHING_TO_CHECK);
    }
    if (args.hasUnrealDate) {
      const [next, stored] = await Promise.all([
        readPassportPayload(args.encryptedPayload),
        existing ? readPassportPayload(existing.encryptedPayload) : {},
      ]);
      assertPassportDatesExist(next ?? {}, stored ?? {});
    }
    const verified = args.decision === "verified";
    const duplicate = verified ? await duplicateOnJobCard(ctx, traveller, args) : null;
    if (duplicate) {
      // Returned, not thrown: an error is logged, and a name must not be.
      return { duplicateOf: duplicate.fullName };
    }
    const now = Date.now();
    const checkRevision = nextPassportCheckRevision(existing, now);
    const check = {
      checkedAt: now,
      checkedBy,
      checkedByName: access.name,
      checkReason: verified ? undefined : args.reason,
      checkRevision,
      checkStatus: args.decision,
      // A person has now settled what the scan could not.
      checkWarnings: verified ? undefined : existing?.checkWarnings,
    };
    await savePassportDetails(ctx, {
      check,
      createdBy: access.authUserId || "unknown",
      details: {
        // Whatever the reviewer corrected, this is the scan they compared it with.
        driveFileId: existing?.driveFileId,
        encryptedPayload: args.encryptedPayload,
        expiryDate: args.expiryDate,
        lastFour: args.lastFour,
        passportNumberHash: args.passportNumberHash,
      },
      existing,
      now,
      travellerId: traveller._id,
    });
    await createActivity(ctx, access, {
      action: "passport_checked",
      entityId: traveller._id,
      entityType: "passport",
      message: verified ? "Passport marked verified" : "Passport marked as needing a correction",
      metadata: { decision: args.decision, reason: verified ? null : args.reason },
    });
    return checkRevision;
  },
  returns: v.union(v.number(), v.object({ duplicateOf: v.string() })),
});
