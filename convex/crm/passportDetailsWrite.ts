import type { WithoutSystemFields } from "convex/server";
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
import {
  isSamePassport,
  passportCheckRevision,
  pendingPassportCheck,
} from "./lib/passportCheckRules";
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
import type { PortalAccess } from "./lib/staffAccess";
import { sameTravellerName } from "./lib/travellerNames";
import { withoutIdleTime } from "./lib/unchangedRow";
import { buildTravellerListSearchText, markListSearchDirty } from "./listSearch";
import { normalizePassportExpiryDate } from "./passportExpiry";
import { keepOldValue, oldValue } from "./personalHashKept";
import { syncTravellerCounts } from "./tripCounts";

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
async function patchPassportTraveller(
  ctx: MutationCtx,
  travellerId: Id<"travellers">,
  patch: Partial<
    Pick<
      Doc<"travellers">,
      | "hasPassportScan"
      | "passportCheckStatus"
      | "passportDetailsOnly"
      | "passportExpiryDate"
      | "passportPictureMissing"
      | "passportStatus"
      | "updatedAt"
    >
  >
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
    const pending = pendingPassportCheck(details, Date.now());
    // The visa desk looked at the number and the dates, which stay.
    await moveVisaDeskNote(ctx, details, pending.checkRevision);
    await patchWithE2eOwnership(
      ctx,
      "passportDetails",
      details._id,
      {
        ...pending,
        checkWarnings: details.checkWarnings,
      },
      actor
    );
  }
  return { passportCheckStatus: details ? ("pending" as const) : undefined };
}

/** The row that says the visa desk checked somebody's passport, whether or not it still counts. */
const visaDeskRow = (ctx: QueryCtx | MutationCtx, travellerId: Id<"travellers">) =>
  ctx.db
    .query("passportVisaDeskChecks")
    .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
    .unique();

/** The visa desk's note, while it is about the passport as it is now. */
export async function visaDeskNoteOf(ctx: QueryCtx | MutationCtx, details: Doc<"passportDetails">) {
  const row = await visaDeskRow(ctx, details.travellerId);
  return row?.revision === passportCheckRevision(details) ? row : null;
}

/** Notes of one trip read at most. Whoever is beyond them stays on the list, which is the safe side. */
const NOTES_OF_TRIP = 1000;

/**
 * Whose passport on a trip the visa desk checked and nobody changed since. A trip without a note costs one
 * read, and each note the details it is about. Whether they still travel is for the caller, who knows them.
 */
export async function visaDeskChecked(ctx: QueryCtx, jobCardId: Id<"jobCards">) {
  const rows = await ctx.db
    .query("passportVisaDeskChecks")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .take(NOTES_OF_TRIP);
  const ids = await Promise.all(
    rows.map(async ({ revision, travellerId }) => {
      const details = await passportDetailsOf(ctx, travellerId);
      return details && passportCheckRevision(details) === revision ? travellerId : null;
    })
  );
  return new Set(ids.filter((id) => id !== null));
}

/** Notes that the visa desk checked this passport. The caller checked who may, and which passport it is. */
export async function saveVisaDeskNote(
  ctx: MutationCtx,
  note: WithoutSystemFields<Doc<"passportVisaDeskChecks">>
) {
  // One about an older passport makes room.
  await forgetVisaDeskNote(ctx, note.travellerId);
  await insertWithE2eOwnership(ctx, "passportVisaDeskChecks", note);
}

/** Takes the note off, or along with a passport or a person that goes. */
export async function forgetVisaDeskNote(ctx: MutationCtx, travellerId: Id<"travellers">) {
  const row = await visaDeskRow(ctx, travellerId);
  if (row) {
    await ctx.db.delete("passportVisaDeskChecks", row._id);
  }
}

/** Takes the note along to the next revision of the same passport. One that did not count goes. */
async function moveVisaDeskNote(
  ctx: MutationCtx,
  details: Doc<"passportDetails">,
  revision: number
) {
  const row = await visaDeskRow(ctx, details.travellerId);
  // `details` can be as they were before a new name moved the note on, in this same transaction.
  if (row && row.revision >= passportCheckRevision(details)) {
    await ctx.db.patch("passportVisaDeskChecks", row._id, { revision });
  } else if (row) {
    await ctx.db.delete("passportVisaDeskChecks", row._id);
  }
}

/**
 * Every write of a number or a date asks here: the note goes along to the new revision while those stay
 * the same, and ends with any change of them, or when either set cannot be opened.
 */
async function endVisaDeskNoteOnChange(
  ctx: MutationCtx,
  {
    details,
    existing,
    travellerId,
  }: {
    details: StoredPassportDetails;
    existing: Doc<"passportDetails"> | null;
    travellerId: Id<"travellers">;
  },
  revision: number
) {
  const [before, after] = existing
    ? await Promise.all([
        readPassportPayload(existing.encryptedPayload),
        readPassportPayload(details.encryptedPayload),
      ])
    : [];
  if (existing && before && after && isSamePassport(before, after)) {
    await moveVisaDeskNote(ctx, existing, revision);
  } else {
    await forgetVisaDeskNote(ctx, travellerId);
  }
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

/** What is known about a passport on its holder's own row, all of it gone. */
const NO_PASSPORT = {
  hasPassportScan: false,
  passportCheckStatus: undefined,
  passportDetailsOnly: undefined,
  passportExpiryDate: undefined,
  passportPictureMissing: undefined,
} satisfies Partial<Doc<"travellers">>;

/** Takes the copies of a deleted passport off the traveller, and them out of the trip's numbers. */
export async function forgetPassportCopies(ctx: MutationCtx, travellerId: Id<"travellers">) {
  await ctx.db.patch("travellers", travellerId, NO_PASSPORT);
  await forgetVisaDeskNote(ctx, travellerId);
  await syncTravellerCounts(ctx, travellerId);
}

/** The same with the word staff read and the list's search. */
export async function travellerWithoutPassport(
  ctx: MutationCtx,
  travellerId: Id<"travellers">,
  passportStatus = "Pending"
) {
  await forgetVisaDeskNote(ctx, travellerId);
  await patchPassportTraveller(ctx, travellerId, {
    ...NO_PASSPORT,
    passportStatus,
    updatedAt: Date.now(),
  });
}

/** For the backfill: the day read from details that were saved without one. */
export async function saveReadExpiryDate(
  ctx: MutationCtx,
  { _id, travellerId }: Doc<"passportDetails">,
  expiryDate: string | undefined
) {
  await ctx.db.patch("passportDetails", _id, {
    expiryDate,
    updatedAt: Date.now(),
  });
  await forgetVisaDeskNote(ctx, travellerId);
  await ctx.db.patch("travellers", travellerId, {
    passportExpiryDate: expiryDate,
  });
  await syncTravellerCounts(ctx, travellerId);
}

/**
 * The one write of a passport's number and dates. Every save ends here, so none of them can forget that
 * a change ends the visa desk's note.
 */
async function writeDetails(
  ctx: MutationCtx,
  {
    actor,
    check,
    createdBy,
    details,
    existing,
    more,
    now,
    travellerId,
  }: {
    actor?: E2eOwnershipActor;
    check: PassportCheck;
    createdBy: string;
    details: StoredPassportDetails;
    existing: Doc<"passportDetails"> | null;
    more?: Partial<
      Pick<Doc<"passportDetails">, "fileName" | "importedAt" | "mimeType" | "storageId">
    >;
    now: number;
    travellerId: Id<"travellers">;
  }
) {
  const row = {
    driveFileId: details.driveFileId,
    encryptedPayload: details.encryptedPayload,
    expiryDate: details.expiryDate,
    lastFour: details.lastFour,
    passportNumberHash: details.passportNumberHash,
    ...more,
    ...check,
    status: "Received",
    updatedAt: now,
  };
  if (existing) {
    await patchWithE2eOwnership(ctx, "passportDetails", existing._id, row, actor);
  }
  const passportId =
    existing?._id ??
    (await insertWithE2eOwnership(
      ctx,
      "passportDetails",
      { ...row, createdAt: now, createdBy, travellerId },
      actor
    ));
  await keepNumberBefore(ctx, passportId, existing, details);
  await endVisaDeskNoteOnChange(ctx, { details, existing, travellerId }, check.checkRevision);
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
  // Without one the word stays as somebody set it, unless the passport it spoke of is gone now.
  const [{ isThere, marks }, wasThere] = await Promise.all([
    passportCopies({ ...details, storageId: file?.storageId ?? existing?.storageId }),
    existing !== null && holdsPassport(existing),
    writeDetails(ctx, { check, createdBy, details, existing, more: file, now, travellerId }),
  ]);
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

/** What one row of a sheet does to its guest's passport, planned before anything is written. */
export interface ImportedPassport {
  existing: Doc<"passportDetails"> | null;
  plan: PassportWritePlan;
}

/** Saves the passport of one row of a sheet, as it was planned. */
export async function saveImportedPassport(
  ctx: MutationCtx,
  {
    access,
    now,
    passport: { existing, plan },
    travellerId,
  }: {
    access: PortalAccess;
    now: number;
    passport: ImportedPassport;
    travellerId: Id<"travellers">;
  }
) {
  const actor = { authUserId: access.authUserId };
  const saved = plan.kind === "save" ? plan.details : null;
  // Details the sheet says again are the last upload's own, unless a person settled them.
  const importedAt =
    existing && !existing.checkStatus && plan.kind === "keep" && !plan.differs
      ? existing.updatedAt
      : existing?.importedAt;
  if (plan.kind === "save") {
    await writeDetails(ctx, {
      actor,
      check: { ...pendingPassportCheck(existing, now), checkWarnings: plan.warnings },
      createdBy: access.authUserId ?? "unknown",
      details: plan.details,
      existing,
      more: { importedAt: now },
      now,
      travellerId,
    });
  } else if (
    existing &&
    plan.kind === "keep" &&
    (plan.details.passportNumberHash !== existing.passportNumberHash ||
      plan.details.lastFour !== existing.lastFour ||
      importedAt !== existing.importedAt)
  ) {
    const { lastFour, passportNumberHash } = plan.details;
    await patchWithE2eOwnership(
      ctx,
      "passportDetails",
      existing._id,
      { importedAt, lastFour, passportNumberHash },
      actor
    );
    await keepNumberBefore(ctx, existing._id, existing, plan.details);
  }
  // What the saved details say. Details that stay as they are keep their picture and its scan.
  const copies =
    "details" in plan
      ? await passportCopies({ ...plan.details, storageId: existing?.storageId })
      : null;
  const guest = await ctx.db.get("travellers", travellerId);
  await patchWithE2eOwnership(
    ctx,
    "travellers",
    travellerId,
    withoutIdleTime(guest ?? {}, {
      ...propertiesWhen(saved, () => ({
        passportCheckStatus: "pending",
        ...copies?.marks,
        passportExpiryDate: saved?.expiryDate,
      })),
      // Details without a number are no passport yet, so the status stays.
      ...propertiesWhen(copies?.isThere ?? true, () => ({
        passportStatus: "Received",
      })),
      updatedAt: now,
    }),
    actor
  );
}
