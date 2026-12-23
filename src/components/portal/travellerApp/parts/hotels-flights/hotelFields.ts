import type { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import type { RecordValues } from "@/components/portal/record/recordSave";
import type { NamedProblems } from "@/lib/portal/fieldProblems";
import type { TripGroup } from "../contacts/PhoneGroup";
import type { RowField } from "../contacts/RowForm";

export type Hotel = FunctionReturnType<typeof api.crm.ops.listHotels>["page"][number];

export const NEW_HOTEL: RecordValues = {
  address: "",
  checkInDate: "",
  checkOutDate: "",
  city: "",
  mapPlace: "",
  name: "",
  phone: "",
  travelBatchId: "",
  travellerNote: "",
};

export const hotelValues = (hotel: Hotel): RecordValues => ({
  address: hotel.address,
  checkInDate: hotel.checkInDate,
  checkOutDate: hotel.checkOutDate,
  city: hotel.city,
  mapPlace: hotel.mapPlace,
  name: hotel.name,
  phone: hotel.phone,
  travelBatchId: hotel.travelBatchId ?? "",
  travellerNote: hotel.travellerNote,
});

const BEFORE_GROUP: RowField[] = [
  { label: "Hotel", name: "name", required: true },
  { label: "City", name: "city" },
  { label: "Check-in", name: "checkInDate", type: "date" },
  { label: "Check-out", name: "checkOutDate", type: "date" },
];
const AFTER_GROUP: RowField[] = [
  { label: "Phone number", name: "phone", type: "tel" },
  { label: "Address", name: "address" },
  {
    help: "What the traveller's Map button searches for",
    label: "Place on the map",
    name: "mapPlace",
  },
  { label: "Hotel note for travellers", name: "travellerNote", type: "textarea" },
];

/** The fields travellers read. A trip without groups is not asked who stays where. */
export const hotelFields = (groups: readonly TripGroup[]): RowField[] => [
  ...BEFORE_GROUP,
  ...(groups.length > 0
    ? [
        {
          label: "Who stays here",
          name: "travelBatchId",
          options: [
            { label: "The whole trip", value: "" },
            ...groups.map(({ code, id }) => ({ label: code, value: id })),
          ],
        },
      ]
    : []),
  ...AFTER_GROUP,
];

/** The server's limit for each text that travellers read. */
const MAX_TEXT = 500;
const NOT_DIGITS = /\D/g;
/** Words around it are fine; digits that are not part of the number are not. */
const ONE_NUMBER = /^[^\d+]*\+?\d[\d\s().\-\u2010-\u2015]*[^\d+]*$/;
/** "(12)" or "24 hours" after a number: more digits that the app would dial with it. */
const DIGITS_BESIDE = /\d\D*\([^)]*\d\D*$|(?:^|\D)\d{1,2}\s*\p{L}/u;
/** "+44 (0)20": the zero is dialled inside the country only. */
const INNER_ZERO = /(?:\+|^\D*00)\d.*\(\s*0\s*\)/;
const [FEWEST_DIGITS, MOST_DIGITS] = [3, 17];

/**
 * The server takes any text. The app's Call button dials every digit and "+" in it, one after the
 * other, so this takes whatever still makes one number that way.
 */
function hotelPhoneProblem(phone: string) {
  const digits = phone.replace(NOT_DIGITS, "").length;
  if (!phone) {
    return "";
  }
  if (digits < FEWEST_DIGITS) {
    return "Enter the number in digits, for example +91 194 000 0000";
  }
  if (INNER_ZERO.test(phone)) {
    return "Leave out the (0). A call with the country code does not go through with it";
  }
  return ONE_NUMBER.test(phone) && !DIGITS_BESIDE.test(phone) && digits <= MOST_DIGITS
    ? ""
    : "Enter one number, without an extension. Anything else can go in the note for travellers";
}

const lengthProblem = (text: string) =>
  text.length > MAX_TEXT ? `Keep this to ${MAX_TEXT} characters. It has ${text.length}` : "";

/** What each field still needs, in the words shown under it. The dates say so themselves. */
export const hotelProblems = (values: RecordValues): NamedProblems => {
  const [address = "", mapPlace = "", phone = "", travellerNote = ""] = [
    values.address,
    values.mapPlace,
    values.phone,
    values.travellerNote,
  ].map((text) => text?.trim());
  return {
    address: lengthProblem(address),
    mapPlace: lengthProblem(mapPlace),
    name: values.name?.trim() ? "" : "Enter the hotel's name",
    phone: lengthProblem(phone) || hotelPhoneProblem(phone),
    travellerNote: lengthProblem(travellerNote),
  };
};

/** The server names the field it refuses; the message then stands under that field. */
export function hotelFieldOf(message: string): string | null {
  if (message.startsWith("Hotel name")) {
    return "name";
  }
  return message.startsWith("Check-in date must") ? "checkOutDate" : null;
}

/** In the order travellers read them: by the day they check in, those without a day last. */
export const inOrderOfStay = (hotels: readonly Hotel[]) =>
  [...hotels].sort(
    (a, b) =>
      (a.checkInDate || "9999").localeCompare(b.checkInDate || "9999") ||
      a.createdAt.localeCompare(b.createdAt)
  );
