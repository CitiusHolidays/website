import { paginationOptsValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { mutation, query } from "../_generated/server";
import type { RuntimeObject } from "../lib/runtimeValues";
import { appSurfaceValidator, requireConnectTrip } from "./appPilot";
import { getExternalTourManagerProfile } from "./externalTourManagerProfiles";
import { scheduleCrmMetricSync } from "./financeMetricSync";
import {
  getVisibleJob,
  jobCardTourManagerLink,
  MAX_TOUR_MANAGER_ASSIGNMENTS_PER_JOB_CARD,
  syncJobCardTourManagerVisibility,
} from "./jobCardVisibility";
import {
  assertBulkDeleteMutationBatch,
  assertDateExists,
  assertDateRangeOrder,
  createActivity,
  deleteEntityNotifications,
  flushDeferredNotificationCleanup,
  isExternalTourManagerAccess,
  isExternalTourManagerStaff,
  type NotificationEntityIdentity,
  PERMISSIONS,
  type PortalAccess,
  publishWorkflowNotification,
  requireHeadOrAdmin,
  requireStaff,
  requireStaffSession,
} from "./lib";
import { insertWithE2eOwnership, patchWithE2eOwnership } from "./lib/e2eOwnership";
import {
  deletedCountResultValidator,
  hotelIdResultValidator,
  hotelListPageResultValidator,
  hotelListRowResultValidator,
  tourManagerIdResultValidator,
  tourManagerListPageResultValidator,
  tourManagerListRowResultValidator,
} from "./operationsReturnContracts";
import {
  applyCrmCursorFilters,
  boundedPaginationOptions,
  compactPageItems,
  mapInBoundedBatches,
} from "./paginationPolicy";
import { requestRoomFill } from "./roomFillRequests";
import {
  assertNotChangedSince,
  assertStillAsSeen,
  type SeenValues,
  seenDate,
  seenFlag,
  seenLink,
  seenMutation,
  seenText,
  seenVersionArgs,
  versionOf,
} from "./seenValues";
import { notifyJobCardTourManagerChange } from "./tourManagerChangeNotice";
import { assertInGroup, loadWritableJob, requireWritableJob } from "./tourManagerGroupScope";
import { HOTEL_PERMISSION } from "./tripRights";

async function getValidatedTravelBatch(
  ctx: MutationCtx | QueryCtx,
  travelBatchId: string | undefined,
  jobCardId: Id<"jobCards"> | null | undefined
) {
  if (!travelBatchId) {
    return null;
  }
  const id = ctx.db.normalizeId("travelBatches", travelBatchId);
  if (!id) {
    throw new ConvexError("Invalid Travel Batch id");
  }
  const batch = await ctx.db.get("travelBatches", id);
  if (!batch) {
    throw new ConvexError("Travel Batch not found");
  }
  if (String(batch.jobCardId) !== String(jobCardId)) {
    throw new ConvexError("Travel Batch must belong to the selected Job Card");
  }
  return batch;
}

function tourManagerNotificationBody(
  job: Doc<"jobCards">,
  batch: Doc<"travelBatches"> | null,
  reportingInstructions?: string
) {
  const target = batch?.batchReference ? `${job.jobCode} (${batch.batchReference})` : job.jobCode;
  const details = [
    job.clientName,
    batch?.destination ?? job.destination,
    reportingInstructions?.trim(),
  ].filter(Boolean);
  return `You were allocated as Tour Manager for ${target}${details.length ? `: ${details.join(" - ")}` : "."}`;
}

/** What a hotel tells its travellers, and which of them stay there. "" clears a field. */
const travellerHotelArgs = {
  address: v.optional(v.string()),
  mapPlace: v.optional(v.string()),
  phone: v.optional(v.string()),
  travelBatchId: v.optional(v.string()),
  travellerNote: v.optional(v.string()),
};
const TRAVELLER_HOTEL_TEXT = ["address", "mapPlace", "phone", "travellerNote"] as const;
const MAX_TRAVELLER_HOTEL_TEXT = 500;

async function travellerHotelFields(
  ctx: MutationCtx,
  args: Partial<Record<(typeof TRAVELLER_HOTEL_TEXT)[number] | "travelBatchId", string>>,
  jobCardId: Id<"jobCards">
) {
  const fields: Partial<Doc<"hotels">> = {};
  for (const field of TRAVELLER_HOTEL_TEXT) {
    const text = args[field]?.trim();
    if (text && text.length > MAX_TRAVELLER_HOTEL_TEXT) {
      throw new ConvexError("Keep the hotel's details for travellers under 500 characters each");
    }
    if (text !== undefined) {
      fields[field] = text;
    }
  }
  if (args.travelBatchId !== undefined) {
    const batch = await getValidatedTravelBatch(ctx, args.travelBatchId, jobCardId);
    fields.travelBatchId = batch?._id;
  }
  return fields;
}

const publicHotel = (hotel: Doc<"hotels">, job: Doc<"jobCards">) => ({
  address: hotel.address ?? "",
  checkInDate: hotel.checkInDate ?? "",
  checkOutDate: hotel.checkOutDate ?? "",
  city: hotel.city ?? "",
  clientName: job.clientName ?? "",
  createdAt: new Date(hotel.createdAt).toISOString(),
  earlyCheckIn: hotel.earlyCheckIn ?? false,
  id: hotel._id,
  jobCardId: hotel.jobCardId,
  jobCode: job.jobCode ?? "",
  lateCheckout: hotel.lateCheckout ?? false,
  mapPlace: hotel.mapPlace ?? "",
  name: hotel.name,
  phone: hotel.phone ?? "",
  specialInstructions: hotel.specialInstructions ?? "",
  travelBatchId: hotel.travelBatchId ?? null,
  travellerNote: hotel.travellerNote ?? "",
  version: versionOf(hotel),
});

export const listHotels = query({
  args: {
    jobCardId: v.optional(v.string()),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.VIEW_OPERATIONS);
    const page = await applyCrmCursorFilters(
      ctx.db.query("hotels").withIndex("by_createdAt").order("desc"),
      { equals: { jobCardId: args.jobCardId } }
    ).paginate(boundedPaginationOptions(args.paginationOpts));
    const rows = await mapInBoundedBatches(page.page, async (hotel) => {
      const job = await getVisibleJob(ctx, access, hotel.jobCardId);
      return job ? publicHotel(hotel, job) : null;
    });
    return { ...page, page: compactPageItems(rows) };
  },
  returns: hotelListPageResultValidator,
});

/** One row of `listHotels`, for an address whose hotel is not among the loaded rows. */
export const getHotelListRow = query({
  args: { hotelId: v.string() },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.VIEW_OPERATIONS);
    const hotelId = ctx.db.normalizeId("hotels", args.hotelId);
    const hotel = hotelId ? await ctx.db.get("hotels", hotelId) : null;
    const job = hotel ? await getVisibleJob(ctx, access, hotel.jobCardId) : null;
    return hotel && job ? publicHotel(hotel, job) : null;
  },
  returns: hotelListRowResultValidator,
});

export const createHotel = mutation({
  args: {
    ...travellerHotelArgs,
    checkInDate: v.optional(v.string()),
    checkOutDate: v.optional(v.string()),
    city: v.optional(v.string()),
    earlyCheckIn: v.optional(v.boolean()),
    jobCardId: v.string(),
    lateCheckout: v.optional(v.boolean()),
    name: v.string(),
    specialInstructions: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, HOTEL_PERMISSION);
    const jobCardId = ctx.db.normalizeId("jobCards", args.jobCardId);
    if (!jobCardId) {
      throw new ConvexError("Invalid Job Card id");
    }
    const writable = await loadWritableJob(ctx, access, jobCardId);
    if (!writable) {
      throw new ConvexError("Job Card not found or not assigned to you");
    }
    assertInGroup(writable.scope, args);
    assertDateExists("Check-in date", args.checkInDate);
    assertDateExists("Check-out date", args.checkOutDate);
    assertDateRangeOrder(args.checkInDate, args.checkOutDate, "Check-in date", "Check-out date");
    const forTravellers = await travellerHotelFields(ctx, args, jobCardId);
    const now = Date.now();
    const id = await ctx.db.insert("hotels", {
      ...forTravellers,
      checkInDate: args.checkInDate || "",
      checkOutDate: args.checkOutDate || "",
      city: args.city?.trim() || "",
      createdAt: now,
      createdBy: access.authUserId ?? "unknown",
      earlyCheckIn: args.earlyCheckIn ?? false,
      jobCardId,
      lateCheckout: args.lateCheckout ?? false,
      name: args.name.trim(),
      specialInstructions: args.specialInstructions?.trim() || "",
      updatedAt: now,
    });
    await createActivity(ctx, access, {
      action: "created",
      entityId: id,
      entityType: "hotel",
      message: `${args.name.trim()} hotel added`,
    });
    await requestRoomFill(ctx, jobCardId);
    return { id };
  },
  returns: hotelIdResultValidator,
});

export const updateHotel = seenMutation({
  args: {
    ...travellerHotelArgs,
    checkInDate: v.optional(v.string()),
    checkOutDate: v.optional(v.string()),
    city: v.optional(v.string()),
    earlyCheckIn: v.optional(v.boolean()),
    hotelId: v.string(),
    lateCheckout: v.optional(v.boolean()),
    name: v.optional(v.string()),
    specialInstructions: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, HOTEL_PERMISSION);
    const hotelId = ctx.db.normalizeId("hotels", args.hotelId);
    if (!hotelId) {
      throw new ConvexError("Invalid hotel id");
    }
    const hotel = await ctx.db.get("hotels", hotelId);
    if (!hotel) {
      throw new ConvexError("Hotel not found");
    }
    const { scope } = await requireWritableJob(ctx, access, hotel.jobCardId);
    assertInGroup(scope, hotel, { travelBatchId: args.travelBatchId ?? hotel.travelBatchId });
    if (args.name !== undefined && !args.name.trim()) {
      throw new ConvexError("Hotel name is required");
    }
    assertStillAsSeen(args, {
      address: seenText("Address", hotel.address),
      checkInDate: seenDate("Check-in", hotel.checkInDate),
      checkOutDate: seenDate("Check-out", hotel.checkOutDate),
      city: seenText("City", hotel.city),
      earlyCheckIn: seenFlag("Early check-in", hotel.earlyCheckIn),
      lateCheckout: seenFlag("Late checkout", hotel.lateCheckout),
      mapPlace: seenText("Place on the map", hotel.mapPlace),
      name: seenText("Hotel Name", hotel.name),
      phone: seenText("Phone number", hotel.phone),
      specialInstructions: seenText("Special Instructions", hotel.specialInstructions),
      travelBatchId: seenLink("Who stays here", hotel.travelBatchId),
      travellerNote: seenText("Hotel note for travellers", hotel.travellerNote),
    });
    assertDateRangeOrder(
      args.checkInDate ?? hotel.checkInDate,
      args.checkOutDate ?? hotel.checkOutDate,
      "Check-in date",
      "Check-out date"
    );

    const patch: RuntimeObject = {
      ...(await travellerHotelFields(ctx, args, hotel.jobCardId)),
      updatedAt: Date.now(),
    };
    if (args.name !== undefined) {
      patch.name = args.name.trim();
    }
    if (args.city !== undefined) {
      patch.city = args.city.trim();
    }
    if (args.checkInDate !== undefined) {
      patch.checkInDate = args.checkInDate;
    }
    if (args.checkOutDate !== undefined) {
      patch.checkOutDate = args.checkOutDate;
    }
    if (args.earlyCheckIn !== undefined) {
      patch.earlyCheckIn = args.earlyCheckIn;
    }
    if (args.lateCheckout !== undefined) {
      patch.lateCheckout = args.lateCheckout;
    }
    if (args.specialInstructions !== undefined) {
      patch.specialInstructions = args.specialInstructions.trim();
    }

    await ctx.db.patch("hotels", hotelId, patch);
    await createActivity(ctx, access, {
      action: "updated",
      entityId: hotelId,
      entityType: "hotel",
      message: `${(args.name ?? hotel.name).trim()} hotel updated`,
    });
    // A new name can make a text people have for a room the name of their hotel.
    if (args.travelBatchId !== undefined || args.name !== undefined) {
      await requestRoomFill(ctx, hotel.jobCardId);
    }
    return { id: hotelId };
  },
  returns: hotelIdResultValidator,
});

async function deleteHotelRecord(
  ctx: MutationCtx,
  access: PortalAccess,
  hotelId: Id<"hotels">,
  deferredNotifications?: NotificationEntityIdentity[],
  seenVersion?: string
) {
  const hotel = await ctx.db.get("hotels", hotelId);
  if (!hotel) {
    throw new ConvexError("Hotel not found");
  }
  const { scope } = await requireWritableJob(ctx, access, hotel.jobCardId);
  assertInGroup(scope, hotel);
  assertNotChangedSince(
    hotel,
    seenVersion,
    "This hotel was changed meanwhile, so it was not deleted. Look again, then delete it if it should still go."
  );
  await Promise.all([
    createActivity(ctx, access, {
      action: "deleted",
      entityId: hotelId,
      entityType: "hotel",
      message: `${hotel.name} hotel deleted`,
    }),
    deleteEntityNotifications(ctx, "hotel", hotelId, deferredNotifications),
    ctx.db.delete("hotels", hotelId),
  ]);
}

export const removeHotel = mutation({
  args: {
    hotelId: v.string(),
    ...seenVersionArgs,
  },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, HOTEL_PERMISSION);
    const hotelId = ctx.db.normalizeId("hotels", args.hotelId);
    if (!hotelId) {
      throw new ConvexError("Invalid hotel id");
    }
    await deleteHotelRecord(ctx, access, hotelId, undefined, args.seenVersion);
    return { id: hotelId };
  },
  returns: hotelIdResultValidator,
});

export const removeManyHotels = mutation({
  args: {
    hotelIds: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, HOTEL_PERMISSION);
    assertBulkDeleteMutationBatch(args.hotelIds.length);
    const ids: Id<"hotels">[] = [];
    for (const raw of args.hotelIds) {
      const hotelId = ctx.db.normalizeId("hotels", raw);
      if (!hotelId) {
        throw new ConvexError("Invalid hotel id");
      }
      ids.push(hotelId);
    }
    const notifications: NotificationEntityIdentity[] = [];
    await mapInBoundedBatches(
      ids,
      async (hotelId) => await deleteHotelRecord(ctx, access, hotelId, notifications),
      4
    );
    await flushDeferredNotificationCleanup(ctx, notifications);
    return { deletedCount: ids.length };
  },
  returns: deletedCountResultValidator,
});

const publicTourManager = (row: Doc<"tourManagerAssignments">, job: Doc<"jobCards"> | null) => ({
  availabilityDate: row.availabilityDate ?? "",
  callingStatus: row.callingStatus,
  createdAt: new Date(row.createdAt).toISOString(),
  currentTour: job?.clientName ?? "",
  email: row.email ?? "",
  externalProfileId: row.externalProfileId ?? null,
  id: row._id,
  jobCardId: row.jobCardId ?? null,
  jobCode: job?.jobCode ?? "",
  languages: row.languages ?? [],
  name: row.name,
  notes: row.notes ?? "",
  phone: row.phone ?? "",
  reportingInstructions: row.reportingInstructions ?? "",
  staffId: row.staffId ?? ("" as const),
  status: row.status,
  travelBatchId: row.travelBatchId ?? null,
  version: versionOf(row),
});

export const listTourManagers = query({
  args: {
    callingStatus: v.optional(v.string()),
    jobCardId: v.optional(v.string()),
    paginationOpts: paginationOptsValidator,
    status: v.optional(v.string()),
    surface: appSurfaceValidator,
  },
  handler: async (ctx, args) => {
    const access = await requireStaffSession(ctx);
    if (isExternalTourManagerAccess(access)) {
      // An external login sees who else is on one of its own trips, never the pool.
      const jobCardId = args.jobCardId ? ctx.db.normalizeId("jobCards", args.jobCardId) : null;
      if (!(jobCardId && (await getVisibleJob(ctx, access, jobCardId)))) {
        throw new ConvexError("FORBIDDEN");
      }
    } else if (!access.permissions.includes(PERMISSIONS.VIEW_TOUR_MANAGERS)) {
      throw new ConvexError("FORBIDDEN");
    }
    if (args.surface) {
      // The tour manager app names one trip; it must be visible and its pilot on.
      await requireConnectTrip(ctx, access, args.jobCardId);
    }
    const page = await applyCrmCursorFilters(
      ctx.db.query("tourManagerAssignments").withIndex("by_createdAt").order("desc"),
      {
        equals: {
          callingStatus: args.callingStatus,
          jobCardId: args.jobCardId,
          status: args.status,
        },
      }
    ).paginate(boundedPaginationOptions(args.paginationOpts));
    const rows = await mapInBoundedBatches(page.page, async (row) => {
      const job = row.jobCardId ? await getVisibleJob(ctx, access, row.jobCardId) : null;
      return row.jobCardId && !job ? null : publicTourManager(row, job);
    });
    return { ...page, page: compactPageItems(rows) };
  },
  returns: tourManagerListPageResultValidator,
});

/**
 * One row of `listTourManagers`, for an address whose row is not among the loaded ones. As in the list
 * without a Job Card, an external tour manager's login is refused.
 */
export const getTourManagerListRow = query({
  args: { tourManagerId: v.string() },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.VIEW_TOUR_MANAGERS);
    if (isExternalTourManagerAccess(access)) {
      throw new ConvexError("FORBIDDEN");
    }
    const id = ctx.db.normalizeId("tourManagerAssignments", args.tourManagerId);
    const row = id ? await ctx.db.get("tourManagerAssignments", id) : null;
    const job = row?.jobCardId ? await getVisibleJob(ctx, access, row.jobCardId) : null;
    return row && (job || !row.jobCardId) ? publicTourManager(row, job) : null;
  },
  returns: tourManagerListRowResultValidator,
});

interface ResolvedTourManagerIdentity {
  email: string;
  externalProfileId?: Id<"externalTourManagerProfiles">;
  name: string;
  phone: string;
  staffId: Id<"staffUsers"> | null;
}

interface CreateTourManagerArgs {
  availabilityDate?: string;
  email?: string;
  externalProfileId?: string;
  jobCardId?: string;
  name: string;
  notes?: string;
  phone?: string;
  reportingInstructions?: string;
  staffId?: string;
  travelBatchId?: string;
}

interface UpdateTourManagerArgs {
  availabilityDate?: string;
  callingStatus?: "Done" | "No response" | "Pending";
  email?: string;
  externalProfileId?: string;
  jobCardId?: string;
  languages?: string[];
  name?: string;
  notes?: string;
  phone?: string;
  reportingInstructions?: string;
  seen?: SeenValues;
  staffId?: string;
  status?: "Assigned" | "Available" | "Inactive";
  tourManagerId: string;
  travelBatchId?: string;
}

function assertStaffTourManager(staff: Doc<"staffUsers">) {
  if (isExternalTourManagerStaff(staff)) {
    throw new ConvexError("Assign an external tour manager from their profile");
  }
  if (!staff.roles.includes("Tour Manager")) {
    throw new ConvexError("Selected staff member is not a tour manager");
  }
}

/** The app login granted from an external profile, or null when it has none. */
async function externalProfileLoginId(
  ctx: MutationCtx,
  profile: Doc<"externalTourManagerProfiles">
) {
  const login = profile.staffId ? await ctx.db.get("staffUsers", profile.staffId) : null;
  return login?.externalTourManagerProfileId === profile._id ? login._id : null;
}

async function resolveTourManagerIdentity(
  ctx: MutationCtx,
  args: CreateTourManagerArgs
): Promise<ResolvedTourManagerIdentity> {
  if (args.externalProfileId) {
    if (args.staffId) {
      throw new ConvexError("Choose either a staff tour manager or an external profile");
    }
    const profile = await getExternalTourManagerProfile(ctx, args.externalProfileId, true);
    return {
      email: profile.email,
      externalProfileId: profile._id,
      name: profile.name,
      phone: profile.phone,
      // A profile with an app login carries it, so the assignment grants that login its scope.
      staffId: await externalProfileLoginId(ctx, profile),
    };
  }
  const fallback: ResolvedTourManagerIdentity = {
    email: args.email?.trim() || "",
    name: args.name.trim(),
    phone: args.phone?.trim() || "",
    staffId: null,
  };
  if (!args.staffId) {
    return fallback;
  }
  const staffId = ctx.db.normalizeId("staffUsers", args.staffId);
  if (!staffId) {
    throw new ConvexError("Invalid staff id");
  }
  const staff = await ctx.db.get("staffUsers", staffId);
  if (!staff?.active) {
    throw new ConvexError("Staff member not found");
  }
  assertStaffTourManager(staff);
  return {
    email: staff.email || fallback.email,
    name: staff.name.trim(),
    phone: staff.mobile || fallback.phone,
    staffId,
  };
}

/** An assignment decides who sees which group, so it takes the whole Job Card. */
async function mayAssignOn(ctx: MutationCtx, access: PortalAccess, jobCardId: Id<"jobCards">) {
  return (await loadWritableJob(ctx, access, jobCardId))?.scope.kind === "jobCard";
}

async function resolveTourManagerAssignment(
  ctx: MutationCtx,
  access: PortalAccess,
  args: CreateTourManagerArgs
) {
  const jobCardId = args.jobCardId ? ctx.db.normalizeId("jobCards", args.jobCardId) : null;
  if (args.jobCardId && !jobCardId) {
    throw new ConvexError("Invalid Job Card id");
  }
  if (jobCardId && !(await mayAssignOn(ctx, access, jobCardId))) {
    throw new ConvexError("Job Card not found or not assigned to you");
  }
  if (args.travelBatchId && !jobCardId) {
    throw new ConvexError("Travel Batch requires a Job Card assignment");
  }
  return {
    jobCardId,
    travelBatch: await getValidatedTravelBatch(ctx, args.travelBatchId, jobCardId),
  };
}

/**
 * An external tour manager reaches only the group they are assigned to. On a Job Card split into
 * Travel Batches, an external-profile assignment must name its batch: without one the login would
 * get every group's travellers and field passports (it gets none until a batch is set).
 */
async function assertExternalBatchChosen(
  ctx: MutationCtx,
  externalProfileId: Id<"externalTourManagerProfiles"> | undefined,
  jobCardId: Id<"jobCards"> | null | undefined,
  travelBatchId: Id<"travelBatches"> | null | undefined
) {
  if (!(externalProfileId && jobCardId) || travelBatchId) {
    return;
  }
  const batch = await ctx.db
    .query("travelBatches")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .first();
  if (batch) {
    throw new ConvexError(
      "Choose the travel series this external tour manager leads. This Job Card travels in series."
    );
  }
}

async function assertUniqueExternalAssignment(
  ctx: MutationCtx,
  externalProfileId: Id<"externalTourManagerProfiles"> | undefined,
  jobCardId: Id<"jobCards"> | null | undefined,
  travelBatchId: Id<"travelBatches"> | undefined,
  existingId?: Id<"tourManagerAssignments">
) {
  if (!(externalProfileId && jobCardId)) {
    return;
  }
  const matches = await ctx.db
    .query("tourManagerAssignments")
    .withIndex("by_externalProfileId_and_jobCardId_and_travelBatchId", (q) =>
      q
        .eq("externalProfileId", externalProfileId)
        .eq("jobCardId", jobCardId)
        .eq("travelBatchId", travelBatchId)
    )
    .take(2);
  if (matches.some((assignment) => assignment._id !== existingId)) {
    throw new ConvexError(
      "This external tour manager is already linked to this Job Card and travel series. Update the existing assignment."
    );
  }
}

async function notifyTourManagerCreated(
  ctx: MutationCtx,
  {
    access,
    args,
    id,
    jobCardId,
    name,
    staffId,
    travelBatch,
  }: {
    access: PortalAccess;
    args: CreateTourManagerArgs;
    id: Id<"tourManagerAssignments">;
    jobCardId: Id<"jobCards"> | null;
    name: string;
    staffId: Id<"staffUsers"> | null;
    travelBatch: Doc<"travelBatches"> | null;
  }
) {
  const activity = createActivity(ctx, access, {
    action: "created",
    entityId: id,
    entityType: "tourManager",
    message: `${name} added as Tour Manager`,
  });
  if (!(staffId && jobCardId)) {
    await activity;
    return;
  }
  const job = await ctx.db.get("jobCards", jobCardId);
  if (!job) {
    await activity;
    return;
  }
  await Promise.all([
    activity,
    publishWorkflowNotification(ctx, {
      bellTargets: { kind: "staff", staffIds: [staffId] },
      content: {
        body: tourManagerNotificationBody(job, travelBatch, args.reportingInstructions),
        entityId: id,
        entityType: "tourManager",
        title: "Tour Manager allocated",
      },
      emailRecipientPurpose: { field: "staffId", kind: "assignment" },
      emailTargets: { kind: "staff", staffIds: [staffId] },
    }),
  ]);
}

export async function createTourManagerForTest(
  ctx: MutationCtx,
  args: CreateTourManagerArgs,
  access: PortalAccess
) {
  assertDateExists("Available Date", args.availabilityDate);
  const { email, externalProfileId, name, phone, staffId } = await resolveTourManagerIdentity(
    ctx,
    args
  );
  const { jobCardId, travelBatch } = await resolveTourManagerAssignment(ctx, access, args);
  await assertExternalBatchChosen(ctx, externalProfileId, jobCardId, travelBatch?._id);
  await assertUniqueExternalAssignment(ctx, externalProfileId, jobCardId, travelBatch?._id);
  const now = Date.now();
  const id = await insertWithE2eOwnership(
    ctx,
    "tourManagerAssignments",
    {
      availabilityDate: args.availabilityDate || "",
      callingStatus: "Pending",
      createdAt: now,
      createdBy: access.authUserId ?? "unknown",
      email,
      externalProfileId,
      jobCardId: jobCardId ?? undefined,
      languages: [],
      name,
      notes: args.notes?.trim() || "",
      phone,
      reportingInstructions: args.reportingInstructions?.trim() || "",
      staffId: staffId ?? undefined,
      status: jobCardId ? "Assigned" : "Available",
      travelBatchId: travelBatch?._id,
      updatedAt: now,
    },
    { authUserId: access.authUserId }
  );
  if (jobCardId) {
    const before = await ctx.db.get("jobCards", jobCardId);
    await patchWithE2eOwnership(
      ctx,
      "jobCards",
      jobCardId,
      { ...jobCardTourManagerLink({ _id: id, name }), updatedAt: now },
      { authUserId: access.authUserId }
    );
    await syncJobCardTourManagerVisibility(ctx, jobCardId, { authUserId: access.authUserId });
    await scheduleCrmMetricSync(ctx, "jobCards", String(jobCardId));
    await notifyJobCardTourManagerChange(ctx, access, [before]);
  }
  await notifyTourManagerCreated(ctx, {
    access,
    args,
    id,
    jobCardId,
    name,
    staffId,
    travelBatch,
  });
  return { id };
}

export const createTourManager = mutation({
  args: {
    availabilityDate: v.optional(v.string()),
    email: v.optional(v.string()),
    externalProfileId: v.optional(v.string()),
    jobCardId: v.optional(v.string()),
    name: v.string(),
    notes: v.optional(v.string()),
    phone: v.optional(v.string()),
    reportingInstructions: v.optional(v.string()),
    staffId: v.optional(v.string()),
    travelBatchId: v.optional(v.string()),
  },
  handler: async (ctx, args) =>
    createTourManagerForTest(ctx, args, await requireHeadOrAdmin(ctx, ["Operations Head"])),
  returns: tourManagerIdResultValidator,
});

function addTourManagerUpdateFields(patch: RuntimeObject, args: UpdateTourManagerArgs) {
  const trimmedFields = ["name", "email", "phone", "reportingInstructions", "notes"] as const;
  for (const field of trimmedFields) {
    if (args[field] !== undefined) {
      patch[field] = args[field].trim();
    }
  }
  const directFields = ["availabilityDate", "languages", "callingStatus", "status"] as const;
  for (const field of directFields) {
    if (args[field] !== undefined) {
      patch[field] = args[field];
    }
  }
}

async function resolveUpdatedTourManagerStaff(
  ctx: MutationCtx,
  args: UpdateTourManagerArgs,
  tourManager: Doc<"tourManagerAssignments">,
  patch: RuntimeObject
) {
  if (args.staffId === undefined) {
    return tourManager.staffId;
  }
  const staffId = args.staffId ? ctx.db.normalizeId("staffUsers", args.staffId) : undefined;
  if (args.staffId && !staffId) {
    throw new ConvexError("Invalid staff id");
  }
  const staff = staffId ? await ctx.db.get("staffUsers", staffId) : null;
  if (staffId && !staff?.active) {
    throw new ConvexError("Staff member not found");
  }
  if (staff) {
    assertStaffTourManager(staff);
  }
  if (staff && args.name === undefined) {
    patch.name = staff.name.trim();
  }
  if (staff && args.email === undefined) {
    patch.email = staff.email || "";
  }
  if (staff && args.phone === undefined) {
    patch.phone = staff.mobile || "";
  }
  patch.staffId = staffId;
  return staffId ?? undefined;
}

async function resolveUpdatedTourManagerJob(
  ctx: MutationCtx,
  access: PortalAccess,
  args: UpdateTourManagerArgs,
  tourManager: Doc<"tourManagerAssignments">,
  patch: RuntimeObject
) {
  if (args.jobCardId === undefined) {
    return tourManager.jobCardId ?? undefined;
  }
  const jobCardId = args.jobCardId ? ctx.db.normalizeId("jobCards", args.jobCardId) : undefined;
  if (args.jobCardId && !jobCardId) {
    throw new ConvexError("Invalid Job Card id");
  }
  if (jobCardId && !(await mayAssignOn(ctx, access, jobCardId))) {
    throw new ConvexError("Job Card not found or not assigned to you");
  }
  patch.jobCardId = jobCardId;
  if (!patch.status) {
    patch.status = jobCardId ? "Assigned" : "Available";
  }
  return jobCardId ?? undefined;
}

function resolveUpdatedTourManagerBatch(
  ctx: MutationCtx,
  args: UpdateTourManagerArgs,
  jobCardId: Id<"jobCards"> | undefined,
  existingTravelBatchId: Id<"travelBatches"> | undefined
) {
  if (args.travelBatchId !== undefined && !jobCardId) {
    throw new ConvexError("Travel Batch requires a Job Card assignment");
  }
  if (args.travelBatchId !== undefined) {
    return getValidatedTravelBatch(ctx, args.travelBatchId, jobCardId);
  }
  if (args.jobCardId === undefined && existingTravelBatchId) {
    return ctx.db.get("travelBatches", existingTravelBatchId);
  }
  return null;
}

async function resolveUpdatedExternalProfile(
  ctx: MutationCtx,
  args: UpdateTourManagerArgs,
  existing: Doc<"tourManagerAssignments">,
  patch: RuntimeObject,
  jobCardId: Id<"jobCards"> | undefined,
  travelBatchId: Id<"travelBatches"> | undefined
) {
  if (args.externalProfileId && args.staffId) {
    throw new ConvexError("Choose either a staff tour manager or an external profile");
  }
  let rawId: string | undefined = existing.externalProfileId;
  if (args.externalProfileId !== undefined) {
    rawId = args.externalProfileId || undefined;
  } else if (args.staffId) {
    rawId = undefined;
  }
  if (!rawId) {
    if (args.externalProfileId !== undefined || args.staffId) {
      patch.externalProfileId = undefined;
    }
    return;
  }
  const newlyAssigned =
    rawId !== existing.externalProfileId ||
    Boolean(
      jobCardId && (jobCardId !== existing.jobCardId || travelBatchId !== existing.travelBatchId)
    ) ||
    (args.status === "Assigned" && existing.status !== "Assigned");
  const profile = await getExternalTourManagerProfile(ctx, rawId, newlyAssigned);
  const loginId = (await externalProfileLoginId(ctx, profile)) ?? undefined;
  patch.externalProfileId = profile._id;
  patch.staffId = loginId;
  patch.name = profile.name;
  patch.email = profile.email;
  patch.phone = profile.phone;
  return { loginId, profileId: profile._id };
}

async function releaseJobTourManagerLink(
  ctx: MutationCtx,
  jobCardId: Id<"jobCards">,
  id: Id<"tourManagerAssignments">,
  now: number,
  actor: { authUserId?: string }
) {
  const job = await ctx.db.get("jobCards", jobCardId);
  if (job?.tourManagerId !== id) {
    return;
  }
  // Hand the named Tour Manager to the most recently updated remaining active
  // assignment; blank it only when no other assignment on the Job Card is Assigned.
  const remaining = await ctx.db
    .query("tourManagerAssignments")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .take(MAX_TOUR_MANAGER_ASSIGNMENTS_PER_JOB_CARD);
  const successor = remaining
    .filter((assignment) => assignment._id !== id && assignment.status === "Assigned")
    .reduce<Doc<"tourManagerAssignments"> | null>(
      (latest, assignment) =>
        !latest || assignment.updatedAt > latest.updatedAt ? assignment : latest,
      null
    );
  await patchWithE2eOwnership(
    ctx,
    "jobCards",
    jobCardId,
    { ...jobCardTourManagerLink(successor), updatedAt: now },
    actor
  );
  await scheduleCrmMetricSync(ctx, "jobCards", String(jobCardId));
}

async function syncTourManagerJobLinks(
  ctx: MutationCtx,
  id: Id<"tourManagerAssignments">,
  tourManager: Doc<"tourManagerAssignments">,
  next: { active: boolean; jobCardId: Id<"jobCards"> | undefined; name: string },
  now: number,
  access: PortalAccess
) {
  const actor = { authUserId: access.authUserId };
  const { jobCardId } = next;
  if (tourManager.jobCardId && tourManager.jobCardId !== jobCardId) {
    await releaseJobTourManagerLink(ctx, tourManager.jobCardId, id, now, actor);
    // Moving the assignment away must revoke this staff member's grant on the
    // previous Job Card, even when a later assignment owns its tourManagerName.
    await syncJobCardTourManagerVisibility(ctx, tourManager.jobCardId, actor);
  }
  if (!jobCardId) {
    return;
  }
  if (next.active) {
    await patchWithE2eOwnership(
      ctx,
      "jobCards",
      jobCardId,
      { ...jobCardTourManagerLink({ _id: id, name: next.name }), updatedAt: now },
      actor
    );
    await scheduleCrmMetricSync(ctx, "jobCards", String(jobCardId));
  } else {
    // An Inactive or Available assignment must not become (or stay) the Job
    // Card's named Tour Manager: the legacy name match would keep its grant.
    await releaseJobTourManagerLink(ctx, jobCardId, id, now, actor);
  }
  await syncJobCardTourManagerVisibility(ctx, jobCardId, actor);
}

function tourManagerAllocationChanged(
  args: UpdateTourManagerArgs,
  tourManager: Doc<"tourManagerAssignments">,
  staffId: Id<"staffUsers"> | undefined,
  jobCardId: Id<"jobCards"> | undefined,
  travelBatch: Doc<"travelBatches"> | null
) {
  if (!(staffId && jobCardId)) {
    return false;
  }
  return (
    [
      [staffId, tourManager.staffId],
      [jobCardId, tourManager.jobCardId],
      [travelBatch?._id, tourManager.travelBatchId],
    ].some(([next, current]) => String(next ?? "") !== String(current ?? "")) ||
    args.reportingInstructions !== undefined
  );
}

async function notifyTourManagerUpdated(
  ctx: MutationCtx,
  {
    access,
    args,
    id,
    jobCardId,
    name,
    staffId,
    tourManager,
    travelBatch,
  }: {
    access: PortalAccess;
    args: UpdateTourManagerArgs;
    id: Id<"tourManagerAssignments">;
    jobCardId: Id<"jobCards"> | undefined;
    name: string;
    staffId: Id<"staffUsers"> | undefined;
    tourManager: Doc<"tourManagerAssignments">;
    travelBatch: Doc<"travelBatches"> | null;
  }
) {
  const activity = createActivity(ctx, access, {
    action: "updated",
    entityId: id,
    entityType: "tourManager",
    message: `${name} tour manager updated`,
  });
  if (!tourManagerAllocationChanged(args, tourManager, staffId, jobCardId, travelBatch)) {
    await activity;
    return;
  }
  if (!(staffId && jobCardId)) {
    await activity;
    return;
  }
  const job = await ctx.db.get("jobCards", jobCardId);
  if (!job) {
    await activity;
    return;
  }
  await Promise.all([
    activity,
    publishWorkflowNotification(ctx, {
      bellTargets: { kind: "staff", staffIds: [staffId] },
      content: {
        body: tourManagerNotificationBody(
          job,
          travelBatch,
          args.reportingInstructions ?? tourManager.reportingInstructions
        ),
        entityId: id,
        entityType: "tourManager",
        title: "Tour Manager allocation updated",
      },
      emailRecipientPurpose: { field: "staffId", kind: "assignment" },
      emailTargets: { kind: "staff", staffIds: [staffId] },
    }),
  ]);
}

export async function updateTourManagerForTest(
  ctx: MutationCtx,
  args: UpdateTourManagerArgs,
  access: PortalAccess
) {
  const id = ctx.db.normalizeId("tourManagerAssignments", args.tourManagerId);
  if (!id) {
    throw new ConvexError("Invalid Tour Manager id");
  }
  const tourManager = await ctx.db.get("tourManagerAssignments", id);
  if (!tourManager) {
    throw new ConvexError("Tour Manager not found");
  }
  if (tourManager.jobCardId && !(await mayAssignOn(ctx, access, tourManager.jobCardId))) {
    throw new ConvexError("FORBIDDEN");
  }
  if (args.name !== undefined && !args.name.trim()) {
    throw new ConvexError("Tour manager name is required");
  }
  assertStillAsSeen(args, {
    availabilityDate: seenDate("Available Date", tourManager.availabilityDate),
    email: seenText("Email", tourManager.email),
    externalProfileId: seenLink("Tour Manager", tourManager.externalProfileId, tourManager.name),
    jobCardId: seenLink("Job Card", tourManager.jobCardId),
    name: seenText("Tour Manager", tourManager.name),
    notes: seenText("Notes", tourManager.notes),
    phone: seenText("Phone", tourManager.phone),
    reportingInstructions: seenText("Reporting Instructions", tourManager.reportingInstructions),
    // A profile brings its own login with it. Somebody who links one is told of the profile.
    staffId: seenLink(
      "Tour Manager",
      args.externalProfileId && tourManager.externalProfileId ? "" : tourManager.staffId,
      tourManager.name
    ),
    travelBatchId: seenLink("Travel in Series", tourManager.travelBatchId),
  });

  const now = Date.now();
  const patch: RuntimeObject = { updatedAt: now };
  addTourManagerUpdateFields(patch, args);
  let staffId = await resolveUpdatedTourManagerStaff(ctx, args, tourManager, patch);
  const jobCardId = await resolveUpdatedTourManagerJob(ctx, access, args, tourManager, patch);
  const travelBatch = await resolveUpdatedTourManagerBatch(
    ctx,
    args,
    jobCardId,
    tourManager.travelBatchId
  );
  if (args.travelBatchId !== undefined || args.jobCardId !== undefined) {
    patch.travelBatchId = travelBatch?._id;
  }
  const externalProfile = await resolveUpdatedExternalProfile(
    ctx,
    args,
    tourManager,
    patch,
    jobCardId,
    travelBatch?._id
  );
  const externalProfileId = externalProfile?.profileId;
  if (externalProfile) {
    // The profile's app login, if any, replaces a staff identity on the assignment.
    staffId = externalProfile.loginId;
  }
  await assertUniqueExternalAssignment(ctx, externalProfileId, jobCardId, travelBatch?._id, id);
  const nextStatus = String(patch.status ?? tourManager.status);
  const allocationTouched = [
    args.externalProfileId,
    args.jobCardId,
    args.status,
    args.travelBatchId,
  ].some((value) => value !== undefined);
  if (nextStatus === "Assigned" && allocationTouched) {
    const nextBatchId =
      args.travelBatchId !== undefined || args.jobCardId !== undefined
        ? travelBatch?._id
        : tourManager.travelBatchId;
    await assertExternalBatchChosen(ctx, externalProfileId, jobCardId, nextBatchId);
  }

  const name = String(patch.name ?? tourManager.name).trim();
  await patchWithE2eOwnership(ctx, "tourManagerAssignments", id, patch, {
    authUserId: access.authUserId,
  });

  const active = (patch.status ?? tourManager.status) === "Assigned";
  const jobsBefore = await Promise.all(
    [...new Set([tourManager.jobCardId, jobCardId])].map((job) =>
      job ? ctx.db.get("jobCards", job) : null
    )
  );
  await syncTourManagerJobLinks(ctx, id, tourManager, { active, jobCardId, name }, now, access);
  await notifyJobCardTourManagerChange(ctx, access, jobsBefore);
  await notifyTourManagerUpdated(ctx, {
    access,
    args,
    id,
    jobCardId,
    name,
    staffId,
    tourManager,
    travelBatch,
  });
  return { id };
}

export const updateTourManager = seenMutation({
  args: {
    availabilityDate: v.optional(v.string()),
    callingStatus: v.optional(
      v.union(v.literal("Pending"), v.literal("Done"), v.literal("No response"))
    ),
    email: v.optional(v.string()),
    externalProfileId: v.optional(v.string()),
    jobCardId: v.optional(v.string()),
    languages: v.optional(v.array(v.string())),
    name: v.optional(v.string()),
    notes: v.optional(v.string()),
    phone: v.optional(v.string()),
    reportingInstructions: v.optional(v.string()),
    staffId: v.optional(v.string()),
    status: v.optional(
      v.union(v.literal("Available"), v.literal("Assigned"), v.literal("Inactive"))
    ),
    tourManagerId: v.string(),
    travelBatchId: v.optional(v.string()),
  },
  handler: async (ctx, args) =>
    updateTourManagerForTest(ctx, args, await requireHeadOrAdmin(ctx, ["Operations Head"])),
  returns: tourManagerIdResultValidator,
});

async function deleteTourManagerRecord(
  ctx: MutationCtx,
  access: PortalAccess,
  id: Id<"tourManagerAssignments">,
  deferred?: {
    jobCardIds: Set<Id<"jobCards">>;
    notifications: NotificationEntityIdentity[];
  },
  seenVersion?: string
) {
  const tourManager = await ctx.db.get("tourManagerAssignments", id);
  if (!tourManager) {
    throw new ConvexError("Tour Manager not found");
  }
  if (tourManager.jobCardId && !(await mayAssignOn(ctx, access, tourManager.jobCardId))) {
    throw new ConvexError("FORBIDDEN");
  }
  assertNotChangedSince(
    tourManager,
    seenVersion,
    "What is saved about this tour manager on the trip was changed meanwhile, so they still lead it. Look again, then take them off if that is still right."
  );
  if (tourManager.jobCardId) {
    const before = await ctx.db.get("jobCards", tourManager.jobCardId);
    await releaseJobTourManagerLink(ctx, tourManager.jobCardId, id, Date.now(), {
      authUserId: access.authUserId,
    });
    await notifyJobCardTourManagerChange(ctx, access, [before]);
  }
  await Promise.all([
    createActivity(ctx, access, {
      action: "deleted",
      entityId: id,
      entityType: "tourManager",
      message: `${tourManager.name} deleted`,
    }),
    deleteEntityNotifications(ctx, "tourManager", id, deferred?.notifications),
    ctx.db.delete("tourManagerAssignments", id),
  ]);
  if (!tourManager.jobCardId) {
    return;
  }
  if (deferred) {
    // A bulk delete recomputes each Job Card once, after its last delete.
    deferred.jobCardIds.add(tourManager.jobCardId);
    return;
  }
  await syncJobCardTourManagerVisibility(ctx, tourManager.jobCardId, {
    authUserId: access.authUserId,
  });
}

export const removeTourManager = mutation({
  args: {
    ...seenVersionArgs,
    tourManagerId: v.string(),
  },
  handler: async (ctx, args) => {
    const access = await requireHeadOrAdmin(ctx, ["Operations Head"]);
    const id = ctx.db.normalizeId("tourManagerAssignments", args.tourManagerId);
    if (!id) {
      throw new ConvexError("Invalid Tour Manager id");
    }
    await deleteTourManagerRecord(ctx, access, id, undefined, args.seenVersion);
    return { id };
  },
  returns: tourManagerIdResultValidator,
});

export const removeManyTourManagers = mutation({
  args: {
    tourManagerIds: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const access = await requireHeadOrAdmin(ctx, ["Operations Head"]);
    assertBulkDeleteMutationBatch(args.tourManagerIds.length);
    const ids: Id<"tourManagerAssignments">[] = [];
    for (const raw of args.tourManagerIds) {
      const id = ctx.db.normalizeId("tourManagerAssignments", raw);
      if (!id) {
        throw new ConvexError("Invalid Tour Manager id");
      }
      ids.push(id);
    }
    const notifications: NotificationEntityIdentity[] = [];
    const deferred = { jobCardIds: new Set<Id<"jobCards">>(), notifications };
    // One at a time: a Job Card is handed to a Tour Manager who may be next in the batch.
    await mapInBoundedBatches(
      ids,
      async (id) => await deleteTourManagerRecord(ctx, access, id, deferred),
      1
    );
    // Distinct Job Cards, each recomputed after every delete has landed.
    await Promise.all(
      [...deferred.jobCardIds].map((jobCardId) =>
        syncJobCardTourManagerVisibility(ctx, jobCardId, { authUserId: access.authUserId })
      )
    );
    await flushDeferredNotificationCleanup(ctx, deferred.notifications);
    return { deletedCount: ids.length };
  },
  returns: deletedCountResultValidator,
});
