import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { isPlainValue } from "../lib/keyedHashFormat";
import {
  decryptPassportPayloadJson,
  hashPassportNumber,
  plainTextHash,
} from "../lib/passportPayloadCrypto";
import { propertiesWhen, type RuntimeObject } from "../lib/runtimeValues";
import { scheduleCrmMetricSync } from "./financeMetricSync";
import {
  type E2eOwnershipActor,
  insertWithE2eOwnership,
  patchWithE2eOwnership,
} from "./lib/e2eOwnership";
import { pendingPassportCheck } from "./lib/passportCheckRules";
import {
  type ArrivingPassportDetails,
  arrivingPassportDetails,
  comparedPassportNumber,
  knownPassportFields,
  mergedPassportFields,
  PASSPORT_DETAIL_FIELDS,
  type PassportDetailField,
  type PassportFields,
  passportFieldNames,
  passportFieldWords,
  passportLastFour,
  passportNumberWithDashes,
} from "./lib/passportFields";
import { holdsPassport, passportCopies } from "./lib/passportThere";
import { sameTravellerName } from "./lib/travellerNames";
import { buildTravellerListSearchText, markListSearchDirty } from "./listSearch";
import { normalizePassportExpiryDate } from "./passportExpiry";
import { keepOldValue, oldValue } from "./personalHashKept";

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

/** The hash and the last four as they were made before: of any text, dashes and all. */
export async function numberFactsBefore(number: string) {
  const dashed = passportNumberWithDashes(number);
  return { lastFour: dashed.slice(-4), passportNumberHash: await plainTextHash(dashed) };
}

/**
 * Keeps what the code of before would have stored beside the number of these details. Every write of
 * `passportNumberHash` and `lastFour` calls it, with the record as it was.
 */
export async function keepNumberBefore(
  ctx: MutationCtx,
  passportId: Id<"passportDetails">,
  existing: Doc<"passportDetails"> | null,
  { encryptedPayload, lastFour, passportNumberHash }: StoredPassportDetails
) {
  const [fields, saved, kept] = await Promise.all([
    readPassportPayload(encryptedPayload),
    existing ? readPassportPayload(existing.encryptedPayload) : null,
    oldValue(ctx, "passports", passportId),
  ]);
  if (!fields) {
    return;
  }
  const { number } = fields;
  const isSameNumber = existing !== null && saved !== null && saved.number === number;
  const isPlain = existing?.passportNumberHash && isPlainValue(existing.passportNumberHash);
  // The first stored value survives as long as the number does.
  const stillTrue =
    kept?.before ??
    (isPlain && existing
      ? { lastFour: existing.lastFour, passportNumberHash: existing.passportNumberHash }
      : undefined);
  const made = number ? await numberFactsBefore(number) : {};
  await keepOldValue(ctx, "passports", passportId, {
    after: { lastFour, passportNumberHash },
    before: (isSameNumber ? stillTrue : undefined) ?? made,
  });
}

/** The hash of the number a stored payload holds, however the number was hashed beside it. */
export async function payloadNumberHash(ciphertext: string) {
  const number = (await readPassportPayload(ciphertext))?.number;
  return comparedPassportNumber(number) ? await hashPassportNumber(number ?? "") : undefined;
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
  await patchWithE2eOwnership(ctx, "travellers", travellerId, {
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
  "checkedAt" | "checkedBy" | "checkedByName" | "checkReason" | "checkStatus" | "checkWarnings"
> & { checkRevision: number };

/**
 * The encrypted details and the few facts about them that are stored in the clear. A write that
 * leaves `driveFileId` out says that the details do not come from a scan in Google Drive.
 */
export type StoredPassportDetails = Pick<
  Doc<"passportDetails">,
  "driveFileId" | "encryptedPayload" | "expiryDate" | "lastFour" | "passportNumberHash"
>;

/** What is stored for these fields: the payload, and the few facts lists and searches need. */
export async function storedDetailsOf(
  encryptedPayload: string,
  fields: PassportFields,
  driveFileId: string | undefined
): Promise<StoredPassportDetails> {
  const number = comparedPassportNumber(fields.number);
  return {
    driveFileId,
    encryptedPayload,
    expiryDate: normalizePassportExpiryDate(fields.expiryDate),
    lastFour: number ? passportLastFour(number) : undefined,
    passportNumberHash: number ? await hashPassportNumber(number) : undefined,
  };
}

/**
 * What arriving details do to a traveller's record. `needsMerge` writes nothing yet: only a Node
 * action can encrypt, so it merges the two payloads and asks again. `message` tells staff about
 * details that were saved already, by field name and never by value.
 */
export type PassportWritePlan =
  | { kind: "needsMerge"; message?: string; storedPayload: string }
  | {
      details: StoredPassportDetails;
      /** The fields that arrived with another value and were left out. */
      differs?: PassportDetailField[];
      kind: "keep" | "save";
      message?: string;
      warnings?: Doc<"passportDetails">["checkWarnings"];
    }
  | { kind: "unreadable"; message: string };

const UNREADABLE_DETAILS_MESSAGE =
  "The saved passport details cannot be opened, so this row's were not added. Open the passport check and enter them there.";

function arrivingDetailsMessage(arriving: ArrivingPassportDetails, isVerified: boolean) {
  switch (arriving.kind) {
    case "keep":
      return `The ${isVerified ? "verified" : "saved"} passport details stay as they are. This row has a different ${passportFieldWords(arriving.differs)}.`;
    case "merge":
      return `This row changes the saved ${passportFieldWords(arriving.differs)}. The passport then needs a staff check.`;
    case "replace":
      return "This row has another passport number, so its details replace the saved ones. The passport then needs a staff check.";
    case "same":
      return;
    default: {
      const unhandled: never = arriving;
      return unhandled;
    }
  }
}

/** Whether a payload holds exactly these fields, so what is written is what was decided here. */
async function holdsExactly(payload: string | undefined, fields: PassportFields) {
  const held = payload ? await readPassportPayload(payload) : null;
  return held !== null && PASSPORT_DETAIL_FIELDS.every((field) => held[field] === fields[field]);
}

/**
 * Decides, before anything is written, what details from a sheet or beside an upload do to the
 * stored record (`arrivingPassportDetails`). `verified` says whether a person's check protects the
 * stored ones from this write. A merged payload is taken only when it holds the very fields this
 * transaction merges, so a record that changed since the action read it is merged again.
 */
export async function planPassportWrite(input: {
  existing: Doc<"passportDetails"> | null;
  incoming: StoredPassportDetails;
  /** Fields already read from `incoming.encryptedPayload`, null when it cannot be opened. */
  incomingFields?: PassportFields | null;
  /** The saved details stay: they are not the last upload's, and nobody chose the sheet's. */
  keepsSaved?: boolean;
  mergedPayload?: string;
  verified: boolean;
}): Promise<PassportWritePlan> {
  const { existing, incoming, mergedPayload, verified } = input;
  if (!existing) {
    return { details: incoming, kind: "save" };
  }
  const [fields, stored] = await Promise.all([
    input.incomingFields === undefined
      ? readPassportPayload(incoming.encryptedPayload)
      : Promise.resolve(input.incomingFields),
    readPassportPayload(existing.encryptedPayload),
  ]);
  // A record from before the number was stored in this form gets its facts with the first write.
  const kept = stored
    ? await storedDetailsOf(existing.encryptedPayload, stored, existing.driveFileId)
    : existing;
  if (fields && passportFieldNames(fields).length === 0) {
    return { details: kept, kind: "keep", warnings: existing.checkWarnings };
  }
  if (!(fields && stored)) {
    return { kind: "unreadable", message: UNREADABLE_DETAILS_MESSAGE };
  }
  const arriving = arrivingPassportDetails({
    incoming: fields,
    keepsSaved: input.keepsSaved,
    stored,
    verified,
  });
  // Filling in a record that held no details changes nothing staff saved.
  const message =
    passportFieldNames(stored).length > 0
      ? arrivingDetailsMessage(arriving, existing.checkStatus === "verified")
      : undefined;
  if (arriving.kind === "same" || arriving.kind === "keep") {
    return {
      details: kept,
      differs: arriving.kind === "keep" ? arriving.differs : undefined,
      kind: "keep",
      message,
      warnings: existing.checkWarnings,
    };
  }
  if (arriving.kind === "replace") {
    return { details: incoming, kind: "save", message };
  }
  const merged = mergedPassportFields(stored, fields);
  const incomingHoldsMerged =
    input.incomingFields === undefined
      ? await holdsExactly(incoming.encryptedPayload, merged)
      : PASSPORT_DETAIL_FIELDS.every((field) => fields[field] === merged[field]);
  if (incomingHoldsMerged) {
    return {
      details: await storedDetailsOf(incoming.encryptedPayload, merged, existing.driveFileId),
      kind: "save",
      message,
      warnings: existing.checkWarnings,
    };
  }
  if (mergedPayload && (await holdsExactly(mergedPayload, merged))) {
    return {
      details: await storedDetailsOf(mergedPayload, merged, existing.driveFileId),
      kind: "save",
      message,
      warnings: existing.checkWarnings,
    };
  }
  return { kind: "needsMerge", message, storedPayload: existing.encryptedPayload };
}

/**
 * Ends the staff check when a write changes the traveller's name, because the check compared that
 * name with the passport too. The details and the scan's warnings stay; the check goes back to
 * pending, and its revision grows, so a decision made on the old name is refused as well. Every
 * write of a traveller's name calls this and adds what it returns to its own traveller patch.
 */
export async function endPassportCheckOnRename(
  ctx: MutationCtx,
  travellerId: Id<"travellers">,
  patch: RuntimeObject,
  actor?: E2eOwnershipActor
) {
  const traveller = await ctx.db.get("travellers", travellerId);
  if (!traveller || sameTravellerName(traveller, { ...traveller, ...patch })) {
    return {};
  }
  const details = await passportDetailsOf(ctx, travellerId);
  if (details) {
    await patchWithE2eOwnership(
      ctx,
      "passportDetails",
      details._id,
      {
        ...pendingPassportCheck(details, Date.now()),
        checkWarnings: details.checkWarnings,
      },
      actor
    );
  }
  return { passportCheckStatus: details ? ("pending" as const) : undefined };
}

const FILES_OF_ONE = 50;

/**
 * The details of this traveller are others now, or checked. Whoever still has the dropped file they
 * came from on a screen looks at something old, so its revision moves on.
 */
async function filesChanged(ctx: MutationCtx, travellerId: Id<"travellers">) {
  const files = await ctx.db
    .query("tripPassportFiles")
    .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
    .take(FILES_OF_ONE);
  await Promise.all(
    files.map(({ _id, revision }) =>
      ctx.db.patch("tripPassportFiles", _id, { revision: revision + 1 })
    )
  );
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
    await patchWithE2eOwnership(ctx, "passportDetails", existing._id, row);
  }
  const passportId =
    existing?._id ??
    (await insertWithE2eOwnership(ctx, "passportDetails", {
      ...row,
      createdAt: now,
      createdBy,
      travellerId,
    }));
  await keepNumberBefore(ctx, passportId, existing, details);
  const { isThere, marks } = await passportCopies({
    ...details,
    storageId: file?.storageId ?? existing?.storageId,
  });
  // Without one the word stays as somebody set it, unless the passport it spoke of is gone now.
  const wasThere = existing !== null && (await holdsPassport(existing));
  await patchPassportTraveller(ctx, travellerId, {
    hasPassportScan: Boolean(file ?? existing?.storageId),
    passportCheckStatus: check.checkStatus ?? "pending",
    ...marks,
    passportExpiryDate: details.expiryDate,
    ...propertiesWhen(isThere || wasThere, () => ({
      passportStatus: isThere ? "Received" : "Pending",
    })),
    updatedAt: now,
  });
  await filesChanged(ctx, travellerId);
}
