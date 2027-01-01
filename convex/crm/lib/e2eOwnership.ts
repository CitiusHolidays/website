import type { WithoutSystemFields } from "convex/server";
import type { Doc, Id, TableNames } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { authorizedCustomerIdentityIds } from "../../lib/customerIdentityAccess";
import type { RuntimeValue } from "../../lib/runtimeValues";
import { hasOwnKey, isRuntimeObject, isRuntimeString } from "../../lib/runtimeValues";
import { hasStaffNotes, keepStaffValues } from "../staffValues";
import { syncTravellerCounts } from "../tripCounts";
import { withChangeMarks } from "./changeMarks";

type InsertValue<TableName extends TableNames> = WithoutSystemFields<Doc<TableName>>;
type PatchValue<TableName extends TableNames> = Partial<InsertValue<TableName>>;

const runCache = new WeakMap<object, Promise<Id<"e2eRuns"> | null>>();
const actorRunCache = new WeakMap<object, Map<string, Promise<Id<"e2eRuns"> | null>>>();
const ownershipQueue = new WeakMap<object, Promise<void>>();
const STORAGE_ID_KEY_PATTERN = /storageId$/i;

export interface E2eOwnershipActor {
  authUserId?: string | null;
}

export const E2E_CLEANUP_TABLE_ORDER = {
  activityLogs: 100,
  approvalRequests: 90,
  authIdentityLinks: 30,
  checklistTasks: 90,
  clients: 20,
  commandReceipts: 100,
  confirmedOffers: 90,
  contractingAssignments: 90,
  crmImportBatches: 105,
  crmListSearchDirty: 100,
  customerJourneyEntitlements: 100,
  destinationGuides: 20,
  expenseEntries: 50,
  externalTourManagerProfiles: 30,
  fieldAnnouncements: 90,
  fieldHeadcountStops: 90,
  itineraries: 90,
  jobCards: 50,
  notificationEmailEventOrigins: 100,
  notificationReads: 100,
  notifications: 100,
  officeCheckInAudit: 100,
  officeCheckInPresses: 100,
  officeCheckIns: 90,
  passengerExportOperations: 90,
  passengerExportSourceChunks: 100,
  passengerImportOperationBatches: 110,
  passengerImportOperations: 100,
  passportDetails: 100,
  pnrs: 90,
  portalFileDownloadRateLimits: 100,
  portalNavigationActivity: 105,
  postTourFeedback: 90,
  postTourFeedbackPhotos: 100,
  postTourReports: 90,
  proposalQueryHandoffs: 95,
  proposalQueryLinks: 90,
  proposals: 50,
  queries: 30,
  queryAttachments: 90,
  queryCommercialProjectionWorkers: 95,
  sacredBharatLeaderboardSummaries: 90,
  sacredBharatVisits: 100,
  sacredBharatWishlist: 100,
  staffLeaveBalances: 90,
  staffLeaveLedger: 90,
  staffLeaveRecords: 50,
  staffTravelPlans: 90,
  tickets: 100,
  tourManagerAssignments: 90,
  travelerFeedbackPhotos: 100,
  travelerFeedbackRequests: 90,
  travelerFeedbackResponses: 95,
  travellerChecklistStates: 100,
  travellerChecklists: 90,
  travellers: 70,
  tripContacts: 90,
  tripPassportFolders: 90,
  tripPhotos: 90,
  userProfiles: 20,
  vendors: 90,
  visaRecords: 90,
} as const satisfies Partial<Record<TableNames, number>>;

export type E2eCleanupTableName = keyof typeof E2E_CLEANUP_TABLE_ORDER;

function cleanupOrder(tableName: TableNames) {
  if (!hasOwnKey(E2E_CLEANUP_TABLE_ORDER, tableName)) {
    throw new Error(`E2E-owned table ${tableName} has no reviewed cleanup strategy`);
  }
  return E2E_CLEANUP_TABLE_ORDER[tableName];
}

function collectStorageIds(value: RuntimeValue) {
  if (!(value && isRuntimeObject(value)) || Array.isArray(value)) {
    return [];
  }
  // SAFETY: candidates retained by the filter are schema-owned Convex storage ID strings.
  return Object.entries(value).flatMap(([key, candidate]) =>
    STORAGE_ID_KEY_PATTERN.test(key) && isRuntimeString(candidate)
      ? [candidate as Id<"_storage">]
      : []
  );
}

async function resolveActiveRun(ctx: MutationCtx) {
  const identity = await ctx.auth?.getUserIdentity?.();
  if (!(identity && String(identity.email ?? "").endsWith("@citius-e2e.test"))) {
    return null;
  }
  const identityIds = await authorizedCustomerIdentityIds(ctx, identity);
  const actors = await Promise.all(
    identityIds.map((authUserId) =>
      ctx.db
        .query("e2eRunActors")
        .withIndex("by_authUserId_status", (q) =>
          q.eq("authUserId", authUserId).eq("status", "active")
        )
        .unique()
    )
  );
  const actor = actors.find(Boolean);
  if (!actor) {
    return null;
  }
  const run = await ctx.db
    .query("e2eRuns")
    .withIndex("by_runId", (q) => q.eq("runId", actor.runId))
    .unique();
  return run?.status === "active" ? run._id : null;
}

async function resolveActiveRunForActor(ctx: MutationCtx, actor: E2eOwnershipActor) {
  const authUserId = actor.authUserId?.trim();
  if (!authUserId) {
    return null;
  }
  const [canonicalLinks, legacyLinks] = await Promise.all([
    ctx.db
      .query("authIdentityLinks")
      .withIndex("by_canonicalAuthUserId", (q) => q.eq("canonicalAuthUserId", authUserId))
      .take(3),
    ctx.db
      .query("authIdentityLinks")
      .withIndex("by_legacyAuthUserId", (q) => q.eq("legacyAuthUserId", authUserId))
      .take(3),
  ]);
  const identityIds = Array.from(
    new Set(
      [authUserId, ...canonicalLinks, ...legacyLinks].flatMap((value) => {
        if (isRuntimeString(value)) {
          return [value];
        }
        return value.status === "linked" ? [value.canonicalAuthUserId, value.legacyAuthUserId] : [];
      })
    )
  );
  const actors = await Promise.all(
    identityIds.map((identityId) =>
      ctx.db
        .query("e2eRunActors")
        .withIndex("by_authUserId_status", (q) =>
          q.eq("authUserId", identityId).eq("status", "active")
        )
        .unique()
    )
  );
  const runIds = Array.from(new Set(actors.flatMap((activeActor) => activeActor?.runId ?? [])));
  if (runIds.length === 0) {
    return null;
  }
  if (runIds.length !== 1) {
    throw new Error("E2E actor identity candidates span multiple active runs");
  }
  const run = await ctx.db
    .query("e2eRuns")
    .withIndex("by_runId", (q) => q.eq("runId", runIds[0]))
    .unique();
  return run?.status === "active" ? run._id : null;
}

function activeRun(ctx: MutationCtx, actor?: E2eOwnershipActor) {
  if (actor) {
    const authUserId = actor.authUserId?.trim();
    if (!authUserId) {
      return Promise.resolve(null);
    }
    const cachedByActor = actorRunCache.get(ctx) ?? new Map();
    actorRunCache.set(ctx, cachedByActor);
    const cached = cachedByActor.get(authUserId);
    if (cached) {
      return cached;
    }
    const resolved = resolveActiveRunForActor(ctx, { authUserId });
    cachedByActor.set(authUserId, resolved);
    return resolved;
  }
  const cached = runCache.get(ctx);
  if (cached) {
    return cached;
  }
  const resolved = resolveActiveRun(ctx);
  runCache.set(ctx, resolved);
  return resolved;
}

export async function hasActiveE2eRun(ctx: MutationCtx, actor?: E2eOwnershipActor) {
  return (await activeRun(ctx, actor)) !== null;
}

function recordOwnership<TableName extends TableNames>(
  ctx: MutationCtx,
  runId: Id<"e2eRuns">,
  tableName: TableName,
  documentId: Id<TableName>,
  value: InsertValue<TableName>
) {
  const previous = ownershipQueue.get(ctx) ?? Promise.resolve();
  const next = previous.then(async () => {
    const run = await ctx.db.get("e2eRuns", runId);
    if (run?.status !== "active") {
      return;
    }
    await ctx.db.insert("e2eOwnedRecords", {
      cleanupOrder: cleanupOrder(tableName),
      createdAt: Date.now(),
      documentId: String(documentId),
      runId: run.runId,
      storageIds: collectStorageIds(value),
      tableName,
    });
    await ctx.db.patch("e2eRuns", runId, {
      ownedCount: run.ownedCount + 1,
      updatedAt: Date.now(),
    });
  });
  ownershipQueue.set(ctx, next);
  return next;
}

function withoutSystemFields<TableName extends TableNames>(document: Doc<TableName>) {
  const { _creationTime: _ignoredCreationTime, _id: _ignoredId, ...value } = document;
  // SAFETY: removing Convex system fields from Doc<TableName> yields its InsertValue<TableName>.
  return value as InsertValue<TableName>;
}

async function runDocument(ctx: MutationCtx, runId: string) {
  const run = await ctx.db
    .query("e2eRuns")
    .withIndex("by_runId", (q) => q.eq("runId", runId))
    .unique();
  if (run?.status !== "active") {
    throw new Error("E2E ownership run is not active");
  }
  return run;
}

function recordOriginalValue<TableName extends TableNames>(
  ctx: MutationCtx,
  runId: Id<"e2eRuns">,
  tableName: TableName,
  documentId: Id<TableName>,
  document: Doc<TableName>
) {
  const previous = ownershipQueue.get(ctx) ?? Promise.resolve();
  const next = previous.then(async () => {
    const run = await ctx.db.get("e2eRuns", runId);
    if (run?.status !== "active") {
      return;
    }
    const documentIdString = String(documentId);
    const [owned, existingSnapshot] = await Promise.all([
      ctx.db
        .query("e2eOwnedRecords")
        .withIndex("by_runId_tableName_documentId", (q) =>
          q.eq("runId", run.runId).eq("tableName", tableName).eq("documentId", documentIdString)
        )
        .unique(),
      ctx.db
        .query("e2eMutatedRecords")
        .withIndex("by_runId_tableName_documentId", (q) =>
          q.eq("runId", run.runId).eq("tableName", tableName).eq("documentId", documentIdString)
        )
        .unique(),
    ]);
    if (owned || existingSnapshot) {
      return;
    }
    await ctx.db.insert("e2eMutatedRecords", {
      createdAt: Date.now(),
      documentId: documentIdString,
      originalValue: withoutSystemFields(document),
      runId: run.runId,
      tableName,
    });
    await ctx.db.patch("e2eRuns", runId, {
      mutatedCount: run.mutatedCount + 1,
      updatedAt: Date.now(),
    });
  });
  ownershipQueue.set(ctx, next);
  return next;
}

async function recordPatchedStorageIds<TableName extends TableNames>(
  ctx: MutationCtx,
  runId: Id<"e2eRuns">,
  tableName: TableName,
  documentId: Id<TableName>,
  value: PatchValue<TableName>
) {
  const storageIds = collectStorageIds(value);
  if (storageIds.length === 0) {
    return;
  }
  const run = await ctx.db.get("e2eRuns", runId);
  if (!run) {
    return;
  }
  const owned = await ctx.db
    .query("e2eOwnedRecords")
    .withIndex("by_runId_tableName_documentId", (q) =>
      q.eq("runId", run.runId).eq("tableName", tableName).eq("documentId", String(documentId))
    )
    .unique();
  if (owned) {
    await ctx.db.patch("e2eOwnedRecords", owned._id, {
      storageIds: Array.from(new Set([...owned.storageIds, ...storageIds])),
    });
  }
}

/** Every traveller write that goes through this file also moves the trip's saved numbers. */
async function countIfTraveller(ctx: MutationCtx, tableName: TableNames, documentId: string) {
  const travellerId =
    tableName === "travellers" ? ctx.db.normalizeId("travellers", documentId) : null;
  if (travellerId) {
    await syncTravellerCounts(ctx, travellerId);
  }
}

/**
 * Atomically records inserts made by an authenticated E2E actor. Production
 * users and internal workers take the ordinary insert path with no ledger IO.
 */
export async function insertWithE2eOwnership<TableName extends TableNames>(
  ctx: MutationCtx,
  tableName: TableName,
  value: InsertValue<TableName>,
  actor?: E2eOwnershipActor
) {
  const documentId = await ctx.db.insert(tableName, value);
  await countIfTraveller(ctx, tableName, documentId);
  const runId = await activeRun(ctx, actor);
  if (!runId) {
    return documentId;
  }
  await recordOwnership(ctx, runId, tableName, documentId, value);
  return documentId;
}

/** Every traveller write that goes through this file also says which press changed what. */
async function withMarks<TableName extends TableNames>(
  ctx: MutationCtx,
  tableName: TableName,
  documentId: Id<TableName>,
  value: PatchValue<TableName>
): Promise<PatchValue<TableName> | PatchValue<"travellers">> {
  const travellerId =
    tableName === "travellers" ? ctx.db.normalizeId("travellers", documentId) : null;
  const traveller = travellerId && (await ctx.db.get("travellers", travellerId));
  // SAFETY: the table's name says that the patch is a traveller's.
  return traveller ? withChangeMarks(ctx, traveller, value as PatchValue<"travellers">) : value;
}

/** A traveller write that brings `importedValues` keeps the marks of what staff set themselves. */
async function withStaffValues<TableName extends TableNames>(
  ctx: MutationCtx,
  tableName: TableName,
  documentId: Id<TableName>,
  value: PatchValue<TableName>
) {
  const travellerId =
    tableName === "travellers" && "importedValues" in value
      ? ctx.db.normalizeId("travellers", documentId)
      : null;
  const traveller = travellerId && (await ctx.db.get("travellers", travellerId));
  if (!traveller) {
    return value;
  }
  const visa = hasStaffNotes(traveller)
    ? await ctx.db
        .query("visaRecords")
        .withIndex("by_travellerId", (q) => q.eq("travellerId", traveller._id))
        .first()
    : null;
  // SAFETY: the table's name says that the patch is a traveller's.
  const patch = value as PatchValue<"travellers">;
  return await keepStaffValues(traveller, patch, visa?.notes?.trim() ?? "");
}

export async function patchWithE2eOwnership<TableName extends TableNames>(
  ctx: MutationCtx,
  tableName: TableName,
  documentId: Id<TableName>,
  value: PatchValue<TableName>,
  actor?: E2eOwnershipActor
) {
  const [runId, document] = await Promise.all([
    activeRun(ctx, actor),
    ctx.db.get(tableName, documentId),
  ]);
  if (runId && document) {
    await recordOriginalValue(ctx, runId, tableName, documentId, document);
    await recordPatchedStorageIds(ctx, runId, tableName, documentId, value);
  }
  // Convex's distributive generic loses the TableName relationship inside this
  // wrapper; callers retain the table-specific PatchValue contract above.
  const own = await withStaffValues(ctx, tableName, documentId, value);
  // SAFETY: what comes back for a table is a change of that table, as it went in.
  const written = await withMarks(ctx, tableName, documentId, own as PatchValue<TableName>);
  // SAFETY: callers provide a table-correlated Id and PatchValue; Convex's distributive generic loses that relation.
  await ctx.db.patch(tableName, documentId, written as never);
  await countIfTraveller(ctx, tableName, documentId);
}

export async function insertE2eFixtureWithOwnership<TableName extends TableNames>(
  ctx: MutationCtx,
  runId: string,
  tableName: TableName,
  value: InsertValue<TableName>
) {
  const run = await runDocument(ctx, runId);
  const documentId = await ctx.db.insert(tableName, value);
  await countIfTraveller(ctx, tableName, documentId);
  await recordOwnership(ctx, run._id, tableName, documentId, value);
  return documentId;
}

export async function patchE2eFixtureWithOwnership<TableName extends TableNames>(
  ctx: MutationCtx,
  runId: string,
  tableName: TableName,
  documentId: Id<TableName>,
  value: PatchValue<TableName>
) {
  const [run, document] = await Promise.all([
    runDocument(ctx, runId),
    ctx.db.get(tableName, documentId),
  ]);
  if (!document) {
    throw new Error(`E2E fixture ${tableName}/${documentId} no longer exists`);
  }
  await recordOriginalValue(ctx, run._id, tableName, documentId, document);
  // SAFETY: callers provide a table-correlated Id and PatchValue; Convex's distributive generic loses that relation.
  await ctx.db.patch(tableName, documentId, value as never);
  await countIfTraveller(ctx, tableName, documentId);
}
