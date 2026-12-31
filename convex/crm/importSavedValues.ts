import type { Doc } from "../_generated/dataModel";
import { isPlainValue, SET_BY_STAFF } from "../lib/keyedHashFormat";
import { keyedHashOf } from "../lib/passportPayloadCrypto";
import { resolveRoomCategory } from "../lib/roomTypes";
import { propertiesWhen } from "../lib/runtimeValues";
import type { InternalPassengerImportRow } from "./importRows";
import { fullNameKey, namesAfterRow, sameTravellerName } from "./lib/travellerNames";
import { normalizeContact } from "./travellerGuardianPolicy";

/**
 * What a sheet does to the values a guest has saved, one rule for every field:
 * - an empty one is filled;
 * - one the last upload wrote, and nobody touched since, follows the sheet;
 * - any other that differs stays, unless the person uploading chose the sheet's after seeing both.
 * `importedValues` on the guest holds a fingerprint of what the last upload wrote, keyed like a
 * passport number: a copy of the database is enough to try every phone against a plain one. Guests
 * from before December 2026 have none, so for them every difference stays and is shown.
 */

/** What is known of a row and its guest beside their own fields. */
export interface RowContext {
  /** The row's age group on the trip's first day; undefined when it does not tell. */
  isMinor?: boolean;
  /** The reference of the Travel Batch the row names; empty when there is none. */
  travelBatchReference: string;
  /** The notes on the guest's visa record. */
  visaNotes: string;
}

interface SavedField {
  label: string;
  said: (row: InternalPassengerImportRow, context: RowContext) => string;
  /** The guest's value; empty also for a stand-in that nobody chose. */
  saved: (guest: Doc<"travellers">, context: RowContext) => string;
  /** The row's fields that write it: without them the saved value stays. */
  silence: readonly (keyof InternalPassengerImportRow)[];
}

type TextField =
  | "biometricAppointmentDate"
  | "foodPreference"
  | "gender"
  | "guestType"
  | "paymentType"
  | "sourceDealerCode"
  | "sourceDealerName"
  | "sourceDescription"
  | "sourceGroup"
  | "sourceRsoName"
  | "sourceSoName"
  | "specialRequests"
  | "travelHub";

const textField = (field: TextField, label: string): SavedField => ({
  label,
  said: (row) => row[field]?.trim() ?? "",
  saved: (guest) => guest[field]?.trim() ?? "",
  silence: [field],
});

const yesOrNo = (value: boolean | undefined) => {
  if (value === undefined) {
    return "";
  }
  return value ? "Yes" : "No";
};
const flagField = (
  field: "domesticTravelRequired" | "visaRequired",
  label: string
): SavedField => ({
  label,
  said: (row) => yesOrNo(row[field]),
  saved: (guest) => yesOrNo(guest[field]),
  silence: [field],
});

const ageGroup = (isMinor: boolean | undefined) => {
  if (isMinor === undefined) {
    return "";
  }
  return isMinor ? "Minor" : "Adult";
};
/** A rooming sheet leaves its room type as the allocation of a guest without a hotel. */
const hotelName = (value: string | undefined) =>
  resolveRoomCategory(value) ? "" : (value?.trim() ?? "");

const SAVED_FIELDS = {
  biometricAppointmentDate: textField("biometricAppointmentDate", "Biometric date"),
  contactNo: {
    label: "Phone",
    said: (row) => row.contactNo?.trim() ?? "",
    saved: (guest) => guest.contactNo?.trim() ?? "",
    silence: ["contactNo"],
  },
  domesticTravelRequired: flagField("domesticTravelRequired", "Domestic travel"),
  foodPreference: textField("foodPreference", "Food"),
  gender: textField("gender", "Gender"),
  guestType: textField("guestType", "Guest type"),
  hotelAllocation: {
    label: "Hotel",
    said: (row) => hotelName(row.hotelAllocation),
    saved: (guest) => hotelName(guest.hotelAllocation),
    silence: ["hotelAllocation"],
  },
  isMinor: {
    label: "Age group",
    said: (_row, { isMinor }) => ageGroup(isMinor),
    saved: ({ isMinor }) => ageGroup(isMinor),
    silence: ["minorStatus", "ageYears", "birthDate"],
  },
  paymentType: textField("paymentType", "Payment"),
  roomType: {
    label: "Room type",
    said: (row) => resolveRoomCategory(row.roomType) ?? row.roomType ?? "",
    saved: ({ roomType }) => resolveRoomCategory(roomType) ?? roomType ?? "",
    silence: ["roomType"],
  },
  sourceDealerCode: textField("sourceDealerCode", "Dealer code"),
  sourceDealerName: textField("sourceDealerName", "Dealer name"),
  sourceDescription: textField("sourceDescription", "Description"),
  sourceGroup: textField("sourceGroup", "Group"),
  sourceRsoName: textField("sourceRsoName", "RSO name"),
  sourceSoName: textField("sourceSoName", "SO name"),
  specialRequests: textField("specialRequests", "Special requests"),
  travelBatch: {
    label: "Travel in Series",
    said: (_row, { travelBatchReference }) => travelBatchReference,
    saved: (guest) => guest.travelBatchReference ?? "",
    silence: ["travelBatchId", "travelBatchReference"],
  },
  travelHub: textField("travelHub", "Hub"),
  visaNotes: {
    label: "Visa notes",
    said: (row) => (row.importKind === "visa" ? (row.visaNotes?.trim() ?? "") : ""),
    saved: (_guest, { visaNotes }) => visaNotes.trim(),
    silence: ["visaNotes"],
  },
  visaRequired: flagField("visaRequired", "Visa required"),
  visaStatus: {
    label: "Visa status",
    said: (row) => (row.importKind === "visa" ? (row.visaStatus ?? "") : ""),
    saved: ({ visaStatus }) => (visaStatus === "Not Started" ? "" : (visaStatus ?? "")),
    silence: ["visaStatus", "visaRequired"],
  },
} satisfies Record<string, SavedField>;
/** In the order of the guest's own form. */
const ORDER = [
  "gender",
  "contactNo",
  "isMinor",
  "guestType",
  "foodPreference",
  "paymentType",
  "roomType",
  "hotelAllocation",
  "travelHub",
  "specialRequests",
  "travelBatch",
  "domesticTravelRequired",
  "visaRequired",
  "visaStatus",
  "biometricAppointmentDate",
  "visaNotes",
  "sourceDealerCode",
  "sourceDealerName",
  "sourceDescription",
  "sourceGroup",
  "sourceRsoName",
  "sourceSoName",
] as const satisfies readonly (keyof typeof SAVED_FIELDS)[];
const FIELDS = ORDER.map((field): [string, SavedField] => [field, SAVED_FIELDS[field]]);

/** A guest's value the sheet has another one for, as the import window shows it. */
export interface ValueDifference {
  field: string;
  label: string;
  saved: string;
  /** Says which saved value was shown, so that a later one is not overwritten unseen. */
  seen: string;
  sheet: string;
}

/** What the person uploading chose for a row. */
export interface RowChoice {
  /** Add the guest again whom staff removed. */
  addRemoved?: boolean;
  /** The fields to take from the sheet, each with the `seen` of its difference. */
  takeSheet?: Record<string, string>;
}

const SPACES = /\s+/g;
const comparable = (field: string, value: string) => {
  const phone = field === "contactNo" ? normalizeContact(value).phone : "";
  return phone || value.replace(SPACES, " ").toLowerCase();
};

/** Two 32-bit halves over the text (cyrb53): enough to tell one saved value from another. */
export function fingerprint(text: string) {
  let high = 0xde_ad_be_ef;
  let low = 0x41_c6_ce_57;
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    // biome-ignore lint/suspicious/noBitwiseOperators: a hash is made of bit operations.
    high = Math.imul(high ^ code, 2_654_435_761);
    // biome-ignore lint/suspicious/noBitwiseOperators: a hash is made of bit operations.
    low = Math.imul(low ^ code, 1_597_334_677);
  }
  // biome-ignore lint/suspicious/noBitwiseOperators: a hash is made of bit operations.
  return `${(high >>> 0).toString(36)}-${(low >>> 0).toString(36)}`;
}

const NAME = "name";
/** The check behind the last upload that wrote the guest. */
const CHECK = "check";
const nameText = ({ fullName, givenName = "", surname = "" }: Doc<"travellers">) =>
  [fullName, givenName, surname].join("|");
const partsText = ({ givenName = "", surname = "" }: { givenName?: string; surname?: string }) =>
  `surname “${surname}”, given name “${givenName}”`;

/** What the row says of the name: nothing new, a part that was missing, or another name. */
function nameNews(row: InternalPassengerImportRow, guest: Doc<"travellers">) {
  const after = namesAfterRow(row, guest);
  if (sameTravellerName(guest, after)) {
    return "same";
  }
  const isSameFullName = fullNameKey(after) === fullNameKey(guest);
  const addsPart =
    isSameFullName &&
    [
      [guest.surname, after.surname],
      [guest.givenName, after.givenName],
    ].every(([saved, said]) => !saved?.trim() || saved === said);
  const addsSurname =
    !guest.surname?.trim() && fullNameKey({ fullName: row.givenName ?? "" }) === fullNameKey(guest);
  return addsPart || addsSurname ? "fill" : "other";
}

function nameDifference(
  row: InternalPassengerImportRow,
  guest: Doc<"travellers">
): ValueDifference {
  const hasSameFullName = fullNameKey(row) === fullNameKey(guest);
  return {
    field: NAME,
    label: "Name",
    saved: hasSameFullName ? partsText(guest) : guest.fullName,
    seen: fingerprint(nameText(guest)),
    sheet: hasSameFullName ? partsText(row) : row.fullName.trim(),
  };
}

/** Whether the last upload wrote this value. Before the rebuild a record can still be plain. */
async function isImportedValue(guest: Doc<"travellers">, field: string, seen: string) {
  const stored = guest.importedValues?.[field];
  return stored !== undefined && (stored === seen || stored === (await keyedHashOf(seen)));
}

/** A record of imported values as it is stored now, whatever of it is still plain. */
export async function keyedImportedValues(values: Record<string, string>) {
  return Object.fromEntries(
    await Promise.all(
      Object.entries(values).map(
        async ([field, stored]) =>
          [field, isPlainValue(stored) ? await keyedHashOf(stored) : stored] as const
      )
    )
  );
}

/** Whether a difference is the person's choice, the last upload's own value, or stays. */
async function verdictOf(
  { field, seen }: ValueDifference,
  guest: Doc<"travellers">,
  choice: RowChoice | undefined
): Promise<keyof RowDifferences> {
  if (await isImportedValue(guest, field, seen)) {
    return "follows";
  }
  const chosen = choice?.takeSheet?.[field];
  if (chosen === undefined) {
    return "stays";
  }
  return chosen === seen ? "taken" : "changedSince";
}

const guardiansText = (guest: Doc<"travellers">) => {
  const guardians = [
    guest.firstGuardianTravellerId,
    guest.secondGuardianTravellerId,
    guest.guardianImportReferences,
  ].filter(Boolean);
  return guardians.length > 0 ? JSON.stringify(guardians) : "";
};
/** What a row can write without being compared, so only a change since the check keeps it. */
const UNCOMPARED = [
  {
    field: "guardians",
    label: "Guardians",
    print: guardiansText,
    silence: ["guardians"],
  },
  {
    field: "parentalConsent",
    label: "Parental consent",
    print: ({ parentalConsent }) => (parentalConsent ? JSON.stringify(parentalConsent) : ""),
    silence: ["parentalConsentReceived"],
  },
  { field: "email", label: "Email", print: ({ email }) => email?.trim() ?? "", silence: ["email"] },
] as const satisfies readonly {
  field: string;
  label: string;
  print: (guest: Doc<"travellers">) => string;
  silence: readonly (keyof InternalPassengerImportRow)[];
}[];
const says = (row: InternalPassengerImportRow, silence: readonly (keyof typeof row)[]) =>
  silence.some((field) => row[field] !== undefined);

/** Empty for a value nobody has recorded (ADR 0023), like the kind of room of a guest made from a passport. */
const unlessStandIn = (
  { notRecordedFields = [] }: Doc<"travellers">,
  field: string,
  value: string
) => (notRecordedFields.some((name) => name === field) ? "" : value);

/** A fingerprint of every value of a guest that the row can write, for the upload to bring back. */
export function shownOf(
  row: InternalPassengerImportRow,
  guest: Doc<"travellers">,
  context: RowContext
) {
  return {
    ...Object.fromEntries(
      FIELDS.flatMap(([field, { said, saved }]) =>
        said(row, context)
          ? [[field, fingerprint(unlessStandIn(guest, field, saved(guest, context)))]]
          : []
      )
    ),
    ...Object.fromEntries(
      UNCOMPARED.flatMap(({ field, print, silence }) =>
        says(row, silence) ? [[field, fingerprint(print(guest))]] : []
      )
    ),
    [NAME]: fingerprint(nameText(guest)),
  };
}

/** The check's fingerprints, unless the guest is as this very upload left them. */
export async function shownBefore(
  { check }: InternalPassengerImportRow,
  guest: Doc<"travellers"> | null
) {
  return check && !(guest && (await isImportedValue(guest, CHECK, check.id))) ? check : undefined;
}

/** Whether the row has another name for the guest than the saved one. */
export const hasOtherName = (row: InternalPassengerImportRow, guest: Doc<"travellers">) =>
  nameNews(row, guest) !== "same";
export const isRenamedSince = (
  seen: Record<string, string> | undefined,
  guest: Doc<"travellers">
) => seen?.[NAME] !== fingerprint(nameText(guest));

/** The row's differences with its guest, by what becomes of them. */
export interface RowDifferences {
  changedSince: ValueDifference[];
  follows: ValueDifference[];
  stays: ValueDifference[];
  taken: ValueDifference[];
}

/** What becomes of one field of a row, when the sheet says something of it. */
async function settleField(
  [field, { label, said, saved }]: (typeof FIELDS)[number],
  row: InternalPassengerImportRow,
  guest: Doc<"travellers">,
  context: RowContext,
  choice?: RowChoice,
  seen?: Record<string, string>
) {
  const sheet = said(row, context);
  const value = unlessStandIn(guest, field, saved(guest, context));
  if (sheet === "" || sheet === value) {
    return null;
  }
  const difference = { field, label, saved: value, seen: fingerprint(value), sheet };
  const isOther = comparable(field, sheet) !== comparable(field, value);
  if (isOther && seen && seen[field] !== difference.seen) {
    return { difference, verdict: "changedSince" as const };
  }
  if (value === "") {
    return { difference, verdict: "fills" as const };
  }
  return isOther
    ? { difference, verdict: await verdictOf(difference, guest, choice) }
    : { difference, verdict: "same" as const };
}

/**
 * What the row says beside the compared fields, and the check showed another value for. Those of a
 * guest who was not shown at all stay without a word: nothing says that they differ.
 */
function uncomparedSince(
  row: InternalPassengerImportRow,
  guest: Doc<"travellers">,
  seen: Record<string, string>
) {
  return UNCOMPARED.flatMap(({ field, label, print, silence }) => {
    const saved = print(guest);
    const wasShown = seen[field] !== undefined;
    const isKept = wasShown ? seen[field] !== fingerprint(saved) : saved !== "";
    return says(row, silence) && isKept
      ? [
          {
            difference: { field, label, saved, seen: fingerprint(saved), sheet: "" },
            silence,
            wasShown,
          },
        ]
      : [];
  });
}

type RowSettled = Awaited<ReturnType<typeof settleField>>;
/** The fields of a row by what becomes of them, and those that stay out of the save. */
function sortSettled(settled: RowSettled[]) {
  const differences: RowDifferences = { changedSince: [], follows: [], stays: [], taken: [] };
  const held = new Set<string>();
  let fills = 0;
  for (const entry of settled) {
    if (entry?.verdict === "fills") {
      fills += 1;
    } else if (entry) {
      const { difference, verdict } = entry;
      if (verdict !== "same") {
        differences[verdict].push(difference);
      }
      if (!(verdict === "follows" || verdict === "taken")) {
        held.add(difference.field);
      }
    }
  }
  return { differences, fills, held };
}

/** A row for a guest who is there already, without the values that stay as they are saved. */
export async function settleRow(
  row: InternalPassengerImportRow,
  guest: Doc<"travellers">,
  context: RowContext,
  choice?: RowChoice,
  /** What the check showed, when the guest may have changed since. */
  seen?: Record<string, string>
) {
  const { differences, held, ...sorted } = sortSettled(
    await Promise.all(FIELDS.map((entry) => settleField(entry, row, guest, context, choice, seen)))
  );
  // An email only fills in a missing one, so it is no difference to decide about.
  const fillsEmail = row.importKind === "traveller" && row.email?.trim() && !guest.email?.trim();
  let fills = sorted.fills + (fillsEmail ? 1 : 0);
  const others = seen ? uncomparedSince(row, guest, seen) : [];
  differences.changedSince.push(
    ...others.filter(({ wasShown }) => wasShown).map(({ difference }) => difference)
  );
  const silent: (keyof InternalPassengerImportRow)[] = [
    ...FIELDS.flatMap(([field, { silence }]) => (held.has(field) ? silence : [])),
    ...others.flatMap(({ silence }) => silence),
  ];
  // The room type of a rooming sheet is its allocation, too, and would bring the room back.
  if (held.has("roomType") && resolveRoomCategory(row.hotelAllocation)) {
    silent.push("hotelAllocation");
  }
  const news = nameNews(row, guest);
  fills += news === "fill" ? 1 : 0;
  let keepsName = false;
  if (news === "other") {
    const difference = nameDifference(row, guest);
    const verdict = await verdictOf(difference, guest, choice);
    differences[verdict].unshift(difference);
    keepsName = verdict === "stays" || verdict === "changedSince";
  }
  if (keepsName) {
    held.add(NAME);
  }
  return {
    differences,
    held,
    /** Whether the row writes anything the guest does not have. */
    isNews: fills + differences.follows.length + differences.taken.length > 0,
    keepsBatch: held.has("travelBatch"),
    row: {
      ...row,
      ...Object.fromEntries(silent.map((field) => [field, undefined])),
      ...propertiesWhen(keepsName, () => ({
        fullName: guest.fullName,
        givenName: guest.givenName,
        surname: guest.surname,
      })),
    },
  };
}

/**
 * What the last upload wrote, for the next one. A new guest gets the whole record, the usual values
 * included; for a saved one only the values that now are the sheet's change.
 */
export async function importedValuesAfter(
  row: InternalPassengerImportRow,
  before: Doc<"travellers"> | null,
  after: Doc<"travellers">,
  context: RowContext,
  held: ReadonlySet<string>,
  /** The guest's record as the code of before would have it. */
  rememberedBefore: Record<string, string> = {}
) {
  const written = FIELDS.filter(
    ([field, { said }]) => !held.has(field) && (!before || said(row, context) !== "")
  ).map(([field, { said, saved }]) => {
    const value = field === "visaNotes" ? said(row, context) : saved(after, context);
    return [field, value] as const;
  });
  const { [CHECK]: _earlierCheck, ...remembered } = before?.importedValues ?? {};
  const news = {
    ...Object.fromEntries(
      written.flatMap(([field, value]) => (value ? [[field, fingerprint(value)]] : []))
    ),
    ...propertiesWhen(!held.has(NAME), () => ({ [NAME]: fingerprint(nameText(after)) })),
  };
  return {
    importedValues: await keyedImportedValues({
      ...remembered,
      ...propertiesWhen(row.check, () => ({ [CHECK]: row.check?.id ?? "" })),
      ...news,
    }),
    // The code of before knows no check.
    importedValuesBefore: { ...rememberedBefore, ...news },
  };
}

/** A plain fingerprint of every value a guest has, to compare two states of them. Never stored. */
export const printsOf = (guest: Doc<"travellers">) => ({
  ...Object.fromEntries(
    FIELDS.flatMap(([field, { saved }]) => {
      const value = saved(guest, { travelBatchReference: "", visaNotes: "" });
      return value ? [[field, fingerprint(value)]] : [];
    })
  ),
  [NAME]: fingerprint(nameText(guest)),
});

/** The record of a guest whose every value the last upload wrote. */
export const everyValueOf = async (guest: Doc<"travellers">) =>
  await keyedImportedValues(printsOf(guest));

const labels = (differences: ValueDifference[]) =>
  differences
    .map(({ label }) => label.toLowerCase().replace("travel in series", "Travel in Series"))
    .join(", ");

/** What the report says of a saved guest: what was kept, and what was taken. */
export function keptMessage(guest: Doc<"travellers">, differences: RowDifferences) {
  const { changedSince, stays, taken } = differences;
  return [
    (guest.cancellation || guest.lastMinuteDrop) &&
      "This guest is cancelled on the Job Card and stays so.",
    stays.length > 0 && `Kept as saved: ${labels(stays)}. The sheet has other values.`,
    changedSince.length > 0 &&
      `Kept, because it changed on the Job Card after the check: ${labels(changedSince)}.`,
    taken.length > 0 && `Taken from the sheet: ${labels(taken)}.`,
  ]
    .filter(Boolean)
    .join(" ");
}
