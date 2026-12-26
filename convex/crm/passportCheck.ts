import { ConvexError, v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { internalMutation, mutation } from "../_generated/server";
import { hashPassportNumber } from "../lib/passportPayloadCrypto";
import { createActivity, PERMISSIONS } from "./lib";
import {
  nextPassportCheckRevision,
  type PassportCheckStatus,
  passportCheckDecisionValidator,
  passportCheckRevision,
  passportCheckStatusValidator,
  passportCorrectionReasonValidator,
  passportFieldsValidator,
} from "./lib/passportCheckRules";
import { portalFileRateLimitedError } from "./lib/portalFileDownloadLimit";
import { requirePassportTraveller } from "./passport";
import { readPassportPayload, savePassportDetails } from "./passportDetailsWrite";
import { passportDetailWarningValidator } from "./passportNameScanValidators";
import { canScanPassportNamesInStaffWorkspace } from "./passportPolicy";
import { consumePortalFileDownloadWindow } from "./rateLimitMaintenance";

/**
 * The staff check of a traveller's passport details (ADR 0022). Opening it decrypts the details
 * for a caller who may open the scan, and leaves an access record in the same transaction. The
 * decision comes from `passportCheckActions`, which validates and encrypts the fields; this module
 * then checks, in one transaction with the write, everything that can change under a reviewer:
 * their authority, the revision they reviewed and the numbers on the Job Card.
 */

const STALE_CHECK =
  "This passport changed while you were checking it. Open it again and check the new details.";
const NOTHING_TO_CHECK = "This traveller has no passport scan or details to check yet.";

/** Another traveller on the same Job Card whose passport has this number, or null. */
async function duplicateOnJobCard(
  ctx: MutationCtx,
  traveller: Doc<"travellers">,
  passportNumberHash: string | undefined
) {
  if (!passportNumberHash) {
    return null;
  }
  // The same person may travel on many Job Cards, each with its own row for the same number.
  const sameNumber = ctx.db
    .query("passportDetails")
    .withIndex("by_passportNumberHash", (q) => q.eq("passportNumberHash", passportNumberHash));
  for await (const details of sameNumber) {
    const other =
      details.travellerId === traveller._id
        ? null
        : await ctx.db.get("travellers", details.travellerId);
    if (other?.jobCardId === traveller.jobCardId) {
      return { fullName: other.fullName, id: other._id };
    }
  }
  return null;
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
    const numberHash = fields?.number
      ? await hashPassportNumber(fields.number)
      : details?.passportNumberHash;
    const status: PassportCheckStatus = details?.checkStatus ?? "pending";
    const [checker, duplicateTraveller] = await Promise.all([
      details?.checkedBy ? ctx.db.get("staffUsers", details.checkedBy) : null,
      duplicateOnJobCard(ctx, traveller, numberHash),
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
      checkedByName: checker?.name ?? "",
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

/** Records a decision `passportCheckActions.decidePassportCheck` validated and encrypted. */
export const recordPassportDecision = internalMutation({
  args: {
    decision: passportCheckDecisionValidator,
    encryptedPayload: v.string(),
    expiryDate: v.optional(v.string()),
    /** Whether the reviewed set holds any field at all. */
    hasFields: v.boolean(),
    lastFour: v.optional(v.string()),
    passportNumberHash: v.optional(v.string()),
    reason: v.optional(passportCorrectionReasonValidator),
    revision: v.number(),
    travellerId: v.string(),
  },
  handler: async (ctx, args) => {
    const caller = await requirePassportTraveller(ctx, args.travellerId, PERMISSIONS.MANAGE_VISA);
    const { access, details: existing, traveller } = caller;
    const checkedBy = access.staffId;
    if (!(checkedBy && mayDecide(caller))) {
      throw new ConvexError("FORBIDDEN");
    }
    if (args.revision !== passportCheckRevision(existing)) {
      throw new ConvexError(STALE_CHECK);
    }
    if (!(existing || args.hasFields)) {
      throw new ConvexError(NOTHING_TO_CHECK);
    }
    const verified = args.decision === "verified";
    const duplicate = verified
      ? await duplicateOnJobCard(ctx, traveller, args.passportNumberHash)
      : null;
    if (duplicate) {
      throw new ConvexError(
        `${duplicate.fullName} on this Job Card has the same passport number. Correct one of them before marking this passport verified.`
      );
    }
    const now = Date.now();
    const checkRevision = nextPassportCheckRevision(existing, now);
    await savePassportDetails(ctx, {
      check: {
        checkedAt: now,
        checkedBy,
        checkReason: verified ? undefined : args.reason,
        checkRevision,
        checkStatus: args.decision,
        // A person has now settled what the scan could not.
        checkWarnings: verified ? undefined : existing?.checkWarnings,
      },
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
  returns: v.number(),
});
