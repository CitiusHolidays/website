import { v } from "convex/values";
import type { Doc } from "../../_generated/dataModel";
import { literalUnion } from "../../lib/literalValidators";
import { isVisaSettled } from "../figureLists";
import { hotelCandidate } from "./hotelText";
import { travellerPassportCheck } from "./passportCheckRules";
import { isOnExtraBed, writtenRoom } from "./roomText";
import { textMark } from "./textMark";

/** The numbers saved per departing group (`tripCounts`). Each traveller adds 0 or 1 to every one. */
export const TRIP_COUNT_KEYS = [
  "active",
  "childrenToSettle",
  "everAdded",
  "extraBeds",
  "namedRooms",
  "passportsAdded",
  "passportsCompared",
  "passportsToCorrect",
  "passportsWithoutPicture",
  "roomToLookAt",
  "visasAsked",
  "visasDone",
  "visasNeeded",
  "visasOnArrival",
  "visasRefused",
  "withRoom",
  "withoutTicket",
] as const;
export type TripCountKey = (typeof TRIP_COUNT_KEYS)[number];
export type TripCountValues = Record<TripCountKey, number>;

export const tripCountKeyValidator = literalUnion(TRIP_COUNT_KEYS);
/** The same numbers as columns of `tripCounts`. */
export const tripCountFields = {
  active: v.number(),
  childrenToSettle: v.number(),
  everAdded: v.number(),
  extraBeds: v.number(),
  /** With a text for the room that could be the name of a hotel (`lib/hotelText`). */
  namedRooms: v.number(),
  passportsAdded: v.number(),
  passportsCompared: v.number(),
  passportsToCorrect: v.number(),
  passportsWithoutPicture: v.number(),
  roomToLookAt: v.number(),
  visasAsked: v.number(),
  visasDone: v.number(),
  visasNeeded: v.number(),
  visasOnArrival: v.number(),
  visasRefused: v.number(),
  withoutTicket: v.number(),
  withRoom: v.number(),
} satisfies Record<TripCountKey, ReturnType<typeof v.number>>;

export const noCounts = () =>
  ({
    active: 0,
    childrenToSettle: 0,
    everAdded: 0,
    extraBeds: 0,
    namedRooms: 0,
    passportsAdded: 0,
    passportsCompared: 0,
    passportsToCorrect: 0,
    passportsWithoutPicture: 0,
    roomToLookAt: 0,
    visasAsked: 0,
    visasDone: 0,
    visasNeeded: 0,
    visasOnArrival: 0,
    visasRefused: 0,
    withoutTicket: 0,
    withRoom: 0,
  }) satisfies TripCountValues;

/** The application is with the embassy: nobody in the office can do anything but wait. */
const VISA_ASKED = new Set<string>(["Submitted", "Awaiting", "Re-applied"]);

/** Somebody who cancelled or dropped out at the last minute does not travel. */
export const isTravelling = (
  traveller: Pick<Doc<"travellers">, "cancellation" | "lastMinuteDrop">
) => !(traveller.cancellation || traveller.lastMinuteDrop);

function passportKeys(traveller: Doc<"travellers">): TripCountKey[] {
  switch (travellerPassportCheck(traveller)) {
    case "none":
      return [];
    case "verified":
      return ["passportsAdded", "passportsCompared"];
    case "correction_required":
      return ["passportsAdded", "passportsToCorrect"];
    default:
      return traveller.passportPictureMissing
        ? ["passportsAdded", "passportsWithoutPicture"]
        : ["passportsAdded"];
  }
}

function visaKeys({ visaRequired, visaStatus }: Doc<"travellers">): TripCountKey[] {
  if (!visaRequired || visaStatus === "Not Required") {
    return [];
  }
  if (visaStatus === "Visa on Arrival") {
    return ["visasNeeded", "visasDone", "visasOnArrival"];
  }
  if (isVisaSettled(visaStatus)) {
    return ["visasNeeded", "visasDone"];
  }
  if (visaStatus === "Rejected") {
    return ["visasNeeded", "visasRefused"];
  }
  return VISA_ASKED.has(visaStatus) ? ["visasNeeded", "visasAsked"] : ["visasNeeded"];
}

function roomKeys(traveller: Doc<"travellers">): TripCountKey[] {
  if (!writtenRoom(traveller)) {
    return [];
  }
  return [
    "withRoom",
    ...(hotelCandidate(traveller) === undefined ? [] : (["namedRooms"] as const)),
    ...(isOnExtraBed(traveller) ? (["extraBeds"] as const) : []),
    ...(traveller.roomToLookAt ? (["roomToLookAt"] as const) : []),
  ];
}

/** Expiry dates later than this after the last change of somebody trouble no trip planned now. */
const EXPIRY_WATCHED_MS = 2 * 365 * 24 * 60 * 60 * 1000;

/**
 * The expiry date of somebody's passport, when it is near enough to matter to a trip. A date without
 * the passport is none: the passport itself is asked for.
 */
export function nearExpiryOf(traveller: Doc<"travellers">) {
  const { passportExpiryDate, updatedAt } = traveller;
  return passportExpiryDate &&
    travellerPassportCheck(traveller) !== "none" &&
    passportExpiryDate < new Date(updatedAt + EXPIRY_WATCHED_MS).toISOString()
    ? passportExpiryDate
    : undefined;
}

/** The visa desk checked the passport this person has now. */
export const isVisaDeskChecked = ({
  passportExpiryDate,
  visaDeskExpiryDate,
}: Pick<Doc<"travellers">, "passportExpiryDate" | "visaDeskExpiryDate">) =>
  Boolean(passportExpiryDate) && visaDeskExpiryDate === passportExpiryDate;

/** A child needs a guardian on the trip and the parent's consent before it leaves. */
function childKeys(traveller: Doc<"travellers">): TripCountKey[] {
  const hasGuardian = traveller.firstGuardianTravellerId ?? traveller.secondGuardianTravellerId;
  return traveller.isMinor === true && !(hasGuardian && traveller.parentalConsent)
    ? ["childrenToSettle"]
    : [];
}

/** Which of the saved numbers one traveller is in. */
export function countsOfTraveller(traveller: Doc<"travellers">): TripCountKey[] {
  if (!isTravelling(traveller)) {
    return ["everAdded"];
  }
  return [
    "everAdded",
    "active",
    ...(traveller.ticketStatus === "Issued" ? [] : (["withoutTicket"] as const)),
    ...passportKeys(traveller),
    ...visaKeys(traveller),
    ...roomKeys(traveller),
    ...childKeys(traveller),
  ];
}

/**
 * A short mark of everything about a traveller that decides their room, so a change that cannot
 * move anybody asks for no new room plan. A mark, not the values: names stay on the traveller.
 */
export function roomFactsMark(traveller: Doc<"travellers">) {
  const facts = JSON.stringify([
    isTravelling(traveller),
    traveller.travelBatchId ?? "",
    traveller.fullName,
    traveller.gender ?? "",
    traveller.isMinor ?? null,
    traveller.roomType,
    traveller.firstGuardianTravellerId ?? "",
    traveller.secondGuardianTravellerId ?? "",
    (traveller.guardianImportReferences ?? []).length,
    traveller.guestCompanions ?? "",
    traveller.hotelAllocation ?? "",
  ]);
  return textMark(facts);
}
