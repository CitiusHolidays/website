import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { isTripEndNew, jobCardTripEndDate, travellerTripEndDate } from "./retentionSchedule";

/** A Job Card with more batches than this is treated as undated rather than read unbounded. */
const MAX_BATCHES_PER_JOB_CARD = 200;

/**
 * Trip end lookups for one retention page, memoized so travellers on the same Job Card or
 * Travel Batch read it once. Returns `null` for an undated trip and `"missing"` when the Job
 * Card no longer exists.
 */
export function tripEndLookup(ctx: QueryCtx) {
  const jobs = new Map<string, Promise<Doc<"jobCards"> | null>>();
  const batches = new Map<string, Promise<Doc<"travelBatches"> | null>>();
  const batchLists = new Map<string, Promise<Doc<"travelBatches">[]>>();
  const jobEnds = new Map<string, Promise<string | null | "missing">>();

  const job = (id: Id<"jobCards">) => {
    let pending = jobs.get(id);
    if (!pending) {
      pending = ctx.db.get("jobCards", id);
      jobs.set(id, pending);
    }
    return pending;
  };
  const batch = (id: Id<"travelBatches">) => {
    let pending = batches.get(id);
    if (!pending) {
      pending = ctx.db.get("travelBatches", id);
      batches.set(id, pending);
    }
    return pending;
  };

  async function forTraveller(traveller: Doc<"travellers">) {
    const jobCard = await job(traveller.jobCardId);
    if (!jobCard) {
      return "missing" as const;
    }
    const travelBatch = traveller.travelBatchId ? await batch(traveller.travelBatchId) : null;
    return travellerTripEndDate(jobCard, travelBatch);
  }

  const batchesOf = (id: Id<"jobCards">) => {
    let pending = batchLists.get(id);
    if (!pending) {
      pending = ctx.db
        .query("travelBatches")
        .withIndex("by_jobCardId", (q) => q.eq("jobCardId", id))
        .take(MAX_BATCHES_PER_JOB_CARD + 1);
      batchLists.set(id, pending);
    }
    return pending;
  };

  async function loadJobCardEnd(id: Id<"jobCards">) {
    const jobCard = await job(id);
    if (!jobCard) {
      return "missing" as const;
    }
    const rows = await batchesOf(id);
    return rows.length > MAX_BATCHES_PER_JOB_CARD ? null : jobCardTripEndDate(jobCard, rows);
  }

  function forJobCard(id: Id<"jobCards">) {
    let pending = jobEnds.get(id);
    if (!pending) {
      pending = loadJobCardEnd(id);
      jobEnds.set(id, pending);
    }
    return pending;
  }

  /**
   * The end that decides for this traveller's passport. Somebody in no group may travel with any of them,
   * so theirs is the latest of the whole Job Card, and unknown while one of its groups has no dates.
   */
  async function forPassportOf(traveller: Doc<"travellers">) {
    const travelBatch = traveller.travelBatchId ? await batch(traveller.travelBatchId) : null;
    return travelBatch ? await forTraveller(traveller) : await forJobCard(traveller.jobCardId);
  }

  /** Whether one of the dates that decide was brought forward lately (`isTripEndNew`). */
  async function isNewForPassportOf(traveller: Doc<"travellers">, asOf: number) {
    const travelBatch = traveller.travelBatchId ? await batch(traveller.travelBatchId) : null;
    return travelBatch
      ? [await job(traveller.jobCardId), travelBatch].some((row) => isTripEndNew(row, asOf))
      : await isNewForJobCard(traveller.jobCardId, asOf);
  }

  /** The same for a whole Job Card with all of its batches. */
  async function isNewForJobCard(id: Id<"jobCards">, asOf: number) {
    const [card, rows] = await Promise.all([job(id), batchesOf(id)]);
    return [card, ...rows].some((row) => isTripEndNew(row, asOf));
  }

  return { forJobCard, forPassportOf, forTraveller, isNewForJobCard, isNewForPassportOf };
}
