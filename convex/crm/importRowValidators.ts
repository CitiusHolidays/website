import { v } from "convex/values";
import { roomTypeValidator } from "../lib/roomTypeValidators";
import { earlierRowValuesValidator } from "./earlierImportValues";

const importKindValidator = v.union(
  v.literal("passenger"),
  v.literal("traveller"),
  v.literal("rooming"),
  v.literal("passport"),
  v.literal("visa")
);

/** The insurance and exceptions sheets are export only: import never takes them. */
export const exportKindValidator = v.union(
  ...importKindValidator.members,
  v.literal("insurance"),
  v.literal("exceptions")
);

const foodPreferenceValidator = v.union(
  v.literal("Veg"),
  v.literal("Non-Veg"),
  v.literal("Jain"),
  v.literal("Vegan")
);

const guestTypeValidator = v.optional(
  v.union(v.literal("Employee"), v.literal("Client"), v.literal("VIP"))
);

const paymentTypeValidator = v.optional(
  v.union(v.literal("Company Paid"), v.literal("Self Paid"), v.literal("Upgraded Self Paid"))
);

const visaStatusValidator = v.union(
  v.literal("Not Required"),
  v.literal("Visa on Arrival"),
  v.literal("Not Started"),
  v.literal("Checklist Shared"),
  v.literal("Documents Pending"),
  v.literal("Documents Verified"),
  v.literal("Appointment Scheduled"),
  v.literal("Submitted"),
  v.literal("Awaiting"),
  v.literal("Approved"),
  v.literal("Rejected"),
  v.literal("Re-applied")
);

const canonicalGenderValidator = v.optional(
  v.union(v.literal(""), v.literal("Male"), v.literal("Female"))
);

const importedGenderValidator = v.optional(
  v.union(
    v.literal(""),
    v.literal("Male"),
    v.literal("Female"),
    v.literal("M"),
    v.literal("F"),
    v.literal("male"),
    v.literal("female")
  )
);

const importedRoomTypeValidator = v.union(
  roomTypeValidator,
  v.literal("SGL"),
  v.literal("TPL"),
  v.literal("DBL")
);

const minorStatusValidator = v.optional(v.union(v.literal("adult"), v.literal("minor")));

/** Parent/Guardian columns and age evidence from the sheet (ADR 0018). */
const guardianImportFields = {
  ageYears: v.optional(v.number()),
  // Up to two Parent/Guardian names per row, each with an optional phone or email.
  guardians: v.optional(v.array(v.object({ contact: v.optional(v.string()), name: v.string() }))),
  minorStatus: minorStatusValidator,
  // Our own traveller list says so. Decides only how a new guest starts: nobody saved is changed.
  notTravelling: v.optional(v.boolean()),
  // Parental consent column: true records Operations' mark on a minor, false clears it, absent
  // leaves it unchanged.
  parentalConsentReceived: v.optional(v.boolean()),
};

const ticketingImportRow = v.optional(
  v.object({
    domesticPnr: v.optional(v.string()),
    domesticTicket: v.optional(v.string()),
    domesticVendor: v.optional(v.string()),
    internationalFare: v.optional(v.string()),
    internationalPnr: v.optional(v.string()),
    internationalVendor: v.optional(v.string()),
  })
);

export const importRowChoiceValidator = v.object({
  addRemoved: v.optional(v.boolean()),
  takeSheet: v.optional(v.record(v.string(), v.string())),
});

/** What the check showed for a row: the guest, and a fingerprint of each value the row can write. */
export const shownGuestFields = {
  seen: v.optional(v.record(v.string(), v.string())),
  travellerId: v.union(v.id("travellers"), v.null()),
};
/** One check of a sheet. Its rows are a list, for a sheet's name may have letters no key can have. */
export const importCheckValidator = v.object({
  id: v.string(),
  rows: v.array(v.object({ ...shownGuestFields, id: v.string() })),
});

/**
 * A field that is absent or blank is one the sheet does not say. It leaves a saved guest as they
 * are, and a new guest gets the usual value (`travellerCreateDefaults`).
 */
export const internalPassengerImportRow = v.object({
  ...guardianImportFields,
  biometricAppointmentDate: v.optional(v.string()),
  // Calendar-checked date of birth used only to decide minor status; it is never stored on
  // the Traveller (the passport payload stays the encrypted copy).
  birthDate: v.optional(v.string()),
  /** What the check showed before this upload (`importLateUpload.ts`). */
  check: v.optional(v.object({ ...shownGuestFields, id: v.string() })),
  /** What the person uploading chose for this row (`importSavedValues.ts`). */
  choice: v.optional(importRowChoiceValidator),
  contactNo: v.optional(v.string()),
  domesticTravelRequired: v.optional(v.boolean()),
  /** What a guest saved before may be found by; never stored (`earlierImportValues.ts`). */
  earlier: v.optional(earlierRowValuesValidator),
  /** Taken from a traveller master only, and only for a guest who has none. */
  email: v.optional(v.string()),
  encryptedPassportPayload: v.optional(v.string()),
  foodPreference: v.optional(foodPreferenceValidator),
  fullName: v.string(),
  gender: canonicalGenderValidator,
  givenName: v.optional(v.string()),
  guestType: guestTypeValidator,
  hotelAllocation: v.optional(v.string()),
  id: v.string(),
  importKey: v.string(),
  /** The key says no more than the name, which its hash no longer tells. */
  importKeyIsName: v.optional(v.boolean()),
  importKind: v.optional(importKindValidator),
  passportContentFingerprint: v.optional(v.string()),
  passportExpiryDate: v.optional(v.string()),
  passportLastFour: v.optional(v.string()),
  passportNumberHash: v.optional(v.string()),
  /** The hash of the number with the spaces it was typed with, as older records hold it. */
  passportNumberSpacedHash: v.optional(v.string()),
  passportStatus: v.optional(v.string()),
  paymentType: paymentTypeValidator,
  roomType: v.optional(roomTypeValidator),
  sourceDealerCode: v.optional(v.string()),
  sourceDealerName: v.optional(v.string()),
  sourceDescription: v.optional(v.string()),
  sourceGroup: v.optional(v.string()),
  sourceRowNumber: v.number(),
  sourceRsoName: v.optional(v.string()),
  sourceSheet: v.string(),
  sourceSoName: v.optional(v.string()),
  specialRequests: v.optional(v.string()),
  surname: v.optional(v.string()),
  ticketing: ticketingImportRow,
  travelBatchId: v.optional(v.string()),
  travelBatchReference: v.optional(v.string()),
  travelHub: v.optional(v.string()),
  visaNotes: v.optional(v.string()),
  visaRequired: v.optional(v.boolean()),
  visaStatus: v.optional(visaStatusValidator),
});

export const publicPassengerImportRow = v.object({
  ...guardianImportFields,
  biometricAppointmentDate: v.optional(v.string()),
  contactNo: v.optional(v.string()),
  domesticTravelRequired: v.optional(v.boolean()),
  /** Taken from a traveller master only, and only for a guest who has none. */
  email: v.optional(v.string()),
  foodPreference: v.optional(foodPreferenceValidator),
  fullName: v.string(),
  gender: importedGenderValidator,
  givenName: v.optional(v.string()),
  guestType: guestTypeValidator,
  hotelAllocation: v.optional(v.string()),
  id: v.string(),
  importKey: v.string(),
  importKind: v.optional(importKindValidator),
  passport: v.object({
    dateOfBirth: v.optional(v.string()),
    expiryDate: v.optional(v.string()),
    issueDate: v.optional(v.string()),
    nationality: v.optional(v.string()),
    number: v.optional(v.string()),
    placeOfIssue: v.optional(v.string()),
  }),
  passportStatus: v.optional(v.string()),
  paymentType: paymentTypeValidator,
  roomType: v.optional(importedRoomTypeValidator),
  sourceDealerCode: v.optional(v.string()),
  sourceDealerName: v.optional(v.string()),
  sourceDescription: v.optional(v.string()),
  sourceGroup: v.optional(v.string()),
  sourceRowNumber: v.number(),
  sourceRsoName: v.optional(v.string()),
  sourceSheet: v.string(),
  sourceSoName: v.optional(v.string()),
  sourceStatus: v.optional(v.string()),
  specialRequests: v.optional(v.string()),
  surname: v.optional(v.string()),
  ticketing: ticketingImportRow,
  travelBatchId: v.optional(v.string()),
  travelBatchReference: v.optional(v.string()),
  travelHub: v.optional(v.string()),
  visaNotes: v.optional(v.string()),
  visaRequired: v.optional(v.boolean()),
  visaStatus: v.optional(visaStatusValidator),
});
