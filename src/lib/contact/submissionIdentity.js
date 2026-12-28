/** Payload fields that vary between retries of the same enquiry without changing its content. */
const RETRY_VOLATILE_FIELDS = new Set(["formLoadedAt", "turnstileToken"]);

/**
 * Fingerprints the meaningful fields of an enquiry payload so identical retries can reuse an
 * idempotency key while an edited payload gets a fresh one.
 *
 * @param {Record<string, unknown>} payload
 * @returns {string}
 */
function submissionFingerprint(payload) {
  const stable = {};
  for (const field of Object.keys(payload).sort()) {
    if (!RETRY_VOLATILE_FIELDS.has(field) && payload[field] !== undefined) {
      stable[field] = payload[field];
    }
  }
  return JSON.stringify(stable);
}

/**
 * Keeps the previous key while the submitted payload is unchanged; an edited payload gets a fresh
 * key so the server does not deduplicate it as the earlier enquiry.
 *
 * @param {{ fingerprint: string, key: string } | null} previous
 * @param {Record<string, unknown>} payload
 * @returns {{ fingerprint: string, key: string }}
 */
export function submissionIdentity(previous, payload) {
  const fingerprint = submissionFingerprint(payload);
  if (previous?.fingerprint === fingerprint && previous.key) {
    return previous;
  }
  return { fingerprint, key: crypto.randomUUID() };
}
