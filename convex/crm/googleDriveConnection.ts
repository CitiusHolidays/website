import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internalMutation, internalQuery, query } from "../_generated/server";
import { checkOAuthState, OAUTH_STATE_TTL_MS } from "./lib/googleDriveOAuthState";
import { requireOperationalAdmin } from "./lib/operationalAdminAccess";
import { isExternalTourManagerStaff } from "./lib/staffAccess";

/**
 * The CRM's one Google Drive connection (ADR 0021). Only an exact Admin sees or changes it. The
 * refresh token never leaves the server: queries here return status and the account email only.
 */

const CONNECTION_KEY = "crm" as const;
const EXPIRED_STATE_SWEEP = 20;

export function googleDriveConfigured() {
  return Boolean(
    process.env.GOOGLE_DRIVE_CLIENT_ID?.trim() && process.env.GOOGLE_DRIVE_CLIENT_SECRET?.trim()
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
  v.literal("connected")
);

/** What a scan can rely on: configured, connected, or the reason it cannot run. */
export async function googleDriveConnectionState(ctx: QueryCtx | MutationCtx) {
  if (!googleDriveConfigured()) {
    return "not_configured" as const;
  }
  return connectionStateOf(await loadGoogleDriveConnection(ctx));
}

function connectionStateOf(connection: Doc<"googleDriveConnections"> | null) {
  if (!googleDriveConfigured()) {
    return "not_configured" as const;
  }
  return connection ? connection.status : ("not_connected" as const);
}

export const getConnectionStatus = query({
  args: {},
  handler: async (ctx) => {
    await requireOperationalAdmin(ctx);
    const connection = await loadGoogleDriveConnection(ctx);
    const state = connectionStateOf(connection);
    if (!connection || state === "not_configured") {
      return { state };
    }
    const connectedBy = await ctx.db.get("staffUsers", connection.connectedBy);
    return {
      accountEmail: connection.accountEmail,
      connectedAt: connection.connectedAt,
      connectedByName: connectedBy?.name || connectedBy?.email || "",
      scopes: connection.scopes,
      state,
    };
  },
  returns: v.object({
    accountEmail: v.optional(v.string()),
    connectedAt: v.optional(v.number()),
    connectedByName: v.optional(v.string()),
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

export const recordOAuthState = internalMutation({
  args: { staffId: v.id("staffUsers"), stateDigest: v.string() },
  handler: async (ctx, args) => {
    const now = Date.now();
    const expired = await ctx.db
      .query("googleDriveOAuthStates")
      .withIndex("by_expiresAt", (q) => q.lte("expiresAt", now))
      .take(EXPIRED_STATE_SWEEP);
    await Promise.all(expired.map((row) => ctx.db.delete("googleDriveOAuthStates", row._id)));
    await ctx.db.insert("googleDriveOAuthStates", {
      createdAt: now,
      expiresAt: now + OAUTH_STATE_TTL_MS,
      staffId: args.staffId,
      stateDigest: args.stateDigest,
    });
    return null;
  },
  returns: v.null(),
});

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
    const boundStaffIsAdmin = Boolean(
      staff?.active && staff.roles.includes("Admin") && !isExternalTourManagerStaff(staff)
    );
    return checkOAuthState(record, { boundStaffIsAdmin, now: Date.now() });
  },
  returns: v.union(
    v.object({ ok: v.literal(true), staffId: v.id("staffUsers") }),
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

export const saveConnection = internalMutation({
  args: {
    accountEmail: v.string(),
    encryptedRefreshToken: v.string(),
    scopes: v.array(v.string()),
    staffId: v.id("staffUsers"),
  },
  handler: async (ctx, args) => {
    const fields = {
      accountEmail: args.accountEmail,
      connectedAt: Date.now(),
      connectedBy: args.staffId,
      encryptedRefreshToken: args.encryptedRefreshToken,
      key: CONNECTION_KEY,
      needsReconnectSince: undefined,
      scopes: args.scopes,
      status: "connected" as const,
    };
    const existing = await loadGoogleDriveConnection(ctx);
    if (existing) {
      await ctx.db.replace("googleDriveConnections", existing._id, fields);
    } else {
      await ctx.db.insert("googleDriveConnections", fields);
    }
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
      ? { encryptedRefreshToken: connection.encryptedRefreshToken, status: connection.status }
      : null;
  },
  returns: v.union(
    v.object({
      encryptedRefreshToken: v.string(),
      status: v.union(v.literal("connected"), v.literal("needs_reconnect")),
    }),
    v.null()
  ),
});

/** Google refused the refresh token (`invalid_grant`): an Admin must connect again. */
export const markNeedsReconnect = internalMutation({
  args: {},
  handler: async (ctx) => {
    const connection = await loadGoogleDriveConnection(ctx);
    if (connection && connection.status !== "needs_reconnect") {
      await ctx.db.patch("googleDriveConnections", connection._id, {
        needsReconnectSince: Date.now(),
        status: "needs_reconnect",
      });
    }
    return null;
  },
  returns: v.null(),
});

export const deleteConnection = internalMutation({
  args: {},
  handler: async (ctx) => {
    const connection = await loadGoogleDriveConnection(ctx);
    if (connection) {
      await ctx.db.delete("googleDriveConnections", connection._id);
    }
    return null;
  },
  returns: v.null(),
});
