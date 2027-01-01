import { lookUp } from "../lookUp";
import type { Person } from "../useTrip";

export const ROOM_TYPES = [
  "Single",
  "Twin",
  "Double",
  "Triple",
  "Child with Bed",
  "Family Room",
] as const;

/** Every visa status, in the full words a person picks from. */
export const VISA_CHOICES = [
  { label: "No visa needed", value: "Not Required" },
  { label: "Visa on arrival", value: "Visa on Arrival" },
  { label: "Not started", value: "Not Started" },
  { label: "Getting ready, list sent", value: "Checklist Shared" },
  { label: "Getting ready, papers to come", value: "Documents Pending" },
  { label: "Getting ready, papers checked", value: "Documents Verified" },
  { label: "Getting ready, appointment made", value: "Appointment Scheduled" },
  { label: "Applied", value: "Submitted" },
  { label: "Applied, waiting for an answer", value: "Awaiting" },
  { label: "Applied again", value: "Re-applied" },
  { label: "Granted", value: "Approved" },
  { label: "Refused", value: "Rejected" },
] as const;
export const asVisaStatus = (value: string) =>
  VISA_CHOICES.find((choice) => choice.value === value)?.value;
export const visaFullWord = (status: string) =>
  VISA_CHOICES.find(({ value }) => value === status)?.label ?? status;

const SHORT_VISA = {
  Approved: "Granted",
  Awaiting: "Applied",
  "Not Required": "Not needed",
  "Not Started": "Not started",
  "Re-applied": "Applied",
  Rejected: "Refused",
  Submitted: "Applied",
  "Visa on Arrival": "On arrival",
} satisfies Record<string, string>;
/** The few words a list uses. */
export const visaWord = (status: string) => lookUp(SHORT_VISA, status) ?? "Getting ready";

const PASSPORT_WORDS = {
  correction_required: "To correct",
  none: "Missing",
  pending: "Not compared",
  verified: "Compared",
} satisfies Record<string, string>;
type Passport = Pick<Person, "passportCheckStatus" | "passportPictureMissing">;
/** Typed by hand or from a sheet, and nobody compared it: there is nothing to compare it with yet. */
const isTypedOnly = ({ passportCheckStatus, passportPictureMissing }: Passport) =>
  passportPictureMissing && passportCheckStatus === "pending";
export const isToCompare = (person: Passport) =>
  person.passportCheckStatus === "pending" && !person.passportPictureMissing;
export const passportWord = (person: Passport) =>
  isTypedOnly(person) ? "No picture" : (lookUp(PASSPORT_WORDS, person.passportCheckStatus) ?? "");

export const CALL_CHOICES = [
  { label: "Not called", value: "Pending" },
  { label: "Called", value: "Done" },
  { label: "No answer", value: "No response" },
] as const;
export const callWord = (status: string) =>
  CALL_CHOICES.find(({ value }) => value === status)?.label ?? status;

export const FOOD_CHOICES = ["Veg", "Non-Veg", "Jain", "Vegan"] as const;
export const GUEST_CHOICES = ["Employee", "Client", "VIP"] as const;
export const PAY_CHOICES = ["Company Paid", "Self Paid", "Upgraded Self Paid"] as const;

/** A value nobody has told the CRM yet is not shown as if somebody had. */
export const recorded = (
  person: Person,
  field: Person["notRecordedFields"][number],
  value: string
) => (person.notRecordedFields.includes(field) ? "Not recorded" : value);

/** "Twin", or "Twin, not confirmed" while nobody has said it. */
export const kindOfRoom = ({ notRecordedFields, roomType }: Person) =>
  notRecordedFields.includes("roomType") ? `${roomType}, not confirmed` : roomType;
