import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { decryptPassportPayloadJson } from "../lib/passportPayloadCrypto";
import type { RuntimeObject } from "../lib/runtimeValues";
import { scheduleCrmMetricSync } from "./financeMetricSync";
import { pendingPassportCheck } from "./lib/passportCheckRules";
import {
  knownPassportFields,
  type PassportDetailField,
  passportFieldNames,
} from "./lib/passportFields";
import { sameTravellerName } from "./lib/travellerNames";
import { buildTravellerListSearchText, markListSearchDirty } from "./listSearch";

/**
 * The writes to a traveller's `passportDetails` and the copies of them on the traveller row. A
 * write that changes the details, the scan or the traveller's name resets the staff check; only the
 * check itself passes a decision.
 */

export async function passportDetailsOf(
  ctx: QueryCtx | MutationCtx,
  travellerId: Id<"travellers">
) {
  return await ctx.db
    .query("passportDetails")
    .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
    .unique();
}

/** The fields a stored payload holds, or null when it cannot be opened. */
export async function readPassportPayload(ciphertext: string) {
  const payload = await decryptPassportPayloadJson(ciphertext);
  return payload && knownPassportFields(payload);
}

const SPACES = /\s+/g;
const INDIAN = new Set(["INDIA", "INDIAN"]);

/** One value as compared, so a re-import in another letter case is not a change. */
function comparable(field: PassportDetailField, value: string | undefined) {
  const text = (value ?? "").toUpperCase().replace(SPACES, field === "number" ? "" : " ");
  return field === "nationality" && INDIAN.has(text) ? "IND" : text;
}

/**
 * Whether storing the incoming payload would tell the CRM nothing new: every field it knows is
 * stored already with the same value. Such a write must leave the details alone, or it would
 * replace the fields it does not know with "unknown".
 */
export async function passportPayloadAddsNothing(stored: string, incoming: string) {
  const next = await readPassportPayload(incoming);
  if (!next) {
    return false;
  }
  const names = passportFieldNames(next);
  if (names.length === 0) {
    return true;
  }
  const current = await readPassportPayload(stored);
  return (
    current !== null &&
    names.every((field) => comparable(field, current[field]) === comparable(field, next[field]))
  );
}

/** Patches the traveller's copies of the passport state and keeps the list search in step. */
export async function patchPassportTraveller(
  ctx: MutationCtx,
  travellerId: Id<"travellers">,
  patch: Partial<Doc<"travellers">>
) {
  const traveller = await ctx.db.get("travellers", travellerId);
  if (!traveller) {
    throw new ConvexError("Invalid traveller id");
  }
  const job = await ctx.db.get("jobCards", traveller.jobCardId);
  const next = { ...traveller, ...patch };
  await ctx.db.patch("travellers", travellerId, {
    ...patch,
    listSearchText: buildTravellerListSearchText(next, {
      jobCode: job?.jobCode,
      travelBatchReference: next.travelBatchReference,
    }),
  });
  await markListSearchDirty(ctx, "travellers", String(travellerId));
  await scheduleCrmMetricSync(ctx, "travellers", String(travellerId));
}

type PassportCheck = Pick<
  Doc<"passportDetails">,
  "checkedAt" | "checkedBy" | "checkReason" | "checkStatus" | "checkWarnings"
> & { checkRevision: number };

/**
 * The encrypted details and the few facts about them that are stored in the clear. A write that
 * leaves `driveFileId` out says that the details do not come from a scan in Google Drive.
 */
export type StoredPassportDetails = Pick<
  Doc<"passportDetails">,
  "driveFileId" | "encryptedPayload" | "expiryDate" | "lastFour" | "passportNumberHash"
>;

/**
 * Ends the staff check when a write changes the traveller's name, because the check compared that
 * name with the passport too. The details and the scan's warnings stay; the check goes back to
 * pending, and its revision grows, so a decision made on the old name is refused as well. Every
 * write of a traveller's name calls this and adds what it returns to its own traveller patch.
 */
export async function endPassportCheckOnRename(
  ctx: MutationCtx,
  travellerId: Id<"travellers">,
  patch: RuntimeObject
) {
  const traveller = await ctx.db.get("travellers", travellerId);
  if (!traveller || sameTravellerName(traveller, { ...traveller, ...patch })) {
    return {};
  }
  const details = await passportDetailsOf(ctx, travellerId);
  if (details) {
    await ctx.db.patch("passportDetails", details._id, {
      ...pendingPassportCheck(details, Date.now()),
      checkWarnings: details.checkWarnings,
    });
  }
  return { passportCheckStatus: details ? ("pending" as const) : undefined };
}

/** Writes one traveller's details (and scan file, when given) and resets or records the check. */
export async function savePassportDetails(
  ctx: MutationCtx,
  input: {
    /** The staff decision; absent for every other write, which leaves the check pending. */
    check?: PassportCheck;
    createdBy: string;
    details: StoredPassportDetails;
    existing: Doc<"passportDetails"> | null;
    file?: { fileName: string; mimeType: string; storageId: Id<"_storage"> };
    now: number;
    travellerId: Id<"travellers">;
    warnings?: Doc<"passportDetails">["checkWarnings"];
  }
) {
  const { createdBy, details, existing, file, now, travellerId, warnings } = input;
  const check = input.check ?? { ...pendingPassportCheck(existing, now), checkWarnings: warnings };
  const row = {
    driveFileId: details.driveFileId,
    encryptedPayload: details.encryptedPayload,
    expiryDate: details.expiryDate,
    lastFour: details.lastFour,
    passportNumberHash: details.passportNumberHash,
    ...file,
    ...check,
    status: "Received",
    updatedAt: now,
  };
  if (existing) {
    await ctx.db.patch("passportDetails", existing._id, row);
  } else {
    await ctx.db.insert("passportDetails", { ...row, createdAt: now, createdBy, travellerId });
  }
  await patchPassportTraveller(ctx, travellerId, {
    hasPassportScan: Boolean(file ?? existing?.storageId),
    passportCheckStatus: check.checkStatus ?? "pending",
    passportExpiryDate: details.expiryDate,
    passportStatus: "Received",
    updatedAt: now,
  });
}
