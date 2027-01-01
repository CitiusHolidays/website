import { v } from "convex/values";
import type { PassengerExportRow } from "../../src/lib/portal/passengerExportContract";
import type { Id } from "../_generated/dataModel";
import {
  type PassportCheckStatus,
  type PassportCorrectionReason,
  passportCheckStatusValidator,
  passportCorrectionReasonValidator,
} from "./lib/passportCheckRules";

export interface PassengerExportSourceTicket {
  airline: string;
  fareType: string;
  pnrCode: string;
  route: string;
  ticketNumber: string;
  ticketType: string;
}

interface PassengerExportPassportCheck {
  hasScan: boolean;
  reason?: PassportCorrectionReason;
  status: PassportCheckStatus;
}

export interface PassengerExportSourceRow {
  contactNo: string;
  createdAt: number;
  encryptedPassportPayload: string;
  foodPreference: string;
  fullName: string;
  gender: string;
  givenName: string;
  guardianNames: string[];
  hotelAllocation: string;
  isMinor: boolean | null;
  notTravelling: boolean;
  parentalConsentReceived: boolean | null;
  passportCheck: PassengerExportPassportCheck;
  paymentType: string;
  roomType: string;
  /** Absent in an export that was under way before it was asked. */
  roomTypeConfirmed?: boolean;
  sourceDealerCode: string;
  sourceDealerName: string;
  sourceDescription: string;
  sourceGroup: string;
  sourceRowNumber: number | null;
  sourceRsoName: string;
  sourceSheet: string;
  sourceSoName: string;
  specialRequests: string;
  surname: string;
  tickets: PassengerExportSourceTicket[];
  travelBatchCode: string;
  travelBatchId: string;
  travelBatchReference: string;
  travelDate: string;
  travelEndDate: string;
  travelHub: string;
  travellerId: Id<"travellers">;
  visa: { appointmentDate: string; notes: string; status: string };
  visaRequired: boolean;
  visaStatus: string;
}

/** What the counts read of a guest; the encrypted payload never leaves the server. */
export type PassengerExportPassportRow = Pick<
  PassengerExportSourceRow,
  "encryptedPassportPayload" | "passportCheck" | "travelDate"
>;

export interface PassengerExportSortableRow extends PassengerExportRow {
  createdAt: number;
}

const passportCheckValidator = v.object({
  hasScan: v.boolean(),
  reason: v.optional(passportCorrectionReasonValidator),
  status: passportCheckStatusValidator,
});

export const passengerExportSourceRowValidator = v.object({
  contactNo: v.string(),
  createdAt: v.number(),
  encryptedPassportPayload: v.string(),
  foodPreference: v.string(),
  fullName: v.string(),
  gender: v.string(),
  givenName: v.string(),
  guardianNames: v.array(v.string()),
  hotelAllocation: v.string(),
  isMinor: v.union(v.boolean(), v.null()),
  notTravelling: v.boolean(),
  parentalConsentReceived: v.union(v.boolean(), v.null()),
  passportCheck: passportCheckValidator,
  paymentType: v.string(),
  roomType: v.string(),
  roomTypeConfirmed: v.optional(v.boolean()),
  sourceDealerCode: v.string(),
  sourceDealerName: v.string(),
  sourceDescription: v.string(),
  sourceGroup: v.string(),
  sourceRowNumber: v.union(v.number(), v.null()),
  sourceRsoName: v.string(),
  sourceSheet: v.string(),
  sourceSoName: v.string(),
  specialRequests: v.string(),
  surname: v.string(),
  tickets: v.array(
    v.object({
      airline: v.string(),
      fareType: v.string(),
      pnrCode: v.string(),
      route: v.string(),
      ticketNumber: v.string(),
      ticketType: v.string(),
    })
  ),
  travelBatchCode: v.string(),
  travelBatchId: v.string(),
  travelBatchReference: v.string(),
  travelDate: v.string(),
  travelEndDate: v.string(),
  travelHub: v.string(),
  travellerId: v.id("travellers"),
  visa: v.object({ appointmentDate: v.string(), notes: v.string(), status: v.string() }),
  visaRequired: v.boolean(),
  visaStatus: v.string(),
});

export const passengerExportSourcePageValidator = v.object({
  clientName: v.string(),
  continueCursor: v.string(),
  isDone: v.boolean(),
  jobCode: v.string(),
  page: v.array(passengerExportSourceRowValidator),
  pageStatus: v.optional(
    v.union(v.literal("SplitRecommended"), v.literal("SplitRequired"), v.null())
  ),
  splitCursor: v.optional(v.union(v.string(), v.null())),
});

export const passengerExportPassportPageValidator = v.object({
  continueCursor: v.string(),
  isDone: v.boolean(),
  notTravelling: v.number(),
  page: v.array(
    v.object({
      encryptedPassportPayload: v.string(),
      passportCheck: passportCheckValidator,
      travelDate: v.string(),
    })
  ),
});
