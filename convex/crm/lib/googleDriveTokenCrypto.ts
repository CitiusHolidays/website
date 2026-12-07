"use node";

import { decryptBuffer, encryptBuffer } from "../../lib/encryption";

/** The CRM Google account's refresh token, sealed with ENCRYPTION_KEY (AES-256-GCM) at rest. */
export function encryptRefreshToken(token: string) {
  return encryptBuffer(Buffer.from(token, "utf8")).toString("base64");
}

export function decryptRefreshToken(encrypted: string) {
  return decryptBuffer(Buffer.from(encrypted, "base64")).toString("utf8");
}
