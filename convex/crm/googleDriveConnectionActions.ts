"use node";

import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { action, internalAction } from "../_generated/server";
import { EncryptionConfigurationError } from "../lib/encryption";
import {
  buildAuthorizationUrl,
  exchangeAuthorizationCode,
  GOOGLE_DRIVE_CALLBACK_PATH,
  GoogleDriveError,
  getAccountEmail,
  missingGrantedScopes,
  revokeToken,
} from "./lib/googleDriveApi";
import { newOAuthStateToken, oauthStateDigest } from "./lib/googleDriveOAuthState";
import { decryptRefreshToken, encryptRefreshToken } from "./lib/googleDriveTokenCrypto";

/**
 * Connecting and disconnecting the CRM Google account (ADR 0021). Exact Admins only. The
 * refresh token is encrypted with ENCRYPTION_KEY before it is stored and is never returned.
 */

const NOT_CONFIGURED = "Google Drive is not set up for this CRM yet.";
const TRAILING_SLASHES = /\/+$/;

function oauthClient() {
  const clientId = process.env.GOOGLE_DRIVE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_DRIVE_CLIENT_SECRET?.trim();
  const siteUrl = process.env.CONVEX_SITE_URL?.trim();
  if (!(clientId && clientSecret && siteUrl)) {
    return null;
  }
  return {
    clientId,
    clientSecret,
    redirectUri: `${siteUrl.replace(TRAILING_SLASHES, "")}${GOOGLE_DRIVE_CALLBACK_PATH}`,
  };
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
  | "not_configured";

type StateCheck =
  | { ok: true; staffId: Id<"staffUsers"> }
  | { ok: false; reason: "admin_changed" | "expired_state" | "unknown_state" };

const callbackOutcomeValidator = v.union(
  v.literal("connected"),
  v.literal("denied"),
  v.literal("expired"),
  v.literal("forbidden"),
  v.literal("google_error"),
  v.literal("missing_scopes"),
  v.literal("not_configured")
);

/**
 * Runs from the OAuth callback route. The state is consumed first, so a replayed or expired
 * callback never reaches Google. Returns a content-free outcome for the redirect.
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
      await ctx.runMutation(internal.crm.googleDriveConnection.saveConnection, {
        accountEmail,
        encryptedRefreshToken: encryptRefreshToken(grant.refreshToken),
        scopes: grant.scopes,
        staffId: check.staffId,
      });
      return "connected";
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

/** Revokes the grant at Google (best effort) and deletes the stored connection. */
export const disconnect = action({
  args: {},
  handler: async (ctx): Promise<{ revoked: boolean }> => {
    const staffId: Id<"staffUsers"> | null = await ctx.runQuery(
      internal.crm.googleDriveConnection.requireConnectionAdmin,
      {}
    );
    if (!staffId) {
      throw new ConvexError("FORBIDDEN");
    }
    const secret: { encryptedRefreshToken: string } | null = await ctx.runQuery(
      internal.crm.googleDriveConnection.getConnectionSecret,
      {}
    );
    let revoked = false;
    if (secret) {
      try {
        revoked = await revokeToken(fetch, decryptRefreshToken(secret.encryptedRefreshToken));
      } catch {
        revoked = false;
      }
    }
    await ctx.runMutation(internal.crm.googleDriveConnection.deleteConnection, {});
    return { revoked };
  },
  returns: v.object({ revoked: v.boolean() }),
});
