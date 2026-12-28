const PHONE_PATTERN = /^[+(\d][\d ().-]*$/;
const EDGE_SPACES = /^ +| +$/g;
const NON_DIGITS = /\D/g;
const MIN_DIGITS = 7;
/** The longest number the international numbering plan (E.164) allows. */
const MAX_DIGITS = 15;
/** The whole input stays on one line and within this many characters, including spacing. */
const MAX_PHONE_LENGTH = 50;

export const PHONE_NUMBER_MESSAGE = "Please enter a valid phone number (e.g., +91 98765 43210).";

/**
 * A phone number as people write it: any country, with or without its code, and spaced any way.
 * Only regular spaces, parentheses, dots and hyphens may separate 7-15 digits, and the whole
 * input must stay a single line of bounded length starting with a digit, `+` or `(`.
 *
 * @param {string} value
 * @returns {boolean}
 */
export function isPhoneNumber(value) {
  const phone = value.replace(EDGE_SPACES, "");
  if (phone.length === 0 || phone.length > MAX_PHONE_LENGTH || !PHONE_PATTERN.test(phone)) {
    return false;
  }
  const digits = phone.replace(NON_DIGITS, "").length;
  return digits >= MIN_DIGITS && digits <= MAX_DIGITS;
}
