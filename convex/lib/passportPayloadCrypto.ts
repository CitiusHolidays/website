import { normalizePassportNumber } from "../crm/lib/passportFields";
import { keyedDigest } from "./customerTripInvites";
import { KEYED_HASH_LABEL, KEYED_HASH_PREFIX } from "./keyedHashFormat";
import { isRuntimeObject, isRuntimeString } from "./runtimeValues";

const ALGORITHM = "AES-GCM";
const IV_LENGTH = 16;
const AUTH_TAG_LENGTH = 16;

/** Convex tsc expects ArrayBuffer-backed views for Web Crypto BufferSource. */
function toBufferSource(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(bytes);
}

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function getEncryptionKeyBytes(): Uint8Array<ArrayBuffer> | null {
  const key = process.env.ENCRYPTION_KEY;
  if (!key) {
    return null;
  }
  return base64ToBytes(key);
}

function importAesKey(keyBytes: Uint8Array<ArrayBuffer>) {
  return crypto.subtle.importKey("raw", keyBytes, { length: 256, name: ALGORITHM }, false, [
    "decrypt",
  ]);
}

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

/**
 * The keyed hash of a value whose plain SHA-256, in hex, is this one. A hash stored before they were
 * keyed becomes the one that is stored now, without knowing the value.
 */
export async function keyedHashOf(plainHash: string) {
  const secret = process.env.ENCRYPTION_KEY;
  if (!secret) {
    throw new Error(
      "ENCRYPTION_KEY environment variable is not configured. Base64 string required."
    );
  }
  return `${KEYED_HASH_PREFIX}${hex(await keyedDigest(KEYED_HASH_LABEL, secret, plainHash))}`;
}

/**
 * The hash that finds the same passport number twice, whatever its spacing or letter case.
 * `passportNumberFacts` makes the same one with Node's crypto.
 */
export const hashPassportNumber = (number: string) =>
  keyedTextHash(normalizePassportNumber(number));

/** What `keyedHash` in encryption.ts makes of the same text. */
export async function keyedTextHash(text: string) {
  const bytes = new TextEncoder().encode(text);
  return await keyedHashOf(hex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))));
}

/** The plain SHA-256 that was stored of a text before 2027. Only to put such a value back. */
export const plainTextHash = async (text: string) =>
  hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));

const bytesToBase64 = (bytes: Uint8Array) =>
  btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));

/** Encrypts a text in the query and mutation runtime, in the form of the passport payloads. */
export async function encryptText(text: string) {
  const keyBytes = getEncryptionKeyBytes();
  if (!keyBytes) {
    throw new Error(
      "ENCRYPTION_KEY environment variable is not configured. Base64 string required."
    );
  }
  const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH));
  const sealed = new Uint8Array(
    await crypto.subtle.encrypt(
      { iv: toBufferSource(iv), name: ALGORITHM },
      await crypto.subtle.importKey("raw", keyBytes, ALGORITHM, false, ["encrypt"]),
      toBufferSource(new TextEncoder().encode(text))
    )
  );
  const end = sealed.length - AUTH_TAG_LENGTH;
  return [iv, sealed.slice(end), sealed.slice(0, end)].map(bytesToBase64).join(":");
}

/** The text that `encryptText` was given. Throws when the key or the text is another one. */
export async function decryptText(sealed: string) {
  const keyBytes = getEncryptionKeyBytes();
  const [iv, authTag, ciphertext] = sealed.split(":").map(base64ToBytes);
  if (!(keyBytes && iv && authTag && ciphertext)) {
    throw new Error("A kept value cannot be opened");
  }
  const combined = new Uint8Array(ciphertext.length + authTag.length);
  combined.set(ciphertext);
  combined.set(authTag, ciphertext.length);
  return new TextDecoder().decode(
    await crypto.subtle.decrypt(
      { iv: toBufferSource(iv), name: ALGORITHM },
      await importAesKey(keyBytes),
      toBufferSource(combined)
    )
  );
}

/** Decrypt passport JSON payloads in query/mutation runtime (matches convex/lib/encryption.ts). */
export async function decryptPassportPayloadJson(
  encryptedData: string
): Promise<Record<string, string> | null> {
  if (!(encryptedData && globalThis.crypto?.subtle)) {
    return null;
  }

  const keyBytes = getEncryptionKeyBytes();
  if (!keyBytes) {
    return null;
  }

  const parts = encryptedData.split(":");
  if (parts.length !== 3) {
    return null;
  }

  try {
    const [iv, authTag, ciphertext] = parts.map(base64ToBytes);
    if (iv.length !== IV_LENGTH || authTag.length !== AUTH_TAG_LENGTH) {
      return null;
    }

    const combined = new Uint8Array(ciphertext.length + authTag.length);
    combined.set(ciphertext);
    combined.set(authTag, ciphertext.length);
    const ivSource = toBufferSource(iv);
    const combinedSource = toBufferSource(combined);

    const cryptoKey = await importAesKey(keyBytes);
    const decrypted = await crypto.subtle.decrypt(
      { iv: ivSource, name: ALGORITHM },
      cryptoKey,
      combinedSource
    );
    const text = new TextDecoder().decode(decrypted);
    const parsed = JSON.parse(text);
    if (!(parsed && isRuntimeObject(parsed) && !Array.isArray(parsed))) {
      return null;
    }
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (!isRuntimeString(value)) {
        return null;
      }
      result[key] = value;
    }
    return result;
  } catch {
    return null;
  }
}
