import type { PassengerKind } from "@convex/crm/passengerKindPolicy";
import type { SheetReading } from "./sheetReading";

/** Which of the CRM's fields the read tabs of a sheet have a column for. */
const fieldsOf = ({ tabs }: SheetReading) =>
  new Set(
    tabs.flatMap((tab) => (tab.isRead ? tab.columns.flatMap(({ field }) => field || []) : []))
  );

const FOR_THE_AIRLINE = ["willingToGo", "internationalPnr", "domesticPnr", "internationalFare"];
/** Only the list of everybody on a trip says these. */
const ABOUT_THE_PERSON = [
  "dealerCode",
  "description",
  "guardianName",
  "minor",
  "rsoName",
  "soName",
];
/** A list of everybody has these too. A visa or passport sheet has none, a rooming list may. */
const ABOUT_THE_TRAVEL = ["email", "foodPreference", "travelHub"];
const ROOMING = /^rooming/i;

/**
 * What a sheet is, from its columns. A sheet is read once as the list of everybody and once as the
 * airline's list, and what the columns hold decides. It is a guess: staff see it and can change it.
 */
export function sheetKindOf(everybody: SheetReading, airline: SheetReading): PassengerKind {
  const [fields, airlineFields] = [fieldsOf(everybody), fieldsOf(airline)];
  const has = (names: readonly string[]) => names.some((name) => fields.has(name));
  const isWholeList = has(ABOUT_THE_TRAVEL);
  if (FOR_THE_AIRLINE.some((name) => airlineFields.has(name))) {
    return "passenger";
  }
  if (has(ABOUT_THE_PERSON)) {
    return "traveller";
  }
  if (has(["appointmentDate"]) || (has(["visaStatus"]) && !isWholeList)) {
    return "visa";
  }
  const saysRooming = everybody.tabs.some(
    ({ columns, isRead }) =>
      isRead && columns.some(({ field, heading }) => field === "roomType" && ROOMING.test(heading))
  );
  if (saysRooming || (has(["roomType"]) && !isWholeList)) {
    return "rooming";
  }
  return has(["passportValid", "passportIssueDate", "passportExpiryDate", "placeOfIssue"]) &&
    !isWholeList
    ? "passport"
    : "traveller";
}
