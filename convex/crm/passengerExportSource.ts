import type { PaginationOptions } from "convex/server";
import { ConvexError } from "convex/values";
import type { PassengerExportKind } from "../../src/lib/portal/passengerExportContract";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { getOfficeVisibleJob } from "./importProcessor";
import type { PortalAccess } from "./lib";
import { mapInBoundedBatches } from "./paginationPolicy";
import { PASSENGER_EXPORT_MAX_TICKETS_PER_TRAVELLER } from "./passengerExportPolicy";
import { canViewPassengerKinds } from "./passengerKindPolicy";
import { guardianIdsOf } from "./travellerGuardians";

export interface PassengerExportSourcePageArgs {
  access: PortalAccess;
  exportKind: PassengerExportKind;
  jobCardId: Id<"jobCards">;
  paginationOpts: PaginationOptions;
  verifiedPassportsOnly: boolean;
}

function textOrEmpty(value: string | null | undefined) {
  return value ?? "";
}

function booleanOrFalse(value: boolean | undefined) {
  return value ?? false;
}

function presentVisa(traveller: Doc<"travellers">, visaRecord: Doc<"visaRecords"> | null) {
  if (visaRecord) {
    return {
      appointmentDate: textOrEmpty(visaRecord.appointmentDate),
      notes: textOrEmpty(visaRecord.notes),
      status: visaRecord.status,
    };
  }
  return {
    appointmentDate: textOrEmpty(traveller.biometricAppointmentDate),
    notes: "",
    status: traveller.visaStatus,
  };
}

/**
 * The Travel Batch's start, then the Job Card's. The traveller's own date comes last: it is copied
 * from the Job Card when the traveller is added and does not follow when the trip moves.
 */
function guestTravelDates(
  traveller: Doc<"travellers">,
  travelBatch: Doc<"travelBatches"> | null,
  job: Doc<"jobCards">
) {
  // Start and end come from one record, so a batch never ends on the Job Card's date.
  const trip = [travelBatch, job].find((record) => record?.travelStartDate);
  return {
    travelDate: textOrEmpty(trip?.travelStartDate || traveller.travelDate),
    travelEndDate: textOrEmpty(trip?.travelEndDate),
  };
}

function presentPassportCheck(passport: Doc<"passportDetails"> | null) {
  return {
    // A scan read from Google Drive stays there (ADR 0022); the record keeps only its file id.
    hasScan: Boolean(passport?.storageId || passport?.driveFileId),
    reason: passport?.checkReason,
    status: passport?.checkStatus ?? ("pending" as const),
  };
}

/**
 * The details a sheet may carry. The check is read in the same transaction as the details it
 * covers, so a check that changes while an export runs can't let unverified details through.
 */
function exportablePassportPayload(
  passport: Doc<"passportDetails"> | null,
  verifiedPassportsOnly: boolean
) {
  if (verifiedPassportsOnly && passport?.checkStatus !== "verified") {
    return "";
  }
  return textOrEmpty(passport?.encryptedPayload);
}

async function passengerExportSourceRow(
  ctx: QueryCtx,
  traveller: Doc<"travellers">,
  job: Doc<"jobCards">,
  verifiedPassportsOnly: boolean
) {
  const [passport, visaRecord, ticketRows, travelBatch, ...guardians] = await Promise.all([
    ctx.db
      .query("passportDetails")
      .withIndex("by_travellerId", (q) => q.eq("travellerId", traveller._id))
      .unique(),
    ctx.db
      .query("visaRecords")
      .withIndex("by_travellerId", (q) => q.eq("travellerId", traveller._id))
      .unique(),
    ctx.db
      .query("tickets")
      .withIndex("by_travellerId", (q) => q.eq("travellerId", traveller._id))
      .take(PASSENGER_EXPORT_MAX_TICKETS_PER_TRAVELLER + 1),
    traveller.travelBatchId ? ctx.db.get("travelBatches", traveller.travelBatchId) : null,
    ...guardianIdsOf(traveller).map((id) => ctx.db.get("travellers", id)),
  ]);
  if (ticketRows.length > PASSENGER_EXPORT_MAX_TICKETS_PER_TRAVELLER) {
    throw new ConvexError(
      `Traveller export ticket relations exceed ${PASSENGER_EXPORT_MAX_TICKETS_PER_TRAVELLER}`
    );
  }
  const tickets = await mapInBoundedBatches(ticketRows, async (ticket) => {
    const pnr = ticket.pnrId ? await ctx.db.get("pnrs", ticket.pnrId) : null;
    return {
      airline: textOrEmpty(pnr?.airline),
      fareType: textOrEmpty(pnr?.fareType),
      pnrCode: textOrEmpty(pnr?.pnrCode),
      route: textOrEmpty(pnr?.route),
      ticketNumber: textOrEmpty(ticket.ticketNumber),
      ticketType: textOrEmpty(ticket.ticketType),
    };
  });
  return {
    cancellation: booleanOrFalse(traveller.cancellation),
    contactNo: textOrEmpty(traveller.contactNo),
    createdAt: traveller.createdAt,
    encryptedPassportPayload: exportablePassportPayload(passport, verifiedPassportsOnly),
    foodPreference: traveller.foodPreference,
    fullName: traveller.fullName,
    gender: textOrEmpty(traveller.gender),
    givenName: textOrEmpty(traveller.givenName),
    // Office-only export of one Job Card: guardians are on the same roster (ADR 0018).
    guardianNames: guardians.flatMap((guardian) =>
      guardian && String(guardian.jobCardId) === String(traveller.jobCardId)
        ? [guardian.fullName]
        : []
    ),
    hotelAllocation: textOrEmpty(traveller.hotelAllocation),
    isMinor: traveller.isMinor ?? null,
    lastMinuteDrop: booleanOrFalse(traveller.lastMinuteDrop),
    // Received or pending for a minor; null for anyone else (ADR 0018).
    parentalConsentReceived: traveller.isMinor === true ? Boolean(traveller.parentalConsent) : null,
    passportCheck: presentPassportCheck(passport),
    paymentType: traveller.paymentType,
    roomType: traveller.roomType,
    sourceDealerCode: textOrEmpty(traveller.sourceDealerCode),
    sourceDealerName: textOrEmpty(traveller.sourceDealerName),
    sourceDescription: textOrEmpty(traveller.sourceDescription),
    sourceGroup: textOrEmpty(traveller.sourceGroup),
    sourceRowNumber: traveller.sourceRowNumber ?? null,
    sourceRsoName: textOrEmpty(traveller.sourceRsoName),
    sourceSheet: textOrEmpty(traveller.sourceSheet),
    sourceSoName: textOrEmpty(traveller.sourceSoName),
    specialRequests: textOrEmpty(traveller.specialRequests),
    surname: textOrEmpty(traveller.surname),
    tickets,
    travelBatchCode: textOrEmpty(travelBatch?.batchCode),
    travelBatchId: textOrEmpty(traveller.travelBatchId),
    travelBatchReference: textOrEmpty(travelBatch?.batchReference),
    ...guestTravelDates(traveller, travelBatch, job),
    travelHub: textOrEmpty(traveller.travelHub),
    travellerId: traveller._id,
    visa: presentVisa(traveller, visaRecord),
    visaRequired: traveller.visaRequired,
    visaStatus: traveller.visaStatus,
  };
}

/** One bounded page of the Job Card's guests, for someone who may make this sheet of it. */
async function exportGuestPage(
  ctx: QueryCtx,
  args: Omit<PassengerExportSourcePageArgs, "verifiedPassportsOnly">
) {
  if (!canViewPassengerKinds(args.access, [args.exportKind])) {
    throw new ConvexError("FORBIDDEN");
  }
  const jobCardId = ctx.db.normalizeId("jobCards", args.jobCardId);
  if (!jobCardId) {
    throw new ConvexError("Invalid Job Card id");
  }
  const job = await getOfficeVisibleJob(ctx, args.access, jobCardId);
  if (!job) {
    throw new ConvexError("FORBIDDEN");
  }
  const page = await ctx.db
    .query("travellers")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .paginate(args.paginationOpts);
  return { job, page };
}

export async function getPassengerExportSourcePageHandler(
  ctx: QueryCtx,
  args: PassengerExportSourcePageArgs
) {
  const { job, page } = await exportGuestPage(ctx, args);
  const rows = await mapInBoundedBatches(page.page, (traveller) =>
    passengerExportSourceRow(ctx, traveller, job, args.verifiedPassportsOnly)
  );
  return {
    ...page,
    clientName: job.clientName,
    jobCode: job.jobCode,
    page: rows,
  };
}

/** What the counts in the export dialog need of each guest, and none of the sheet's other reads. */
export async function getPassengerExportPassportPageHandler(
  ctx: QueryCtx,
  args: Omit<PassengerExportSourcePageArgs, "verifiedPassportsOnly">
) {
  const { job, page } = await exportGuestPage(ctx, args);
  const rows = await mapInBoundedBatches(page.page, async (traveller) => {
    const [passport, travelBatch] = await Promise.all([
      ctx.db
        .query("passportDetails")
        .withIndex("by_travellerId", (q) => q.eq("travellerId", traveller._id))
        .unique(),
      traveller.travelBatchId ? ctx.db.get("travelBatches", traveller.travelBatchId) : null,
    ]);
    return {
      encryptedPassportPayload: textOrEmpty(passport?.encryptedPayload),
      passportCheck: presentPassportCheck(passport),
      travelDate: guestTravelDates(traveller, travelBatch, job).travelDate,
    };
  });
  return { continueCursor: page.continueCursor, isDone: page.isDone, page: rows };
}
