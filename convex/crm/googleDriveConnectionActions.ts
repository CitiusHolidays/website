"use node";

import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import { action, internalAction } from "../_generated/server";
import { EncryptionConfigurationError } from "../lib/encryption";
import { googleDriveConfigured } from "./googleDriveConnection";
import {
  buildAuthorizationUrl,
  exchangeAuthorizationCode,
  GOOGLE_DRIVE_CALLBACK_PATH,
  GoogleDriveError,
  getAccountEmail,
  missingGrantedScopes,
  refreshAccessToken,
  revokeToken,
} from "./lib/googleDriveApi";
import { newOAuthStateToken, oauthStateDigest } from "./lib/googleDriveOAuthState";
import { decryptRefreshToken, encryptRefreshToken } from "./lib/googleDriveTokenCrypto";

/**
 * Connecting and disconnecting the CRM Google account (ADR 0021). Exact Admins only. The
 * refresh token is encrypted with ENCRYPTION_KEY before it is stored and is never returned. A
 * grant is deleted only after Google confirms its revoke; until then it waits, encrypted, for a
 * retry by an Admin or the Google Drive maintenance job.
 */

const NOT_CONFIGURED = "Google Drive is not set up for this CRM yet.";
const TRAILING_SLASHES = /\/+$/;

function oauthClient() {
  const clientId = process.env.GOOGLE_DRIVE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_DRIVE_CLIENT_SECRET?.trim();
  const siteUrl = process.env.CONVEX_SITE_URL?.trim();
  if (!(googleDriveConfigured() && clientId && clientSecret && siteUrl)) {
    return null;
  }
  return {
    clientId,
    clientSecret,
    redirectUri: `${siteUrl.replace(TRAILING_SLASHES, "")}${GOOGLE_DRIVE_CALLBACK_PATH}`,
  };
}

export type DriveTokenFailure =
  | "google_unavailable"
  | "needs_reconnect"
  | "not_configured"
  | "not_connected"
  | "unexpected_error";

type ConnectionSecret = {
  connectionId: Id<"googleDriveConnections">;
  encryptedRefreshToken: string;
  revision: number;
  status: "connected" | "needs_reconnect" | "revoke_pending";
} | null;

/**
 * A fresh access token for the connected CRM account. A refresh Google refuses marks exactly the
 * connection revision that was read for reconnecting, never a newer one.
 */
export async function driveAccessToken(
  ctx: ActionCtx
): Promise<{ ok: true; token: string } | { failure: DriveTokenFailure; ok: false }> {
  const client = oauthClient();
  if (!client) {
    return { failure: "not_configured", ok: false };
  }
  const secret: ConnectionSecret = await ctx.runQuery(
    internal.crm.googleDriveConnection.getConnectionSecret,
    {}
  );
  if (!secret || secret.status === "revoke_pending") {
    return { failure: "not_connected", ok: false };
  }
  if (secret.status === "needs_reconnect") {
    return { failure: "needs_reconnect", ok: false };
  }
  try {
    const token = await refreshAccessToken(fetch, {
      clientId: client.clientId,
      clientSecret: client.clientSecret,
      refreshToken: decryptRefreshToken(secret.encryptedRefreshToken),
    });
    return { ok: true, token };
  } catch (error) {
    if (error instanceof EncryptionConfigurationError) {
      return { failure: "not_configured", ok: false };
    }
    if (error instanceof GoogleDriveError && error.code === "invalid_grant") {
      await ctx.runMutation(internal.crm.googleDriveConnection.markNeedsReconnect, {
        connectionId: secret.connectionId,
        revision: secret.revision,
      });
      return { failure: "needs_reconnect", ok: false };
    }
    if (error instanceof GoogleDriveError && error.code === "google_unavailable") {
      return { failure: "google_unavailable", ok: false };
    }
    return { failure: "unexpected_error", ok: false };
  }
}

async function revokeEncrypted(encryptedRefreshToken: string) {
  try {
    return await revokeToken(fetch, decryptRefreshToken(encryptedRefreshToken));
  } catch {
    return false;
  }
}

/**
 * One pass over grants waiting for a revoke: a pending disconnect and up to a batch of earlier
 * grants. `includeNotDue` (an Admin's Retry) ignores the backoff and the automatic attempt limit.
 */
export async function revokePendingGrants(ctx: ActionCtx, includeNotDue: boolean) {
  const pending: {
    disconnect: {
      connectionId: Id<"googleDriveConnections">;
      encryptedRefreshToken: string;
      revision: number;
    } | null;
    queued: Array<{ encryptedRefreshToken: string; id: Id<"googleDriveRevocations"> }>;
  } = await ctx.runQuery(internal.crm.googleDriveConnection.pendingRevocations, {
    includeNotDue,
    now: Date.now(),
  });
  // Each grant is independent: revoke and settle them together (the batch is small and bounded).
  const settleDisconnect = async () => {
    if (!pending.disconnect) {
      return [];
    }
    const { encryptedRefreshToken, ...target } = pending.disconnect;
    const done = await revokeEncrypted(encryptedRefreshToken);
    await ctx.runMutation(internal.crm.googleDriveConnection.settleDisconnect, {
      ...target,
      revoked: done,
    });
    return [done];
  };
  const settleQueued = pending.queued.map(async (row) => {
    const done = await revokeEncrypted(row.encryptedRefreshToken);
    await ctx.runMutation(internal.crm.googleDriveConnection.settleQueuedRevocation, {
      revocationId: row.id,
      revoked: done,
    });
    return done;
  });
  const [disconnected, queued] = await Promise.all([settleDisconnect(), Promise.all(settleQueued)]);
  const outcomes = [...disconnected, ...queued];
  return { attempted: outcomes.length, revoked: outcomes.filter(Boolean).length };
}

export const startConnection = action({
  args: {},
  handler: async (ctx): Promise<{ authorizationUrl: string }> => {
    const staffId: Id<"staffUsers"> | null = await ctx.runQuery(
      internal.crm.googleDriveConnection.requireConnectionAdmin,
      {}
    );
    if (!staffId) {
      throw new ConvexError("FORBIDDEN");
    }
    const client = oauthClient();
    if (!client) {
      throw new ConvexError(NOT_CONFIGURED);
    }
    const state = newOAuthStateToken();
    await ctx.runMutation(internal.crm.googleDriveConnection.recordOAuthState, {
      staffId,
      stateDigest: await oauthStateDigest(state),
    });
    return { authorizationUrl: buildAuthorizationUrl({ ...client, state }) };
  },
  returns: v.object({ authorizationUrl: v.string() }),
});

type CallbackOutcome =
  | "connected"
  | "denied"
  | "expired"
  | "forbidden"
  | "google_error"
  | "missing_scopes"
  | "not_configured"
  | "superseded";

type StateCheck =
  | {
      expectedConnectionId?: Id<"googleDriveConnections">;
      expectedRevision?: number;
      ok: true;
      staffId: Id<"staffUsers">;
    }
  | { ok: false; reason: "admin_changed" | "expired_state" | "unknown_state" };

type SaveOutcome =
  | { saved: true }
  | { reason: "admin_changed" | "superseded"; revokeFreshGrant: boolean; saved: false };

const callbackOutcomeValidator = v.union(
  v.literal("connected"),
  v.literal("denied"),
  v.literal("expired"),
  v.literal("forbidden"),
  v.literal("google_error"),
  v.literal("missing_scopes"),
  v.literal("not_configured"),
  v.literal("superseded")
);

/** Revokes a grant the CRM will not keep; if Google does not confirm, queues it for retrying. */
async function discardFreshGrant(
  ctx: ActionCtx,
  grant: { accountEmail: string; refreshToken: string }
) {
  if (await revokeToken(fetch, grant.refreshToken)) {
    return;
  }
  await ctx.runMutation(internal.crm.googleDriveConnection.queueRevocation, {
    accountEmail: grant.accountEmail,
    encryptedRefreshToken: encryptRefreshToken(grant.refreshToken),
    reason: "refused_grant",
  });
}

/**
 * Runs from the OAuth callback route. The state is consumed first, so a replayed or expired
 * callback never reaches Google. The grant is stored only if the starting Admin is still an
 * active exact Admin and the connection has not changed since the sign-in started; otherwise the
 * fresh grant is revoked. Returns a content-free outcome for the redirect.
 */
export const completeConnection = internalAction({
  args: {
    code: v.optional(v.string()),
    googleError: v.optional(v.string()),
    state: v.string(),
  },
  handler: async (ctx, args): Promise<CallbackOutcome> => {
    const check: StateCheck = await ctx.runMutation(
      internal.crm.googleDriveConnection.consumeOAuthState,
      {
        stateDigest: await oauthStateDigest(args.state),
      }
    );
    if (!check.ok) {
      return check.reason === "expired_state" ? "expired" : "forbidden";
    }
    if (args.googleError || !args.code) {
      return "denied";
    }
    const client = oauthClient();
    if (!client) {
      return "not_configured";
    }
    try {
      const grant = await exchangeAuthorizationCode(fetch, { ...client, code: args.code });
      if (missingGrantedScopes(grant.scopes).length > 0) {
        await revokeToken(fetch, grant.refreshToken);
        return "missing_scopes";
      }
      const accountEmail = await getAccountEmail(fetch, grant.accessToken);
      const saved: SaveOutcome = await ctx.runMutation(
        internal.crm.googleDriveConnection.saveConnection,
        {
          accountEmail,
          encryptedRefreshToken: encryptRefreshToken(grant.refreshToken),
          expectedConnectionId: check.expectedConnectionId,
          expectedRevision: check.expectedRevision,
          scopes: grant.scopes,
          staffId: check.staffId,
        }
      );
      if (saved.saved) {
        return "connected";
      }
      if (saved.revokeFreshGrant) {
        await discardFreshGrant(ctx, { accountEmail, refreshToken: grant.refreshToken });
      }
      return saved.reason === "admin_changed" ? "forbidden" : "superseded";
    } catch (error) {
      if (error instanceof EncryptionConfigurationError) {
        return "not_configured";
      }
      if (error instanceof GoogleDriveError) {
        console.error(`Google Drive connection failed: ${error.code}`);
        return "google_error";
      }
      throw error;
    }
  },
  returns: callbackOutcomeValidator,
});

async function requireAdmin(ctx: ActionCtx) {
  const staffId: Id<"staffUsers"> | null = await ctx.runQuery(
    internal.crm.googleDriveConnection.requireConnectionAdmin,
    {}
  );
  if (!staffId) {
    throw new ConvexError("FORBIDDEN");
  }
}

/**
 * Disconnects the CRM account. Scans stop at once (`revoke_pending`); the stored grant is deleted
 * only when Google confirms the revoke. Calling it again retries a pending revoke.
 */
export const disconnect = action({
  args: {},
  handler: async (ctx): Promise<{ revoked: boolean }> => {
    await requireAdmin(ctx);
    const pending: {
      connectionId: Id<"googleDriveConnections">;
      encryptedRefreshToken: string;
      revision: number;
    } | null = await ctx.runMutation(internal.crm.googleDriveConnection.beginDisconnect, {});
    if (!pending) {
      return { revoked: true };
    }
    const revoked = await revokeEncrypted(pending.encryptedRefreshToken);
    await ctx.runMutation(internal.crm.googleDriveConnection.settleDisconnect, {
      connectionId: pending.connectionId,
      revision: pending.revision,
      revoked,
    });
    return { revoked };
  },
  returns: v.object({ revoked: v.boolean() }),
});

/** An Admin's Retry: tries every grant still waiting for Google to confirm its revoke. */
export const retryRevocations = action({
  args: {},
  handler: async (ctx): Promise<{ attempted: number; revoked: number }> => {
    await requireAdmin(ctx);
    return await revokePendingGrants(ctx, true);
  },
  returns: v.object({ attempted: v.number(), revoked: v.number() }),
});
