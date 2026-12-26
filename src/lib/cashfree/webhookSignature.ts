import { createHmac } from "node:crypto";
import { timingSafeSecretEqual } from "../serverSecret";

/**
 * Cashfree signs the timestamp header followed directly by the body, exactly as sent, with the
 * client secret. No age limit applies: Cashfree documents none, and a replay changes nothing
 * because every event is applied once.
 */
export function isCashfreeWebhookSignature(input: {
  body: Uint8Array;
  clientSecret: string;
  signature: string | null;
  timestamp: string | null;
}): boolean {
  if (!(input.signature && input.timestamp)) {
    return false;
  }
  const expected = createHmac("sha256", input.clientSecret)
    .update(input.timestamp)
    .update(input.body)
    .digest("base64");
  return timingSafeSecretEqual(expected, input.signature);
}
