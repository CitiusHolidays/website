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
 * refresh token is encrypted with ENCRYPTION_KEY before it is stored and is never returned. Every
 * grant the CRM will not keep goes through one revoke queue (see `googleDriveConnection`) and is
 * deleted only after Google confirms the revoke.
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

export interface DriveToken {
  /** The account the token acts as; temporary Docs are recorded against it. */
  accountEmail: string;
  generation: number;
  ok: true;
  token: string;
}

interface ConnectionSecret {
  accountEmail: string;
  encryptedRefreshToken: string;
  generation: number;
  status: "connected" | "needs_reconnect";
}

/**
 * A fresh access token for the connected CRM account. A refresh Google refuses marks exactly the
 * connection generation that was read for reconnecting, never a newer one.
 */
export async function driveAccessToken(
  ctx: ActionCtx
): Promise<DriveToken | { failure: DriveTokenFailure; ok: false }> {
  const client = oauthClient();
  if (!client) {
    return { failure: "not_configured", ok: false };
  }
  const secret: ConnectionSecret | null = await ctx.runQuery(
    internal.crm.googleDriveConnection.getConnectionSecret,
    {}
  );
  if (!secret) {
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
    return { accountEmail: secret.accountEmail, generation: secret.generation, ok: true, token };
  } catch (error) {
    if (error instanceof EncryptionConfigurationError) {
      return { failure: "not_configured", ok: false };
    }
    if (error instanceof GoogleDriveError && error.code === "invalid_grant") {
      await ctx.runMutation(internal.crm.googleDriveConnection.markNeedsReconnect, {
        generation: secret.generation,
      });
      return { failure: "needs_reconnect", ok: false };
    }
    if (error instanceof GoogleDriveError && error.code === "google_unavailable") {
      return { failure: "google_unavailable", ok: false };
    }
    return { failure: "unexpected_error", ok: false };
  }
}

interface QueuedGrant {
  encryptedRefreshToken: string;
  revocationId: Id<"googleDriveRevocations">;
}

/**
 * One revoke attempt for one queued grant, recorded whatever Google says. Null when nothing was
 * attempted: without ENCRYPTION_KEY the grant cannot be read, nothing reaches Google, and the row
 * keeps its attempts and schedule.
 */
async function tryRevocation(ctx: ActionCtx, grant: QueuedGrant) {
  let revoked = false;
  try {
    revoked = await revokeToken(fetch, decryptRefreshToken(grant.encryptedRefreshToken));
  } catch (error) {
    if (error instanceof EncryptionConfigurationError) {
      return null;
    }
    revoked = false;
  }
  await ctx.runMutation(internal.crm.googleDriveConnection.settleRevocation, {
    revocationId: grant.revocationId,
    revoked,
  });
  return revoked;
}

async function attemptRevocation(ctx: ActionCtx, grant: QueuedGrant) {
  return (await tryRevocation(ctx, grant)) === true;
}

/**
 * One pass over the revoke queue. The automatic job takes eligible rows only; an Admin's Retry
 * (`adminRetry`) takes any, so a grant revoked by hand at Google clears (Google answers 400).
 */
export async function revokePendingGrants(ctx: ActionCtx, adminRetry: boolean) {
  const pending: QueuedGrant[] = await ctx.runQuery(
    internal.crm.googleDriveConnection.pendingRevocations,
    { adminRetry, now: Date.now() }
  );
  // Each grant is independent and the batch is small and bounded.
  const outcomes = await Promise.all(pending.map((grant) => tryRevocation(ctx, grant)));
  return {
    attempted: outcomes.filter((outcome) => outcome !== null).length,
    notConfigured: outcomes.some((outcome) => outcome === null),
    revoked: outcomes.filter((outcome) => outcome === true).length,
  };
}

const SIGN_IN_REFUSALS = {
  connected: "Google Drive is already connected. Disconnect it before connecting an account.",
  revoke_pending:
    "Still finishing the disconnect from Google. Retry removing access, or revoke the CRM's access at myaccount.google.com/permissions, then connect again.",
  sign_in_in_progress: "A Google sign-in is still finishing. Try again in a few minutes.",
} as const;

type SignInStart =
  | { ok: true }
  | { ok: false; reason: "connected" | "revoke_pending" | "sign_in_in_progress" };

export const startConnection = action({
  args: {},
  handler: async (ctx): Promise<{ authorizationUrl: string }> => {
    const staffId = await requireAdmin(ctx);
    const client = oauthClient();
    if (!client) {
      throw new ConvexError(NOT_CONFIGURED);
    }
    const state = newOAuthStateToken();
    const started: SignInStart = await ctx.runMutation(
      internal.crm.googleDriveConnection.beginSignIn,
      { staffId, stateDigest: await oauthStateDigest(state) }
    );
    if (!started.ok) {
      throw new ConvexError(SIGN_IN_REFUSALS[started.reason]);
    }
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
  | { ok: true; signInId: Id<"googleDriveOAuthStates"> }
  | { ok: false; reason: "admin_changed" | "denied" | "expired_state" | "unknown_state" };

type SettleOutcome =
  | { saved: true }
  | {
      outcome: "account_unknown" | "admin_changed" | "missing_scopes" | "superseded";
      revocationId: Id<"googleDriveRevocations">;
      saved: false;
    };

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

const REFUSED_OUTCOME = {
  account_unknown: "google_error",
  admin_changed: "forbidden",
  missing_scopes: "missing_scopes",
  superseded: "superseded",
} as const;

function stateRefusalOutcome(reason: Extract<StateCheck, { ok: false }>["reason"]) {
  if (reason === "expired_state") {
    return "expired" as const;
  }
  return reason === "denied" ? ("denied" as const) : ("forbidden" as const);
}

/** Google's account email for a fresh grant, or undefined when the lookup fails. */
async function accountEmailOf(accessToken: string) {
  try {
    return await getAccountEmail(fetch, accessToken);
  } catch {
    // Without an account the grant is refused, and the caller queues it for revoking.
  }
}

/**
 * Runs from the OAuth callback route. The state is consumed first, so a replayed, expired or
 * superseded callback never reaches Google. Once Google issues a grant, the grant is either
 * stored or refused, and every refused grant goes through the durable revoke queue. Returns a
 * content-free outcome for the redirect.
 */
export const completeConnection = internalAction({
  args: {
    code: v.optional(v.string()),
    googleError: v.optional(v.string()),
    state: v.string(),
  },
  handler: async (ctx, args): Promise<CallbackOutcome> => {
    const client = oauthClient();
    if (!client) {
      return "not_configured";
    }
    const check: StateCheck = await ctx.runMutation(
      internal.crm.googleDriveConnection.consumeOAuthState,
      {
        hasCode: Boolean(args.code && !args.googleError),
        stateDigest: await oauthStateDigest(args.state),
      }
    );
    if (!check.ok) {
      return stateRefusalOutcome(check.reason);
    }
    const release = () =>
      ctx.runMutation(internal.crm.googleDriveConnection.releaseSignIn, {
        signInId: check.signInId,
      });
    let grant: { accessToken: string; refreshToken: string; scopes: string[] };
    try {
      grant = await exchangeAuthorizationCode(fetch, { ...client, code: args.code ?? "" });
    } catch (error) {
      await release();
      console.error(
        `Google Drive connection failed: ${error instanceof GoogleDriveError ? error.code : "unexpected"}`
      );
      return "google_error";
    }
    let encryptedRefreshToken: string;
    try {
      encryptedRefreshToken = encryptRefreshToken(grant.refreshToken);
    } catch {
      // Without the key the grant cannot be queued, so revoke it directly, best effort.
      await revokeToken(fetch, grant.refreshToken);
      await release();
      return "not_configured";
    }
    const missingScopes = missingGrantedScopes(grant.scopes).length > 0;
    const accountEmail = missingScopes ? undefined : await accountEmailOf(grant.accessToken);
    let refusal: "account_unknown" | "missing_scopes" | undefined;
    if (missingScopes) {
      refusal = "missing_scopes";
    } else if (!accountEmail) {
      refusal = "account_unknown";
    }
    const settled: SettleOutcome = await ctx.runMutation(
      internal.crm.googleDriveConnection.settleSignIn,
      {
        accountEmail,
        encryptedRefreshToken,
        refusal,
        scopes: grant.scopes,
        signInId: check.signInId,
      }
    );
    if (settled.saved) {
      return "connected";
    }
    await attemptRevocation(ctx, { encryptedRefreshToken, revocationId: settled.revocationId });
    return REFUSED_OUTCOME[settled.outcome];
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
  return staffId;
}

/**
 * Disconnects the CRM account. Scans stop at once and the account is forgotten; its grant waits
 * in the revoke queue until Google confirms the revoke, and connecting waits for that.
 */
export const disconnect = action({
  args: {},
  handler: async (ctx): Promise<{ revoked: boolean }> => {
    await requireAdmin(ctx);
    const queued: QueuedGrant | null = await ctx.runMutation(
      internal.crm.googleDriveConnection.beginDisconnect,
      {}
    );
    return { revoked: queued ? await attemptRevocation(ctx, queued) : true };
  },
  returns: v.object({ revoked: v.boolean() }),
});

/** An Admin's Retry: tries every grant still waiting for Google to confirm its revoke. */
export const retryRevocations = action({
  args: {},
  handler: async (ctx): Promise<{ attempted: number; revoked: number }> => {
    await requireAdmin(ctx);
    const { attempted, notConfigured, revoked } = await revokePendingGrants(ctx, true);
    if (notConfigured) {
      throw new ConvexError(NOT_CONFIGURED);
    }
    return { attempted, revoked };
  },
  returns: v.object({ attempted: v.number(), revoked: v.number() }),
});
