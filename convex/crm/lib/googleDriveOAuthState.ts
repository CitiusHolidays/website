/**
 * The OAuth `state` for connecting the CRM Google account. The raw token goes to Google once in
 * the authorization URL; only its SHA-256 digest is stored, bound to the Admin who started the
 * connection, for ten minutes, and it is deleted the first time the callback presents it.
 */

export const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const STATE_BYTES = 32;

function base64Url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

/** 256 random bits. Call it from an action: query and mutation randomness is seeded. */
export function newOAuthStateToken() {
  return base64Url(crypto.getRandomValues(new Uint8Array(STATE_BYTES)));
}

export async function oauthStateDigest(token: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export type OAuthStateRefusal = "admin_changed" | "expired_state" | "unknown_state";

export type OAuthStateCheck<StaffId> =
  | { ok: true; staffId: StaffId }
  | { ok: false; reason: OAuthStateRefusal };

/**
 * Decides a callback's state. `record` is null when the digest is unknown or was already used.
 * `boundStaffIsAdmin` is whether the Admin who started the connection still holds Admin now.
 */
export function checkOAuthState<StaffId>(
  record: { expiresAt: number; staffId: StaffId } | null,
  input: { boundStaffIsAdmin: boolean; now: number }
): OAuthStateCheck<StaffId> {
  if (!record) {
    return { ok: false, reason: "unknown_state" };
  }
  if (input.now >= record.expiresAt) {
    return { ok: false, reason: "expired_state" };
  }
  if (!input.boundStaffIsAdmin) {
    return { ok: false, reason: "admin_changed" };
  }
  return { ok: true, staffId: record.staffId };
}
