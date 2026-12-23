/**
 * Phone numbers as staff and spreadsheets write them. Reading one never guesses: ten bare digits
 * could belong to any country, so without its country code a number is reported, not completed.
 */

const NUMBER_CHARACTERS = /^\+?[\d\s().-]+$/;
const NON_DIGITS = /\D/g;
const TRUNK_ZERO = /\(0\)/g;
/** "+" or the "00" people dial abroad, then a country code (never starts with 0), 7 to 15 digits. */
const WITH_COUNTRY_CODE = /^(?:\+|00)([1-9]\d{6,14})$/;
const INDIA = "+91";

export type PhoneNumberReading =
  | { kind: "country_code_missing" }
  | { kind: "international"; number: string };

/** `number` is "+" and digits, for example "+919999900001". */
export function readPhoneNumber(raw: string): PhoneNumberReading {
  const text = raw.trim();
  if (!NUMBER_CHARACTERS.test(text)) {
    return { kind: "country_code_missing" };
  }
  const plus = text.startsWith("+") ? "+" : "";
  // "+44 (0)20 ..." shows the zero dialled inside the country; it is not part of the number.
  const digits = text.replace(TRUNK_ZERO, "").replace(NON_DIGITS, "");
  const match = WITH_COUNTRY_CODE.exec(`${plus}${digits}`);
  return match
    ? { kind: "international", number: `+${match[1]}` }
    : { kind: "country_code_missing" };
}

/** Owner's rule (2026-12-22): WhatsApp in India, RCS everywhere else. A screen never picks it. */
export function phoneChannel(internationalNumber: string) {
  return internationalNumber.startsWith(INDIA) ? ("whatsapp" as const) : ("rcs" as const);
}
