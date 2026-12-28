/**
 * Whether a repeated request is for the same person, without keeping their phone or email. A
 * plain hash of a phone number can be undone by trying every number, so this is an HMAC-SHA256
 * under the payment server secret. The request's id is part of it: the same customer on two links
 * gives two values that say nothing about each other.
 */
const KEY_LABEL = "citius-payment-link-recipient-v1";
const SHA256_BLOCK_BYTES = 64;
const HMAC_INNER_PAD = 0x36;
const HMAC_OUTER_PAD = 0x5c;

async function sha256(...parts: Uint8Array[]) {
  const joined = new Uint8Array(parts.flatMap((part) => [...part]));
  return new Uint8Array(await crypto.subtle.digest("SHA-256", joined));
}

export async function paymentLinkRecipientDigest(
  secret: string,
  recipient: { clientRequestId: string; email: string | undefined; phone: string }
) {
  const encoder = new TextEncoder();
  const key = new Uint8Array(SHA256_BLOCK_BYTES);
  key.set(await sha256(encoder.encode(`${KEY_LABEL}:${secret}`)));
  // RFC 2104 written out over `digest`, the only Web Crypto call mutations here already rely on.
  // biome-ignore lint/suspicious/noBitwiseOperators: HMAC is defined with XOR.
  const padded = (pad: number) => key.map((byte) => byte ^ pad);
  const { clientRequestId, email, phone } = recipient;
  const text = encoder.encode(JSON.stringify([clientRequestId, phone, email ?? null]));
  const digest = await sha256(padded(HMAC_OUTER_PAD), await sha256(padded(HMAC_INNER_PAD), text));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
