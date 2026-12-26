export const PASSENGER_EXPORT_ARTIFACT_TTL_MS = 15 * 60 * 1000;
export const PASSENGER_EXPORT_CLEANUP_BATCH_SIZE = 50;
/** 5,000 guests at the source page size: three times the largest group. */
export const PASSENGER_EXPORT_COUNT_MAX_PAGES = 50;
export const PASSENGER_EXPORT_LEASE_MS = 120_000;
export const PASSENGER_EXPORT_PAGES_PER_WORKER = 4;
export const PASSENGER_EXPORT_SOURCE_PAGE_SIZE = 100;
export const PASSENGER_EXPORT_MAX_TICKETS_PER_TRAVELLER = 64;
/** 50,000 guests: a retry deletes the stored pages in one transaction, two writes for each. */
export const PASSENGER_EXPORT_RETRY_MAX_CHUNKS = 500;
export const PASSENGER_EXPORT_MERGE_FAN_IN = 16;
export const PASSENGER_EXPORT_MAX_ROW_BYTES = 256 * 1024;
export const PASSENGER_EXPORT_MAX_CHUNK_BYTES = 4 * 1024 * 1024;
export const PASSENGER_EXPORT_WORKER_MEMORY_BUDGET_BYTES = 128 * 1024 * 1024;

/** An export stored before the choice existed carries every guest's details, as it did then. */
export function exportsVerifiedPassportsOnly(operation: { verifiedPassportsOnly?: boolean }) {
  return operation.verifiedPassportsOnly ?? false;
}
