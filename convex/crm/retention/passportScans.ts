import { makeFunctionReference } from "convex/server";
import { v } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { internalMutation, internalQuery } from "../../_generated/server";
import { invalidateDocumentPreviewSource } from "../documentPreviewLifecycle";
import { scheduleCrmMetricSync } from "../financeMetricSync";
import { resolveOperationalControl } from "../lib/operationalControls";
import {
  decodePhaseCursor,
  deleteStorageWhenUnreferenced,
  encodePhaseCursor,
  nextPhaseCursor,
  type RetentionDecision,
  type RetentionPlan,
  reportRetentionPage,
  retentionContinuationArgs,
  retentionReportArgs,
  retentionReportResult,
  retentionRunResult,
  runRetentionPage,
} from "../lib/retentionRun";
import {
  noticeCutoff,
  RETENTION_PERIODS,
  retentionCutoff,
  tripRetentionVerdict,
} from "../lib/retentionSchedule";
import { tripEndLookup } from "../lib/retentionTrips";
import { forgetScannedDetails } from "../passportScanRowDetails";
import { forgetKeptOf } from "../personalHashKept";
import { syncTravellerCounts } from "../tripCounts";
import { eraseTrip } from "../tripPassportCleanup";
import { forgetTripPassports } from "../tripPassportErase";

/**
 * Passport scans (director decision, 7 Nov 2026) are deleted 90 days after the trip ends: the scan
 * file in storage and the whole `passportDetails` row, which holds the encrypted passport payload,
 * the number hash, the last four digits, the expiry date, the file name, the Drive file id of the
 * scan the details were read from, and the staff check with who made it. The last four digits exist
 * so staff can recognise the right passport while it is in use; with the scan gone there is nothing
 * to recognise, so they go too. The traveller keeps the content-free status word (`passportStatus`,
 * for example "Received") so the trip history still shows that the passport was collected;
 * `hasPassportScan`, the copy of the staff check and the expiry date copy are cleared. A rendered
 * document preview of the scan is deleted too, and the file is deleted once nothing references it.
 * Encrypted details that a Passport Name Scan's rows still hold of the same passport are cleared.
 *
 * Nothing that arrived in the last 14 days goes, and the trip's folder stays while it holds such a file.
 * A trip whose end was brought forward in the last 14 days is kept: that may be a typing mistake, and
 * the dates are looked at again in the same transaction as every delete.
 * A traveller whose trip has no dates, whose Job Card is gone, or who no longer exists is kept
 * and counted. Run by `jobs.purge_passport_scans`, which is off until the owner switches it on.
 */
const PAGE_SIZE = 50;

const eraseExpiredTripRef = makeFunctionReference<"mutation", { jobCardId: Id<"jobCards"> }>(
  "crm/retention/passportScans:eraseExpiredTrip"
);

const continuePurgeRef = makeFunctionReference<"mutation", { asOf: number; cursor: string }>(
  "crm/retention/passportScans:continuePurge"
);

/** When the newest part of a passport came: its row, a sheet's values, its picture, or another file of it. */
async function lastArrival(ctx: QueryCtx, passport: Doc<"passportDetails">) {
  const [picture, file] = await Promise.all([
    passport.storageId ? ctx.db.system.get("_storage", passport.storageId) : null,
    ctx.db
      .query("tripPassportFiles")
      .withIndex("by_travellerId", (q) => q.eq("travellerId", passport.travellerId))
      .order("desc")
      .first(),
  ]);
  return Math.max(
    passport.createdAt,
    passport.importedAt ?? 0,
    picture?._creationTime ?? 0,
    file?.createdAt ?? 0
  );
}

async function deletePassport(
  ctx: MutationCtx,
  passport: Doc<"passportDetails">,
  traveller: Doc<"travellers">,
  asOf: number
) {
  // The rendered preview of the scan is a copy and goes with it.
  await invalidateDocumentPreviewSource(ctx, "passport", String(passport.travellerId));
  await ctx.db.delete("passportDetails", passport._id);
  await forgetKeptOf(ctx, [passport._id]);
  await forgetScannedDetails(ctx, { guestLeaves: false, passports: [passport], traveller });
  await forgetTripPassports(ctx, {
    olderThan: noticeCutoff(asOf),
    passports: [passport],
    traveller,
  });
  await deleteStorageWhenUnreferenced(ctx, passport.storageId);
  await ctx.db.patch("travellers", passport.travellerId, {
    hasPassportScan: false,
    passportCheckStatus: undefined,
    passportDetailsOnly: undefined,
    passportExpiryDate: undefined,
    passportPictureMissing: undefined,
  });
  await syncTravellerCounts(ctx, passport.travellerId);
  await scheduleCrmMetricSync(ctx, "travellers", String(passport.travellerId));
}

/** Trips with files are heavy, those with a folder alone are not; one page takes a few of either. */
const TRIPS_PER_PAGE = 2;
const PHASES = ["passports", "files", "folders"] as const;

/** `kept_dates_new`: the trip's end was brought forward lately, which may be a typing mistake. */
const datesNew = "kept_dates_new" as const;

/** What the schedule says of a whole Job Card's own passport files and folder, as of `asOf`. */
async function tripVerdict(
  ctx: QueryCtx,
  jobCardId: Id<"jobCards">,
  asOf: number,
  trips = tripEndLookup(ctx)
) {
  const end = await trips.forJobCard(jobCardId);
  if (end === "missing") {
    return "expired";
  }
  const verdict = tripRetentionVerdict(
    end,
    retentionCutoff(asOf, RETENTION_PERIODS.passportScansAfterTrip)
  );
  return verdict === "expired" && (await trips.isNewForJobCard(jobCardId, asOf))
    ? datesNew
    : verdict;
}

/**
 * A trip's own passport files, readings and Drive folder (ADR 0023), once the whole Job Card ended
 * long enough ago. Files that came with a traveller went with their passport already. A trip whose
 * Job Card is gone is cleared too. More files than one step holds go in steps right after.
 */
async function planTrips(
  ctx: QueryCtx,
  asOf: number,
  phase: "files" | "folders",
  cursor: string | null
): Promise<RetentionPlan> {
  const trips = tripEndLookup(ctx);
  const page =
    phase === "files"
      ? await ctx.db.query("tripPassportTrips").paginate({ cursor, numItems: TRIPS_PER_PAGE })
      : await ctx.db.query("tripPassportFolders").paginate({ cursor, numItems: PAGE_SIZE });
  const decisions = await Promise.all(
    page.page.map(async ({ jobCardId }): Promise<RetentionDecision> => {
      const verdict = await tripVerdict(ctx, jobCardId, asOf, trips);
      if (verdict !== "expired") {
        return { outcome: `${verdict}_trip_${phase}` };
      }
      const newest = await ctx.db
        .query("tripPassportFiles")
        .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
        .order("desc")
        .first();
      const isSomeNew = (newest?.createdAt ?? 0) > noticeCutoff(asOf);
      return {
        apply: async (writer) => {
          if (!(await eraseTrip(writer, jobCardId, noticeCutoff(asOf)))) {
            await writer.scheduler.runAfter(0, eraseExpiredTripRef, { jobCardId });
          }
        },
        // The older files go; the folder stays with the ones that came lately.
        outcome: isSomeNew ? `kept_passport_new_trip_${phase}` : `deleted_trip_${phase}`,
      };
    })
  );
  return { continueCursor: nextPhaseCursor(PHASES, phase, page), decisions };
}

/** Past the last passport: on to the trips' own files, when there are any at all. */
async function afterPassports(ctx: QueryCtx) {
  if (await ctx.db.query("tripPassportTrips").first()) {
    return encodePhaseCursor("files", null);
  }
  return (await ctx.db.query("tripPassportFolders").first())
    ? encodePhaseCursor("folders", null)
    : null;
}

async function plan(ctx: QueryCtx, asOf: number, at: string | null): Promise<RetentionPlan> {
  const { cursor, phase } = decodePhaseCursor(at, PHASES);
  if (phase !== "passports") {
    return await planTrips(ctx, asOf, phase, cursor);
  }
  const cutoff = retentionCutoff(asOf, RETENTION_PERIODS.passportScansAfterTrip);
  const trips = tripEndLookup(ctx);
  const page = await ctx.db.query("passportDetails").paginate({ cursor, numItems: PAGE_SIZE });
  const decisions = await Promise.all(
    page.page.map(async (passport): Promise<RetentionDecision> => {
      const traveller = await ctx.db.get("travellers", passport.travellerId);
      if (!traveller) {
        return { outcome: "kept_no_traveller" };
      }
      const end = await trips.forPassportOf(traveller);
      if (end === "missing") {
        return { outcome: "kept_no_job_card" };
      }
      const verdict = tripRetentionVerdict(end, cutoff);
      if (verdict !== "expired") {
        return { outcome: verdict };
      }
      if (await trips.isNewForPassportOf(traveller, asOf)) {
        return { outcome: datesNew };
      }
      if ((await lastArrival(ctx, passport)) > noticeCutoff(asOf)) {
        return { outcome: "kept_passport_new" };
      }
      return {
        apply: async (writer) => await deletePassport(writer, passport, traveller, asOf),
        outcome: "deleted",
      };
    })
  );
  const continueCursor = page.isDone
    ? await afterPassports(ctx)
    : encodePhaseCursor(phase, page.continueCursor);
  return { continueCursor, decisions };
}

const JOB = {
  continueRef: continuePurgeRef,
  controlKey: "jobs.purge_passport_scans",
  planner: plan,
} as const;

/** Entrypoint dispatched by the `jobs.purge_passport_scans` scheduled job. */
export const purgeExpired = internalMutation({
  args: {},
  handler: async (ctx) => await runRetentionPage(ctx, JOB, Date.now(), null),
  returns: retentionRunResult,
});

/** Continues one run in a fresh transaction with the run's fixed `asOf`. */
export const continuePurge = internalMutation({
  args: retentionContinuationArgs,
  handler: async (ctx, args) => await runRetentionPage(ctx, JOB, args.asOf, args.cursor),
  returns: retentionRunResult,
});

/**
 * The next step of a trip with more files than one step deletes. Staff may have put the dates right,
 * or an Admin paused the job, since the last one: then the rest stays.
 */
export const eraseExpiredTrip = internalMutation({
  args: { jobCardId: v.id("jobCards") },
  handler: async (ctx, args) => {
    const now = Date.now();
    const { enabled } = await resolveOperationalControl(ctx, JOB.controlKey, { at: now });
    if (
      enabled &&
      (await tripVerdict(ctx, args.jobCardId, now)) === "expired" &&
      !(await eraseTrip(ctx, args.jobCardId, noticeCutoff(now)))
    ) {
      await ctx.scheduler.runAfter(0, eraseExpiredTripRef, args);
    }
    return null;
  },
  returns: v.null(),
});

/** Dry run: what one page of the job would do at `asOf`, as content-free counts. */
export const dryRun = internalQuery({
  args: retentionReportArgs,
  handler: async (ctx, args) =>
    await reportRetentionPage(args.secret, () => plan(ctx, args.asOf, args.cursor)),
  returns: retentionReportResult,
});
