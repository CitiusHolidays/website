import type { NamedTableInfo, OrderedQuery } from "convex/server";
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { DataModel, Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internalMutation, internalQuery, mutation, query } from "../_generated/server";
import { ownMarks, serverKind } from "./lib/driveServer";
import { checkOAuthState, OAUTH_STATE_TTL_MS } from "./lib/googleDriveOAuthState";
import { requireOperationalAdmin } from "./lib/operationalAdminAccess";
import { isExternalTourManagerStaff } from "./lib/staffAccess";
import { passportsToDeleteByHand } from "./tripPassportByHand";

/**
 * The CRM's one Google Drive connection (ADR 0021). Only an exact Admin sees or changes it. The
 * refresh token never leaves the server: queries here return status and account emails only.
 *
 * The lifecycle is serialized rather than guarded:
 * - The connection row is never deleted. Its `generation` grows on every status change, and a
 *   sign-in saves only at the generation it started from.
 * - One sign-in at a time. A new one is refused while the CRM is connected (disconnect first),
 *   while any revoke is queued or in flight, and while another sign-in is finishing.
 * - Every grant the CRM will not keep, whether disconnected or refused after Google issued it,
 *   goes through one durable revoke queue and is deleted only once Google confirms the revoke.
 * So a revoke never targets a grant the CRM is using (Google revokes a user's whole grant).
 * Only the live server asks Google for that at all: the others share its account and its Google client,
 * and would take live's permission along (`takeBackAtGoogle`).
 */

const CONNECTION_KEY = "crm" as const;
/**
 * A consumed sign-in blocks new ones for this long: the Convex action limit, so the action that
 * consumed it has certainly finished or died by then.
 */
export const SIGN_IN_IN_FLIGHT_MS = 10 * 60 * 1000;
const SIGN_IN_ROWS_READ = 20;
const REVOCATION_BATCH = 10;
/** Grants counted in Settings. Those to revoke by hand are read apart, so none hides behind others. */
const REVOCATIONS_COUNTED = 1000;
const MANUAL_REVOCATIONS_SHOWN = 200;
/** Accounts with leftover temporary Docs listed in Settings, each read through the index. */
const LEFTOVER_ACCOUNTS_SHOWN = 10;
/** Leftover Docs counted per account; more show as "at least". Also the most cleared per press. */
const TEMP_DOCS_COUNTED = 200;
/** Automatic retries stop here; the row is then shown to Admins as "revoke at Google". */
export const MAX_AUTOMATIC_REVOKE_ATTEMPTS = 20;
const REVOKE_BACKOFF_BASE_MS = 15 * 60 * 1000;
const REVOKE_BACKOFF_MAX_MS = 24 * 60 * 60 * 1000;

const ENCRYPTION_KEY_BYTES = 32;

/** The key is there and is one AES-256 takes: 32 bytes as base64. */
function encryptionKeyWorks() {
  try {
    return atob(process.env.ENCRYPTION_KEY?.trim() ?? "").length === ENCRYPTION_KEY_BYTES;
  } catch {
    return false;
  }
}

/**
 * Both OAuth client values, a working key that encrypts the stored token, and the backend address
 * Google returns the sign-in to must be set.
 */
export function googleDriveConfigured() {
  return Boolean(
    process.env.GOOGLE_DRIVE_CLIENT_ID?.trim() &&
      process.env.GOOGLE_DRIVE_CLIENT_SECRET?.trim() &&
      encryptionKeyWorks() &&
      process.env.CONVEX_SITE_URL?.trim()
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

async function revokeQueued(ctx: QueryCtx | MutationCtx) {
  return (await ctx.db.query("googleDriveRevocations").first()) !== null;
}

function signInInFlight(row: Doc<"googleDriveOAuthStates">, now: number) {
  return row.consumedAt !== undefined && now - row.consumedAt < SIGN_IN_IN_FLIGHT_MS;
}

export const connectionStateValidator = v.union(
  v.literal("not_configured"),
  v.literal("not_connected"),
  v.literal("needs_reconnect"),
  v.literal("revoke_pending"),
  v.literal("connected")
);

/** What a scan can rely on: configured, connected, or the reason it cannot run. */
export async function googleDriveConnectionState(ctx: QueryCtx | MutationCtx) {
  if (!googleDriveConfigured()) {
    return "not_configured" as const;
  }
  // A queued revoke comes first, even while connected: Google revokes a user's whole grant, so
  // revoking an old grant of the connected account can cut off the one in use.
  if (await revokeQueued(ctx)) {
    return "revoke_pending" as const;
  }
  const connection = await loadGoogleDriveConnection(ctx);
  if (connection?.status === "connected") {
    return "connected" as const;
  }
  return connection?.status === "needs_reconnect"
    ? ("needs_reconnect" as const)
    : ("not_connected" as const);
}

function connectedAccount(connection: Doc<"googleDriveConnections"> | null) {
  return connection?.status === "connected" ? connection.accountEmail : undefined;
}

/** Only what this server made: another one's is not the CRM's here, whoever copied the row. */
export const tempDocsMadeHere = (
  rows: OrderedQuery<NamedTableInfo<DataModel, "passportNameScanTempDocs">>
) => rows.filter((q) => q.or(...ownMarks().map((mark) => q.eq(q.field("server"), mark))));

/**
 * One account's temporary Docs an Admin must delete by hand: every Doc of an account the CRM is
 * not connected as, only those cleanup gave up on for the connected account, and on live also those
 * with another mark, which are from an address live had before. Bounded.
 */
function manualTempDocs(ctx: QueryCtx | MutationCtx, accountEmail: string, connected: boolean) {
  const isLive = serverKind() === "live";
  return ctx.db
    .query("passportNameScanTempDocs")
    .withIndex("by_accountEmail_and_exhausted_and_nextAttemptAt", (q) =>
      q.eq("accountEmail", accountEmail)
    )
    .filter((q) => {
      const isOwn = q.or(...ownMarks().map((mark) => q.eq(q.field("server"), mark)));
      return q.or(
        q.and(isOwn, q.or(!connected, q.eq(q.field("exhausted"), true))),
        q.and(isLive, q.not(isOwn))
      );
    })
    .take(TEMP_DOCS_COUNTED);
}

/** The next account, in index order, with any temporary Doc recorded. */
async function nextTempDocAccount(ctx: QueryCtx, after: string | undefined) {
  const row = await ctx.db
    .query("passportNameScanTempDocs")
    .withIndex("by_accountEmail_and_exhausted_and_nextAttemptAt", (q) =>
      after === undefined ? q : q.gt("accountEmail", after)
    )
    .first();
  return row?.accountEmail;
}

/**
 * Temporary OCR Docs an Admin must delete in Drive, per account. Walks the index one account at
 * a time, so the read is bounded in accounts and in Docs per account.
 */
async function leftoverTempDocs(ctx: QueryCtx, connection: Doc<"googleDriveConnections"> | null) {
  const deletableWith = connectedAccount(connection);
  const leftovers: Array<{
    accountEmail: string;
    connected: boolean;
    count: number;
    more: boolean;
  }> = [];
  let accountEmail: string | undefined;
  for (let index = 0; index < LEFTOVER_ACCOUNTS_SHOWN; index += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: each account starts where the last ended in the index.
    accountEmail = await nextTempDocAccount(ctx, accountEmail);
    if (accountEmail === undefined) {
      break;
    }
    const connected = accountEmail === deletableWith;
    const count = (await manualTempDocs(ctx, accountEmail, connected)).length;
    if (count > 0) {
      leftovers.push({ accountEmail, connected, count, more: count >= TEMP_DOCS_COUNTED });
    }
  }
  return leftovers;
}

export const getConnectionStatus = query({
  args: {},
  handler: async (ctx) => {
    await requireOperationalAdmin(ctx);
    const [state, connection, queued, byHand, signIns] = await Promise.all([
      googleDriveConnectionState(ctx),
      loadGoogleDriveConnection(ctx),
      ctx.db.query("googleDriveRevocations").take(REVOCATIONS_COUNTED),
      ctx.db
        .query("googleDriveRevocations")
        .withIndex("by_exhausted_and_nextAttemptAt", (q) => q.eq("exhausted", true))
        .take(MANUAL_REVOCATIONS_SHOWN),
      ctx.db.query("googleDriveOAuthStates").take(SIGN_IN_ROWS_READ),
    ]);
    const now = Date.now();
    // A disconnected row has forgotten its account; only a kept account is described.
    const account = connection?.status === "disconnected" ? null : connection;
    const connectedBy = account?.connectedBy
      ? await ctx.db.get("staffUsers", account.connectedBy)
      : null;
    return {
      accountEmail: account?.accountEmail,
      connectedAt: account?.connectedAt,
      connectedByName: connectedBy ? connectedBy.name || connectedBy.email : undefined,
      leftoverPassports: await passportsToDeleteByHand(ctx, connection),
      leftoverTempDocs: await leftoverTempDocs(ctx, connection),
      manualRevocations: byHand.map((row) => ({ accountEmail: row.accountEmail, id: row._id })),
      pendingRevocations: queued.length,
      scopes: account?.scopes,
      signInInProgress: signIns.some((row) => signInInFlight(row, now)),
      state,
    };
  },
  returns: v.object({
    accountEmail: v.optional(v.string()),
    connectedAt: v.optional(v.number()),
    connectedByName: v.optional(v.string()),
    /**
     * Passport files and folders of trips the CRM is done with and may not delete itself (ADR 0023):
     * somebody else put them there, or they are in an account that is no longer connected.
     */
    leftoverPassports: v.array(
      v.object({
        accountEmail: v.string(),
        connected: v.boolean(),
        files: v.array(
          v.object({
            driveFileId: v.string(),
            kind: v.union(v.literal("file"), v.literal("folder")),
          })
        ),
        /** Not on live: why nobody may delete these from here. The screen then offers nothing else. */
        leaveThem: v.optional(v.string()),
        /** Another server made these: its address, or "live". This one never deletes them. */
        madeBy: v.optional(v.string()),
        /** More are waiting than are listed. */
        more: v.boolean(),
      })
    ),
    /**
     * Temporary OCR Docs an Admin deletes in Drive, per account: left in an account that is no
     * longer connected, or (`connected`) ones Drive refused to delete on every automatic try.
     */
    leftoverTempDocs: v.array(
      v.object({
        accountEmail: v.string(),
        connected: v.boolean(),
        count: v.number(),
        /** More than `count` are recorded. */
        more: v.boolean(),
      })
    ),
    /** Grants whose automatic revoke retries ran out: an Admin revokes them at Google. */
    manualRevocations: v.array(
      v.object({ accountEmail: v.optional(v.string()), id: v.id("googleDriveRevocations") })
    ),
    /** Grants still waiting for Google to confirm a revoke; connecting waits for them. */
    pendingRevocations: v.number(),
    scopes: v.optional(v.array(v.string())),
    signInInProgress: v.boolean(),
    state: connectionStateValidator,
  }),
});

/**
 * An exact Admin says they deleted one account's leftover temporary Docs in Drive, so their
 * records are cleared: all of them for an account the CRM is not connected as, and only the ones
 * cleanup gave up on for the connected account (the cleanup job still owns the rest). Bounded
 * per press; any left stay listed.
 */
export const clearLeftoverTempDocs = mutation({
  args: { accountEmail: v.string() },
  handler: async (ctx, args) => {
    await requireOperationalAdmin(ctx);
    const connected = connectedAccount(await loadGoogleDriveConnection(ctx)) === args.accountEmail;
    const rows = await manualTempDocs(ctx, args.accountEmail, connected);
    await Promise.all(rows.map((row) => ctx.db.delete("passportNameScanTempDocs", row._id)));
    return { cleared: rows.length };
  },
  returns: v.object({ cleared: v.number() }),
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

/**
 * Starts a sign-in, or says why one cannot start. An unconsumed earlier sign-in is replaced:
 * its callback then finds no state and never reaches Google.
 */
export const beginSignIn = internalMutation({
  args: { staffId: v.id("staffUsers"), stateDigest: v.string() },
  handler: async (ctx, args) => {
    const connection = await loadGoogleDriveConnection(ctx);
    if (connection?.status === "connected") {
      return { ok: false as const, reason: "connected" as const };
    }
    if (await revokeQueued(ctx)) {
      return { ok: false as const, reason: "revoke_pending" as const };
    }
    const now = Date.now();
    const signIns = await ctx.db.query("googleDriveOAuthStates").take(SIGN_IN_ROWS_READ);
    if (signIns.some((row) => signInInFlight(row, now))) {
      return { ok: false as const, reason: "sign_in_in_progress" as const };
    }
    await Promise.all(signIns.map((row) => ctx.db.delete("googleDriveOAuthStates", row._id)));
    await ctx.db.insert("googleDriveOAuthStates", {
      createdAt: now,
      expiresAt: now + OAUTH_STATE_TTL_MS,
      generation: connection?.generation ?? 0,
      staffId: args.staffId,
      stateDigest: args.stateDigest,
    });
    return { ok: true as const };
  },
  returns: v.union(
    v.object({ ok: v.literal(true) }),
    v.object({
      ok: v.literal(false),
      reason: v.union(
        v.literal("connected"),
        v.literal("revoke_pending"),
        v.literal("sign_in_in_progress")
      ),
    })
  ),
});

function isActiveExactAdmin(staff: Doc<"staffUsers"> | null) {
  return Boolean(
    staff?.active && staff.roles.includes("Admin") && !isExternalTourManagerStaff(staff)
  );
}

/**
 * Consumes a callback's state. A state works once: a consumed state is never accepted again. A
 * refused or code-less callback deletes the state; an accepted one keeps it, marked consumed,
 * until `settleSignIn` or `releaseSignIn` ends the sign-in.
 */
export const consumeOAuthState = internalMutation({
  args: { hasCode: v.boolean(), stateDigest: v.string() },
  handler: async (ctx, args) => {
    const record = await ctx.db
      .query("googleDriveOAuthStates")
      .withIndex("by_stateDigest", (q) => q.eq("stateDigest", args.stateDigest))
      .unique();
    const fresh = record && record.consumedAt === undefined ? record : null;
    const staff = fresh ? await ctx.db.get("staffUsers", fresh.staffId) : null;
    const now = Date.now();
    const check = checkOAuthState(fresh, { boundStaffIsAdmin: isActiveExactAdmin(staff), now });
    if (!(check.ok && fresh && args.hasCode)) {
      if (fresh) {
        await ctx.db.delete("googleDriveOAuthStates", fresh._id);
      }
      return check.ok ? { ok: false as const, reason: "denied" as const } : check;
    }
    await ctx.db.patch("googleDriveOAuthStates", fresh._id, { consumedAt: now });
    return { ok: true as const, signInId: fresh._id };
  },
  returns: v.union(
    v.object({ ok: v.literal(true), signInId: v.id("googleDriveOAuthStates") }),
    v.object({
      ok: v.literal(false),
      reason: v.union(
        v.literal("admin_changed"),
        v.literal("denied"),
        v.literal("expired_state"),
        v.literal("unknown_state")
      ),
    })
  ),
});

/** Ends a consumed sign-in that never obtained a grant. */
export const releaseSignIn = internalMutation({
  args: { signInId: v.id("googleDriveOAuthStates") },
  handler: async (ctx, args) => {
    if (await ctx.db.get("googleDriveOAuthStates", args.signInId)) {
      await ctx.db.delete("googleDriveOAuthStates", args.signInId);
    }
    return null;
  },
  returns: v.null(),
});

async function queueRevocation(
  ctx: MutationCtx,
  input: {
    accountEmail?: string;
    encryptedRefreshToken: string;
    reason: "disconnected" | "refused_grant";
  }
) {
  const now = Date.now();
  return await ctx.db.insert("googleDriveRevocations", {
    ...input,
    attempts: 0,
    createdAt: now,
    exhausted: false,
    nextAttemptAt: now,
  });
}

type SignInRefusal = "account_unknown" | "admin_changed" | "missing_scopes" | "superseded";

async function signInRefusal(
  ctx: MutationCtx,
  signIn: Doc<"googleDriveOAuthStates"> | null,
  args: { accountEmail?: string; refusal?: "account_unknown" | "missing_scopes" }
): Promise<SignInRefusal | null> {
  if (args.refusal) {
    return args.refusal;
  }
  if (!signIn?.consumedAt) {
    return "superseded";
  }
  if (!isActiveExactAdmin(await ctx.db.get("staffUsers", signIn.staffId))) {
    return "admin_changed";
  }
  const connection = await loadGoogleDriveConnection(ctx);
  if (
    (connection?.generation ?? 0) !== signIn.generation ||
    connection?.status === "connected" ||
    (await revokeQueued(ctx))
  ) {
    return "superseded";
  }
  return args.accountEmail ? null : "account_unknown";
}

/**
 * Records a sign-in's outcome once Google has issued a grant, and ends the sign-in. The grant is
 * stored only when nothing refused it, the starting Admin is still an active exact Admin, the
 * connection is at the generation the sign-in started from, and no revoke is queued. Any other
 * grant goes to the revoke queue in the same transaction; the caller then tries the revoke.
 */
export const settleSignIn = internalMutation({
  args: {
    accountEmail: v.optional(v.string()),
    encryptedRefreshToken: v.string(),
    refusal: v.optional(v.union(v.literal("account_unknown"), v.literal("missing_scopes"))),
    scopes: v.array(v.string()),
    signInId: v.id("googleDriveOAuthStates"),
  },
  handler: async (ctx, args) => {
    const signIn = await ctx.db.get("googleDriveOAuthStates", args.signInId);
    const refusal = await signInRefusal(ctx, signIn, args);
    if (signIn) {
      await ctx.db.delete("googleDriveOAuthStates", signIn._id);
    }
    if (refusal || !(signIn && args.accountEmail)) {
      const revocationId = await queueRevocation(ctx, {
        accountEmail: args.accountEmail,
        encryptedRefreshToken: args.encryptedRefreshToken,
        reason: "refused_grant",
      });
      return { outcome: refusal ?? ("superseded" as const), revocationId, saved: false as const };
    }
    const connection = await loadGoogleDriveConnection(ctx);
    const fields = {
      accountEmail: args.accountEmail,
      connectedAt: Date.now(),
      connectedBy: signIn.staffId,
      encryptedRefreshToken: args.encryptedRefreshToken,
      generation: (connection?.generation ?? 0) + 1,
      key: CONNECTION_KEY,
      scopes: args.scopes,
      status: "connected" as const,
    };
    if (connection) {
      await ctx.db.replace("googleDriveConnections", connection._id, fields);
    } else {
      await ctx.db.insert("googleDriveConnections", fields);
    }
    // Trips that have not ended get a folder in this account, and waiting work goes on.
    await ctx.scheduler.runAfter(0, internal.crm.tripPassportFolders.moveToAccount, {
      cursor: null,
    });
    return { saved: true as const };
  },
  returns: v.union(
    v.object({ saved: v.literal(true) }),
    v.object({
      outcome: v.union(
        v.literal("account_unknown"),
        v.literal("admin_changed"),
        v.literal("missing_scopes"),
        v.literal("superseded")
      ),
      revocationId: v.id("googleDriveRevocations"),
      saved: v.literal(false),
    })
  ),
});

/** For server-side actions only: the encrypted refresh token, never sent to a browser. */
export const getConnectionSecret = internalQuery({
  args: {},
  handler: async (ctx) => {
    const connection = await loadGoogleDriveConnection(ctx);
    if (
      !(connection?.accountEmail && connection.encryptedRefreshToken) ||
      connection.status === "disconnected"
    ) {
      return null;
    }
    return {
      accountEmail: connection.accountEmail,
      encryptedRefreshToken: connection.encryptedRefreshToken,
      generation: connection.generation,
      status: connection.status,
    };
  },
  returns: v.union(
    v.object({
      accountEmail: v.string(),
      encryptedRefreshToken: v.string(),
      generation: v.number(),
      status: v.union(v.literal("connected"), v.literal("needs_reconnect")),
    }),
    v.null()
  ),
});

/**
 * Google refused the refresh token (`invalid_grant`): an Admin must connect again. Only the
 * generation that failed is marked; a newer connection is left alone.
 */
export const markNeedsReconnect = internalMutation({
  args: { generation: v.number() },
  handler: async (ctx, args) => {
    const connection = await loadGoogleDriveConnection(ctx);
    if (connection?.status === "connected" && connection.generation === args.generation) {
      await ctx.db.patch("googleDriveConnections", connection._id, {
        generation: connection.generation + 1,
        needsReconnectSince: Date.now(),
        status: "needs_reconnect",
      });
    }
    return null;
  },
  returns: v.null(),
});

/**
 * Disconnects at once: scans stop, the connection forgets the account, and its grant moves to
 * the revoke queue. Returns the queued grant for an immediate revoke attempt.
 */
export const beginDisconnect = internalMutation({
  args: {},
  handler: async (ctx) => {
    const connection = await loadGoogleDriveConnection(ctx);
    if (!connection || connection.status === "disconnected") {
      return null;
    }
    const { encryptedRefreshToken } = connection;
    const revocationId = encryptedRefreshToken
      ? await queueRevocation(ctx, {
          accountEmail: connection.accountEmail,
          encryptedRefreshToken,
          reason: "disconnected",
        })
      : null;
    await ctx.db.replace("googleDriveConnections", connection._id, {
      generation: connection.generation + 1,
      key: CONNECTION_KEY,
      status: "disconnected",
    });
    return revocationId && encryptedRefreshToken ? { encryptedRefreshToken, revocationId } : null;
  },
  returns: v.union(
    v.null(),
    v.object({
      encryptedRefreshToken: v.string(),
      revocationId: v.id("googleDriveRevocations"),
    })
  ),
});

/** Records one revoke attempt: the row goes once Google confirms, else it backs off. */
export const settleRevocation = internalMutation({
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
      exhausted: attempts >= MAX_AUTOMATIC_REVOKE_ATTEMPTS,
      lastAttemptAt: now,
      nextAttemptAt: nextRevokeAttemptAt(attempts, now),
    });
    return null;
  },
  returns: v.null(),
});

/**
 * Grants to try revoking now. The automatic job selects only eligible rows (not exhausted, due)
 * through the index before taking its bounded batch, so exhausted or backed-off rows never fill
 * it. An Admin's Retry takes any row, exhausted ones included.
 */
export const pendingRevocations = internalQuery({
  args: { adminRetry: v.boolean(), now: v.number() },
  handler: async (ctx, args) => {
    const rows = args.adminRetry
      ? await ctx.db.query("googleDriveRevocations").take(REVOCATION_BATCH)
      : await ctx.db
          .query("googleDriveRevocations")
          .withIndex("by_exhausted_and_nextAttemptAt", (q) =>
            q.eq("exhausted", false).lte("nextAttemptAt", args.now)
          )
          .take(REVOCATION_BATCH);
    return rows.map((row) => ({
      encryptedRefreshToken: row.encryptedRefreshToken,
      revocationId: row._id,
    }));
  },
  returns: v.array(
    v.object({
      encryptedRefreshToken: v.string(),
      revocationId: v.id("googleDriveRevocations"),
    })
  ),
});
