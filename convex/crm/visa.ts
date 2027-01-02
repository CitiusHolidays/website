import { paginationOptsValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { mutation, query } from "../_generated/server";
import type { RuntimeObject } from "../lib/runtimeValues";
import { propertiesWhen } from "../lib/runtimeValues";
import { listSet, PENDING_VISA_STATUSES } from "./figureLists";
import { scheduleCrmMetricSync } from "./financeMetricSync";
import {
  assertBulkDeleteMutationBatch,
  assertDateExists,
  createActivity,
  deleteEntityNotifications,
  flushDeferredNotificationCleanup,
  type NotificationEntityIdentity,
  PERMISSIONS,
  type PortalAccess,
  requireStaff,
} from "./lib";
import {
  type ChangeMark,
  choose,
  startPress,
  type VisaBefore,
  withChangeMarks,
} from "./lib/changeMarks";
import { stillNotRecorded } from "./lib/notRecordedFields";
import {
  deletedCountResultValidator,
  travellerWithoutVisaListResultValidator,
  visaIdResultValidator,
  visaListPageResultValidator,
  visaListRowResultValidator,
} from "./operationsReturnContracts";
import {
  applyCrmCreatedAtIndexRange,
  applyCrmCursorFilters,
  compactPageItems,
  mapInBoundedBatches,
  paginateRanges,
} from "./paginationPolicy";
import { assertStillAsSeen, seenDate, seenMutation, seenText } from "./seenValues";
import { type SheetField, staffValuesAfter } from "./staffValues";
import {
  assertInGroup,
  assertTravellersInGroup,
  createTravellerScopeReader,
  requireWritableJob,
} from "./tourManagerGroupScope";
import { syncTravellerCounts } from "./tripCounts";

export const visaStatusValidator = v.union(
  v.literal("Not Required"),
  v.literal("Visa on Arrival"),
  v.literal("Not Started"),
  v.literal("Checklist Shared"),
  v.literal("Documents Pending"),
  v.literal("Documents Verified"),
  v.literal("Appointment Scheduled"),
  v.literal("Submitted"),
  v.literal("Awaiting"),
  v.literal("Approved"),
  v.literal("Rejected"),
  v.literal("Re-applied")
);

function publicTravelBatchId(value: Id<"travelBatches"> | undefined): Id<"travelBatches"> | "" {
  return value ?? "";
}

const publicVisa = (
  record: Doc<"visaRecords">,
  traveller: Doc<"travellers"> | null,
  job: Doc<"jobCards">,
  travelBatch: Doc<"travelBatches"> | null = null
) => ({
  appointmentDate: record.appointmentDate ?? traveller?.biometricAppointmentDate ?? "",
  approvedAt: record.approvedAt ? new Date(record.approvedAt).toISOString() : null,
  checklistSharedAt: record.checklistSharedAt
    ? new Date(record.checklistSharedAt).toISOString()
    : null,
  clientName: job?.clientName ?? "",
  createdAt: new Date(record.createdAt).toISOString(),
  id: record._id,
  jobCardId: record.jobCardId,
  jobCode: job?.jobCode ?? "",
  notes: record.notes ?? "",
  rejectedAt: record.rejectedAt ? new Date(record.rejectedAt).toISOString() : null,
  status: record.status,
  submittedAt: record.submittedAt ? new Date(record.submittedAt).toISOString() : null,
  travelBatchCode: travelBatch?.batchCode ?? "",
  travelBatchId: publicTravelBatchId(traveller?.travelBatchId),
  travelBatchReference: travelBatch?.batchReference ?? "",
  travelHub: traveller?.travelHub ?? "",
  travellerId: record.travellerId,
  travellerName: traveller?.fullName ?? "",
  updatedAt: new Date(record.updatedAt).toISOString(),
});

/** A visa record as the list shows it, or null when it lies outside this person's Job Cards. */
async function visaListRow(
  ctx: QueryCtx,
  scopeReader: ReturnType<typeof createTravellerScopeReader>,
  record: Doc<"visaRecords">
) {
  const traveller = await ctx.db.get("travellers", record.travellerId);
  const job = await scopeReader.jobForTraveller(record.jobCardId, traveller);
  if (!job) {
    return null;
  }
  const travelBatch = traveller?.travelBatchId
    ? await ctx.db.get("travelBatches", traveller.travelBatchId)
    : null;
  return publicVisa(record, traveller, job, travelBatch);
}

/** The visa records by status, one range for each that is asked for, or all of them. */
function visaListRanges(
  ctx: QueryCtx,
  args: {
    createdAtFrom?: number;
    createdAtTo?: number;
    jobCardId?: string;
    show?: "pending";
    status?: Doc<"visaRecords">["status"];
  }
) {
  const shown = args.show ? PENDING_VISA_STATUSES : [];
  const statuses = args.status ? [args.status] : shown;
  const records = () => ctx.db.query("visaRecords");
  const sources =
    statuses.length > 0
      ? statuses.map((status) =>
          records().withIndex("by_status_and_createdAt", (q) =>
            applyCrmCreatedAtIndexRange(q.eq("status", status), args)
          )
        )
      : [records().withIndex("by_createdAt", (q) => applyCrmCreatedAtIndexRange(q, args))];
  return sources.map((source) =>
    applyCrmCursorFilters(source.order("desc"), { equals: { jobCardId: args.jobCardId } })
  );
}

export const list = query({
  args: {
    createdAtFrom: v.optional(v.number()),
    createdAtTo: v.optional(v.number()),
    jobCardId: v.optional(v.string()),
    paginationOpts: paginationOptsValidator,
    show: v.optional(v.literal("pending")),
    status: v.optional(visaStatusValidator),
  },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.VIEW_VISA);
    const scopeReader = createTravellerScopeReader(ctx, access);
    const page = await paginateRanges(visaListRanges(ctx, args), args.paginationOpts);
    const set = listSet("visaRecords", args.show);
    const rows = await mapInBoundedBatches(page.page, async (record) =>
      set && !set.holds(record, "") ? null : await visaListRow(ctx, scopeReader, record)
    );
    return { ...page, page: compactPageItems(rows) };
  },
  returns: visaListPageResultValidator,
});

/** One row of `list`, for an address whose record is not among the loaded rows. */
export const getListRow = query({
  args: { visaRecordId: v.string() },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.VIEW_VISA);
    const id = ctx.db.normalizeId("visaRecords", args.visaRecordId);
    const record = id ? await ctx.db.get("visaRecords", id) : null;
    return record ? await visaListRow(ctx, createTravellerScopeReader(ctx, access), record) : null;
  },
  returns: visaListRowResultValidator,
});

/** The visa record of one person, for the screen that shows that person. */
export const getForTraveller = query({
  args: { travellerId: v.string() },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.VIEW_VISA);
    const travellerId = ctx.db.normalizeId("travellers", args.travellerId);
    const record = travellerId
      ? await ctx.db
          .query("visaRecords")
          .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
          .first()
      : null;
    return record ? await visaListRow(ctx, createTravellerScopeReader(ctx, access), record) : null;
  },
  returns: visaListRowResultValidator,
});

/** Writes a visa step on the traveller. From then on it is staff's own, whatever a sheet says. */
async function patchVisaTraveller(
  ctx: MutationCtx,
  travellerId: Id<"travellers">,
  patch: Partial<Doc<"travellers">>,
  chose: readonly SheetField[] = [],
  visa?: VisaBefore
) {
  const traveller = await ctx.db.get("travellers", travellerId);
  if (!traveller) {
    // A record left behind by a deleted traveller is refused by the write itself, as before.
    await ctx.db.patch("travellers", travellerId, patch);
    return;
  }
  const { visaStatus } = patch;
  // Nobody had said whether this guest needs a visa. A step says it; a visa not started says nothing.
  const answers =
    traveller.notRecordedFields?.includes("visaRequired") &&
    visaStatus !== undefined &&
    visaStatus !== "Not Started";
  const written = {
    ...patch,
    ...propertiesWhen(answers, () => ({
      notRecordedFields: stillNotRecorded(traveller, { visaRequired: true }),
      visaRequired: visaStatus !== "Not Required",
    })),
  };
  if (chose.includes("visaStatus")) {
    choose(ctx, travellerId, "visaStatus", { visa });
  }
  await ctx.db.patch(
    "travellers",
    travellerId,
    withChangeMarks(ctx, traveller, {
      ...written,
      importedValues: staffValuesAfter(traveller, written, chose),
    })
  );
}

export const updateStatus = mutation({
  args: {
    appointmentDate: v.optional(v.string()),
    notes: v.optional(v.string()),
    status: visaStatusValidator,
    visaRecordId: v.string(),
  },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_VISA);
    const visaRecordId = ctx.db.normalizeId("visaRecords", args.visaRecordId);
    if (!visaRecordId) {
      throw new ConvexError("Invalid visa record id");
    }
    const record = await ctx.db.get("visaRecords", visaRecordId);
    if (!record) {
      throw new ConvexError("Visa record not found");
    }
    const { scope } = await requireWritableJob(ctx, access, record.jobCardId);
    await assertTravellersInGroup(ctx, scope, record.travellerId);
    assertDateExists("Appointment Date", args.appointmentDate, record.appointmentDate);
    const now = Date.now();
    const patch: RuntimeObject = {
      appointmentDate: args.appointmentDate || record.appointmentDate || "",
      notes: args.notes?.trim() || record.notes || "",
      status: args.status,
      updatedAt: now,
      updatedBy: access.authUserId ?? "unknown",
    };
    if (args.status === "Checklist Shared") {
      patch.checklistSharedAt = now;
    }
    if (args.status === "Submitted") {
      patch.submittedAt = now;
    }
    if (args.status === "Approved") {
      patch.approvedAt = now;
    }
    if (args.status === "Rejected") {
      patch.rejectedAt = now;
    }

    await Promise.all([
      ctx.db.patch("visaRecords", visaRecordId, patch),
      patchVisaTraveller(
        ctx,
        record.travellerId,
        {
          biometricAppointmentDate: args.appointmentDate || "",
          updatedAt: now,
          visaStatus: args.status,
        },
        ["visaStatus", ...(args.notes?.trim() ? (["visaNotes"] as const) : [])]
      ),
      createActivity(ctx, access, {
        action: "status_updated",
        entityId: visaRecordId,
        entityType: "visaRecord",
        message: `Visa status set to ${args.status}`,
      }),
    ]);
    await Promise.all([
      scheduleCrmMetricSync(ctx, "visaRecords", String(visaRecordId)),
      scheduleCrmMetricSync(ctx, "travellers", String(record.travellerId)),
      syncTravellerCounts(ctx, record.travellerId),
    ]);
    return { id: visaRecordId };
  },
  returns: visaIdResultValidator,
});

/** The form shows the traveller's own appointment while the visa record has none. */
async function seenVisaFields(ctx: MutationCtx, record: Doc<"visaRecords">) {
  const traveller =
    record.appointmentDate === undefined
      ? await ctx.db.get("travellers", record.travellerId)
      : null;
  return {
    appointmentDate: seenDate(
      "Appointment Date",
      record.appointmentDate ?? traveller?.biometricAppointmentDate
    ),
    notes: seenText("Visa notes", record.notes),
    status: seenText("Visa Status", record.status),
  };
}

export const updateRecord = seenMutation({
  args: {
    appointmentDate: v.optional(v.string()),
    notes: v.optional(v.string()),
    status: v.optional(visaStatusValidator),
    visaRecordId: v.string(),
  },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_VISA);
    const visaRecordId = ctx.db.normalizeId("visaRecords", args.visaRecordId);
    if (!visaRecordId) {
      throw new ConvexError("Invalid visa record id");
    }
    const record = await ctx.db.get("visaRecords", visaRecordId);
    if (!record) {
      throw new ConvexError("Visa record not found");
    }
    const { scope } = await requireWritableJob(ctx, access, record.jobCardId);
    await assertTravellersInGroup(ctx, scope, record.travellerId);
    assertStillAsSeen(args, await seenVisaFields(ctx, record));

    const now = Date.now();
    const nextStatus = args.status ?? record.status;
    const patch: RuntimeObject = {
      updatedAt: now,
      updatedBy: access.authUserId ?? "unknown",
    };
    if (args.status !== undefined) {
      patch.status = args.status;
    }
    if (args.appointmentDate !== undefined) {
      patch.appointmentDate = args.appointmentDate;
    }
    if (args.notes !== undefined) {
      patch.notes = args.notes.trim();
    }

    if (args.status === "Checklist Shared" && !record.checklistSharedAt) {
      patch.checklistSharedAt = now;
    }
    if (args.status === "Submitted" && !record.submittedAt) {
      patch.submittedAt = now;
    }
    if (args.status === "Approved" && !record.approvedAt) {
      patch.approvedAt = now;
    }
    if (args.status === "Rejected" && !record.rejectedAt) {
      patch.rejectedAt = now;
    }

    if (args.status !== undefined) {
      // Said here it is chosen here, also when it was so already.
      choose(ctx, record.travellerId, "visaStatus");
    }
    await Promise.all([
      ctx.db.patch("visaRecords", visaRecordId, patch),
      patchVisaTraveller(
        ctx,
        record.travellerId,
        {
          visaStatus: nextStatus,
          ...propertiesWhen(!(args.appointmentDate === undefined), () => ({
            biometricAppointmentDate: args.appointmentDate,
          })),
          updatedAt: now,
        },
        args.notes !== undefined && args.notes.trim() !== (record.notes ?? "") ? ["visaNotes"] : []
      ),
      createActivity(ctx, access, {
        action: "updated",
        entityId: visaRecordId,
        entityType: "visaRecord",
        message: `Visa record updated${args.status ? ` (${args.status})` : ""}`,
      }),
    ]);
    await Promise.all([
      scheduleCrmMetricSync(ctx, "visaRecords", String(visaRecordId)),
      scheduleCrmMetricSync(ctx, "travellers", String(record.travellerId)),
      syncTravellerCounts(ctx, record.travellerId),
    ]);
    return { id: visaRecordId };
  },
  returns: visaIdResultValidator,
});

async function deleteVisaRecord(
  ctx: MutationCtx,
  access: PortalAccess,
  visaRecordId: Id<"visaRecords">,
  deferredNotifications?: NotificationEntityIdentity[]
) {
  const record = await ctx.db.get("visaRecords", visaRecordId);
  if (!record) {
    throw new ConvexError("Visa record not found");
  }
  const { scope } = await requireWritableJob(ctx, access, record.jobCardId);
  await assertTravellersInGroup(ctx, scope, record.travellerId);
  const traveller = await ctx.db.get("travellers", record.travellerId);
  await Promise.all([
    patchVisaTraveller(ctx, record.travellerId, {
      updatedAt: Date.now(),
      visaStatus: traveller?.visaRequired === false ? "Not Required" : "Not Started",
    }),
    createActivity(ctx, access, {
      action: "deleted",
      entityId: visaRecordId,
      entityType: "visaRecord",
      message: "Visa record deleted",
    }),
    deleteEntityNotifications(ctx, "visaRecord", visaRecordId, deferredNotifications),
    ctx.db.delete("visaRecords", visaRecordId),
  ]);
  await Promise.all([
    scheduleCrmMetricSync(ctx, "visaRecords", String(visaRecordId)),
    scheduleCrmMetricSync(ctx, "travellers", String(record.travellerId)),
    syncTravellerCounts(ctx, record.travellerId),
  ]);
}

export const remove = mutation({
  args: {
    visaRecordId: v.string(),
  },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_VISA);
    const visaRecordId = ctx.db.normalizeId("visaRecords", args.visaRecordId);
    if (!visaRecordId) {
      throw new ConvexError("Invalid visa record id");
    }
    await deleteVisaRecord(ctx, access, visaRecordId);
    return { id: visaRecordId };
  },
  returns: visaIdResultValidator,
});

export const removeMany = mutation({
  args: {
    visaRecordIds: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_VISA);
    assertBulkDeleteMutationBatch(args.visaRecordIds.length);
    const ids: Id<"visaRecords">[] = [];
    for (const raw of args.visaRecordIds) {
      const visaRecordId = ctx.db.normalizeId("visaRecords", raw);
      if (!visaRecordId) {
        throw new ConvexError("Invalid visa record id");
      }
      ids.push(visaRecordId);
    }
    const notifications: NotificationEntityIdentity[] = [];
    await mapInBoundedBatches(
      ids,
      async (visaRecordId) => await deleteVisaRecord(ctx, access, visaRecordId, notifications),
      4
    );
    await flushDeferredNotificationCleanup(ctx, notifications);
    return { deletedCount: ids.length };
  },
  returns: deletedCountResultValidator,
});

export const create = mutation({
  args: {
    status: v.optional(visaStatusValidator),
    travellerId: v.string(),
  },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_VISA);
    const travellerId = ctx.db.normalizeId("travellers", args.travellerId);
    if (!travellerId) {
      throw new ConvexError("Invalid traveller id");
    }
    const traveller = await ctx.db.get("travellers", travellerId);
    if (!traveller) {
      throw new ConvexError("Traveller not found");
    }
    const { scope } = await requireWritableJob(ctx, access, traveller.jobCardId);
    assertInGroup(scope, traveller);

    const existing = await ctx.db
      .query("visaRecords")
      .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
      .unique();
    if (existing) {
      throw new ConvexError("Visa record already exists for this traveller");
    }

    const now = Date.now();
    const status = args.status || "Not Started";
    const recordId = await ctx.db.insert("visaRecords", {
      createdAt: now,
      jobCardId: traveller.jobCardId,
      status,
      travellerId,
      updatedAt: now,
      updatedBy: access.authUserId ?? "unknown",
    });

    await Promise.all([
      patchVisaTraveller(ctx, travellerId, { updatedAt: now, visaStatus: status }, ["visaStatus"]),
      createActivity(ctx, access, {
        action: "created",
        entityId: recordId,
        entityType: "visaRecord",
        message: `Visa tracking record created for ${traveller.fullName}`,
      }),
    ]);
    await Promise.all([
      scheduleCrmMetricSync(ctx, "visaRecords", String(recordId)),
      scheduleCrmMetricSync(ctx, "travellers", String(travellerId)),
      syncTravellerCounts(ctx, travellerId),
    ]);

    return { id: recordId };
  },
  returns: visaIdResultValidator,
});

/** People whose visa one press may move on at a time. */
const VISAS_AT_ONCE = 50;

/** The day an application reached a status, kept for the ones that have a day of their own. */
function visaMoment(status: Doc<"visaRecords">["status"], now: number) {
  switch (status) {
    case "Approved":
      return { approvedAt: now };
    case "Checklist Shared":
      return { checklistSharedAt: now };
    case "Rejected":
      return { rejectedAt: now };
    case "Submitted":
      return { submittedAt: now };
    default:
      return {};
  }
}

/** What a press finds before it, for its way back: the state, the days it was reached, or no record. */
const visaBefore = (
  { visaRequired }: Doc<"travellers">,
  record: Doc<"visaRecords"> | null
): VisaBefore =>
  record
    ? {
        approvedAt: record.approvedAt,
        checklistSharedAt: record.checklistSharedAt,
        rejectedAt: record.rejectedAt,
        submittedAt: record.submittedAt,
        visaRequired,
      }
    : { isNew: true, visaRequired };

const visaRecordOf = (ctx: MutationCtx, travellerId: Id<"travellers">) =>
  ctx.db
    .query("visaRecords")
    .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
    .unique();

/**
 * Takes a visa state back as it was before the press, with the days its steps were reached and not
 * today's. A record that press made goes again, unless somebody wrote something into it since.
 */
export async function takeVisaBack(
  ctx: MutationCtx,
  access: PortalAccess,
  traveller: Doc<"travellers">,
  { had, visa, wasGuess }: ChangeMark
) {
  const { scope } = await requireWritableJob(ctx, access, traveller.jobCardId);
  assertInGroup(scope, traveller);
  const now = Date.now();
  // SAFETY: the mark holds what stood in this very field.
  const status = had as Doc<"visaRecords">["status"];
  const record = await visaRecordOf(ctx, traveller._id);
  const isEmpty = !(record?.appointmentDate || record?.notes);
  if (record && visa?.isNew && isEmpty) {
    await ctx.db.delete("visaRecords", record._id);
  } else if (record) {
    const { approvedAt, checklistSharedAt, rejectedAt, submittedAt } = visa ?? {};
    await ctx.db.patch("visaRecords", record._id, {
      approvedAt,
      checklistSharedAt,
      rejectedAt,
      status,
      submittedAt,
      updatedAt: now,
      updatedBy: access.authUserId ?? "unknown",
    });
  }
  const others = stillNotRecorded(traveller, { visaRequired: true }) ?? [];
  const notRecordedFields = wasGuess ? [...others, "visaRequired" as const] : others;
  const back = {
    notRecordedFields: notRecordedFields.length > 0 ? notRecordedFields : undefined,
    updatedAt: now,
    visaRequired: visa?.visaRequired ?? status !== "Not Required",
    visaStatus: status,
  };
  await ctx.db.patch(
    "travellers",
    traveller._id,
    withChangeMarks(ctx, traveller, {
      ...back,
      importedValues: staffValuesAfter(traveller, back, ["visaRequired", "visaStatus"]),
    })
  );
  await Promise.all([
    createActivity(ctx, access, {
      action: "status_updated",
      entityId: record?._id ?? traveller._id,
      entityType: record ? "visaRecord" : "traveller",
      message: `Visa status set to ${status} for ${traveller.fullName}`,
    }),
    ...(record ? [scheduleCrmMetricSync(ctx, "visaRecords", String(record._id))] : []),
    scheduleCrmMetricSync(ctx, "travellers", String(traveller._id)),
    syncTravellerCounts(ctx, traveller._id),
  ]);
}

type VisaStatus = Doc<"visaRecords">["status"];

/**
 * The visa status of one person, with a record for who has none, and everything that follows it. Answers
 * whether it is new for them. With `seenStatus`, what a screen showed for them, somebody else's newer
 * status stays and is the answer.
 */
export async function setVisaOf(
  ctx: MutationCtx,
  access: PortalAccess,
  {
    press,
    seenStatus,
    status,
    travellerId: rawId,
  }: { press?: string; seenStatus?: string; status: VisaStatus; travellerId: string },
  now: number
): Promise<{ isNew: boolean; left?: VisaStatus; travellerId: Id<"travellers"> }> {
  const travellerId = ctx.db.normalizeId("travellers", rawId);
  const traveller = travellerId ? await ctx.db.get("travellers", travellerId) : null;
  if (!traveller) {
    throw new ConvexError("Traveller not found");
  }
  const { scope } = await requireWritableJob(ctx, access, traveller.jobCardId);
  assertInGroup(scope, traveller);
  const isGuess = traveller.notRecordedFields?.includes("visaRequired") ?? false;
  const isAsSeen =
    seenStatus === undefined ||
    [status, seenStatus].includes(traveller.visaStatus) ||
    (isGuess && seenStatus === "");
  if (!isAsSeen) {
    return { isNew: false, left: traveller.visaStatus, travellerId: traveller._id };
  }
  const record = await visaRecordOf(ctx, traveller._id);
  const isNew = traveller.visaStatus !== status || isGuess;
  // Who has it already got it from somebody else: it is chosen again, and no part of this press.
  startPress(ctx, isNew ? press : undefined);
  const fields = {
    status,
    updatedAt: now,
    updatedBy: access.authUserId ?? "unknown",
    // Said again, it was reached on the day it was reached.
    ...propertiesWhen(record?.status !== status, () => visaMoment(status, now)),
  };
  const recordId = record?._id
    ? record._id
    : await ctx.db.insert("visaRecords", {
        ...fields,
        createdAt: now,
        jobCardId: traveller.jobCardId,
        travellerId: traveller._id,
      });
  if (record) {
    await ctx.db.patch("visaRecords", record._id, fields);
  }
  await patchVisaTraveller(
    ctx,
    traveller._id,
    {
      notRecordedFields: stillNotRecorded(traveller, { visaRequired: true }),
      updatedAt: now,
      visaRequired: status !== "Not Required",
      visaStatus: status,
    },
    ["visaRequired", "visaStatus"],
    visaBefore(traveller, record)
  );
  await Promise.all([
    createActivity(ctx, access, {
      action: "status_updated",
      entityId: recordId,
      entityType: "visaRecord",
      message: `Visa status set to ${status} for ${traveller.fullName}`,
    }),
    scheduleCrmMetricSync(ctx, "visaRecords", String(recordId)),
    scheduleCrmMetricSync(ctx, "travellers", String(traveller._id)),
    syncTravellerCounts(ctx, traveller._id),
  ]);
  return { isNew, travellerId: traveller._id };
}

/** "All applied for" and "All granted": one status for several people, with a record for who has none. */
export const setMany = mutation({
  args: {
    /** The press this part belongs to, for its way back (`putBack`). */
    press: v.optional(v.string()),
    /**
     * The status the screen showed for each of them, empty for one nobody had recorded. Who has another
     * one by now keeps it and is in `left`. A page that sends none writes over it, as before.
     */
    seenStatuses: v.optional(v.record(v.string(), v.string())),
    status: visaStatusValidator,
    travellerIds: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_VISA);
    const ids = [...new Set(args.travellerIds)];
    if (ids.length === 0 || ids.length > VISAS_AT_ONCE) {
      throw new ConvexError(`Choose 1 to ${VISAS_AT_ONCE} people at a time.`);
    }
    const now = Date.now();
    const changedIds: Id<"travellers">[] = [];
    const left: { status: VisaStatus; travellerId: Id<"travellers"> }[] = [];
    for (const travellerId of ids) {
      // biome-ignore lint/performance/noAwaitInLoops: The people share one trip's saved counts, so they change in turn.
      const answer = await setVisaOf(
        ctx,
        access,
        {
          press: args.press,
          seenStatus: args.seenStatuses?.[travellerId],
          status: args.status,
          travellerId,
        },
        now
      );
      if (answer.left) {
        left.push({ status: answer.left, travellerId: answer.travellerId });
      } else if (answer.isNew) {
        changedIds.push(answer.travellerId);
      }
    }
    return { changed: ids.length - left.length, changedIds, left };
  },
  returns: v.object({
    changed: v.number(),
    /** Those for whom it is new. The others got it from somebody else. */
    changedIds: v.array(v.id("travellers")),
    /** Whom somebody else gave another status since the screen showed them. Nothing changed for them. */
    left: v.array(v.object({ status: visaStatusValidator, travellerId: v.id("travellers") })),
  }),
});

export const listTravellersWithoutVisa = query({
  args: {},
  handler: async (ctx) => {
    const [access, visaRecords] = await Promise.all([
      requireStaff(ctx, PERMISSIONS.VIEW_VISA),
      ctx.db.query("visaRecords").withIndex("by_createdAt").order("desc").take(5000),
    ]);
    const travellerIdsWithVisa = new Set(visaRecords.map((r) => r.travellerId.toString()));
    const scopeReader = createTravellerScopeReader(ctx, access);

    const travellers = await ctx.db
      .query("travellers")
      .withIndex("by_createdAt")
      .order("desc")
      .take(5000);

    const result = await Promise.all(
      travellers.map(async (traveller) => {
        if (traveller.visaRequired && !travellerIdsWithVisa.has(traveller._id.toString())) {
          const job = await scopeReader.jobForTraveller(traveller.jobCardId, traveller);
          if (!job) {
            return null;
          }
          return {
            clientName: job?.clientName ?? "",
            fullName: traveller.fullName,
            id: traveller._id,
            jobCode: job?.jobCode ?? "",
          };
        }
        return null;
      })
    );
    return result.filter((row): row is NonNullable<typeof row> => row !== null);
  },
  returns: travellerWithoutVisaListResultValidator,
});
