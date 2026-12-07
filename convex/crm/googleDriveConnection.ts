import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internalMutation, internalQuery, query } from "../_generated/server";
import { checkOAuthState, OAUTH_STATE_TTL_MS } from "./lib/googleDriveOAuthState";
import { requireOperationalAdmin } from "./lib/operationalAdminAccess";
import { isExternalTourManagerStaff } from "./lib/staffAccess";

/**
 * The CRM's one Google Drive connection (ADR 0021). Only an exact Admin sees or changes it. The
 * refresh token never leaves the server: queries here return status and the account email only.
 *
 * Every write bumps `revision`, and every writer compares the connection id and revision it read
 * before writing (compare-and-set), so a slow action can never overwrite a newer connection. A
 * grant the CRM no longer uses is deleted only once Google confirms the revoke; until then it is
 * kept encrypted for retrying, and scans stay blocked.
 */

const CONNECTION_KEY = "crm" as const;
const EXPIRED_STATE_SWEEP = 20;
const REVOCATION_BATCH = 10;
const PENDING_REVOCATIONS_SHOWN = 50;
/** Automatic retries stop here; an Admin's Retry still works. */
export const MAX_AUTOMATIC_REVOKE_ATTEMPTS = 20;
const REVOKE_BACKOFF_BASE_MS = 15 * 60 * 1000;
const REVOKE_BACKOFF_MAX_MS = 24 * 60 * 60 * 1000;

/** Both OAuth client values and the key that encrypts the stored token must be set. */
export function googleDriveConfigured() {
  return Boolean(
    process.env.GOOGLE_DRIVE_CLIENT_ID?.trim() &&
      process.env.GOOGLE_DRIVE_CLIENT_SECRET?.trim() &&
      process.env.ENCRYPTION_KEY?.trim()
  );
}

export function nextRevokeAttemptAt(attempts: number, now: number) {
  return (
    now + Math.min(REVOKE_BACKOFF_BASE_MS * 2 ** Math.max(0, attempts - 1), REVOKE_BACKOFF_MAX_MS)
  );
}

export async function loadGoogleDriveConnection(ctx: QueryCtx | MutationCtx) {
  return await ctx.db
    .query("googleDriveConnections")
    .withIndex("by_key", (q) => q.eq("key", CONNECTION_KEY))
    .unique();
}

export const connectionStateValidator = v.union(
  v.literal("not_configured"),
  v.literal("not_connected"),
  v.literal("needs_reconnect"),
  v.literal("revoke_pending"),
  v.literal("connected")
);

function connectionStateOf(connection: Doc<"googleDriveConnections"> | null) {
  if (!googleDriveConfigured()) {
    return "not_configured" as const;
  }
  return connection ? connection.status : ("not_connected" as const);
}

/** What a scan can rely on: configured, connected, or the reason it cannot run. */
export async function googleDriveConnectionState(ctx: QueryCtx | MutationCtx) {
  if (!googleDriveConfigured()) {
    return "not_configured" as const;
  }
  return connectionStateOf(await loadGoogleDriveConnection(ctx));
}

export const getConnectionStatus = query({
  args: {},
  handler: async (ctx) => {
    await requireOperationalAdmin(ctx);
    const connection = await loadGoogleDriveConnection(ctx);
    const state = connectionStateOf(connection);
    const queued = await ctx.db.query("googleDriveRevocations").take(PENDING_REVOCATIONS_SHOWN);
    const pendingRevocations = queued.length;
    if (!connection || state === "not_configured") {
      return { pendingRevocations, state };
    }
    const connectedBy = await ctx.db.get("staffUsers", connection.connectedBy);
    return {
      accountEmail: connection.accountEmail,
      connectedAt: connection.connectedAt,
      connectedByName: connectedBy?.name || connectedBy?.email || "",
      pendingRevocations,
      revokeAttempts: connection.revokeAttempts,
      scopes: connection.scopes,
      state,
    };
  },
  returns: v.object({
    accountEmail: v.optional(v.string()),
    connectedAt: v.optional(v.number()),
    connectedByName: v.optional(v.string()),
    /** Earlier grants still waiting for Google to confirm a revoke. */
    pendingRevocations: v.number(),
    revokeAttempts: v.optional(v.number()),
    scopes: v.optional(v.array(v.string())),
    state: connectionStateValidator,
  }),
});

/** For actions: the calling exact Admin's staff id, or FORBIDDEN. */
export const requireConnectionAdmin = internalQuery({
  args: {},
  handler: async (ctx) => {
    const access = await requireOperationalAdmin(ctx);
    // requireOperationalAdmin guarantees a staff id.
    return access.staffId ?? null;
  },
  returns: v.union(v.id("staffUsers"), v.null()),
});

/** Records a new OAuth state together with the connection (and revision) it may replace. */
export const recordOAuthState = internalMutation({
  args: { staffId: v.id("staffUsers"), stateDigest: v.string() },
  handler: async (ctx, args) => {
    const now = Date.now();
    const expired = await ctx.db
      .query("googleDriveOAuthStates")
      .withIndex("by_expiresAt", (q) => q.lte("expiresAt", now))
      .take(EXPIRED_STATE_SWEEP);
    await Promise.all(expired.map((row) => ctx.db.delete("googleDriveOAuthStates", row._id)));
    const current = await loadGoogleDriveConnection(ctx);
    await ctx.db.insert("googleDriveOAuthStates", {
      createdAt: now,
      expectedConnectionId: current?._id,
      expectedRevision: current?.revision,
      expiresAt: now + OAUTH_STATE_TTL_MS,
      staffId: args.staffId,
      stateDigest: args.stateDigest,
    });
    return null;
  },
  returns: v.null(),
});

function isActiveExactAdmin(staff: Doc<"staffUsers"> | null) {
  return Boolean(
    staff?.active && staff.roles.includes("Admin") && !isExternalTourManagerStaff(staff)
  );
}

/**
 * Consumes a callback's state: the row is deleted whatever the outcome, so a state works once.
 * The Admin who started the connection must still be an active exact Admin.
 */
export const consumeOAuthState = internalMutation({
  args: { stateDigest: v.string() },
  handler: async (ctx, args) => {
    const record = await ctx.db
      .query("googleDriveOAuthStates")
      .withIndex("by_stateDigest", (q) => q.eq("stateDigest", args.stateDigest))
      .unique();
    if (record) {
      await ctx.db.delete("googleDriveOAuthStates", record._id);
    }
    const staff = record ? await ctx.db.get("staffUsers", record.staffId) : null;
    const check = checkOAuthState(record, {
      boundStaffIsAdmin: isActiveExactAdmin(staff),
      now: Date.now(),
    });
    if (!check.ok) {
      return check;
    }
    return {
      expectedConnectionId: record?.expectedConnectionId,
      expectedRevision: record?.expectedRevision,
      ok: true as const,
      staffId: check.staffId,
    };
  },
  returns: v.union(
    v.object({
      expectedConnectionId: v.optional(v.id("googleDriveConnections")),
      expectedRevision: v.optional(v.number()),
      ok: v.literal(true),
      staffId: v.id("staffUsers"),
    }),
    v.object({
      ok: v.literal(false),
      reason: v.union(
        v.literal("admin_changed"),
        v.literal("expired_state"),
        v.literal("unknown_state")
      ),
    })
  ),
});

async function queueRevocationRow(
  ctx: MutationCtx,
  input: {
    accountEmail: string;
    encryptedRefreshToken: string;
    reason: "refused_grant" | "replaced";
  },
  now: number
) {
  await ctx.db.insert("googleDriveRevocations", {
    ...input,
    attempts: 0,
    createdAt: now,
    nextAttemptAt: now,
  });
}

/**
 * Stores a fresh grant, but only when the Admin who started the sign-in is still an active exact
 * Admin and the connection is still the one (and revision) the sign-in expected to replace.
 * Otherwise nothing is stored and the caller revokes the fresh grant. Replacing a different
 * Google account queues the old grant for revoking; the same account's old token is dropped,
 * because Google revokes a whole grant and that would revoke the fresh one too.
 */
export const saveConnection = internalMutation({
  args: {
    accountEmail: v.string(),
    encryptedRefreshToken: v.string(),
    expectedConnectionId: v.optional(v.id("googleDriveConnections")),
    expectedRevision: v.optional(v.number()),
    scopes: v.array(v.string()),
    staffId: v.id("staffUsers"),
  },
  handler: async (ctx, args) => {
    const existing = await loadGoogleDriveConnection(ctx);
    // Revoking a refused grant for the account already in use would revoke that connection too.
    const revokeFreshGrant = !(
      existing &&
      existing.accountEmail === args.accountEmail &&
      existing.status !== "revoke_pending"
    );
    if (!isActiveExactAdmin(await ctx.db.get("staffUsers", args.staffId))) {
      return { reason: "admin_changed" as const, revokeFreshGrant, saved: false as const };
    }
    const unchanged = existing
      ? existing._id === args.expectedConnectionId && existing.revision === args.expectedRevision
      : args.expectedConnectionId === undefined;
    if (!unchanged) {
      return { reason: "superseded" as const, revokeFreshGrant, saved: false as const };
    }
    const now = Date.now();
    if (existing && existing.accountEmail !== args.accountEmail) {
      await queueRevocationRow(
        ctx,
        {
          accountEmail: existing.accountEmail,
          encryptedRefreshToken: existing.encryptedRefreshToken,
          reason: "replaced",
        },
        now
      );
    }
    // A queued revoke for the account just connected would revoke this fresh grant.
    const queuedForAccount = await ctx.db
      .query("googleDriveRevocations")
      .withIndex("by_accountEmail", (q) => q.eq("accountEmail", args.accountEmail))
      .take(REVOCATION_BATCH);
    await Promise.all(
      queuedForAccount.map((row) => ctx.db.delete("googleDriveRevocations", row._id))
    );
    const fields = {
      accountEmail: args.accountEmail,
      connectedAt: now,
      connectedBy: args.staffId,
      encryptedRefreshToken: args.encryptedRefreshToken,
      key: CONNECTION_KEY,
      revision: (existing?.revision ?? 0) + 1,
      scopes: args.scopes,
      status: "connected" as const,
    };
    if (existing) {
      await ctx.db.replace("googleDriveConnections", existing._id, fields);
    } else {
      await ctx.db.insert("googleDriveConnections", fields);
    }
    return { saved: true as const };
  },
  returns: v.union(
    v.object({ saved: v.literal(true) }),
    v.object({
      reason: v.union(v.literal("admin_changed"), v.literal("superseded")),
      revokeFreshGrant: v.boolean(),
      saved: v.literal(false),
    })
  ),
});

/** Keeps a grant the CRM refused to store until Google confirms its revoke. */
export const queueRevocation = internalMutation({
  args: {
    accountEmail: v.string(),
    encryptedRefreshToken: v.string(),
    reason: v.union(v.literal("refused_grant"), v.literal("replaced")),
  },
  handler: async (ctx, args) => {
    await queueRevocationRow(ctx, args, Date.now());
    return null;
  },
  returns: v.null(),
});

/** For server-side actions only: the encrypted refresh token, never sent to a browser. */
export const getConnectionSecret = internalQuery({
  args: {},
  handler: async (ctx) => {
    const connection = await loadGoogleDriveConnection(ctx);
    return connection
      ? {
          connectionId: connection._id,
          encryptedRefreshToken: connection.encryptedRefreshToken,
          revision: connection.revision,
          status: connection.status,
        }
      : null;
  },
  returns: v.union(
    v.object({
      connectionId: v.id("googleDriveConnections"),
      encryptedRefreshToken: v.string(),
      revision: v.number(),
      status: v.union(
        v.literal("connected"),
        v.literal("needs_reconnect"),
        v.literal("revoke_pending")
      ),
    }),
    v.null()
  ),
});

async function connectionAt(
  ctx: MutationCtx,
  connectionId: Id<"googleDriveConnections">,
  revision: number
) {
  const connection = await ctx.db.get("googleDriveConnections", connectionId);
  return connection && connection.revision === revision ? connection : null;
}

/**
 * Google refused the refresh token (`invalid_grant`): an Admin must connect again. Only the
 * connection revision that failed is marked; a newer connection is left alone.
 */
export const markNeedsReconnect = internalMutation({
  args: { connectionId: v.id("googleDriveConnections"), revision: v.number() },
  handler: async (ctx, args) => {
    const connection = await connectionAt(ctx, args.connectionId, args.revision);
    if (connection && connection.status === "connected") {
      await ctx.db.patch("googleDriveConnections", connection._id, {
        needsReconnectSince: Date.now(),
        revision: connection.revision + 1,
        status: "needs_reconnect",
      });
    }
    return null;
  },
  returns: v.null(),
});

/**
 * Starts (or resumes) a disconnect: the connection becomes `revoke_pending`, which blocks scans,
 * and its encrypted token is returned to the action for revoking.
 */
export const beginDisconnect = internalMutation({
  args: {},
  handler: async (ctx) => {
    const connection = await loadGoogleDriveConnection(ctx);
    if (!connection) {
      return null;
    }
    const now = Date.now();
    const revision = connection.revision + 1;
    await ctx.db.patch("googleDriveConnections", connection._id, {
      revision,
      revokeAttempts: connection.revokeAttempts ?? 0,
      revokeNextAttemptAt: now,
      revokeRequestedAt: connection.revokeRequestedAt ?? now,
      status: "revoke_pending",
    });
    return {
      connectionId: connection._id,
      encryptedRefreshToken: connection.encryptedRefreshToken,
      revision,
    };
  },
  returns: v.union(
    v.null(),
    v.object({
      connectionId: v.id("googleDriveConnections"),
      encryptedRefreshToken: v.string(),
      revision: v.number(),
    })
  ),
});

/** Records one revoke attempt for a disconnect: deleted once revoked, else retried later. */
export const settleDisconnect = internalMutation({
  args: {
    connectionId: v.id("googleDriveConnections"),
    revision: v.number(),
    revoked: v.boolean(),
  },
  handler: async (ctx, args) => {
    const connection = await connectionAt(ctx, args.connectionId, args.revision);
    if (!(connection && connection.status === "revoke_pending")) {
      return null;
    }
    if (args.revoked) {
      await ctx.db.delete("googleDriveConnections", connection._id);
      return null;
    }
    const attempts = (connection.revokeAttempts ?? 0) + 1;
    await ctx.db.patch("googleDriveConnections", connection._id, {
      revision: connection.revision + 1,
      revokeAttempts: attempts,
      revokeNextAttemptAt: nextRevokeAttemptAt(attempts, Date.now()),
    });
    return null;
  },
  returns: v.null(),
});

/** Records one revoke attempt for a queued grant: deleted once revoked, else retried later. */
export const settleQueuedRevocation = internalMutation({
  args: { revocationId: v.id("googleDriveRevocations"), revoked: v.boolean() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get("googleDriveRevocations", args.revocationId);
    if (!row) {
      return null;
    }
    if (args.revoked) {
      await ctx.db.delete("googleDriveRevocations", row._id);
      return null;
    }
    const now = Date.now();
    const attempts = row.attempts + 1;
    await ctx.db.patch("googleDriveRevocations", row._id, {
      attempts,
      lastAttemptAt: now,
      nextAttemptAt: nextRevokeAttemptAt(attempts, now),
    });
    return null;
  },
  returns: v.null(),
});

/**
 * The grants due a revoke attempt. Automatic runs respect the backoff and the attempt limit; an
 * Admin's Retry (`includeNotDue`) takes every pending grant.
 */
export const pendingRevocations = internalQuery({
  args: { includeNotDue: v.boolean(), now: v.number() },
  handler: async (ctx, args) => {
    const due = (attempts: number, nextAttemptAt: number) =>
      args.includeNotDue || (attempts < MAX_AUTOMATIC_REVOKE_ATTEMPTS && nextAttemptAt <= args.now);
    const connection = await loadGoogleDriveConnection(ctx);
    const disconnect =
      connection?.status === "revoke_pending" &&
      due(connection.revokeAttempts ?? 0, connection.revokeNextAttemptAt ?? 0)
        ? {
            connectionId: connection._id,
            encryptedRefreshToken: connection.encryptedRefreshToken,
            revision: connection.revision,
          }
        : null;
    const queued = args.includeNotDue
      ? await ctx.db.query("googleDriveRevocations").take(REVOCATION_BATCH)
      : await ctx.db
          .query("googleDriveRevocations")
          .withIndex("by_nextAttemptAt", (q) => q.lte("nextAttemptAt", args.now))
          .take(REVOCATION_BATCH);
    return {
      disconnect,
      queued: queued
        .filter((row) => due(row.attempts, row.nextAttemptAt))
        .map((row) => ({ encryptedRefreshToken: row.encryptedRefreshToken, id: row._id })),
    };
  },
  returns: v.object({
    disconnect: v.union(
      v.null(),
      v.object({
        connectionId: v.id("googleDriveConnections"),
        encryptedRefreshToken: v.string(),
        revision: v.number(),
      })
    ),
    queued: v.array(
      v.object({ encryptedRefreshToken: v.string(), id: v.id("googleDriveRevocations") })
    ),
  }),
});
