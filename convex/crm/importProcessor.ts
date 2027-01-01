import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { endInviteOnPhoneChange } from "../customerTripInvites";
import { failureName } from "../lib/failureName";
import { savedPhone } from "../lib/guestContacts";
import { resolveRoomCategory, resolveTravellerRoomFields } from "../lib/roomTypes";
import type { RuntimeObject, RuntimeValue } from "../lib/runtimeValues";
import { propertiesWhen } from "../lib/runtimeValues";
import {
  currentNumberHash,
  importKeysOf,
  keyOfBefore,
  passportHashesOf,
} from "./earlierImportValues";
import { scheduleCrmMetricSync } from "./financeMetricSync";
import {
  addedMessage,
  ChangedSinceCheck,
  goneMessage,
  otherPersonMessage,
  passportChangedMessage,
} from "./importLateUpload";
import type { InternalPassengerImportRow } from "./importRows";
import {
  fingerprint,
  hasOtherName,
  importedValuesAfter,
  isRenamedSince,
  keptMessage,
  type RowContext,
  settleRow,
  shownBefore,
  shownOf,
  type ValueDifference,
} from "./importSavedValues";
import {
  classifyImportError,
  publicImportErrorMessage,
  ROW_OUTSIDE_GROUP_MESSAGE,
} from "./importWorkerPolicy";
import { createActivity, jobCardRecordGrant, PERMISSIONS, type PortalAccess } from "./lib";
import { chooseWhatIsSaidAgain } from "./lib/changeMarks";
import { insertWithE2eOwnership, patchWithE2eOwnership } from "./lib/e2eOwnership";
import { stillNotRecorded } from "./lib/notRecordedFields";
import { pendingPassportCheck } from "./lib/passportCheckRules";
import { passportFieldNames, passportFieldWords } from "./lib/passportFields";
import { passportCopies } from "./lib/passportThere";
import { writtenRoom } from "./lib/roomText";
import { normalizeEmail } from "./lib/staffAccess";
import {
  fullNameKey,
  namesAfterRow,
  sameTravellerName,
  sheetNameKeys,
  storedNameKeys,
  type TravellerNames,
} from "./lib/travellerNames";
import { withoutIdleTime } from "./lib/unchangedRow";
import { buildTravellerListSearchText, markListSearchDirty } from "./listSearch";
import {
  endPassportCheckOnRename,
  keepNumberBefore,
  type PassportWritePlan,
  passportDetailsOf,
  planPassportWrite,
  readPassportPayload,
} from "./passportDetailsWrite";
import { keepOldValue, oldValue } from "./personalHashKept";
import { insertImportedPnr, syncPnrSeatsAfterImport } from "./pnrCommands";
import { assertNewSeatsAreFree, seatClaim } from "./pnrSeatRules";
import { leaveRoomOfGroup } from "./roomPlaces";
import { syncTravellerTicketStatus } from "./ticketStatusPolicy";
import {
  isPnrInGroup,
  type TravellerGroupScope,
  travellerInGroupScope,
} from "./tourManagerGroupScope";
import { logParentalConsentChange, parentalConsentDecisionFor } from "./travellerGuardianConsent";
import { minorReferenceDate, resolveMinorStatus } from "./travellerGuardianPolicy";

/** Shown on the import row when the sheet says consent was received for a non-minor. */
const CONSENT_IGNORED_MESSAGE =
  "Parental consent was not saved, because this traveller is not recorded as a minor.";
/** Shown when the importer may not edit travellers, so the consent column cannot apply. */
const CONSENT_NOT_PERMITTED_MESSAGE =
  "Parental consent was not saved. Only staff who can edit travellers can change it.";

/** The row is saved; the PNR is not this group's to change, so its blank details were not filled. */
export const PNR_LEFT_MESSAGE = "The PNR details were left as they were.";

/** The row is saved; the check compared the old name with the passport. */
const RENAME_ENDS_CHECK_MESSAGE =
  "This row changes the guest's name, surname or given names, so staff must check the passport again.";

/**
 * The row changes some of the guest's saved passport details, and nothing is written yet: the
 * import action has to merge the two payloads first, because only it can encrypt.
 */
export class PassportMergeNeeded extends Error {
  readonly storedPayload: string;

  constructor(storedPayload: string) {
    super("The row's passport details have to be merged with the saved ones first");
    this.name = "PassportMergeNeeded";
    this.storedPayload = storedPayload;
  }
}

export interface TravellerDoc {
  _id: Id<"travellers">;
  email?: string;
  fullName: string;
  hotelAllocation?: string;
  importKey?: string;
  jobCardId: Id<"jobCards">;
  notRecordedFields?: Doc<"travellers">["notRecordedFields"];
  travelBatchId?: Id<"travelBatches">;
  visaStatus?: string;
  [key: string]: RuntimeValue;
}

export interface TravellerMatchIndex {
  byImportKey: Map<string, TravellerDoc>;
  byNormalizedName: Map<string, TravellerDoc>;
  byPassportHash: Map<string, TravellerDoc>;
}

/** What told a row's guest apart: the passport number, the import key, or only the name. */
export type TravellerMatchBasis = "importKey" | "name" | "passport";

interface TravellerMatchRow extends Pick<InternalPassengerImportRow, "earlier"> {
  fullName: string;
  importKey?: string;
  passportNumberHash?: string;
  passportNumberSpacedHash?: string;
}

interface TravelBatchSelection {
  travelBatchId?: string;
  travelBatchReference?: string;
}

/**
 * Passenger exports carry the whole roster, contact numbers and decrypted passport details,
 * so they need office access. A Tour Manager-only grant reads its own group through the
 * traveller list instead (owner decision, 6 Nov 2026).
 */
export async function getOfficeVisibleJob(
  ctx: QueryCtx,
  access: PortalAccess,
  jobCardId: Id<"jobCards">
) {
  const job = await ctx.db.get("jobCards", jobCardId);
  const linkedQuery = job?.queryId ? await ctx.db.get("queries", job.queryId) : null;
  if (!(job && jobCardRecordGrant(access, job, linkedQuery) === "office")) {
    return null;
  }
  return job;
}

const NOT_KEY_TEXT = /[^a-z0-9]+/g;
const keyText = (value: string) => value.toLowerCase().replace(NOT_KEY_TEXT, "");

/** Whether a row's import key says no more than its name: no number, birth date or contact. */
export const isNameOnlyKey = ({
  fullName,
  importKey,
  importKeyIsName = keyText(importKey) === keyText(fullName),
}: {
  fullName: string;
  importKey: string;
  importKeyIsName?: boolean;
}) => importKeyIsName;

/**
 * Whether a row without a passport number means this guest by surname and given names, in either
 * order. A sheet writes the surname first, and a guest may be stored the other way round.
 */
export function fitsByNameParts(
  row: Pick<
    InternalPassengerImportRow,
    "fullName" | "givenName" | "passportNumberHash" | "surname"
  >,
  guest: TravellerNames
) {
  const keys = storedNameKeys(guest);
  return !row.passportNumberHash && sheetNameKeys(row).some((key) => keys.has(key));
}

export function findTravellerMatchInIndex(
  index: TravellerMatchIndex,
  row: TravellerMatchRow
): TravellerDoc | null {
  for (const passportHash of passportHashesOf(row)) {
    const byPassport = index.byPassportHash.get(passportHash);
    if (byPassport) {
      return byPassport;
    }
  }
  for (const importKey of importKeysOf(row)) {
    const byImportKey = index.byImportKey.get(importKey);
    if (byImportKey) {
      return byImportKey;
    }
  }
  return index.byNormalizedName.get(fullNameKey(row)) ?? null;
}

export function summarizeRoomTypesFromRows(rows: Array<{ roomType?: string }>) {
  const summary: Record<string, number> = {};
  for (const row of rows) {
    const roomType = row.roomType?.trim();
    if (!roomType) {
      continue;
    }
    summary[roomType] = (summary[roomType] ?? 0) + 1;
  }
  return summary;
}

function registerTravellerInIndex(index: TravellerMatchIndex, traveller: TravellerDoc) {
  if (traveller.importKey) {
    index.byImportKey.set(traveller.importKey, traveller);
  }
  index.byNormalizedName.set(fullNameKey(traveller), traveller);
}

function includeText(value: string | undefined): value is string {
  return value !== undefined && value.trim() !== "";
}

function assertRowInGroup(scope: TravellerGroupScope, row: { travelBatchId?: string }) {
  if (!travellerInGroupScope(scope, row)) {
    throw new ConvexError(ROW_OUTSIDE_GROUP_MESSAGE);
  }
}

/** The key an imported flight is saved under, from its sheet and its position there. */
export const flightGroupImportKey = (sheet: string, groupIndex: number) =>
  `${sheet.trim().toLowerCase()}|${groupIndex}`;

/** Whether staff or a sheet mean this Travel Batch by its reference or its code. */
export function isBatchNamed(batch: Doc<"travelBatches">, name: string) {
  const key = name.trim().toLowerCase();
  return [batch.batchReference, batch.batchCode]
    .filter(Boolean)
    .some((value) => String(value).trim().toLowerCase() === key);
}

/** The Job Card's Travel Batch of this name or code. */
async function travelBatchNamed(ctx: QueryCtx, jobCardId: Id<"jobCards">, name: string) {
  const batches = await ctx.db
    .query("travelBatches")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .collect();
  return batches.find((batch) => isBatchNamed(batch, name));
}

/**
 * The Travel Batch a guest row puts its guest in; an empty cell says nothing. A traveller master may
 * name one that the Job Card does not have yet: its guest is saved without, and the preview says which.
 */
export async function rowTravelBatch(
  ctx: QueryCtx,
  jobCardId: Id<"jobCards">,
  row: InternalPassengerImportRow
) {
  const reference = row.travelBatchReference?.trim();
  if (row.importKind === "traveller" && reference && !row.travelBatchId?.trim()) {
    return (await travelBatchNamed(ctx, jobCardId, reference)) ?? null;
  }
  const id = await resolveImportTravelBatchId(ctx, jobCardId, row);
  return id ? await ctx.db.get("travelBatches", id) : null;
}

/** What the rule for saved values needs to know beside the row and its guest. */
async function rowContextOf(
  ctx: QueryCtx,
  row: InternalPassengerImportRow,
  guest: Doc<"travellers"> | null,
  job: Doc<"jobCards">,
  travelBatch: Doc<"travelBatches"> | null
): Promise<RowContext> {
  const visaRecord =
    guest && row.importKind === "visa"
      ? await ctx.db
          .query("visaRecords")
          .withIndex("by_travellerId", (q) => q.eq("travellerId", guest._id))
          .first()
      : null;
  return {
    isMinor: resolveMinorStatus(
      { ageYears: row.ageYears, birthDate: row.birthDate, minorStatus: row.minorStatus },
      minorReferenceDate(travelBatch?.travelStartDate, job.travelStartDate, Date.now())
    ),
    travelBatchReference: travelBatch?.batchReference ?? "",
    visaNotes: visaRecord?.notes ?? "",
  };
}

/** The saved passport as one value of the guest: a check or an edit since the preview shows in it. */
const PASSPORT = "passport";
const passportSeen = (existing: Doc<"passportDetails"> | null) =>
  fingerprint(String(existing?.updatedAt ?? ""));

function passportDifference(
  row: InternalPassengerImportRow,
  existing: Doc<"passportDetails"> | null,
  plan: PassportWritePlan | null
): ValueDifference | null {
  const differs = plan?.kind === "keep" ? plan.differs : undefined;
  if (!differs) {
    return null;
  }
  const hasOtherNumber = differs.includes("number");
  return {
    field: PASSPORT,
    label: hasOtherNumber ? "Passport number" : `Passport ${passportFieldWords(differs)}`,
    saved: hasOtherNumber ? `****${existing?.lastFour ?? ""}` : "",
    seen: passportSeen(existing),
    sheet: hasOtherNumber ? `****${row.passportLastFour ?? ""}` : "",
  };
}

/** What the list shows of a guest whom the row adds. */
export async function savedByNewRow(
  ctx: QueryCtx,
  jobCardId: Id<"jobCards">,
  row: InternalPassengerImportRow
) {
  const travelBatch = await rowTravelBatch(ctx, jobCardId, row).catch(() => null);
  return {
    roomType: row.roomType ?? "Twin",
    travelBatchCode: travelBatch?.batchCode ?? "",
    travelHub: trimmed(row.travelHub),
  };
}

/** What a row does to a guest who is there already, for the preview. */
export async function previewUpdate(
  ctx: QueryCtx,
  row: InternalPassengerImportRow,
  guest: Doc<"travellers">,
  job: Doc<"jobCards">,
  passport: Doc<"passportDetails"> | null
) {
  // The import refuses a row whose Travel Batch is not there; the preview shows the rest of it.
  const travelBatch = await rowTravelBatch(ctx, job._id, row).catch(() => null);
  const context = await rowContextOf(ctx, row, guest, job, travelBatch);
  const settled = await settleRow(row, guest, context, row.choice);
  const plan = await planImportedPassport(settled.row, passport);
  const ofPassport = passportDifference(row, passport, plan);
  const { changedSince, follows, stays, taken } = settled.differences;
  const given = settled.keepsBatch ? null : travelBatch;
  const patch = travellerPatchForImport(settled.row, guest, job, Date.now(), given?._id, given);
  return {
    changes: follows,
    check: { ...shownOf(row, guest, context), [PASSPORT]: passportSeen(passport) },
    differences: [...stays, ...changedSince, ...(ofPassport ? [ofPassport] : [])],
    isNews: settled.isNews || (plan !== null && plan.kind !== "keep" && plan.kind !== "unreadable"),
    message: [
      keptMessage(guest, { changedSince: [], follows: [], stays: [], taken }),
      importedPassportMessage(
        settled.row,
        guest,
        passport,
        // The list of differences says it already, but for a check that ends or a verified passport.
        ofPassport && passport?.checkStatus !== "verified" ? null : plan
      ),
    ]
      .filter(Boolean)
      .join(" "),
    /** What the list shows of the guest after the upload, as long as the saved values stay. */
    saved: {
      roomType: String(patch.roomType ?? guest.roomType),
      travelBatchCode: String(patch.travelBatchCode ?? guest.travelBatchCode ?? ""),
      travelHub: String(patch.travelHub ?? guest.travelHub ?? ""),
    },
  };
}

const OTHER_GROUP_MESSAGE = "Travel Batch must belong to the selected Job Card";

export async function resolveImportTravelBatchId(
  ctx: QueryCtx,
  jobCardId: Id<"jobCards">,
  row: TravelBatchSelection
): Promise<Id<"travelBatches"> | undefined> {
  const rawId = String(row.travelBatchId ?? "").trim();
  if (rawId) {
    const travelBatchId = ctx.db.normalizeId("travelBatches", rawId);
    if (!travelBatchId) {
      throw new ConvexError(OTHER_GROUP_MESSAGE);
    }
    const batch = await ctx.db.get("travelBatches", travelBatchId);
    if (!batch || String(batch.jobCardId) !== String(jobCardId)) {
      throw new ConvexError(OTHER_GROUP_MESSAGE);
    }
    return travelBatchId;
  }

  const reference = String(row.travelBatchReference ?? "").trim();
  if (!reference) {
    return;
  }
  const match = await travelBatchNamed(ctx, jobCardId, reference);
  if (!match) {
    throw new ConvexError(
      `Travel Batch not found for ${reference}. Add it to the Job Card or correct the sheet, then import again.`
    );
  }
  return match._id;
}

/** The passenger export joins a guest's PNRs, and their ticket numbers, into one cell with ` / `. */
function codesInCell(value: string | undefined) {
  const byKey = new Map<string, string>();
  for (const raw of (value ?? "").split("/")) {
    const part = raw.trim();
    if (part) {
      byKey.set(part.toUpperCase(), part);
    }
  }
  return [...byKey.values()];
}

interface TicketingEntry {
  fare: string;
  kind: "Domestic" | "International";
  pnrCode: string;
  ticketNumber: string;
  /** The ticket numbers of a cell that does not say which PNR each one is on. */
  unmatchedNumbers?: string;
  vendor: string;
}

const ticketNumberKey = (ticketNumber = "") => ticketNumber.trim().toLowerCase();

/** One entry per PNR in the cell, each with its own number where the two cells pair up. */
function entriesOfJourney(
  journey: Pick<TicketingEntry, "fare" | "kind" | "vendor">,
  pnrCell: string | undefined,
  numberCell: string | undefined,
  tickets: Doc<"tickets">[]
): TicketingEntry[] {
  const pnrCodes = codesInCell(pnrCell);
  const wholeCell = (numberCell ?? "").trim();
  // Staff may have typed two numbers on one ticket themselves: then the cell is that ticket's own.
  const isOneTicket = tickets.some(
    ({ ticketNumber }) => ticketNumberKey(ticketNumber) === ticketNumberKey(wholeCell)
  );
  const numbers = isOneTicket ? [wholeCell].filter(Boolean) : codesInCell(wholeCell);
  if (pnrCodes.length <= 1) {
    const [pnrCode = ""] = pnrCodes;
    return (numbers.length > 0 ? numbers : [""]).map((ticketNumber) => ({
      ...journey,
      pnrCode,
      ticketNumber,
    }));
  }
  if (numbers.length === pnrCodes.length) {
    return pnrCodes.map((pnrCode, index) => ({
      ...journey,
      pnrCode,
      ticketNumber: numbers[index] ?? "",
    }));
  }
  return pnrCodes.map((pnrCode) => ({
    ...journey,
    pnrCode,
    ticketNumber: "",
    unmatchedNumbers: wholeCell,
  }));
}

function ticketingEntries(
  row: InternalPassengerImportRow,
  tickets: Doc<"tickets">[]
): TicketingEntry[] {
  const ticketing = row.ticketing ?? {};
  return [
    ...entriesOfJourney(
      {
        fare: String(ticketing.internationalFare ?? "").trim(),
        kind: "International",
        vendor: String(ticketing.internationalVendor ?? "").trim(),
      },
      ticketing.internationalPnr,
      "",
      tickets
    ),
    ...entriesOfJourney(
      {
        fare: "",
        kind: "Domestic",
        vendor: String(ticketing.domesticVendor ?? "").trim(),
      },
      ticketing.domesticPnr,
      ticketing.domesticTicket,
      tickets
    ),
  ].filter((entry) => entry.pnrCode || entry.ticketNumber || entry.vendor || entry.fare);
}

/**
 * One code is one PNR on a Job Card, also when a sheet gives it for both journeys. An older import
 * could save it twice, once for each journey: then the entry's own one counts.
 */
async function findPnrByCode(
  ctx: MutationCtx,
  jobCardId: Id<"jobCards">,
  { kind, pnrCode }: Pick<TicketingEntry, "kind" | "pnrCode">
) {
  const normalized = pnrCode.trim().toUpperCase();
  if (!normalized) {
    return null;
  }
  const rows = await ctx.db
    .query("pnrs")
    .withIndex("by_pnrCode", (q) => q.eq("pnrCode", normalized))
    .collect();
  const onJob = rows.filter((row) => String(row.jobCardId) === String(jobCardId));
  const ofJourney = onJob.find((row) =>
    [row.route, row.fareType].some((text) => text?.toLowerCase().includes(kind.toLowerCase()))
  );
  return ofJourney ?? onJob[0] ?? null;
}

async function upsertTicketingPnr(
  ctx: MutationCtx,
  {
    jobCardId,
    entry,
    access,
    initialTotalSeats,
    now,
    scope,
  }: {
    jobCardId: Id<"jobCards">;
    entry: TicketingEntry;
    access: PortalAccess;
    initialTotalSeats: number;
    now: number;
    scope: TravellerGroupScope;
  }
) {
  if (!entry.pnrCode) {
    return { leftAsIs: false, pnr: null };
  }
  const existing = await findPnrByCode(ctx, jobCardId, entry);
  const fareType = entry.fare ? `${entry.kind} fare ${entry.fare}` : entry.kind;
  if (existing) {
    const patch: RuntimeObject = { updatedAt: now };
    if (!existing.airline && entry.vendor) {
      patch.airline = entry.vendor;
    }
    if (!existing.route) {
      patch.route = entry.kind;
    }
    if (!existing.fareType && fareType) {
      patch.fareType = fareType;
    }
    const hasBlanksToFill = Object.keys(patch).length > 1;
    if (hasBlanksToFill && !(await isPnrInGroup(ctx, access, scope, existing))) {
      return { leftAsIs: true, pnr: existing };
    }
    if (hasBlanksToFill) {
      await patchWithE2eOwnership(ctx, "pnrs", existing._id, patch, {
        authUserId: access.authUserId,
      });
      await scheduleCrmMetricSync(ctx, "pnrs", String(existing._id), {
        authUserId: access.authUserId,
      });
    }
    return { leftAsIs: false, pnr: existing };
  }

  const pnrId = await insertImportedPnr(
    ctx,
    {
      airline: entry.vendor,
      fareType,
      jobCardId,
      pnrCode: entry.pnrCode,
      route: entry.kind,
      seats: initialTotalSeats,
    },
    now,
    { authUserId: access.authUserId }
  );
  return { leftAsIs: false, pnr: await ctx.db.get("pnrs", pnrId) };
}

async function upsertTicketingVendor(
  ctx: MutationCtx,
  {
    jobCardId,
    entry,
    access,
    now,
  }: {
    jobCardId: Id<"jobCards">;
    entry: TicketingEntry;
    access: PortalAccess;
    now: number;
  }
) {
  if (!entry.vendor) {
    return;
  }
  const rows = await ctx.db
    .query("vendors")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .collect();
  const type = `${entry.kind} Ticketing`;
  const existing = rows.find(
    (row) =>
      row.type.trim().toLowerCase() === type.toLowerCase() &&
      row.name.trim().toLowerCase() === entry.vendor.trim().toLowerCase()
  );
  if (existing) {
    await patchWithE2eOwnership(
      ctx,
      "vendors",
      existing._id,
      { updatedAt: now },
      { authUserId: access.authUserId }
    );
    return;
  }
  await insertWithE2eOwnership(
    ctx,
    "vendors",
    {
      contact: "",
      contractStatus: "",
      createdAt: now,
      createdBy: access.authUserId ?? "unknown",
      escalationMatrix: "",
      jobCardId,
      name: entry.vendor,
      notes: entry.pnrCode
        ? `Imported from ticketing PNR ${entry.pnrCode}`
        : "Imported ticketing vendor",
      paymentStatus: "",
      type,
      updatedAt: now,
    },
    { authUserId: access.authUserId }
  );
}

/**
 * The traveller's group ticket that an entry of the sheet means, out of those on its PNR that no
 * other entry means. An entry without a number means a ticket whose number staff typed in, too. An
 * entry with a number means the ticket with that number, or one without a number yet.
 */
function ticketOfEntry(
  tickets: Doc<"tickets">[],
  entry: TicketingEntry,
  entries: TicketingEntry[],
  pnrId: Id<"pnrs"> | undefined
) {
  const number = ticketNumberKey(entry.ticketNumber);
  const onPnr = tickets.filter(
    (ticket) => (ticket.ticketType ?? "Group Ticket") === "Group Ticket" && ticket.pnrId === pnrId
  );
  const sameNumber = onPnr.find((ticket) => ticketNumberKey(ticket.ticketNumber) === number);
  if (sameNumber) {
    return sameNumber;
  }
  const otherNumbers = new Set(entries.map((other) => ticketNumberKey(other.ticketNumber)));
  const free = onPnr.filter((ticket) => {
    const saved = ticketNumberKey(ticket.ticketNumber);
    return !(saved && otherNumbers.has(saved));
  });
  return number ? free.find((ticket) => !ticketNumberKey(ticket.ticketNumber)) : free[0];
}

/** Which PNR each entry of the row means, and how many seats a brand-new PNR starts with. */
async function planTicketingWrites(
  ctx: MutationCtx,
  jobCardId: Id<"jobCards">,
  entries: TicketingEntry[]
) {
  const plannedEntries = await Promise.all(
    entries.map(async (entry) => ({
      entry,
      existing: entry.pnrCode ? await findPnrByCode(ctx, jobCardId, entry) : null,
    }))
  );
  const newPnrSeats = new Map<string, number>();
  for (const { entry, existing } of plannedEntries) {
    if (entry.pnrCode && !existing) {
      const key = entry.pnrCode.trim().toUpperCase();
      newPnrSeats.set(key, (newPnrSeats.get(key) ?? 0) + 1);
    }
  }
  return { newPnrSeats, plannedEntries };
}

async function updateImportedTicket(
  ctx: MutationCtx,
  {
    access,
    entry,
    isIssuedNow,
    now,
    row,
    saved,
  }: {
    access: PortalAccess;
    entry: TicketingEntry;
    isIssuedNow: boolean;
    now: number;
    row: InternalPassengerImportRow;
    saved: Doc<"tickets">;
  }
) {
  const savedNumber = ticketNumberKey(saved.ticketNumber);
  await patchWithE2eOwnership(
    ctx,
    "tickets",
    saved._id,
    {
      ...propertiesWhen(row.foodPreference, () => ({ mealPreference: row.foodPreference })),
      ...propertiesWhen(row.paymentType, () => ({ paymentType: row.paymentType })),
      ...propertiesWhen(entry.ticketNumber && !savedNumber, () => ({
        ticketNumber: entry.ticketNumber,
      })),
      ...propertiesWhen(isIssuedNow, () => ({ ticketStatus: "Issued" as const })),
      updatedAt: now,
    },
    { authUserId: access.authUserId }
  );
  const patchedTicket = await ctx.db.get("tickets", saved._id);
  await assertNewSeatsAreFree(ctx, {
    after: [patchedTicket && seatClaim(patchedTicket)],
    before: [seatClaim(saved)],
  });
  return saved._id;
}

async function insertImportedTicket(
  ctx: MutationCtx,
  {
    access,
    entry,
    jobCardId,
    now,
    pnr,
    row,
    traveller,
    travellerId,
  }: {
    access: PortalAccess;
    entry: TicketingEntry;
    jobCardId: Id<"jobCards">;
    now: number;
    pnr: Doc<"pnrs"> | null;
    row: InternalPassengerImportRow;
    traveller: Doc<"travellers"> | null;
    travellerId: Id<"travellers">;
  }
) {
  return await insertWithE2eOwnership(
    ctx,
    "tickets",
    {
      cabinClass: "Economy",
      createdAt: now,
      createdBy: access.authUserId ?? "unknown",
      jobCardId,
      mealPreference: row.foodPreference ?? traveller?.foodPreference,
      paymentType: row.paymentType ?? traveller?.paymentType ?? "Company Paid",
      pnrId: pnr?._id,
      seatNumber: "",
      seatPreference: "",
      ticketNumber: entry.ticketNumber || (entry.unmatchedNumbers ?? ""),
      ticketStatus: "Issued",
      ticketType: "Group Ticket",
      travellerId,
      updatedAt: now,
    },
    { authUserId: access.authUserId }
  );
}

/**
 * Saves the row's tickets one after another, because both journeys can name the same PNR. A saved
 * ticket keeps its number and any status after Pending Issue. A PNR's Total Seats starts from the
 * sheet's count and grows to cover every issued ticket the sheet brings in. Returns whether the
 * details of a PNR in the row were left alone, for another group's sake.
 */
async function upsertTicketingRowsForTraveller(
  ctx: MutationCtx,
  {
    initialPnrSeats,
    jobCardId,
    travellerId,
    row,
    access,
    now,
    scope,
  }: {
    initialPnrSeats?: ReadonlyArray<{ pnrCode: string; seatCount: number }>;
    jobCardId: Id<"jobCards">;
    travellerId: Id<"travellers">;
    row: InternalPassengerImportRow;
    access: PortalAccess;
    now: number;
    scope: TravellerGroupScope;
  }
) {
  const actor = { authUserId: access.authUserId };
  const [traveller, savedTickets] = await Promise.all([
    ctx.db.get("travellers", travellerId),
    ctx.db
      .query("tickets")
      .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
      .collect(),
  ]);
  const entries = ticketingEntries(row, savedTickets);
  if (entries.length === 0) {
    return false;
  }
  const planned = await planTicketingWrites(ctx, jobCardId, entries);
  const { plannedEntries } = planned;
  const newPnrSeats = new Map(planned.newPnrSeats);
  for (const { pnrCode, seatCount } of initialPnrSeats ?? []) {
    const key = pnrCode.trim().toUpperCase();
    newPnrSeats.set(key, Math.max(newPnrSeats.get(key) ?? 1, seatCount));
  }
  let tickets = savedTickets;
  const issuedPnrIds = new Set<Id<"pnrs">>();
  let pnrLeftAsIs = false;

  for (const { entry } of plannedEntries) {
    // biome-ignore lint/performance/noAwaitInLoops: an entry must see the PNR of the one before it.
    const { leftAsIs, pnr } = await upsertTicketingPnr(ctx, {
      access,
      entry,
      initialTotalSeats: newPnrSeats.get(entry.pnrCode.trim().toUpperCase()) ?? 1,
      jobCardId,
      now,
      scope,
    });
    await upsertTicketingVendor(ctx, { access, entry, jobCardId, now });
    pnrLeftAsIs ||= leftAsIs;
    const saved = ticketOfEntry(tickets, entry, entries, pnr?._id);
    const isIssuedNow = !saved || saved.ticketStatus === "Pending Issue";
    if (saved) {
      tickets = tickets.filter((ticket) => ticket._id !== saved._id);
    }
    const ticketId = saved
      ? await updateImportedTicket(ctx, { access, entry, isIssuedNow, now, row, saved })
      : await insertImportedTicket(ctx, {
          access,
          entry,
          jobCardId,
          now,
          pnr,
          row,
          traveller,
          travellerId,
        });
    await scheduleCrmMetricSync(ctx, "tickets", String(ticketId), actor);
    if (pnr && isIssuedNow) {
      issuedPnrIds.add(pnr._id);
    }
  }

  await Promise.all([
    ...[...issuedPnrIds].map((pnrId) => syncPnrSeatsAfterImport(ctx, pnrId, now, actor)),
    syncTravellerTicketStatus(ctx, [travellerId], now, actor),
  ]);
  return pnrLeftAsIs;
}

function trimmed(value: string | null | undefined, fallback = "") {
  return value?.trim() || fallback;
}

function visaStatusForImportRow(row: InternalPassengerImportRow): Doc<"visaRecords">["status"] {
  if (row.visaStatus) {
    return row.visaStatus;
  }
  return row.visaRequired === false ? "Not Required" : "Not Started";
}

/** Adds the values the sheet gives. An empty one says nothing, so the saved value stays. */
function addGivenFields(patch: RuntimeObject, given: Record<string, string | undefined>) {
  for (const [field, value] of Object.entries(given)) {
    if (includeText(value)) {
      patch[field] = value.trim();
    }
  }
}

function addImportSourceFields(patch: RuntimeObject, row: InternalPassengerImportRow) {
  addGivenFields(patch, {
    contactNo: savedPhone(row.contactNo ?? ""),
    gender: row.gender,
    sourceDealerCode: row.sourceDealerCode,
    sourceDealerName: row.sourceDealerName,
    sourceDescription: row.sourceDescription,
    sourceGroup: row.sourceGroup,
    sourceRsoName: row.sourceRsoName,
    sourceSoName: row.sourceSoName,
  });
}

/** A row with no passport details leaves the guest's passport status as it was. */
const rowBringsPassportDetails = (row: InternalPassengerImportRow) =>
  Boolean(row.encryptedPassportPayload);

function addPassengerFields(patch: RuntimeObject, row: InternalPassengerImportRow) {
  addGivenFields(patch, {
    foodPreference: row.foodPreference,
    guestType: row.guestType,
    hotelAllocation: row.hotelAllocation,
    paymentType: row.paymentType,
    roomType: resolveRoomCategory(row.roomType) ?? row.roomType,
    specialRequests: row.specialRequests,
    travelHub: row.travelHub,
  });
  if (rowBringsPassportDetails(row) && includeText(row.passportStatus)) {
    patch.passportStatus = row.passportStatus.trim();
  }
  if (row.visaRequired !== undefined) {
    patch.visaRequired = row.visaRequired;
  }
  if (row.domesticTravelRequired !== undefined) {
    patch.domesticTravelRequired = row.domesticTravelRequired;
  }
}

function addRoomingFields(
  patch: RuntimeObject,
  row: InternalPassengerImportRow,
  match: TravellerDoc | null
) {
  const resolved = resolveTravellerRoomFields(row.roomType, row.hotelAllocation ?? row.roomType);
  if (resolved.roomType) {
    patch.roomType = resolved.roomType;
  }
  if (includeText(row.travelHub)) {
    patch.travelHub = row.travelHub.trim();
  }
  if (includeText(row.specialRequests)) {
    patch.specialRequests = row.specialRequests.trim();
  }
  const keepsRoom =
    match !== null &&
    writtenRoom(match) !== null &&
    writtenRoom({ hotelAllocation: resolved.hotelAllocation }) === null;
  if (keepsRoom) {
    // The sheet names a kind of room. That takes nobody out of the room they have.
  } else if (resolved.hotelAllocation !== undefined) {
    patch.hotelAllocation = resolved.hotelAllocation;
  } else if (includeText(row.hotelAllocation)) {
    patch.hotelAllocation = row.hotelAllocation.trim();
  }
  if (rowBringsPassportDetails(row) && includeText(row.passportStatus)) {
    patch.passportStatus = row.passportStatus.trim();
  }
}

function addPassportFields(patch: RuntimeObject, row: InternalPassengerImportRow) {
  if (rowBringsPassportDetails(row) && includeText(row.passportStatus)) {
    patch.passportStatus = row.passportStatus.trim();
  }
}

function addVisaFields(patch: RuntimeObject, row: InternalPassengerImportRow) {
  if (row.visaStatus) {
    patch.visaRequired = row.visaStatus !== "Not Required";
    patch.visaStatus = row.visaStatus;
  } else if (row.visaRequired !== undefined) {
    patch.visaRequired = row.visaRequired;
  }
  if (includeText(row.biometricAppointmentDate)) {
    patch.biometricAppointmentDate = row.biometricAppointmentDate.trim();
  }
  if (includeText(row.paymentType)) {
    patch.paymentType = row.paymentType;
  }
  addPassportFields(patch, row);
}

function addKindSpecificTravellerFields(
  patch: RuntimeObject,
  row: InternalPassengerImportRow,
  importKind: string,
  match: TravellerDoc | null
) {
  if (importKind === "passenger" || importKind === "traveller") {
    addPassengerFields(patch, row);
    return;
  }
  if (importKind === "rooming") {
    addRoomingFields(patch, row, match);
    return;
  }
  if (importKind === "passport") {
    addPassportFields(patch, row);
    return;
  }
  if (importKind === "visa") {
    addVisaFields(patch, row);
  }
}

/**
 * Minor status and the sheet's Parent/Guardian reference (ADR 0018). Absent evidence leaves
 * the stored values alone, so a rooming or visa sheet without these columns changes nothing.
 * The reference is resolved to a Traveller only after the whole sheet is committed. A row
 * known to be an adult needs no guardian: a "Travelling with" value there names companions,
 * so it is ignored and any earlier link is retired.
 */
type ImportGuardianFields = Pick<
  Partial<Doc<"travellers">>,
  "firstGuardianTravellerId" | "guardianImportReferences" | "isMinor" | "secondGuardianTravellerId"
>;

function guardianFieldsForImport(
  row: InternalPassengerImportRow,
  job: Doc<"jobCards">,
  now: number,
  travelBatch?: Doc<"travelBatches"> | null
): ImportGuardianFields {
  const isMinor = resolveMinorStatus(
    { ageYears: row.ageYears, birthDate: row.birthDate, minorStatus: row.minorStatus },
    minorReferenceDate(travelBatch?.travelStartDate, job.travelStartDate, now)
  );
  if (isMinor === false) {
    return {
      firstGuardianTravellerId: undefined,
      guardianImportReferences: undefined,
      isMinor,
      secondGuardianTravellerId: undefined,
    };
  }
  const fields: ImportGuardianFields = {};
  if (isMinor !== undefined) {
    fields.isMinor = isMinor;
  }
  const references = (row.guardians ?? []).flatMap((guardian) => {
    const name = trimmed(guardian.name);
    const contact = trimmed(guardian.contact);
    return name ? [{ ...propertiesWhen(contact, () => ({ contact })), name }] : [];
  });
  if (references.length > 0) {
    fields.guardianImportReferences = references;
  }
  return fields;
}

/**
 * The Parental consent column against the row's minor status after this import (ADR 0018):
 * "Yes" records Operations' mark once, by the importing staff member at import time; "No"
 * clears it; a blank or missing column leaves it. A traveller who is no longer a minor loses
 * the mark, and "Yes" on anyone who is not a known minor is ignored with a row message.
 */
function importedParentalConsent(
  access: PortalAccess,
  row: InternalPassengerImportRow,
  travellerPatch: RuntimeObject,
  match: TravellerDoc | null | undefined,
  now: number
) {
  // SAFETY: guardianFieldsForImport writes isMinor only as a boolean, and a match is a stored
  // traveller row whose isMinor follows the schema.
  const nextIsMinor = (travellerPatch.isMinor ?? match?.isMinor) as boolean | undefined;
  // SAFETY: a match is a stored traveller row, so its parentalConsent follows the schema.
  const current = match?.parentalConsent as Doc<"travellers">["parentalConsent"];
  // The column is a traveller edit, so it needs the editor's permission (ADR 0018); a passenger
  // import alone (for example Ticketing) still clears the mark when minor status ends.
  const notPermitted =
    row.parentalConsentReceived !== undefined &&
    !access.permissions.includes(PERMISSIONS.MANAGE_TRAVELLERS);
  const decision = parentalConsentDecisionFor(
    access,
    current,
    nextIsMinor,
    row.parentalConsentReceived === undefined || notPermitted
      ? undefined
      : { received: row.parentalConsentReceived },
    now
  );
  return { ...decision, notPermitted };
}

/**
 * The email of a traveller master, the only sheet whose import needs Manage Travellers. A guest signs
 * in to the traveller app with it, so a sheet fills in a missing one and never changes a saved one.
 */
function importedEmail(
  { email, importKind }: InternalPassengerImportRow,
  saved: string | undefined = ""
) {
  const address = normalizeEmail(email ?? "");
  return propertiesWhen(importKind === "traveller" && address && !saved.trim(), () => ({
    email: address,
  }));
}

/** A value the sheet says is the sheet's, also when a press had just given the same. */
function keepWhatTheSheetSays(
  ctx: MutationCtx,
  guest: Doc<"travellers">,
  { visaStatus }: InternalPassengerImportRow,
  patch: RuntimeObject
) {
  // The visa state also follows from "visa needed", which says nothing about the state itself.
  const { visaStatus: _follows, ...others } = patch;
  // SAFETY: the patch holds traveller fields under the names of the schema.
  chooseWhatIsSaidAgain(ctx, guest, (visaStatus ? patch : others) as Partial<Doc<"travellers">>);
}

function travellerPatchForImport(
  row: InternalPassengerImportRow,
  match: TravellerDoc | null,
  job: Doc<"jobCards">,
  now: number,
  travelBatchId?: Id<"travelBatches">,
  travelBatch?: Doc<"travelBatches"> | null
) {
  const importKind = row.importKind ?? "passenger";
  const names = namesAfterRow(row, match);
  const patch: RuntimeObject = {
    fullName: names.fullName.trim(),
    givenName: trimmed(names.givenName),
    importKey: row.importKey,
    importSource: `${importKind}-spreadsheet`,
    jobCardId: job._id,
    sourceRowNumber: row.sourceRowNumber,
    sourceSheet: row.sourceSheet,
    surname: trimmed(names.surname),
    updatedAt: now,
  };
  if (travelBatchId) {
    patch.travelBatchId = travelBatchId;
    patch.travelBatchCode = travelBatch?.batchCode ?? "";
    patch.travelBatchReference = travelBatch?.batchReference ?? "";
  }
  addImportSourceFields(patch, row);
  addKindSpecificTravellerFields(patch, row, importKind, match);
  Object.assign(patch, importedEmail(row, match?.email));
  if (match && (importKind === "passenger" || (importKind === "visa" && !row.visaStatus))) {
    patch.visaStatus = nextTravellerVisaStatus(row, match.visaStatus);
  }
  Object.assign(patch, guardianFieldsForImport(row, job, now, travelBatch));
  if (match?.notRecordedFields) {
    // What the sheet says is recorded now (ADR 0023).
    patch.notRecordedFields = stillNotRecorded(match, {
      foodPreference: row.foodPreference,
      guestType: row.guestType,
      paymentType: row.paymentType,
      roomType: row.roomType,
      visaRequired: row.visaStatus ? true : undefined,
    });
  }
  const saved: RuntimeObject = { ...match, ...patch };
  patch.listSearchText = buildTravellerListSearchText(saved, {
    jobCode: job.jobCode,
    travelBatchReference: saved.travelBatchReference,
  });
  return patch;
}

function travellerCreateDefaults(
  row: InternalPassengerImportRow,
  job: Doc<"jobCards">,
  access: PortalAccess,
  now: number,
  travelBatchId?: Id<"travelBatches">,
  travelBatch?: Doc<"travelBatches"> | null
) {
  const roomType = row.roomType ?? "Twin";
  const hotelAllocation = trimmed(
    row.hotelAllocation,
    row.importKind === "rooming" ? roomType : ""
  );
  const passportStatus = trimmed(row.passportStatus, "Pending");
  const visaStatus = visaStatusForImportRow(row);
  return {
    jobCardId: job._id,
    ...propertiesWhen(travelBatchId, () => ({ travelBatchId })),
    arrivingEarly: false,
    biometricAppointmentDate: trimmed(row.biometricAppointmentDate),
    callingStatus: "Pending" as const,
    // Somebody marked so on our own traveller list, who is not on this Job Card any more.
    cancellation: row.notTravelling ?? false,
    contactNo: savedPhone(row.contactNo ?? ""),
    createdAt: now,
    createdBy: access.authUserId ?? "unknown",
    domesticTravelRequired: row.domesticTravelRequired ?? false,
    ...importedEmail(row),
    extensionOfTour: false,
    foodPreference: row.foodPreference ?? "Veg",
    fullName: row.fullName.trim(),
    gender: trimmed(row.gender),
    givenName: trimmed(row.givenName),
    guestCompanions: "",
    guestType: row.guestType ?? "Client",
    hasPassportScan: false,
    hotelAllocation,
    importKey: row.importKey,
    importSource: `${row.importKind ?? "passenger"}-spreadsheet`,
    lastMinuteDrop: false,
    listSearchText: buildTravellerListSearchText(
      { ...row, hotelAllocation, passportStatus, roomType },
      {
        jobCode: job.jobCode,
        travelBatchReference: travelBatch?.batchReference ?? row.travelBatchReference,
      }
    ),
    passportStatus,
    paymentType: row.paymentType ?? "Company Paid",
    roomType,
    sourceDealerCode: trimmed(row.sourceDealerCode),
    sourceDealerName: trimmed(row.sourceDealerName),
    sourceDescription: trimmed(row.sourceDescription),
    sourceGroup: trimmed(row.sourceGroup),
    sourceRowNumber: row.sourceRowNumber,
    sourceRsoName: trimmed(row.sourceRsoName),
    sourceSheet: row.sourceSheet,
    sourceSoName: trimmed(row.sourceSoName),
    specialRequests: trimmed(row.specialRequests),
    surname: trimmed(row.surname),
    ticketStatus: "Pending Issue" as const,
    travelBatchCode: travelBatch?.batchCode ?? "",
    travelBatchReference: travelBatch?.batchReference ?? "",
    travelDate: job.travelStartDate ?? "",
    travelHub: trimmed(row.travelHub),
    updatedAt: now,
    visaRequired: visaStatus !== "Not Required",
    visaStatus,
    ...guardianFieldsForImport(row, job, now, travelBatch),
  };
}

/** What a row always writes, which says nothing of the guest. */
const BOOKKEEPING_FIELDS = new Set([
  "importKey",
  "importSource",
  "jobCardId",
  "listSearchText",
  "sourceRowNumber",
  "sourceSheet",
  "updatedAt",
]);

/** Whether a guest who appeared after the preview is this row's own person, with nothing different. */
export async function rowRepeatsGuest(
  ctx: MutationCtx,
  row: InternalPassengerImportRow,
  guest: Doc<"travellers">,
  job: Doc<"jobCards">
) {
  if (!sameTravellerName(guest, row)) {
    return false;
  }
  const batch = await rowTravelBatch(ctx, job._id, row);
  const saved: TravellerDoc = guest;
  const patch = travellerPatchForImport(row, saved, job, Date.now(), batch?._id, batch);
  const isSame = Object.entries(patch).every(
    ([field, value]) =>
      BOOKKEEPING_FIELDS.has(field) ||
      JSON.stringify(value || null) === JSON.stringify(saved[field] || null)
  );
  if (!isSame) {
    return false;
  }
  const plan = await planImportedPassport(row, await passportDetailsOf(ctx, guest._id));
  return !plan || (plan.kind === "keep" && !plan.message);
}

interface ImportedTravellerOutcome {
  committedTraveller: TravellerDoc;
  isNewTraveller: boolean;
  /** A row-level note for the reconciliation report. */
  message?: string;
  roomType: InternalPassengerImportRow["roomType"];
  travellerId: Id<"travellers">;
}

interface ImportProcessingState {
  committedRows: InternalPassengerImportRow[];
  committedTravellerIds: Id<"travellers">[];
  created: number;
  errors: Array<{
    id: string;
    kind: "retryable" | "terminal";
    message: string;
    sourceRowNumber?: number;
    sourceSheet?: string;
  }>;
  failed: number;
  processed: number;
  rowResults: Array<{
    disposition: "created" | "failed" | "updated";
    fullName: string;
    id: string;
    message?: string;
    sourceRowNumber?: number;
    sourceSheet?: string;
  }>;
  updated: number;
}

function nextVisaRecordStatus(
  row: InternalPassengerImportRow,
  importKind: string,
  currentStatus: Doc<"visaRecords">["status"]
): Doc<"visaRecords">["status"] {
  if (importKind === "visa" && row.visaStatus) {
    return row.visaStatus;
  }
  if (row.visaRequired === undefined) {
    return currentStatus;
  }
  if (!row.visaRequired) {
    return "Not Required";
  }
  return currentStatus === "Not Required" ? "Not Started" : currentStatus;
}

function nextTravellerVisaStatus(
  row: InternalPassengerImportRow,
  currentStatus: string | undefined
) {
  if (row.visaRequired === undefined) {
    return currentStatus;
  }
  if (!row.visaRequired) {
    return "Not Required";
  }
  return currentStatus === "Not Required" ? "Not Started" : currentStatus;
}

/** The status of a visa record that a guest gets with this row. A saved guest keeps their own. */
function newVisaRecordStatus(
  row: InternalPassengerImportRow,
  match: TravellerDoc | null,
  patch: RuntimeObject
): Doc<"visaRecords">["status"] {
  if (!match) {
    return visaStatusForImportRow(row);
  }
  const guest: TravellerDoc = { ...match, ...patch };
  // SAFETY: a guest here is a stored traveller row, whose visaStatus follows the same schema union.
  const status = guest.visaStatus as Doc<"travellers">["visaStatus"] | undefined;
  return status ?? (guest.visaRequired ? "Not Started" : "Not Required");
}

async function upsertImportedVisaRecords(
  ctx: MutationCtx,
  {
    access,
    importKind,
    isNewTraveller,
    jobCardId,
    newRecordStatus,
    now,
    row,
    travellerId,
  }: {
    access: PortalAccess;
    importKind: string;
    isNewTraveller: boolean;
    jobCardId: Id<"jobCards">;
    /** For a guest without a visa record: the status the guest has after this row. */
    newRecordStatus: Doc<"visaRecords">["status"];
    now: number;
    row: InternalPassengerImportRow;
    travellerId: Id<"travellers">;
  }
) {
  if (!(isNewTraveller || importKind === "passenger" || importKind === "visa")) {
    return;
  }
  const visaRecords = await ctx.db
    .query("visaRecords")
    .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
    .collect();
  const authUserId = access.authUserId ?? "unknown";
  if (visaRecords.length === 0) {
    const visaRecordId = await insertWithE2eOwnership(
      ctx,
      "visaRecords",
      {
        appointmentDate: trimmed(row.biometricAppointmentDate),
        createdAt: now,
        jobCardId,
        notes: trimmed(row.visaNotes),
        status: newRecordStatus,
        travellerId,
        updatedAt: now,
        updatedBy: authUserId,
      },
      { authUserId: access.authUserId }
    );
    await scheduleCrmMetricSync(ctx, "visaRecords", String(visaRecordId), {
      authUserId: access.authUserId,
    });
    return;
  }
  await Promise.all(
    visaRecords.map(async (visaRecord: Doc<"visaRecords">) => {
      await patchWithE2eOwnership(
        ctx,
        "visaRecords",
        visaRecord._id,
        {
          status: nextVisaRecordStatus(row, importKind, visaRecord.status),
          ...propertiesWhen(
            importKind === "visa" && includeText(row.biometricAppointmentDate),
            () => ({ appointmentDate: trimmed(row.biometricAppointmentDate) })
          ),
          ...propertiesWhen(importKind === "visa" && includeText(row.visaNotes), () => ({
            notes: trimmed(row.visaNotes),
          })),
          updatedAt: now,
          updatedBy: authUserId,
        },
        { authUserId: access.authUserId }
      );
      await scheduleCrmMetricSync(ctx, "visaRecords", String(visaRecord._id), {
        authUserId: access.authUserId,
      });
    })
  );
}

/**
 * What a row does to its guest's saved passport details, or null for a row that carries none. The
 * preview and the import both ask here, so they tell staff the same.
 */
export async function planImportedPassport(
  row: InternalPassengerImportRow,
  existing: Doc<"passportDetails"> | null,
  mergedPayload?: string
): Promise<PassportWritePlan | null> {
  if (!row.encryptedPassportPayload) {
    return null;
  }
  const fields = await readPassportPayload(row.encryptedPassportPayload);
  if (fields && passportFieldNames(fields).length === 0) {
    return null;
  }
  const isLastUploads =
    existing?.importedAt !== undefined && existing.importedAt === existing.updatedAt;
  const isChosen = row.choice?.takeSheet?.[PASSPORT] === passportSeen(existing);
  return await planPassportWrite({
    existing,
    incoming: {
      encryptedPayload: row.encryptedPassportPayload,
      expiryDate: row.passportExpiryDate,
      lastFour: row.passportLastFour,
      passportNumberHash: row.passportNumberHash,
    },
    incomingFields: fields,
    keepsSaved: !(isChosen || isLastUploads),
    mergedPayload,
    verified: existing?.checkStatus === "verified" && !isChosen,
  });
}

/**
 * What the report says about the guest's saved passport: what the row does to its details, and that
 * a new name ends a verified check (`endPassportCheckOnRename`). The preview and the import share it.
 */
export function importedPassportMessage(
  row: InternalPassengerImportRow,
  guest: TravellerNames | null,
  existing: Doc<"passportDetails"> | null | undefined,
  plan: PassportWritePlan | null | undefined
) {
  const endsCheck =
    guest &&
    existing?.checkStatus === "verified" &&
    !sameTravellerName(guest, namesAfterRow(row, guest));
  return [plan?.message, endsCheck && RENAME_ENDS_CHECK_MESSAGE].filter(Boolean).join(" ");
}

interface ImportedPassport {
  existing: Doc<"passportDetails"> | null;
  plan: PassportWritePlan;
}

/** Plans the passport of one row before the import writes anything about its guest. */
async function importedPassportOf(
  ctx: MutationCtx,
  guest: TravellerDoc | null,
  row: InternalPassengerImportRow,
  mergedPayload: string | undefined
): Promise<{ message: string; passport: ImportedPassport | null }> {
  const existing = guest ? await passportDetailsOf(ctx, guest._id) : null;
  const plan = await planImportedPassport(row, existing, mergedPayload);
  return {
    message: importedPassportMessage(row, guest, existing, plan),
    passport: plan && { existing, plan },
  };
}

async function saveImportedPassport(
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
    const { driveFileId, encryptedPayload, expiryDate, lastFour, passportNumberHash } =
      plan.details;
    const record = {
      driveFileId,
      encryptedPayload,
      expiryDate,
      importedAt: now,
      lastFour,
      passportNumberHash,
      ...pendingPassportCheck(existing, now),
      checkWarnings: plan.warnings,
      status: "Received",
      updatedAt: now,
    };
    if (existing) {
      await patchWithE2eOwnership(ctx, "passportDetails", existing._id, record, actor);
    }
    const passportId =
      existing?._id ??
      (await insertWithE2eOwnership(
        ctx,
        "passportDetails",
        { ...record, createdAt: now, createdBy: access.authUserId ?? "unknown", travellerId },
        actor
      ));
    await keepNumberBefore(ctx, passportId, existing, plan.details);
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

/** The guest a row means, the Travel Batch it gives them, and what of the row the saved values leave. */
async function rowForGuest(
  ctx: MutationCtx,
  {
    job,
    matchIndex,
    scope,
    sheetRow,
  }: {
    job: Doc<"jobCards">;
    matchIndex: TravellerMatchIndex;
    scope: TravellerGroupScope;
    sheetRow: InternalPassengerImportRow;
  }
) {
  const match = findTravellerMatchInIndex(matchIndex, sheetRow);
  if (match) {
    assertRowInGroup(scope, match);
  }
  const namedBatchId = sheetRow.travelBatchId?.trim();
  if (namedBatchId) {
    assertRowInGroup(scope, { travelBatchId: namedBatchId });
  }
  const sheetBatch = await rowTravelBatch(ctx, job._id, sheetRow);
  // SAFETY: the index of a save holds the stored traveller row itself.
  const guest = match as Doc<"travellers"> | null;
  const [context, shown] = await Promise.all([
    rowContextOf(ctx, sheetRow, guest, job, sheetBatch),
    shownBefore(sheetRow, guest),
  ]);
  // Of another guest than the one who was shown, nothing was shown.
  const seen = shown && (shown.travellerId === guest?._id ? (shown.seen ?? {}) : {});
  const settled = guest && (await settleRow(sheetRow, guest, context, sheetRow.choice, seen));
  const travelBatch = settled?.keepsBatch ? null : sheetBatch;
  if (!match || travelBatch) {
    assertRowInGroup(scope, { travelBatchId: travelBatch?._id });
  }
  return {
    guest,
    keptNote: guest && settled ? keptMessage(guest, settled.differences) : "",
    match,
    row: settled?.row ?? sheetRow,
    settled,
    shown,
    travelBatch,
    valuesAfter: async (after: Doc<"travellers">) => {
      const kept = guest && (await oldValue(ctx, "importedValues", guest._id));
      const { check: _check, ...remembered } =
        kept?.before.importedValues ?? guest?.importedValues ?? {};
      const held = settled?.held ?? new Set<string>();
      return await importedValuesAfter(sheetRow, guest, after, context, held, remembered);
    },
  };
}

/** Keeps the key and the fingerprints as the code of before would have saved them. */
async function keepGuestBefore(
  ctx: MutationCtx,
  travellerId: Id<"travellers">,
  row: InternalPassengerImportRow,
  { importedValues, importedValuesBefore }: Awaited<ReturnType<typeof importedValuesAfter>>
) {
  await Promise.all([
    keepOldValue(ctx, "guests", travellerId, {
      after: { importKey: row.importKey },
      before: { importKey: keyOfBefore(row) },
    }),
    keepOldValue(ctx, "importedValues", travellerId, {
      after: { importedValues },
      before: { importedValues: importedValuesBefore },
    }),
  ]);
}

/**
 * Refuses a row whose guest is not who the check showed: gone, added, renamed or given a passport
 * since. A guest who has all of the row already is no such case, whoever saved them.
 */
async function assertAsShown(
  ctx: MutationCtx,
  {
    jobCardId,
    guest,
    passport,
    settled,
    sheetRow,
    shown,
  }: {
    guest: Doc<"travellers"> | null;
    jobCardId: Id<"jobCards">;
    passport: ImportedPassport | null;
    settled: Awaited<ReturnType<typeof settleRow>> | null;
    sheetRow: InternalPassengerImportRow;
    shown: InternalPassengerImportRow["check"];
  }
) {
  if (!shown) {
    return;
  }
  if (!(guest && settled)) {
    if (shown.travellerId) {
      throw new ChangedSinceCheck(await goneMessage(ctx, sheetRow, shown.travellerId, jobCardId));
    }
    return;
  }
  const isShownGuest = shown.travellerId === guest._id;
  const writesPassport = passport !== null && !["keep", "unreadable"].includes(passport.plan.kind);
  if (hasOtherName(sheetRow, guest) && !(isShownGuest && !isRenamedSince(shown.seen, guest))) {
    const held = passport?.existing?.passportNumberHash;
    const hasNumber =
      held !== undefined && (await currentNumberHash(held)) === sheetRow.passportNumberHash;
    throw new ChangedSinceCheck(otherPersonMessage(sheetRow, guest, hasNumber));
  }
  if (!isShownGuest && (writesPassport || settled.differences.changedSince.length > 0)) {
    throw new ChangedSinceCheck(addedMessage(guest));
  }
  if (writesPassport && shown.seen?.[PASSPORT] !== passportSeen(passport.existing)) {
    throw new ChangedSinceCheck(passportChangedMessage(guest));
  }
}

async function saveImportedTraveller(
  ctx: MutationCtx,
  {
    access,
    initialPnrSeats,
    job,
    jobCardId,
    matchIndex,
    mergedPassportPayload,
    now,
    row: sheetRow,
    scope,
  }: {
    access: PortalAccess;
    initialPnrSeats?: ReadonlyArray<{ pnrCode: string; seatCount: number }>;
    job: Doc<"jobCards">;
    jobCardId: Id<"jobCards">;
    matchIndex: TravellerMatchIndex;
    mergedPassportPayload?: string;
    now: number;
    row: InternalPassengerImportRow;
    scope: TravellerGroupScope;
  }
): Promise<ImportedTravellerOutcome> {
  const { guest, keptNote, match, row, settled, shown, travelBatch, valuesAfter } =
    await rowForGuest(ctx, {
      job,
      matchIndex,
      scope,
      sheetRow,
    });
  const importKind = row.importKind ?? "passenger";
  const travelBatchId = travelBatch?._id;
  const travellerPatch = travellerPatchForImport(row, match, job, now, travelBatchId, travelBatch);
  const consent = importedParentalConsent(access, row, travellerPatch, match, now);
  if (consent.change) {
    travellerPatch.parentalConsent = consent.next;
  }
  const { message: passportMessage, passport } = await importedPassportOf(
    ctx,
    match,
    row,
    mergedPassportPayload
  );
  await assertAsShown(ctx, { guest, jobCardId, passport, settled, sheetRow, shown });
  if (passport?.plan.kind === "needsMerge") {
    throw new PassportMergeNeeded(passport.plan.storedPayload);
  }
  let travellerId: Id<"travellers">;
  if (match) {
    // SAFETY: the patch holds traveller fields under the names of the schema.
    const after = { ...guest, ...travellerPatch } as Doc<"travellers">;
    const values = await valuesAfter(after);
    // SAFETY: the patch holds traveller fields under the names of the schema.
    const left = await leaveRoomOfGroup(
      ctx,
      guest ?? after,
      travellerPatch as Partial<Doc<"travellers">>
    );
    const patch = {
      ...travellerPatch,
      ...left,
      ...propertiesWhen("hotelAllocation" in left, () => ({
        listSearchText: buildTravellerListSearchText(
          { ...after, ...left },
          { jobCode: job.jobCode, travelBatchReference: after.travelBatchReference }
        ),
      })),
      importedValues: values.importedValues,
      ...(await endPassportCheckOnRename(ctx, match._id, travellerPatch, {
        authUserId: access.authUserId,
      })),
    };
    keepWhatTheSheetSays(ctx, guest ?? after, row, travellerPatch);
    await endInviteOnPhoneChange(ctx, access, {
      job,
      nextPhone: includeText(row.contactNo) ? row.contactNo : undefined,
      traveller: match,
    });
    await patchWithE2eOwnership(ctx, "travellers", match._id, withoutIdleTime(match, patch), {
      authUserId: access.authUserId,
    });
    travellerId = match._id;
    await keepGuestBefore(ctx, travellerId, row, values);
  } else {
    const newGuest = travellerCreateDefaults(row, job, access, now, travelBatchId, travelBatch);
    // SAFETY: what is compared later is only what a new guest is saved with.
    const values = await valuesAfter(newGuest as Doc<"travellers">);
    travellerId = await insertWithE2eOwnership(
      ctx,
      "travellers",
      {
        ...newGuest,
        importedValues: values.importedValues,
        ...propertiesWhen(consent.next, () => ({ parentalConsent: consent.next })),
      },
      { authUserId: access.authUserId }
    );
    await keepGuestBefore(ctx, travellerId, row, values);
  }
  await logParentalConsentChange(
    ctx,
    access,
    { fullName: String(travellerPatch.fullName), id: travellerId },
    consent.change
  );
  const isNewTraveller = !match;
  await upsertImportedVisaRecords(ctx, {
    access,
    importKind,
    isNewTraveller,
    jobCardId,
    newRecordStatus: newVisaRecordStatus(row, match, travellerPatch),
    now,
    row,
    travellerId,
  });
  if (passport) {
    await saveImportedPassport(ctx, { access, now, passport, travellerId });
  }
  const pnrLeftAsIs =
    importKind === "passenger" &&
    (await upsertTicketingRowsForTraveller(ctx, {
      access,
      initialPnrSeats,
      jobCardId,
      now,
      row,
      scope,
      travellerId,
    }));
  await Promise.all([
    markListSearchDirty(ctx, "travellers", String(travellerId), {
      authUserId: access.authUserId,
    }),
    scheduleCrmMetricSync(ctx, "travellers", String(travellerId), {
      authUserId: access.authUserId,
    }),
  ]);
  const committedTraveller: TravellerDoc = match
    ? { ...match, ...travellerPatch, _id: match._id }
    : {
        _id: travellerId,
        fullName: row.fullName.trim(),
        importKey: row.importKey,
        jobCardId,
        visaStatus: row.visaStatus,
      };
  registerTravellerInIndex(matchIndex, committedTraveller);
  if (row.passportNumberHash) {
    matchIndex.byPassportHash.set(row.passportNumberHash, committedTraveller);
  }
  const notes = [
    consent.refused && !consent.notPermitted && CONSENT_IGNORED_MESSAGE,
    consent.notPermitted && CONSENT_NOT_PERMITTED_MESSAGE,
    pnrLeftAsIs && PNR_LEFT_MESSAGE,
    keptNote,
    passportMessage,
  ].filter(Boolean);
  return {
    committedTraveller,
    isNewTraveller,
    ...propertiesWhen(notes.length > 0, () => ({ message: notes.join(" ") })),
    roomType: resolveRoomCategory(
      match ? (travellerPatch.roomType ?? guest?.roomType) : (row.roomType ?? "Twin")
    ),
    travellerId,
  };
}

function recordSuccessfulImport(
  state: ImportProcessingState,
  row: InternalPassengerImportRow,
  outcome: ImportedTravellerOutcome
) {
  if (outcome.isNewTraveller) {
    state.created += 1;
  } else {
    state.updated += 1;
  }
  state.processed += 1;
  // The guest's room as saved: a hotel is sent this summary, and the sheet's own may be left out.
  state.committedRows.push({ ...row, roomType: outcome.roomType });
  state.committedTravellerIds.push(outcome.travellerId);
  state.rowResults.push({
    disposition: outcome.isNewTraveller ? "created" : "updated",
    fullName: String(row.fullName ?? "").trim(),
    id: String(row.id ?? row.importKey ?? outcome.travellerId),
    ...propertiesWhen(outcome.message, () => ({ message: outcome.message })),
    sourceRowNumber: row.sourceRowNumber,
    sourceSheet: row.sourceSheet,
  });
}

function recordFailedImport(
  state: ImportProcessingState,
  row: InternalPassengerImportRow,
  error: Error
) {
  state.failed += 1;
  const kind = classifyImportError(error);
  if (kind === "terminal") {
    state.processed += 1;
  }
  const rowId = String(
    row.id ?? row.importKey ?? `${row.sourceSheet ?? "row"}:${row.sourceRowNumber ?? ""}`
  );
  const message = publicImportErrorMessage(error);
  state.errors.push({
    id: rowId,
    kind,
    message,
    sourceRowNumber: row.sourceRowNumber,
    sourceSheet: row.sourceSheet,
  });
  state.rowResults.push({
    disposition: "failed",
    fullName: String(row.fullName ?? "").trim(),
    id: rowId,
    message,
    sourceRowNumber: row.sourceRowNumber,
    sourceSheet: row.sourceSheet,
  });
  console.error(
    JSON.stringify({
      errorName: failureName(error),
      event: "import_row_failed",
      kind,
      sourceRowNumber: row.sourceRowNumber,
    })
  );
}

async function processAndRecordImportRow(
  ctx: MutationCtx,
  args: ProcessImportRowsArgs & { now: number },
  state: ImportProcessingState,
  row: InternalPassengerImportRow
) {
  try {
    const outcome = await saveImportedTraveller(ctx, {
      access: args.access,
      initialPnrSeats: args.initialPnrSeats,
      job: args.job,
      jobCardId: args.jobCardId,
      matchIndex: args.matchIndex,
      mergedPassportPayload: args.mergedPassportPayload,
      now: args.now,
      row,
      scope: args.scope,
    });
    recordSuccessfulImport(state, row, outcome);
  } catch (error) {
    if (args.failFast) {
      throw error;
    }
    recordFailedImport(state, row, error instanceof Error ? error : new Error(String(error)));
  }
}

interface ProcessImportRowsArgs {
  access: PortalAccess;
  failFast?: boolean;
  /** Seats a brand-new PNR of this sheet starts with, across all rows of the sheet. */
  initialPnrSeats?: ReadonlyArray<{ pnrCode: string; seatCount: number }>;
  job: Doc<"jobCards">;
  jobCardId: Id<"jobCards">;
  logActivity?: boolean;
  matchIndex: TravellerMatchIndex;
  mergedPassportPayload?: string;
  rows: InternalPassengerImportRow[];
  scope: TravellerGroupScope;
}

export async function processImportRows(ctx: MutationCtx, args: ProcessImportRowsArgs) {
  const state: ImportProcessingState = {
    committedRows: [],
    committedTravellerIds: [],
    created: 0,
    errors: [],
    failed: 0,
    processed: 0,
    rowResults: [],
    updated: 0,
  };
  const now = Date.now();
  const { jobCardId, rows, access, job } = args;
  await rows.reduce<Promise<void>>(
    (previous, row) =>
      previous.then(() => processAndRecordImportRow(ctx, { ...args, now }, state, row)),
    Promise.resolve()
  );

  if (args.logActivity && rows.length > 0) {
    const importedKind = rows[0]?.importKind ?? "passenger";
    let importedLabel = `${importedKind} rows`;
    if (importedKind === "passenger") {
      importedLabel = "passengers";
    } else if (importedKind === "traveller") {
      importedLabel = "travellers";
    }

    await createActivity(ctx, access, {
      action: "imported",
      entityId: jobCardId,
      entityType: "traveller",
      message: `${state.created + state.updated} ${importedLabel} imported for ${job.jobCode}`,
    });
  }

  return {
    accepted: rows.length,
    committedTravellerIds: state.committedTravellerIds,
    created: state.created,
    errors: state.errors,
    failed: state.failed,
    processed: state.processed,
    remaining: rows.length - state.processed,
    roomSummary: summarizeRoomTypesFromRows(state.committedRows),
    rowResults: state.rowResults,
    total: rows.length,
    updated: state.updated,
  };
}
