import {
  blockedPhonePlace,
  PHONE_COUNTRIES,
  type PhoneChannel,
  type PhoneCountryCode,
  phoneCountry,
} from "./phoneCountries";

/**
 * Phone numbers as staff and spreadsheets write them. Reading one never guesses: ten bare digits
 * could belong to any country, so without its country code a number is reported, not completed.
 */

const NUMBER_CHARACTERS = /^\+?[\d\s().-]+$/;
const NON_DIGITS = /\D/g;
const TRUNK_ZERO = /\(0\)/g;
/** "+" or the "00" people dial abroad, then a country code (never starts with 0), 7 to 15 digits. */
const WITH_COUNTRY_CODE = /^(?:\+|00)([1-9]\d{6,14})$/;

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

export type PhoneRoute =
  | { channel: PhoneChannel; country: PhoneCountryCode; kind: "channel" }
  /** `place` is a country code, or a region's name. */
  | { kind: "blocked"; place: string }
  | { kind: "country_unknown" };

/**
 * Owner's rule (2026-12-30): WhatsApp for India and every country that mainly uses WhatsApp, RCS for
 * the rest. A blocked place wins over the table, and an unknown country gets no channel. A screen
 * never picks it.
 */
export function phoneRoute(internationalNumber: string): PhoneRoute {
  const country = phoneCountry(internationalNumber);
  if (!country) {
    return { kind: "country_unknown" };
  }
  const place = blockedPhonePlace(internationalNumber, country);
  return place
    ? { kind: "blocked", place }
    : { channel: PHONE_COUNTRIES[country].channel, country, kind: "channel" };
}
