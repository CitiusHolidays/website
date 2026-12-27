const PHONE_CHARACTERS = /^\+?[\d\s().-]+$/;
const NON_DIGITS = /\D/g;
const MIN_DIGITS = 7;
/** The longest number the international numbering plan (E.164) allows. */
const MAX_DIGITS = 15;

export const PHONE_NUMBER_MESSAGE = "Please enter a valid phone number (e.g., +91 98765 43210).";

/**
 * A phone number as people write it: any country, with or without its code, and spaced any way.
 *
 * @param {string} value
 * @returns {boolean}
 */
export function isPhoneNumber(value) {
  const phone = value.trim();
  const digits = phone.replace(NON_DIGITS, "").length;
  return PHONE_CHARACTERS.test(phone) && digits >= MIN_DIGITS && digits <= MAX_DIGITS;
}
