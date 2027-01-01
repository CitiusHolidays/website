import { type Infer, v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { passportFieldsValidator } from "./lib/passportCheckRules";
import { type PassportDetailField, passportFieldWords } from "./lib/passportFields";
import {
  passportDetailFieldValidator,
  passportDetailWarningValidator,
} from "./passportNameScanValidators";
import {
  type TripPassportFailure,
  type TripPassportReason,
  tripPassportFailureValidator,
  tripPassportOutcomeValidator,
  tripPassportReasonValidator,
  tripPassportStatusValidator,
} from "./tripPassportTables";

/** What the screens get from, and send to, a trip's passports, and the words staff read. */

const REASON_WORDS = {
  adult_child_differs:
    "Somebody on the list has this name, but one is a child and the other an adult.",
  already_verified:
    "This passport was already checked by hand. Confirm to add the picture; it then needs checking again.",
  birth_date_differs: "Somebody on the list has this name but another date of birth.",
  birth_year_unclear: "The year of birth is not clear. Check which year is right.",
  check_digits_wrong: "Part of the passport was hard to read, so its numbers do not add up.",
  details_differ: "The details do not agree.",
  details_unreadable: "The details saved for this traveller cannot be opened.",
  gender_differs: "Somebody on the list has this name, but the gender is another one.",
  name_cut_short: "The name is too long for the passport's lines and may be cut short.",
  names_disagree: "The name is printed in two places on the page, and they read differently.",
  no_machine_readable_lines: "The two lines at the foot of the passport could not be read.",
  no_passport_found: "No passport was found on this page.",
  number_differs: "Somebody on the list has this name but another passport number.",
  number_on_other_name: "Somebody with another name has this passport number.",
  number_on_several: "Several people on the list have this passport number.",
  one_name_only: "Only one name was read, not a surname and given names.",
  same_name_two_passports:
    "This is a second passport in a name that was once on the list. It may be another person.",
  several_passports:
    "There is more than one passport in this file. Upload each one as its own file, then mark this one as not needed.",
  several_same_name: "Several people on the list have this name.",
  similar_name: "Somebody on the list has a similar name.",
  trip_too_large:
    "This trip has too many travellers to match automatically. Choose the person yourself.",
  undone: "Somebody took this passport back from the traveller.",
  which_group: "This trip has several travel batches. Choose the one this traveller is in.",
} as const satisfies Record<TripPassportReason, string>;

/** Why a file waits, in words staff read. It names fields and never holds a value. */
function reasonWords(reason: TripPassportReason, fields: readonly PassportDetailField[] = []) {
  return reason === "details_differ" && fields.length > 0
    ? `The traveller has another ${passportFieldWords(fields)} than this passport.`
    : REASON_WORDS[reason];
}

const TAKEN_BACK_WORDS = "Waiting again: somebody took back what was decided.";

/** Why this file waits. After a decision was taken back it says so first, then the old reason. */
export function waitingWords({
  reason,
  reasonFields,
  settledBy,
}: Pick<Doc<"tripPassportFiles">, "reason" | "reasonFields" | "settledBy">) {
  const own = reason ? reasonWords(reason, reasonFields) : "";
  return settledBy
    ? [TAKEN_BACK_WORDS, own].filter(Boolean).join(" ")
    : own || reasonWords("undone");
}

const FAILURE_WORDS = {
  access_changed:
    "The person who uploaded this can no longer work on this trip's passports. Try again to take it over.",
  copy_missing: "The file is no longer there. Upload it again.",
  drive_unavailable: "Google Drive did not take the file. Try again.",
  file_gone_from_drive: "The file was taken out of the folder before it was read.",
  photo_unreadable: "This photo could not be opened. Upload it as a JPEG or PDF.",
  read_failed: "Google could not read this file. Try again, or fill in the details by hand.",
  read_interrupted:
    "Reading this file stopped several times. Try again, or fill in the details by hand.",
  too_large: "This file is over 10 MB. Upload a smaller one.",
  unsupported_type: "This is not a JPEG, PNG, HEIC or PDF file.",
} as const satisfies Record<TripPassportFailure, string>;

export function failureWords(failure: TripPassportFailure) {
  return FAILURE_WORDS[failure];
}

export const travellerNameValidator = v.object({ fullName: v.string(), id: v.id("travellers") });

/** One file as the drop list shows it. */
export const tripFileValidator = v.object({
  addedAt: v.number(),
  /** Marked as not a passport, and its picture is still kept, so `undo` brings it back. */
  canTakeBack: v.boolean(),
  dropId: v.id("tripPassportDrops"),
  /** Whoever dropped it; blank for a file put into the folder in Drive. */
  droppedByName: v.string(),
  failure: v.union(v.object({ code: tripPassportFailureValidator, words: v.string() }), v.null()),
  id: v.id("tripPassportFiles"),
  /** Settled without a person. */
  isAutomatic: v.boolean(),
  mimeType: v.string(),
  outcome: v.union(tripPassportOutcomeValidator, v.null()),
  revision: v.number(),
  size: v.number(),
  status: tripPassportStatusValidator,
  traveller: v.union(travellerNameValidator, v.null()),
});

/** One line of the short list of passports that need a person. */
export const waitingPassportValidator = v.object({
  addedAt: v.number(),
  candidates: v.array(travellerNameValidator),
  /** Blank when no name was read. */
  givenNames: v.string(),
  id: v.id("tripPassportFiles"),
  mimeType: v.string(),
  reason: v.object({ code: tripPassportReasonValidator, words: v.string() }),
  revision: v.number(),
  surname: v.string(),
});

/** A waiting passport opened beside its picture: this holds the fields read. */
export const openedPassportValidator = v.object({
  candidates: v.array(travellerNameValidator),
  /** The fields that speak against the suggested traveller. */
  differingFields: v.array(passportDetailFieldValidator),
  fields: passportFieldsValidator,
  givenNames: v.string(),
  id: v.id("tripPassportFiles"),
  reason: v.string(),
  revision: v.number(),
  surname: v.string(),
  travelBatches: v.array(v.object({ id: v.id("travelBatches"), label: v.string() })),
  warnings: v.array(passportDetailWarningValidator),
});

export const settleTargetValidator = v.union(
  v.object({ kind: v.literal("existing"), travellerId: v.string() }),
  /** `travelBatchId` is needed when the trip has several. */
  v.object({ kind: v.literal("new"), travelBatchId: v.optional(v.string()) })
);

export const settleResultValidator = v.union(
  v.object({
    /**
     * Null when settling it was the staff check too. Otherwise the reason in plain words, such as
     * the fields still missing: the passport is saved and counts as not checked.
     */
    notCheckedBecause: v.union(v.string(), v.null()),
    /** The file's own now, which `undo` asks for. */
    revision: v.number(),
    status: v.literal("saved"),
    travellerId: v.id("travellers"),
  }),
  /** The traveller has other values in these fields: ask, then send `replaceDiffering`. */
  v.object({ differs: v.array(passportDetailFieldValidator), status: v.literal("needs_answer") })
);
export type SettleResult = Infer<typeof settleResultValidator>;

export const passportPictureValidator = v.union(
  v.object({ bytes: v.bytes(), mimeType: v.string(), status: v.literal("picture") }),
  v.object({
    /**
     * `none`: there never was one. `gone_from_drive`: it was only in Drive and is not there now.
     * `drive_off`: it is only in Drive, which is not connected. `drive_unavailable`: Google did not
     * answer; try again. `unreadable`: there is a file and it cannot be shown.
     */
    status: v.union(
      v.literal("drive_off"),
      v.literal("drive_unavailable"),
      v.literal("gone_from_drive"),
      v.literal("none"),
      v.literal("unreadable")
    ),
  })
);
export type PassportPicture = Infer<typeof passportPictureValidator>;

export const tripProgressValidator = v.object({
  /** Travellers who had this passport already, or files that are in the folder twice. */
  alreadyThere: v.number(),
  completed: v.number(),
  dropped: v.number(),
  failed: v.number(),
  jobCardId: v.id("jobCards"),
  made: v.number(),
  notPassports: v.number(),
  /** On their way: being sent to Drive or read. */
  processing: v.number(),
  read: v.number(),
  waiting: v.number(),
});

export const departureValidator = v.object({
  confirmedPax: v.number(),
  /** Only the first travellers of a very large trip were counted. */
  isPartial: v.boolean(),
  minorsWithoutConsent: v.number(),
  minorsWithoutGuardian: v.number(),
  /** Travellers whose food, room, payment, guest type or visa need nobody has recorded. */
  notRecorded: v.number(),
  passportsExpired: v.number(),
  /** Still valid, but for less than six months after the trip ends. */
  passportsExpiringSoon: v.number(),
  passportsMissing: v.number(),
  /** With a picture and not compared yet, or sent back for a correction. */
  passportsNotChecked: v.number(),
  /** The number is typed or imported, and there is no picture of it. */
  passportsWithoutPicture: v.number(),
  roomsMissing: v.number(),
  tourManagerMissing: v.boolean(),
  travellers: v.number(),
  /** More people on the list than the confirmed number. A warning, never a stop. */
  travellersOverConfirmed: v.number(),
  visasMissing: v.number(),
});

/** What the reader made of a traveller's picture, for the window that is open on it. */
export const travellerReadingValidator = v.union(
  v.object({
    fields: passportFieldsValidator,
    givenNames: v.string(),
    status: v.literal("read"),
    surname: v.string(),
    warnings: v.array(passportDetailWarningValidator),
  }),
  v.object({ status: v.union(v.literal("drive_off"), v.literal("nothing_read")) })
);
export type TravellerReading = Infer<typeof travellerReadingValidator>;
