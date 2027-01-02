import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { mutation, query } from "../_generated/server";
import { literalUnion } from "../lib/literalValidators";
import { decryptPassportPayloadJson } from "../lib/passportPayloadCrypto";
import { CLOSED_JOB_CARD_STATUS } from "./figureLists";
import { withoutHotelTexts } from "./hotelTexts";
import { loadDecidingQuery } from "./jobCardVisibility";
import { isDefined, PERMISSIONS, type PortalAccess, requireStaff } from "./lib";
import { looksWrong } from "./lib/passportDates";
import { type JobCardRecordGrant, ownsNamedRecord, ownsStaffRecord } from "./lib/recordScope";
import { tripDates, tripEndDate } from "./lib/retentionSchedule";
import { isAdminDirectorOrRole } from "./lib/staffAccess";
import {
  countsOfTraveller,
  isTravelling,
  nearExpiryOf,
  noCounts,
  type TripCountKey,
  type TripCountValues,
} from "./lib/travellerCounting";
import {
  compareUrgency,
  daysBetween,
  TRIP_STEP_NEEDS,
  TRIP_STEP_STATES,
  TRIP_STEP_UNDER_WAY,
  TRIP_STEPS,
  type TripStep,
  type TripStepName,
  tripSteps,
} from "./lib/tripSteps";
import { type OpenSheet, openSheetsByTrip, openSheetsOf } from "./openImports";
import { mapInBoundedBatches } from "./paginationPolicy";
import { visaDeskChecked } from "./passportDetailsWrite";
import {
  blocksDeparture,
  PASSPORT_DATE_STATES,
  passportDateState,
  withoutVisaDeskChecked,
} from "./passportExpiry";
import { canReadPassportInStaffWorkspace } from "./passportPolicy";
import { assertReferenceDate, isCalendarDate, shiftCalendarDate } from "./referenceTimePolicy";
import { resolveRoomsSwitch, roomFillStart } from "./roomFillStart";
import {
  resolveTravellerAccess,
  type TravellerGroupScope,
  travellerInGroupScope,
} from "./tourManagerGroupScope";
import { isBeingCounted, loadCompleteCounts } from "./tripCounts";
import { passportFileFacts } from "./tripPassportFacts";
import { mayAddPassports } from "./tripPassportState";
import { mayChangeGroups, mayChangeHotelOf } from "./tripRights";

/** Open trips one answer covers. Above it the answer says `more`. */
export const OPEN_TRIPS_LIMIT = 500;
/** Trips and travel batches one date range covers, each. */
export const RANGE_TRIPS_LIMIT = 400;
const MAX_RANGE_DAYS = 400;
const MAX_BATCHES_PER_TRIP = 100;
const TRIPS_AT_ONCE = 25;

/** A group that has left, or a trip that is closed, has nothing to get ready any more. */
const PREPARING_STATUSES = [
  "Open",
  "In Operations",
  "Ready for Departure",
] as const satisfies Doc<"jobCards">["status"][];
const isPreparing = (status: Doc<"jobCards">["status"]) =>
  PREPARING_STATUSES.some((candidate) => candidate === status);

const stepFields = {
  daysLate: v.union(v.number(), v.null()),
  done: v.number(),
  dueDate: v.union(v.string(), v.null()),
  needs: v.array(v.object({ code: literalUnion(TRIP_STEP_NEEDS), count: v.number() })),
  state: literalUnion(TRIP_STEP_STATES),
  step: literalUnion(TRIP_STEPS),
  total: v.number(),
  underWay: v.array(v.object({ code: literalUnion(TRIP_STEP_UNDER_WAY), count: v.number() })),
};
const departureFields = {
  batchCode: v.string(),
  batchReference: v.string(),
  /** People agreed on the Job Card, for the whole trip. `confirmedPax` is this group's part. */
  bookedPax: v.number(),
  /** The server takes passports for this trip from the reader: the same rule as the save, `mayAddPassports`. */
  canAddPassports: v.boolean(),
  /** The server takes a new group, and a change of one, from the reader: the commands' own rule (`tripRights`). */
  canChangeGroups: v.boolean(),
  /** The same for a hotel of this group. */
  canChangeHotels: v.boolean(),
  /** The same for a hotel where everybody on the trip stays. */
  canChangeTripHotels: v.boolean(),
  /** The server shows this reader the passports of this trip, and how far their reading is. */
  canReadPassports: v.boolean(),
  /** The reader may set the trip's dates here: the Operations Head, an Admin, or the trip's own Operations person. */
  canSetDates: v.boolean(),
  /** Children without a guardian on the trip or without the parent's consent. */
  childrenToSettle: v.number(),
  clientName: v.string(),
  confirmedPax: v.number(),
  /**
   * The numbers of this trip are not made yet, so there are no steps and `travellers` is 0: say that
   * it is still counting. `countTrips` starts it.
   */
  counting: v.boolean(),
  daysToGo: v.union(v.number(), v.null()),
  destination: v.string(),
  /** Nobody is in this group and its people are elsewhere on the trip: no steps, and never late. */
  emptyGroup: v.boolean(),
  endDate: v.union(v.string(), v.null()),
  /** Children on an extra bed: the hotel has to be asked for them. */
  extraBeds: v.number(),
  /** The reader is this group's Operations owner: "My trips". */
  isMine: v.boolean(),
  /** The Job Card's dates were cleared and the batch still has the old ones: the new ones are to come. */
  isPostponed: v.boolean(),
  jobCardId: v.id("jobCards"),
  jobCode: v.string(),
  operationsOwnerName: v.string(),
  /**
   * People whose passport ends within six months of the way home, or whose dates cannot be right. At
   * most fifty for one trip. The dates themselves are not said.
   */
  passportsRunningOut: v.array(
    v.object({
      fullName: v.string(),
      id: v.id("travellers"),
      state: literalUnion(PASSPORT_DATE_STATES),
    })
  ),
  /** All of them, also when there are more than the names above. */
  passportsRunningOutTotal: v.number(),
  /** Whose passport ends as soon and was checked by the visa desk, so that it needs nobody. */
  passportsVisaDeskChecked: v.array(v.id("travellers")),
  startDate: v.union(v.string(), v.null()),
  status: v.string(),
  /** Blank without one, and for a reader who may not see who leads. */
  tourManagerName: v.string(),
  travelBatchId: v.union(v.id("travelBatches"), v.null()),
  travellers: v.number(),
  /** The whole trip, all groups: people booked on the Job Card, and people on it. Null for who sees a part. */
  trip: v.union(v.object({ confirmedPax: v.number(), travellers: v.number() }), v.null()),
  /** People who get their visa on arrival. The visas step has them among those who are done. */
  visasOnArrival: v.number(),
  /** Their names, when one or two people have no passport yet. Empty for more, or without the right. */
  withoutPassport: v.array(v.string()),
  /** The same for one or two people without a room. */
  withoutRoom: v.array(v.string()),
};
const departureValidator = v.object({ ...departureFields, steps: v.array(v.object(stepFields)) });

interface Reader {
  access: PortalAccess;
  grant: JobCardRecordGrant;
  scope: TravellerGroupScope;
}

/** The steps whose facts this person may read on the pages they come from. */
function readableSteps({ access, grant }: Reader): ReadonlySet<TripStepName> {
  const steps = new Set<TripStepName>(["dates", "people", "rooms"]);
  if (canReadPassportInStaffWorkspace(access, grant)) {
    steps.add("passports");
    steps.add("compare");
  }
  if (access.permissions.includes(PERMISSIONS.VIEW_VISA)) {
    steps.add("visas");
  }
  if (access.permissions.includes(PERMISSIONS.VIEW_TICKETING)) {
    steps.add("tickets");
  }
  if (access.permissions.includes(PERMISSIONS.VIEW_TOUR_MANAGERS)) {
    steps.add("tourManager");
  }
  return steps;
}

/** What one answer reads once for all its trips. */
interface Shared {
  rooms: Awaited<ReturnType<typeof resolveRoomsSwitch>>;
  sheetsOf: (jobCardId: Id<"jobCards">) => readonly OpenSheet[];
}

/** Whether a trip needs tickets from the office: not when its query says that none are required. */
async function needsTickets(ctx: QueryCtx, job: Doc<"jobCards">) {
  const about = job.queryId ? await ctx.db.get("queries", job.queryId) : null;
  return about?.ticketingScope !== "Not required";
}

/** The travel batches of a trip, read only where the trip can have some. */
async function batchesOf(ctx: QueryCtx, job: Doc<"jobCards">) {
  return job.travelBatchCount === 0
    ? []
    : await ctx.db
        .query("travelBatches")
        .withIndex("by_jobCardId", (q) => q.eq("jobCardId", job._id))
        .take(MAX_BATCHES_PER_TRIP);
}

/** Every leader once, as a sentence says them. Blank for nobody. */
function leaderNames(leaders: readonly Doc<"tourManagerAssignments">[]) {
  const names = [...new Set(leaders.map(({ name }) => name.trim() || "Somebody"))];
  const last = names.pop() ?? "";
  return names.length > 0 ? `${names.join(", ")} and ${last}` : last;
}

/** Who leads each group: a trip or a group can have more than one. */
async function tourManagerNameFor(
  ctx: QueryCtx,
  job: Doc<"jobCards">,
  batches: readonly Doc<"travelBatches">[]
) {
  const ownName = job.tourManagerName?.trim() || (job.tourManagerId ? "Somebody" : "");
  // The Job Card's own link names one of them, and is blank when there is nobody.
  if (batches.length === 0 && !ownName) {
    return () => "";
  }
  const assignments = await ctx.db
    .query("tourManagerAssignments")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", job._id))
    .take(MAX_BATCHES_PER_TRIP * 2);
  const active = assignments.filter(({ status }) => status === "Assigned");
  if (batches.length === 0) {
    const names = leaderNames(active) || ownName;
    return () => names;
  }
  return (batch: Doc<"travelBatches"> | null) =>
    assignments.length === 0
      ? ((batch ?? job).tourManagerName?.trim() ?? "")
      : leaderNames(
          active.filter(({ travelBatchId }) => !travelBatchId || travelBatchId === batch?._id)
        );
}

/** At most this many are named for one trip; more than that is no longer a list of names. */
const RUNNING_OUT_LIMIT = 50;
/** A passport that ends later than this after the way home is long enough (`blocksDeparture`). */
const SIX_MONTHS_AND_A_DAY = 184;

/** The issue date, opened from the saved details. It stays on the server. */
async function issueDateOf(ctx: QueryCtx, travellerId: Id<"travellers">) {
  const details = await ctx.db
    .query("passportDetails")
    .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
    .first();
  return details ? (await decryptPassportPayloadJson(details.encryptedPayload))?.issueDate : "";
}

/**
 * The travellers of a trip whose passport ends soonest, read from the index and never the whole trip.
 * Whoever the visa desk checked is passed over, so that they take nobody's place among the first, unless
 * their passport ends before the last group is home: then their own group decides. Saved details are
 * opened only where the end alone does not decide: one that ended long ago is wrong whenever it was issued.
 * `checked`: everybody of the trip whom the visa desk checked. Nobody asks where no passport ends soon.
 */
async function passportsEndingSoon(
  ctx: QueryCtx,
  job: Doc<"jobCards">,
  { lastDay, today }: { lastDay: string; today: string }
) {
  const travellers: Doc<"travellers">[] = [];
  const checked: Doc<"travellers">[] = [];
  let noted: Set<Id<"travellers">> | undefined;
  const soonest = ctx.db.query("travellers").withIndex("by_jobCardId_and_passportExpiryDate", (q) =>
    q
      .eq("jobCardId", job._id)
      .gt("passportExpiryDate", "")
      .lt("passportExpiryDate", shiftCalendarDate(lastDay || today, SIX_MONTHS_AND_A_DAY))
  );
  for await (const traveller of lastDay ? soonest : []) {
    // Read once, and only where some passport ends soon.
    noted ??= await visaDeskChecked(ctx, job._id);
    const isNoted = noted.delete(traveller._id);
    if (isNoted) {
      checked.push(traveller);
    }
    const isSettled =
      isNoted &&
      passportDateState({ expiryDate: traveller.passportExpiryDate, lastDay, today }) ===
        "endingSoon";
    if (!isSettled) {
      travellers.push(traveller);
    }
    if (travellers.length === RUNNING_OUT_LIMIT) {
      break;
    }
  }
  // Whoever of them comes after the last one named here counts as well.
  const others = await Promise.all(
    [...(noted ?? [])].map(async (id) => (await ctx.db.get("travellers", id)) ?? undefined)
  );
  checked.push(...others.filter(isDefined).filter(({ jobCardId }) => jobCardId === job._id));
  const people = await Promise.all(
    travellers.filter(isTravelling).map(async (traveller) => ({
      issueDate: looksWrong({ expiryDate: traveller.passportExpiryDate }, today)
        ? ""
        : await issueDateOf(ctx, traveller._id),
      traveller,
    }))
  );
  return { checked: checked.filter(isTravelling), people };
}
type EndingSoon = Awaited<ReturnType<typeof passportsEndingSoon>>;

/** One or two people are named; for more, the number says enough. */
const NAMED_LIMIT = 2;
/** Rows read to find them. Cancelled people are among these too, and then nobody may be named. */
const NAMED_ROWS = 20;

/** The travellers of a trip with nothing written in one field, read from its index. */
const travellersWithout = (
  ctx: QueryCtx,
  job: Doc<"jobCards">,
  field: "hotelAllocation" | "passportExpiryDate"
) =>
  ctx.db
    .query("travellers")
    .withIndex(
      field === "hotelAllocation"
        ? "by_jobCardId_and_hotelAllocation"
        : "by_jobCardId_and_passportExpiryDate",
      (q) => q.eq("jobCardId", job._id).lte(field, "")
    )
    .take(NAMED_ROWS);

const withoutPassport = ({ active, passportsAdded }: TripCountValues) => active - passportsAdded;
const withoutRoom = ({ active, withRoom }: TripCountValues) => active - withRoom;
const isNameable = (count: number) => count > 0 && count <= NAMED_LIMIT;

/** Those of a group who are in none of `keys`, or nobody when these rows do not hold them all. */
function namesMissing(
  rows: readonly Doc<"travellers">[],
  batchId: Id<"travelBatches"> | undefined,
  keys: readonly TripCountKey[],
  count: number
) {
  const names = rows
    .filter((traveller) => traveller.travelBatchId === batchId)
    .filter((traveller) => {
      const counted = new Set(countsOfTraveller(traveller));
      return counted.has("active") && !keys.some((key) => counted.has(key));
    })
    .map(({ fullName }) => fullName);
  return isNameable(count) && names.length === count ? names : [];
}

/** A departing group with its days. */
interface Group {
  batch: Doc<"travelBatches"> | null;
  endDate: string | null;
  startDate: string | null;
}

/** The saved days that still need somebody, of passports that end before `travelDate` and six months. */
function expiriesLeft(
  nearExpiries: readonly string[],
  checked: EndingSoon["checked"],
  { batch, endDate, startDate }: Group,
  { today, travelDate }: { today: string; travelDate: string | null }
) {
  const lastDay = endDate ?? startDate;
  const ofGroup = checked.filter(({ travelBatchId }) => travelBatchId === batch?._id);
  const left = lastDay
    ? withoutVisaDeskChecked(nearExpiries, ofGroup.map(nearExpiryOf).filter(isDefined), {
        lastDay,
        today,
      })
    : nearExpiries;
  return left.filter((expiryDate) =>
    blocksDeparture({ expiryDate, referenceDate: today, travelDate })
  );
}

/** People of one group whose passport ends within six months of the way home, or has wrong dates. */
function runningOut(
  { checked, people }: EndingSoon,
  group: Group,
  nearExpiries: readonly string[] | undefined,
  { seesPassports, today }: { seesPassports: boolean; today: string }
) {
  const { batch, endDate, startDate } = group;
  const lastDay = startDate && (endDate ?? startDate);
  if (!(seesPassports && lastDay)) {
    return {
      passportsRunningOut: [],
      passportsRunningOutTotal: 0,
      passportsVisaDeskChecked: [],
    };
  }
  const noted = new Set(checked.map(({ _id }) => _id));
  const named = people.flatMap(({ issueDate, traveller }) => {
    if (traveller.travelBatchId !== batch?._id) {
      return [];
    }
    const state = passportDateState({
      expiryDate: traveller.passportExpiryDate,
      issueDate,
      lastDay,
      today,
    });
    return state === "fine" || (state === "endingSoon" && noted.has(traveller._id))
      ? []
      : [{ fullName: traveller.fullName, id: traveller._id, state }];
  });
  // The saved numbers know of more people than one answer names.
  const counted = expiriesLeft(nearExpiries ?? [], checked, group, { today, travelDate: lastDay });
  return {
    passportsRunningOut: named,
    passportsRunningOutTotal: Math.max(named.length, counted.length),
    passportsVisaDeskChecked: checked
      .filter(({ passportExpiryDate, travelBatchId }) => {
        const state = passportDateState({ expiryDate: passportExpiryDate, lastDay, today });
        return travelBatchId === batch?._id && state === "endingSoon";
      })
      .map(({ _id }) => _id),
  };
}

const isOwnedBy = (access: PortalAccess, ownerId: string | undefined) =>
  Boolean(ownerId) && (ownerId === access.staffId || ownerId === access.authUserId);

/** The days of a departing group. None while the Job Card has no date: its batches keep the old ones. */
export function groupDays(job: Doc<"jobCards">, batch: Doc<"travelBatches"> | null) {
  const { travelEndDate, travelStartDate } = tripDates(job, batch);
  return tripEndDate(job) === null
    ? { endDate: null, startDate: null }
    : { endDate: validDate(travelEndDate), startDate: validDate(travelStartDate) };
}

const validDate = (value: string | undefined) => (value && isCalendarDate(value) ? value : null);

/** What a group is called and whose it is. A batch without its own destination or owner has the trip's. */
const labelsOf = (
  access: PortalAccess,
  job: Doc<"jobCards">,
  batch: Doc<"travelBatches"> | null
) => ({
  batchCode: batch?.batchCode ?? "",
  batchReference: batch?.batchReference ?? "",
  bookedPax: job.confirmedPax,
  clientName: job.clientName,
  destination: batch?.destination || job.destination || "",
  isMine: isOwnedBy(access, batch?.operationsOwnerId || job.operationsOwnerId),
  jobCardId: job._id,
  jobCode: job.jobCode,
  operationsOwnerName: batch?.operationsOwnerName || job.operationsOwnerName || "",
  travelBatchId: batch?._id ?? null,
});

/**
 * Whether the Operations pages offer the trip's dates. `jobCards.update` accepts all of these, and also
 * the helpers and the Contracting person of the Job Card, who change it on its own page. The Operations
 * person of one group only is not the trip's.
 */
const maySetDates = ({ access, scope }: Reader, job: Doc<"jobCards">) =>
  scope.kind === "jobCard" &&
  [PERMISSIONS.MANAGE_JOB_CARDS, PERMISSIONS.MANAGE_OPERATIONS].some((permission) =>
    access.permissions.includes(permission)
  ) &&
  (isAdminDirectorOrRole(access, ["Operations Head"]) ||
    (job.operationsOwnerId
      ? ownsStaffRecord(access, job.operationsOwnerId)
      : ownsNamedRecord(access, job.operationsOwnerName)));

/** Whoever may press "Fill the rooms", for the whole trip. */
const mayStartFill = ({ access, scope }: Reader) =>
  scope.kind === "jobCard" &&
  [PERMISSIONS.VIEW_OPERATIONS, PERMISSIONS.MANAGE_TRAVELLERS].every((permission) =>
    access.permissions.includes(permission)
  );

/** The people of a trip who may be named: one or two without a passport or a room, and short passports. */
async function peopleToName(
  ctx: QueryCtx,
  job: Doc<"jobCards">,
  counts: readonly TripCountValues[],
  { lastDay, seesPassports, today }: { lastDay: string; seesPassports: boolean; today: string }
) {
  const [endingSoon, noPassport, noRoom] = await Promise.all([
    seesPassports ? passportsEndingSoon(ctx, job, { lastDay, today }) : { checked: [], people: [] },
    seesPassports && counts.some((saved) => isNameable(withoutPassport(saved)))
      ? travellersWithout(ctx, job, "passportExpiryDate")
      : [],
    counts.some((saved) => isNameable(withoutRoom(saved)))
      ? travellersWithout(ctx, job, "hotelAllocation")
      : [],
  ]);
  return { endingSoon, noPassport, noRoom };
}

/** The departing groups of one trip that this reader may see, each with its steps on that day. */
async function departuresOf(
  ctx: QueryCtx,
  reader: Reader,
  job: Doc<"jobCards">,
  { rooms, sheetsOf, today }: Shared & { today: string }
) {
  const [batches, allCounts, hotels, files, hasTickets, start] = await Promise.all([
    batchesOf(ctx, job),
    loadCompleteCounts(ctx, job._id),
    ctx.db
      .query("hotels")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", job._id))
      .take(MAX_BATCHES_PER_TRIP),
    passportFileFacts(ctx, job._id),
    needsTickets(ctx, job),
    roomFillStart(ctx, job._id, rooms),
  ]);
  const [counts, tourManagerNameOf] = await Promise.all([
    withoutHotelTexts(ctx, job._id, allCounts, hotels),
    tourManagerNameFor(ctx, job, batches),
  ]);
  const isCounting = counts === null;
  const countsOf = (
    batchId?: Id<"travelBatches">
  ): TripCountValues & Pick<Doc<"tripCounts">, "nearExpiries"> =>
    counts?.find(({ travelBatchId }) => travelBatchId === batchId) ?? noCounts();
  const groups: (Doc<"travelBatches"> | null)[] = [...batches];
  // On a trip in series, people without a batch are a group of their own as long as there are any.
  if (batches.length === 0 || countsOf().active > 0) {
    groups.push(null);
  }
  const mayReadHotels = reader.access.permissions.includes(PERMISSIONS.VIEW_OPERATIONS);
  const { access } = reader;
  const steps = readableSteps(reader);
  // Staff clear the Job Card's dates when a trip is postponed; its batches keep the old ones.
  const isUndated = tripEndDate(job) === null;
  const isPostponed =
    isUndated && batches.some((batch) => validDate(tripDates(job, batch).travelStartDate));
  const seesTrip = reader.scope.kind === "jobCard";
  const canAddPassports = mayAddPassports(access, reader.grant);
  const mayIssueTickets = reader.access.permissions.includes(PERMISSIONS.MANAGE_TICKETING);
  const mayPressFill = start === "waits" && mayStartFill(reader);
  const travellers = (counts ?? []).reduce((sum, { active }) => sum + active, 0);
  // Nobody in a group whose people are plainly elsewhere on the trip: nothing is missing in it.
  const isEmpty = (batch: Doc<"travelBatches"> | null) =>
    batch !== null &&
    countsOf(batch._id).everAdded === 0 &&
    (countsOf().active > 0 || (travellers > 0 && travellers >= job.confirmedPax));
  const departures = groups
    .filter((batch) => travellerInGroupScope(reader.scope, { travelBatchId: batch?._id }))
    .map((batch) => {
      const { endDate, startDate } = groupDays(job, batch);
      return {
        batch,
        daysToGo: startDate ? daysBetween(today, startDate) : null,
        endDate,
        startDate,
        status: batch?.status ?? job.status,
      };
    })
    .sort((left, right) => (left.startDate ?? "9").localeCompare(right.startDate ?? "9"));
  // A file names no group until somebody's passport is read from it, and a sheet can hold several, so
  // they are shown once: on the group that leaves next.
  const withPeople = departures.filter(({ batch }) => !isEmpty(batch));
  const withFiles = seesTrip
    ? (withPeople.find(({ daysToGo }) => daysToGo === null || daysToGo >= 0) ??
      withPeople[0] ??
      departures[0])
    : undefined;
  const lastDay = departures.reduce((last, { endDate, startDate }) => {
    const day = startDate ? (endDate ?? startDate) : "";
    return day > last ? day : last;
  }, "");
  const { endingSoon, noPassport, noRoom } = await peopleToName(ctx, job, counts ?? [], {
    lastDay,
    seesPassports: steps.has("passports"),
    today,
  });
  return departures.map((departure) => {
    const { batch, startDate } = departure;
    const saved = countsOf(batch?._id);
    const own =
      departure === withFiles
        ? { ...files, sheets: sheetsOf(job._id) }
        : { beingRead: 0, doubtful: 0, failed: 0, sheets: [] };
    const ungrouped = batch === null && batches.length > 0;
    const confirmedPax = ungrouped ? saved.active : (batch ?? job).confirmedPax;
    const facts = {
      active: saved.active,
      confirmedPax,
      everAdded: saved.everAdded,
      hasHotel:
        !mayReadHotels ||
        hotels.some(({ travelBatchId }) => !travelBatchId || travelBatchId === batch?._id),
      hasTourManager: Boolean(tourManagerNameOf(batch)),
      isEmptyGroup: isEmpty(batch),
      mayFillRooms:
        mayPressFill &&
        hotels.some(({ travelBatchId }) => !travelBatchId || travelBatchId === batch?._id),
      mayIssueTickets,
      needsTickets: hasTickets,
      passportFilesBeingRead: own.beingRead,
      passportFilesDoubtful: own.doubtful,
      passportFilesFailed: own.failed,
      passportsAdded: saved.passportsAdded,
      passportsCompared: saved.passportsCompared,
      passportsExpiring: expiriesLeft(saved.nearExpiries ?? [], endingSoon.checked, departure, {
        today,
        travelDate: startDate,
      }).length,
      passportsToCorrect: saved.passportsToCorrect,
      passportsWithoutPicture: saved.passportsWithoutPicture,
      roomToLookAt: saved.roomToLookAt,
      sheets: own.sheets,
      startDate,
      visasAsked: saved.visasAsked,
      visasDone: saved.visasDone,
      visasNeeded: saved.visasNeeded,
      visasRefused: saved.visasRefused,
      withoutTicket: saved.withoutTicket,
      withRoom: saved.withRoom,
    };
    return {
      ...labelsOf(access, job, batch),
      canAddPassports,
      canChangeGroups: mayChangeGroups(access, job, reader.scope),
      canChangeHotels: mayChangeHotelOf(access, reader.scope, { travelBatchId: batch?._id }),
      canChangeTripHotels: mayChangeHotelOf(access, reader.scope, {}),
      canReadPassports: steps.has("passports"),
      canSetDates: maySetDates(reader, job),
      childrenToSettle: steps.has("passports") ? saved.childrenToSettle : 0,
      confirmedPax,
      counting: isCounting,
      daysToGo: departure.daysToGo,
      emptyGroup: facts.isEmptyGroup,
      endDate: departure.endDate,
      extraBeds: saved.extraBeds,
      isPostponed,
      ...runningOut(endingSoon, departure, saved.nearExpiries, {
        seesPassports: steps.has("passports"),
        today,
      }),
      startDate,
      status: departure.status,
      steps: isCounting ? [] : tripSteps(facts, today).filter(({ step }) => steps.has(step)),
      tourManagerName: steps.has("tourManager") ? tourManagerNameOf(batch) : "",
      travellers: saved.active,
      trip: seesTrip ? { confirmedPax: job.confirmedPax, travellers } : null,
      visasOnArrival: steps.has("visas") ? saved.visasOnArrival : 0,
      withoutPassport: namesMissing(
        noPassport,
        batch?._id,
        ["passportsAdded"],
        withoutPassport(saved)
      ),
      withoutRoom: namesMissing(noRoom, batch?._id, ["withRoom"], withoutRoom(saved)),
    };
  });
}
type Departure = Awaited<ReturnType<typeof departuresOf>>[number];

/** The reader's part of each trip. A trip they may not see is left out without a word. */
async function departuresOfTrips(
  ctx: QueryCtx,
  access: PortalAccess,
  jobs: readonly Doc<"jobCards">[],
  today: string
) {
  const [rooms, sheets] = await Promise.all([resolveRoomsSwitch(ctx, 0), openSheetsByTrip(ctx)]);
  const shared = { rooms, sheetsOf: (id: Id<"jobCards">) => sheets.get(id) ?? [], today };
  const trips = await mapInBoundedBatches(
    jobs,
    async (job) => {
      const linkedQuery = await loadDecidingQuery(ctx, access, job);
      const resolved = await resolveTravellerAccess(ctx, access, job, linkedQuery);
      return resolved ? await departuresOf(ctx, { access, ...resolved }, job, shared) : [];
    },
    TRIPS_AT_ONCE
  );
  return trips.flat();
}

/** Trips that are not closed. One group of a trip in series can be on tour while the next prepares. */
async function openJobs(ctx: QueryCtx) {
  const pages = await Promise.all(
    [...PREPARING_STATUSES, "On Tour" as const].map((status) =>
      ctx.db
        .query("jobCards")
        .withIndex("by_status", (q) => q.eq("status", status))
        .order("desc")
        .take(OPEN_TRIPS_LIMIT + 1)
    )
  );
  const jobs = pages.flat();
  return { jobs: jobs.slice(0, OPEN_TRIPS_LIMIT), more: jobs.length > OPEN_TRIPS_LIMIT };
}

const isBeingPrepared = (departure: Departure) =>
  (departure.daysToGo === null || departure.daysToGo >= 0) &&
  PREPARING_STATUSES.some((status) => status === departure.status);

const itemsOf = (departures: readonly Departure[], state: TripStep["state"]) =>
  departures
    .filter(isBeingPrepared)
    .flatMap(({ steps, ...departure }) =>
      steps.filter((step) => step.state === state).map((step) => ({ ...departure, ...step }))
    )
    .sort(compareUrgency);

/**
 * Everything that needs a person, across every trip the reader may see, the latest first; and what
 * goes on by itself. `today` is the office date (India), so the answer changes when the day does.
 */
export const listToDo = query({
  args: { today: v.string() },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.VIEW_TRAVELLERS);
    const today = assertReferenceDate(args.today);
    const { jobs, more } = await openJobs(ctx);
    const departures = await departuresOfTrips(ctx, access, jobs, today);
    return {
      counting: departures
        .filter((departure) => departure.counting && isBeingPrepared(departure))
        .map(({ steps: _steps, ...departure }) => departure),
      items: itemsOf(departures, "needs_person"),
      more,
      underWay: itemsOf(departures, "under_way"),
    };
  },
  returns: v.object({
    /** Groups whose numbers are not made yet, so nobody knows what they need. */
    counting: v.array(v.object(departureFields)),
    items: v.array(v.object({ ...departureFields, ...stepFields })),
    more: v.boolean(),
    underWay: v.array(v.object({ ...departureFields, ...stepFields })),
  }),
});

/** Trips and travel batches that start in a range of days, with the trips behind the batches. */
async function jobsStartingBetween(ctx: QueryCtx, from: string, to: string) {
  const [jobs, batches] = await Promise.all([
    ctx.db
      .query("jobCards")
      .withIndex("by_travelStartDate", (q) =>
        q.gte("travelStartDate", from).lte("travelStartDate", to)
      )
      .take(RANGE_TRIPS_LIMIT + 1),
    ctx.db
      .query("travelBatches")
      .withIndex("by_travelStartDate", (q) =>
        q.gte("travelStartDate", from).lte("travelStartDate", to)
      )
      .take(RANGE_TRIPS_LIMIT + 1),
  ]);
  const known = new Set(jobs.map(({ _id }) => _id));
  const missing = [...new Set(batches.map(({ jobCardId }) => jobCardId))].filter(
    (id) => !known.has(id)
  );
  const others = await Promise.all(missing.map((id) => ctx.db.get("jobCards", id)));
  return {
    jobs: [...jobs, ...others.filter(isDefined)],
    more: Math.max(jobs.length, batches.length) > RANGE_TRIPS_LIMIT,
  };
}

/** Trips nobody gave a date yet. The list can show them beside a range. */
async function undatedJobs(ctx: QueryCtx) {
  const pages = await Promise.all(
    [undefined, ""].map((travelStartDate) =>
      ctx.db
        .query("jobCards")
        .withIndex("by_travelStartDate", (q) => q.eq("travelStartDate", travelStartDate))
        .order("desc")
        .take(RANGE_TRIPS_LIMIT + 1)
    )
  );
  const jobs = pages.flat();
  return {
    jobs: jobs.filter(({ status }) => isPreparing(status)).slice(0, RANGE_TRIPS_LIMIT),
    more: jobs.length > RANGE_TRIPS_LIMIT,
  };
}

/**
 * The departing groups that start in a range of days, soonest first, each with its steps: the Trips
 * and Calendar views. Groups that have left stay in, with `daysToGo` below 0; closed trips do not.
 */
export const listTrips = query({
  args: {
    from: v.string(),
    to: v.string(),
    today: v.string(),
    withoutDates: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.VIEW_TRAVELLERS);
    const [from, to, today] = [args.from, args.to, args.today].map(assertReferenceDate);
    const days = daysBetween(from, to);
    if (days < 0 || days > MAX_RANGE_DAYS) {
      throw new ConvexError(`Choose a range of at most ${MAX_RANGE_DAYS} days`);
    }
    const [ranged, undated] = await Promise.all([
      jobsStartingBetween(ctx, from, to),
      args.withoutDates ? undatedJobs(ctx) : { jobs: [], more: false },
    ]);
    const jobs = new Map([...ranged.jobs, ...undated.jobs].map((job) => [job._id, job]));
    const departures = await departuresOfTrips(ctx, access, [...jobs.values()], today);
    return {
      more: ranged.more || undated.more,
      trips: departures
        .filter(
          ({ startDate, status }) =>
            status !== CLOSED_JOB_CARD_STATUS &&
            (startDate ? startDate >= from && startDate <= to : args.withoutDates === true)
        )
        .sort(
          (left, right) =>
            (left.startDate ?? "9").localeCompare(right.startDate ?? "9") ||
            left.jobCode.localeCompare(right.jobCode) ||
            left.batchCode.localeCompare(right.batchCode)
        ),
    };
  },
  returns: v.object({ more: v.boolean(), trips: v.array(departureValidator) }),
});

/** One trip: its departing groups with their steps, or null where the reader may not see it. */
export const getTrip = query({
  args: { jobCardId: v.string(), today: v.string() },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.VIEW_TRAVELLERS);
    const today = assertReferenceDate(args.today);
    const jobCardId = ctx.db.normalizeId("jobCards", args.jobCardId);
    const job = jobCardId ? await ctx.db.get("jobCards", jobCardId) : null;
    if (!job) {
      return null;
    }
    const linkedQuery = await loadDecidingQuery(ctx, access, job);
    const resolved = await resolveTravellerAccess(ctx, access, job, linkedQuery);
    if (!resolved) {
      return null;
    }
    const [rooms, sheets] = await Promise.all([
      resolveRoomsSwitch(ctx, 0),
      openSheetsOf(ctx, job._id),
    ]);
    const shared = { rooms, sheetsOf: () => sheets, today };
    return await departuresOf(ctx, { access, ...resolved }, job, shared);
  },
  returns: v.union(v.array(departureValidator), v.null()),
});

const COUNTED_AT_ONCE = 50;

/**
 * Starts the count of trips that say `counting`, for the screen that shows them. Trips that are
 * counted already, are being counted, or that the caller may not see, are left alone.
 */
export const countTrips = mutation({
  args: { jobCardIds: v.array(v.string()) },
  handler: async (ctx, args) => {
    if (args.jobCardIds.length > COUNTED_AT_ONCE) {
      throw new ConvexError(`Count at most ${COUNTED_AT_ONCE} trips at a time`);
    }
    const access = await requireStaff(ctx, PERMISSIONS.VIEW_TRAVELLERS);
    await Promise.all(
      [...new Set(args.jobCardIds)].map(async (id) => {
        const jobCardId = ctx.db.normalizeId("jobCards", id);
        const job = jobCardId ? await ctx.db.get("jobCards", jobCardId) : null;
        const seen =
          job &&
          (await resolveTravellerAccess(
            ctx,
            access,
            job,
            await loadDecidingQuery(ctx, access, job)
          ));
        if (
          seen &&
          (await loadCompleteCounts(ctx, job._id)) === null &&
          !(await isBeingCounted(ctx, job._id))
        ) {
          await ctx.scheduler.runAfter(0, internal.crm.tripCounts.countTrip, {
            jobCardId: job._id,
          });
        }
      })
    );
    return null;
  },
  returns: v.null(),
});
