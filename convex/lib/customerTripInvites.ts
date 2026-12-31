/**
 * Trip invite tokens for the customer app (ADR 0020).
 *
 * The token is the secret Citius sends to a traveller's staff-verified contact. The server only
 * ever stores its SHA-256 hash: staff screens create the token in the browser and send the hash
 * (the post-tour feedback pattern), and the app sends the token back once, when it claims it.
 */

/** 32 random bytes as unpadded base64url. */
export const TRIP_INVITE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export const TRIP_INVITE_HASH_PATTERN = /^[0-9a-f]{64}$/;

/** An unclaimed invite stops working after this long. */
export const TRIP_INVITE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** Most invites one call may create, so a 100+ traveller group goes in a few calls. */
export const TRIP_INVITE_BATCH_LIMIT = 50;

/** Most invites one press may email; each queues two scheduled steps, and Convex allows 1,000. */
export const TRIP_INVITE_EMAIL_LIMIT = 200;

/** The guardian consent wording the app shows, by version. Bump it when the words change. */
export const PARENTAL_CONSENT_TEXT_VERSIONS = ["2026-11-07"] as const;

export const TRIP_INVITE_ERRORS = {
  alreadyOnTrip: "TRIP_INVITE_ALREADY_ON_TRIP",
  consentChoice: "PARENTAL_CONSENT_CHOICE_INVALID",
  consentNotGuardian: "PARENTAL_CONSENT_NOT_GUARDIAN",
  consentReused: "PARENTAL_CONSENT_REQUEST_REUSED",
  consentVersion: "PARENTAL_CONSENT_TEXT_VERSION",
  invalid: "TRIP_INVITE_INVALID",
  minor: "TRIP_INVITE_MINOR",
  unauthorized: "UNAUTHORIZED",
} as const;

export async function hashTripInviteToken(token: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

const EMAILED_TOKEN_LABEL = "citius-customer-trip-invite-email-v1";
const SHA256_BLOCK_BYTES = 64;
const HMAC_INNER_PAD = 0x36;
const HMAC_OUTER_PAD = 0x5c;
const BASE64_PADDING = /[=]+$/;

async function sha256(...parts: Uint8Array[]) {
  const joined = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.length;
  }
  return new Uint8Array(await crypto.subtle.digest("SHA-256", joined));
}

function padded(key: Uint8Array, pad: number) {
  // biome-ignore lint/suspicious/noBitwiseOperators: RFC 2104 defines HMAC with XOR
  return key.map((byte) => byte ^ pad);
}

/**
 * HMAC-SHA256 of `message` under the auth secret, for one use named by `label`. The HMAC (RFC 2104)
 * is written out over `digest`, the one Web Crypto call this backend already makes in mutations.
 */
export async function keyedDigest(label: string, secret: string, message: string) {
  if (!secret) {
    throw new Error("BETTER_AUTH_SECRET is not set");
  }
  const encoder = new TextEncoder();
  const key = new Uint8Array(SHA256_BLOCK_BYTES);
  key.set(await sha256(encoder.encode(`${label}:${secret}`)));
  const inner = await sha256(padded(key, HMAC_INNER_PAD), encoder.encode(message));
  return await sha256(padded(key, HMAC_OUTER_PAD), inner);
}

/**
 * The token of an invite the server emails itself, from the invite's id. It is worked out again for
 * each delivery attempt, so the link is never stored, not even while the email waits; only its hash
 * is, as for every other invite.
 */
export async function emailedInviteToken(secret: string, inviteId: string) {
  const token = await keyedDigest(EMAILED_TOKEN_LABEL, secret, inviteId);
  return btoa(String.fromCharCode(...token))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(BASE64_PADDING, "");
}

/** Identifies one invite's email in the delivery ledger. */
export function tripInviteEmailEventId(inviteId: string) {
  return `customer_trip_invite/${inviteId}`;
}

const WHITESPACE = /\s+/;

/** "Asha" from "Asha Rao": the most an invite preview says about who it is for. */
export function firstName(fullName: string) {
  return fullName.trim().split(WHITESPACE)[0] ?? "";
}
