import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internalMutation, internalQuery } from "../_generated/server";
import { propertiesWhen } from "../lib/runtimeValues";
import { areTextsRight, moveRoomText, repairTexts } from "./hotelTexts";
import { hotelCandidate } from "./lib/hotelText";
import { currentVisaDeskNote } from "./lib/passportCheckRules";
import { passportCopies } from "./lib/passportThere";
import { isDefined } from "./lib/staffAccess";
import {
  countsOfTraveller,
  isTravelling,
  isVisaDeskChecked,
  nearExpiryOf,
  noCounts,
  roomFactsMark,
  TRIP_COUNT_KEYS,
  type TripCountKey,
  type TripCountValues,
} from "./lib/travellerCounting";
import { pauseRoomFillRequests, requestRoomFill } from "./roomFillRequests";

/**
 * Saved numbers per departing group, so the Operations lists never read the travellers of a trip.
 * Each traveller has one `travellerCountMarks` row that says what they were counted as. Counting a
 * traveller compares that row with the traveller as they are now and moves the difference, in the
 * transaction of the change. It can run twice, or late, without counting anybody twice.
 */

/**
 * Travellers of one trip counted again in one transaction: each takes two index reads, and Convex allows
 * 4,096. A larger trip is counted in pages.
 */
export const TRIP_RECOUNT_LIMIT = 1000;
/** Travellers `checkTrip` reads, which changes nothing. */
const TRIP_CHECK_LIMIT = 5000;

const queues = new WeakMap<object, Promise<void>>();

/** Two travellers of one group changed side by side in one transaction must not both add to the old number. */
function inTurn(ctx: MutationCtx, work: () => Promise<void>) {
  const next = (queues.get(ctx) ?? Promise.resolve()).then(work);
  queues.set(
    ctx,
    next.catch(() => undefined)
  );
  return next;
}

const groupRow = (
  ctx: QueryCtx,
  jobCardId: Id<"jobCards">,
  travelBatchId: Id<"travelBatches"> | undefined
) =>
  ctx.db
    .query("tripCounts")
    .withIndex("by_jobCardId_and_travelBatchId", (q) =>
      q.eq("jobCardId", jobCardId).eq("travelBatchId", travelBatchId)
    )
    .unique();

const sortedExpiries = (dates: string[]) =>
  dates.length > 0 ? dates.sort((left, right) => left.localeCompare(right)) : undefined;

/** The dates of a group after one person's date went or came. */
function expiriesAfter(dates: readonly string[], change: { gone?: string; new?: string }) {
  const next = [...dates];
  const at = change.gone ? next.indexOf(change.gone) : -1;
  if (at >= 0) {
    next.splice(at, 1);
  }
  return sortedExpiries(change.new ? [...next, change.new] : next);
}

/**
 * Whether a new row of numbers may count as whole: the trip's other rows do, or this is its first
 * traveller. Otherwise people were there before the numbers, and a recount is asked for.
 */
async function startsComplete(ctx: MutationCtx, jobCardId: Id<"jobCards">) {
  const [sibling] = await loadDepartureCounts(ctx, jobCardId);
  if (sibling) {
    return sibling.isComplete;
  }
  const people = await ctx.db
    .query("travellers")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .take(2);
  if (people.length < 2) {
    return true;
  }
  await ctx.scheduler.runAfter(0, internal.crm.tripCounts.countTrip, { jobCardId });
}

async function addToGroup(
  ctx: MutationCtx,
  { jobCardId, travelBatchId }: Pick<Counted, "jobCardId" | "travelBatchId">,
  difference: Partial<TripCountValues>,
  { from, to }: { from?: Counted; to?: Counted }
) {
  const row = await groupRow(ctx, jobCardId, travelBatchId);
  const isComplete = row ? row.isComplete : await startsComplete(ctx, jobCardId);
  const next = noCounts();
  for (const key of TRIP_COUNT_KEYS) {
    next[key] = Math.max(0, (row?.[key] ?? 0) + (difference[key] ?? 0));
  }
  const nearExpiries = expiriesAfter(row?.nearExpiries ?? [], {
    gone: from?.nearExpiry,
    new: to?.nearExpiry,
  });
  const visaDeskExpiries = expiriesAfter(row?.visaDeskExpiries ?? [], {
    gone: from?.visaDeskExpiry,
    new: to?.visaDeskExpiry,
  });
  if (!row) {
    await ctx.db.insert("tripCounts", {
      ...next,
      isComplete,
      jobCardId,
      nearExpiries,
      travelBatchId,
      updatedAt: Date.now(),
      visaDeskExpiries,
    });
  } else if (next.everAdded === 0) {
    await ctx.db.delete("tripCounts", row._id);
  } else {
    await ctx.db.patch("tripCounts", row._id, {
      ...next,
      nearExpiries,
      updatedAt: Date.now(),
      visaDeskExpiries,
    });
  }
}

function sameKeys(left: readonly TripCountKey[], right: readonly TripCountKey[]) {
  const others = new Set(right);
  return left.length === right.length && left.every((key) => others.has(key));
}

type Counted = Pick<
  Doc<"travellerCountMarks">,
  | "counted"
  | "jobCardId"
  | "nearExpiry"
  | "roomFacts"
  | "roomText"
  | "travelBatchId"
  | "visaDeskExpiry"
>;

function countedNow(traveller: Doc<"travellers">): Counted {
  const nearExpiry = isTravelling(traveller) ? nearExpiryOf(traveller) : undefined;
  return {
    counted: countsOfTraveller(traveller),
    jobCardId: traveller.jobCardId,
    nearExpiry,
    roomFacts: roomFactsMark(traveller),
    roomText: isTravelling(traveller) ? hotelCandidate(traveller) : undefined,
    travelBatchId: traveller.travelBatchId,
    visaDeskExpiry: isVisaDeskChecked(traveller) ? nearExpiry : undefined,
  };
}

/** Takes a traveller out of the numbers they were in, and into those they belong to now. */
async function moveCounts(ctx: MutationCtx, from: Counted | null, to: Counted | null) {
  if (from && to && from.jobCardId === to.jobCardId && from.travelBatchId === to.travelBatchId) {
    const difference: Partial<TripCountValues> = {};
    for (const key of TRIP_COUNT_KEYS) {
      difference[key] = Number(to.counted.includes(key)) - Number(from.counted.includes(key));
    }
    if (
      !sameKeys(from.counted, to.counted) ||
      from.nearExpiry !== to.nearExpiry ||
      from.visaDeskExpiry !== to.visaDeskExpiry
    ) {
      await addToGroup(ctx, to, difference, { from, to });
    }
    return;
  }
  if (from) {
    await addToGroup(ctx, from, Object.fromEntries(from.counted.map((key) => [key, -1])), { from });
  }
  if (to) {
    await addToGroup(ctx, to, Object.fromEntries(to.counted.map((key) => [key, 1])), { to });
  }
}

const isSameMark = (left: Counted, right: Counted) =>
  left.jobCardId === right.jobCardId &&
  left.travelBatchId === right.travelBatchId &&
  left.roomFacts === right.roomFacts &&
  left.roomText === right.roomText &&
  left.nearExpiry === right.nearExpiry &&
  left.visaDeskExpiry === right.visaDeskExpiry &&
  sameKeys(left.counted, right.counted);

async function countTraveller(ctx: MutationCtx, travellerId: Id<"travellers">) {
  const [traveller, mark] = await Promise.all([
    ctx.db.get("travellers", travellerId),
    ctx.db
      .query("travellerCountMarks")
      .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
      .unique(),
  ]);
  const next = traveller && countedNow(traveller);
  if (mark && next && isSameMark(mark, next)) {
    return;
  }
  await moveCounts(ctx, mark, next);
  await moveRoomText(ctx, mark, next);
  if (mark && next) {
    await ctx.db.patch("travellerCountMarks", mark._id, next);
  } else if (mark) {
    await ctx.db.delete("travellerCountMarks", mark._id);
  } else if (next) {
    await ctx.db.insert("travellerCountMarks", { ...next, travellerId });
  }
  // The mark of the room facts names the batch as well, so it changes with every move.
  if (mark?.roomFacts !== next?.roomFacts || mark?.jobCardId !== next?.jobCardId) {
    // At most two: the trip somebody left, and the one they joined.
    const trips = new Set([mark?.jobCardId, next?.jobCardId].filter(isDefined));
    const hasOrHadRoom = [mark, next].some((one) => one?.counted.includes("withRoom"));
    await Promise.all([...trips].map((jobCardId) => requestRoomFill(ctx, jobCardId, hasOrHadRoom)));
  }
}

/**
 * Brings the saved numbers in line with one traveller. Call it after every insert, change or delete
 * of a `travellers` row, in the same transaction. `insertWithE2eOwnership` and
 * `patchWithE2eOwnership` already do.
 */
export async function syncTravellerCounts(ctx: MutationCtx, travellerId: Id<"travellers">) {
  await inTurn(ctx, () => countTraveller(ctx, travellerId));
}

/** The saved numbers of a trip, one row per travel batch, and one for people without a batch. */
export async function loadDepartureCounts(ctx: QueryCtx, jobCardId: Id<"jobCards">) {
  return await ctx.db
    .query("tripCounts")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .collect();
}

/**
 * The saved numbers of a trip, or null while they are not made yet: a trip from before the numbers
 * existed whose recount has not run. Whoever shows numbers says so then, and never shows zeros.
 */
export async function loadCompleteCounts(ctx: QueryCtx, jobCardId: Id<"jobCards">) {
  const rows = await loadDepartureCounts(ctx, jobCardId);
  if (rows.length > 0) {
    return rows.every(({ isComplete }) => isComplete) ? rows : null;
  }
  const somebody = await ctx.db
    .query("travellers")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .first();
  return somebody ? null : rows;
}

/** The numbers of a trip by group, from what each of its people counts as. */
function recount(
  people: readonly Pick<Counted, "counted" | "nearExpiry" | "travelBatchId" | "visaDeskExpiry">[]
) {
  const groups = new Map<
    string,
    {
      expiries: string[];
      travelBatchId?: Id<"travelBatches">;
      values: TripCountValues;
      visaDesk: string[];
    }
  >();
  for (const { counted, nearExpiry, travelBatchId, visaDeskExpiry } of people) {
    const group = groups.get(travelBatchId ?? "") ?? {
      expiries: [],
      travelBatchId,
      values: noCounts(),
      visaDesk: [],
    };
    for (const key of counted) {
      group.values[key] += 1;
    }
    group.expiries.push(...[nearExpiry].filter(isDefined));
    group.visaDesk.push(...[visaDeskExpiry].filter(isDefined));
    groups.set(travelBatchId ?? "", group);
  }
  return groups;
}

/** Puts whole numbers in the place of the saved ones. */
async function replaceCounts(
  ctx: MutationCtx,
  jobCardId: Id<"jobCards">,
  saved: readonly Doc<"tripCounts">[],
  counted: ReturnType<typeof recount>
) {
  await Promise.all([
    ...saved.map(({ _id }) => ctx.db.delete("tripCounts", _id)),
    ...[...counted.values()].map(({ expiries, travelBatchId, values, visaDesk }) =>
      ctx.db.insert("tripCounts", {
        ...values,
        isComplete: true,
        jobCardId,
        nearExpiries: sortedExpiries(expiries),
        travelBatchId,
        updatedAt: Date.now(),
        visaDeskExpiries: sortedExpiries(visaDesk),
      })
    ),
  ]);
}

/** Everybody on a trip, or null when they are more than `limit`. */
async function tripTravellers(ctx: QueryCtx, jobCardId: Id<"jobCards">, limit: number) {
  const travellers = await ctx.db
    .query("travellers")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .take(limit + 1);
  return travellers.length > limit ? null : travellers;
}

function countsMatch(
  saved: readonly Doc<"tripCounts">[],
  counted: ReturnType<typeof recount>
): boolean {
  return (
    saved.length === counted.size &&
    saved.every((row) => {
      const group = counted.get(row.travelBatchId ?? "");
      return (
        group !== undefined &&
        TRIP_COUNT_KEYS.every((key) => group.values[key] === row[key]) &&
        String(sortedExpiries([...group.expiries])) === String(row.nearExpiries) &&
        String(sortedExpiries([...group.visaDesk])) === String(row.visaDeskExpiries)
      );
    })
  );
}

/** Whether the saved numbers of a trip equal a plain recount of its travellers. Changes nothing. */
export const checkTrip = internalQuery({
  args: { jobCardId: v.id("jobCards") },
  handler: async (ctx, args) => {
    const [saved, travellers] = await Promise.all([
      loadDepartureCounts(ctx, args.jobCardId),
      tripTravellers(ctx, args.jobCardId, TRIP_CHECK_LIMIT),
    ]);
    if (!travellers) {
      throw new Error(`Job Card ${args.jobCardId} has more travellers than one check reads`);
    }
    const people = travellers.map(countedNow);
    const matches =
      countsMatch(saved, recount(people)) && (await areTextsRight(ctx, args.jobCardId, people));
    return { matches, travellers: travellers.length };
  },
  returns: v.object({ matches: v.boolean(), travellers: v.number() }),
});

/** The passport of somebody as the lists read it, by what is really saved of it. */
async function passportMarksOf(ctx: QueryCtx, traveller: Doc<"travellers">) {
  const details = await ctx.db
    .query("passportDetails")
    .withIndex("by_travellerId", (q) => q.eq("travellerId", traveller._id))
    .unique();
  if (!details) {
    const { hasPassportScan, passportCheckStatus, passportExpiryDate } = traveller;
    // An expiry date alone, on a row nobody ever saved details for, is no passport either.
    const isOnlyADate = passportCheckStatus === undefined && !hasPassportScan && passportExpiryDate;
    return {
      passportCheckStatus,
      passportDetailsOnly: isOnlyADate ? true : undefined,
      passportPictureMissing: undefined,
      visaDeskExpiryDate: undefined,
    };
  }
  const { marks } = await passportCopies(details);
  return {
    passportCheckStatus: traveller.passportCheckStatus ?? details.checkStatus ?? "pending",
    ...marks,
    visaDeskExpiryDate: currentVisaDeskNote(details) && details.expiryDate,
  };
}

/**
 * People saved before the rules of `passportCopies`, by code that did not know them, or before a row
 * said anything of its passport: says on each whether a passport is on record and has a picture, so
 * that the count after it is right. Answers whether any was wrong.
 */
async function repairPassportCopies(ctx: MutationCtx, travellers: Doc<"travellers">[]) {
  const repaired = await Promise.all(
    travellers.map(async (traveller, index) => {
      const marks = await passportMarksOf(ctx, traveller);
      if (
        marks.passportCheckStatus === traveller.passportCheckStatus &&
        marks.passportDetailsOnly === traveller.passportDetailsOnly &&
        marks.passportPictureMissing === traveller.passportPictureMissing &&
        marks.visaDeskExpiryDate === traveller.visaDeskExpiryDate
      ) {
        return false;
      }
      await ctx.db.patch("travellers", traveller._id, marks);
      travellers[index] = { ...traveller, ...marks };
      return true;
    })
  );
  return repaired.includes(true);
}

const BLANK_CHECKED_AT_ONCE = 1000;

/**
 * For the release: how many people have saved passport details or an expiry date, and a blank
 * `passportCheckStatus`. The recount fills it in. Changes nothing. Ask again with `cursor` until
 * `isDone`, and add the numbers up.
 */
export const countBlankPassportChecks = internalQuery({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("travellers")
      .paginate({ cursor: args.cursor ?? null, numItems: BLANK_CHECKED_AT_ONCE });
    const blank = page.page.filter(({ passportCheckStatus }) => passportCheckStatus === undefined);
    const known = await Promise.all(
      blank.map(async ({ _id, hasPassportScan, passportExpiryDate }) => ({
        hasDate: Boolean(hasPassportScan || passportExpiryDate),
        hasDetails:
          (await ctx.db
            .query("passportDetails")
            .withIndex("by_travellerId", (q) => q.eq("travellerId", _id))
            .first()) !== null,
      }))
    );
    return {
      cursor: page.continueCursor,
      isDone: page.isDone,
      travellers: page.page.length,
      withDetails: known.filter(({ hasDetails }) => hasDetails).length,
      withOnlyADate: known.filter(({ hasDate, hasDetails }) => hasDate && !hasDetails).length,
    };
  },
  returns: v.object({
    cursor: v.string(),
    isDone: v.boolean(),
    travellers: v.number(),
    withDetails: v.number(),
    withOnlyADate: v.number(),
  }),
});

/** Counts one trip again from its travellers, and says whether anything was wrong. */
async function rebuildTrip(ctx: MutationCtx, jobCardId: Id<"jobCards">) {
  const [saved, travellers, marks] = await Promise.all([
    loadDepartureCounts(ctx, jobCardId),
    tripTravellers(ctx, jobCardId, TRIP_RECOUNT_LIMIT),
    ctx.db
      .query("travellerCountMarks")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
      .take(TRIP_RECOUNT_LIMIT * 2),
  ]);
  if (!travellers) {
    return "too_large";
  }
  const hadWrongPassports = await repairPassportCopies(ctx, travellers);
  const counted = recount(travellers.map(countedNow));
  const byTraveller = new Map(marks.map((mark) => [mark.travellerId, mark]));
  const present = new Set(travellers.map(({ _id }) => _id));
  const wrongMarks = travellers.filter((traveller) => {
    const mark = byTraveller.get(traveller._id);
    return !(
      mark &&
      mark.travelBatchId === traveller.travelBatchId &&
      mark.nearExpiry === countedNow(traveller).nearExpiry &&
      mark.visaDeskExpiry === countedNow(traveller).visaDeskExpiry &&
      mark.roomText === countedNow(traveller).roomText &&
      sameKeys(mark.counted, countsOfTraveller(traveller))
    );
  });
  const strayMarks = marks.filter((mark) => !present.has(mark.travellerId));
  const isComplete = saved.every((row) => row.isComplete);
  const hadWrongTexts = await repairTexts(ctx, jobCardId, travellers.map(countedNow));
  if (
    isComplete &&
    countsMatch(saved, counted) &&
    wrongMarks.length === 0 &&
    strayMarks.length === 0
  ) {
    return hadWrongPassports || hadWrongTexts ? "repaired" : "right";
  }
  await Promise.all([
    replaceCounts(ctx, jobCardId, saved, counted),
    ...strayMarks.map((mark) => ctx.db.delete("travellerCountMarks", mark._id)),
    ...wrongMarks.map(async (traveller) => {
      // Somebody who came from another trip has their one mark there; that trip is put right in its turn.
      const mark =
        byTraveller.get(traveller._id) ??
        (await ctx.db
          .query("travellerCountMarks")
          .withIndex("by_travellerId", (q) => q.eq("travellerId", traveller._id))
          .unique());
      const row = countedNow(traveller);
      await (mark
        ? ctx.db.patch("travellerCountMarks", mark._id, row)
        : ctx.db.insert("travellerCountMarks", { ...row, travellerId: traveller._id }));
    }),
  ]);
  return "repaired";
}

const COUNTED_IN_ONE_PAGE = 250;
/** Marks one transaction adds up. They are small, and Convex reads 32,000 rows at most. */
const MARKS_ADDED_UP = 15_000;
/** A count in pages that gave no sign for this long has stopped, and may be started again. */
const COUNTING_LASTS_MS = 60_000;

const isRecent = ({ isComplete, updatedAt }: Doc<"tripCounts">) =>
  isComplete === false && updatedAt > Date.now() - COUNTING_LASTS_MS;

/** Whether the numbers of this trip are being made in pages right now. */
export const isBeingCounted = async (ctx: QueryCtx, jobCardId: Id<"jobCards">) =>
  (await loadDepartureCounts(ctx, jobCardId)).some(isRecent);

/** Notes on a trip without numbers that they are being made, so that nobody starts a second count. */
async function noteCounting(ctx: MutationCtx, jobCardId: Id<"jobCards">) {
  const rows = await loadDepartureCounts(ctx, jobCardId);
  const sign = { isComplete: false, updatedAt: Date.now() };
  await Promise.all(
    rows
      .filter(({ isComplete }) => !isComplete)
      .map(({ _id }) => ctx.db.patch("tripCounts", _id, sign))
  );
  if (rows.length === 0) {
    await ctx.db.insert("tripCounts", { ...noCounts(), ...sign, jobCardId });
  }
}

/** Starts the count of a trip too large for one transaction, unless it goes on already. */
async function startPages(ctx: MutationCtx, jobCardId: Id<"jobCards">) {
  if (await isBeingCounted(ctx, jobCardId)) {
    return;
  }
  await noteCounting(ctx, jobCardId);
  await ctx.scheduler.runAfter(0, internal.crm.tripCounts.countPage, {
    cursor: null,
    jobCardId,
    of: "travellers",
  });
}

/** Writes the numbers of a trip anew as the sum of its marks, in one transaction. */
async function addUpMarks(ctx: MutationCtx, jobCardId: Id<"jobCards">) {
  const [rows, marks] = await Promise.all([
    loadDepartureCounts(ctx, jobCardId),
    ctx.db
      .query("travellerCountMarks")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
      .take(MARKS_ADDED_UP + 1),
  ]);
  if (marks.length > MARKS_ADDED_UP) {
    // Each page moved the numbers by what was wrong, so they are whole, only not added up again.
    await Promise.all(rows.map(({ _id }) => ctx.db.patch("tripCounts", _id, { isComplete: true })));
    return marks.length;
  }
  await replaceCounts(ctx, jobCardId, rows, recount(marks));
  await repairTexts(ctx, jobCardId, marks);
  return marks.length;
}

/** Counts again whoever has a mark on this trip and is not on it any more. */
async function countStrays(ctx: MutationCtx, marks: readonly Doc<"travellerCountMarks">[]) {
  await Promise.all(
    marks.map(async ({ jobCardId, travellerId }) => {
      const traveller = await ctx.db.get("travellers", travellerId);
      if (traveller?.jobCardId !== jobCardId) {
        await syncTravellerCounts(ctx, travellerId);
      }
    })
  );
}

/**
 * Counts a trip that is too large for one transaction, a page at a time: first its people, each as a
 * change of them is, against their own mark; then the marks nobody stands behind any more; and at the
 * end the numbers are the sum of all marks. A change in between moves its own mark, so it is in that
 * sum too. Numbers a trip had stay on show until then.
 */
export const countPage = internalMutation({
  args: {
    cursor: v.union(v.string(), v.null()),
    jobCardId: v.id("jobCards"),
    of: v.union(v.literal("marks"), v.literal("travellers")),
  },
  handler: async (ctx, { cursor, jobCardId, of }) => {
    pauseRoomFillRequests(ctx);
    const options = { cursor, numItems: COUNTED_IN_ONE_PAGE };
    let next: { continueCursor: string; isDone: boolean };
    if (of === "travellers") {
      const page = await ctx.db
        .query("travellers")
        .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
        .paginate(options);
      await repairPassportCopies(ctx, page.page);
      await Promise.all(page.page.map(({ _id }) => syncTravellerCounts(ctx, _id)));
      next = page;
    } else {
      const page = await ctx.db
        .query("travellerCountMarks")
        .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
        .paginate(options);
      await countStrays(ctx, page.page);
      next = page;
    }
    if (next.isDone && of === "marks") {
      const people = await addUpMarks(ctx, jobCardId);
      console.info("[trip-counts] counted a large trip", { jobCardId, people });
      return null;
    }
    await noteCounting(ctx, jobCardId);
    await ctx.scheduler.runAfter(0, internal.crm.tripCounts.countPage, {
      cursor: next.isDone ? null : next.continueCursor,
      jobCardId,
      of: next.isDone ? "marks" : of,
    });
    return null;
  },
  returns: v.null(),
});

/** Makes the numbers of one trip that has none yet. Asked for by its first change, or by a screen. */
export const countTrip = internalMutation({
  args: { jobCardId: v.id("jobCards") },
  handler: async (ctx, { jobCardId }) => {
    const isWanted =
      (await loadCompleteCounts(ctx, jobCardId)) === null &&
      !(await isBeingCounted(ctx, jobCardId));
    if (isWanted && (await rebuildTrip(ctx, jobCardId)) === "too_large") {
      await startPages(ctx, jobCardId);
    }
    return null;
  },
  returns: v.null(),
});

const rebuildResultValidator = v.object({
  checked: v.number(),
  isDone: v.boolean(),
  repaired: v.number(),
  /**
   * Trips with more travellers than one transaction reads; absent when none. Each is counted in pages
   * beside this, and logs when it is done. `repaired` does not say anything of them.
   */
  tooLarge: v.optional(v.array(v.id("jobCards"))),
});

/**
 * Counts every trip again, one trip per transaction, and carries on by itself until the last.
 * A trip too large for one transaction is named in the log and counted in pages. Run once at release
 * (`{}`), and again whenever the numbers are in doubt. Safe to repeat.
 */
export const rebuildAll = internalMutation({
  args: {
    checked: v.optional(v.number()),
    cursor: v.optional(v.union(v.string(), v.null())),
    repaired: v.optional(v.number()),
    tooLarge: v.optional(v.array(v.id("jobCards"))),
  },
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("jobCards")
      .withIndex("by_createdAt")
      .paginate({ cursor: args.cursor ?? null, numItems: 1 });
    const [job] = page.page;
    const outcome = job ? await rebuildTrip(ctx, job._id) : "right";
    if (job && outcome === "too_large") {
      await startPages(ctx, job._id);
    }
    const tooLarge = [
      ...(args.tooLarge ?? []),
      ...(job && outcome === "too_large" ? [job._id] : []),
    ];
    const result = {
      checked: (args.checked ?? 0) + page.page.length,
      isDone: page.isDone,
      repaired: (args.repaired ?? 0) + (outcome === "repaired" ? 1 : 0),
      ...propertiesWhen(tooLarge.length > 0, () => ({ tooLarge })),
    };
    if (page.isDone) {
      console.info("[trip-counts] rebuild finished", result);
    } else {
      await ctx.scheduler.runAfter(0, internal.crm.tripCounts.rebuildAll, {
        checked: result.checked,
        cursor: page.continueCursor,
        repaired: result.repaired,
        tooLarge,
      });
    }
    return result;
  },
  returns: rebuildResultValidator,
});
