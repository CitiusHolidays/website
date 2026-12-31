import { hashTripInviteToken, keyedDigest } from "./customerTripInvites";

/** Proving a phone number with a code (docs/CUSTOMER_PHONE_MESSAGES.md). */

export const PHONE_CODE_TTL_MS = 10 * 60 * 1000;
export const PHONE_CODE_TRIES = 5;
const LABEL = "citius-customer-phone-code-v1";
const CODES = 1_000_000;
const BYTE = 256;
const PRECISE_BYTES = 6;

/**
 * The six digits for one request, worked out from its id under the auth secret. They are never stored,
 * and a second try at the same message says the same ones.
 */
export async function phoneCodeFor(secret: string, codeId: string) {
  const digest = await keyedDigest(LABEL, secret, codeId);
  // Six bytes fit a number exactly, and one code is no likelier than another by any amount that shows.
  const value = digest.slice(0, PRECISE_BYTES).reduce((total, byte) => total * BYTE + byte, 0);
  return String(value % CODES).padStart(6, "0");
}

/** Six digits could be tried one by one against a plain digest, so the secret goes in as well. */
export async function phoneCodeHash(secret: string, codeId: string, code: string) {
  return await hashTripInviteToken(
    String.fromCharCode(...(await keyedDigest(LABEL, secret, `${codeId}:${code}`)))
  );
}

/** "•••• 0001": enough to know one's own number, and no more. */
export const maskedPhone = (phone: string) => `•••• ${phone.slice(-4)}`;
