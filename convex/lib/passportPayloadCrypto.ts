import { normalizePassportNumber } from "../crm/lib/passportFields";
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

/**
 * The hash that finds the same passport number twice, whatever its spacing or letter case.
 * `passportNumberFacts` makes the same one with Node's crypto: SHA-256, in hex.
 */
export async function hashPassportNumber(number: string) {
  const bytes = new TextEncoder().encode(normalizePassportNumber(number));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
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
