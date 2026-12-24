import { v } from "convex/values";
import { components } from "./_generated/api";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation, internalQuery } from "./_generated/server";
import { normalizeEmail } from "./crm/lib/staffAccess";
import { getBootstrapAdminEmails } from "./lib/bootstrapAuthority";
import {
  SIGN_IN_ADDRESSES_PER_INVITE,
  SIGN_IN_DEVICE_SECRET_PATTERN,
  SIGN_IN_LINK_REOPEN_MS,
  SIGN_IN_LINK_ROW_TTL_MS,
  SIGN_IN_LINK_WINDOW_MS,
  SIGN_IN_LINKS_OVERALL_PER_HOUR,
  SIGN_IN_LINKS_PER_DEVICE_PER_HOUR,
  SIGN_IN_LINKS_PER_DOMAIN_PER_HOUR,
  SIGN_IN_LINKS_PER_HOUR,
  SIGN_IN_TRUSTED_SENDS_PER_INVITE_PER_HOUR,
  sha256Hex,
  signInRecipientDigest,
} from "./lib/customerAppSignIn";
import { deleteSignInVerifications } from "./lib/customerAppSignInVerification";
import { isRuntimeObject, isRuntimeString } from "./lib/runtimeValues";

async function belongsToStaff(ctx: QueryCtx, address: string) {
  const email = normalizeEmail(address);
  if (!email) {
    return false;
  }
  // A configured break-glass Admin mailbox is staff whether or not its window is open now.
  if (getBootstrapAdminEmails().includes(email)) {
    return true;
  }
  const rows = await ctx.db
    .query("staffUsers")
    .withIndex("by_emailNormalized", (q) => q.eq("emailNormalized", email))
    .take(5);
  return rows.some((row) => row.active);
}

/**
 * Staff sign in with their password (Citius Connect, the portal), never with the customer app's
 * email link, so a staff mailbox alone cannot open a staff session without the password. The
 * bootstrap Admin mailboxes (`PORTAL_BOOTSTRAP_ADMINS`) count as staff too.
 */
export const isStaffEmail = internalQuery({
  args: { email: v.string() },
  handler: (ctx, args) => belongsToStaff(ctx, args.email),
  returns: v.boolean(),
});

/**
 * The pending invite's hash when it vouches for this address: the invited traveller's own email
 * on file, or one of a few addresses a day, within a few sends an hour. Otherwise undefined.
 */
async function inviteVouchingFor(
  ctx: MutationCtx,
  inviteTokenHash: string | undefined,
  recipientDigest: string,
  now: number
) {
  if (inviteTokenHash === undefined) {
    return;
  }
  const invite = await ctx.db
    .query("customerTripInvites")
    .withIndex("by_tokenHash", (q) => q.eq("tokenHash", inviteTokenHash))
    .first();
  if (!(invite?.status === "pending" && invite.expiresAt > now)) {
    return;
  }
  const [traveller, sends] = await Promise.all([
    ctx.db.get("travellers", invite.travellerId),
    ctx.db
      .query("customerAppSignInLinks")
      .withIndex("by_inviteTokenHash_and_requestedAt", (q) =>
        q.eq("inviteTokenHash", inviteTokenHash).gt("requestedAt", now - SIGN_IN_LINK_ROW_TTL_MS)
      )
      .take(SIGN_IN_TRUSTED_SENDS_PER_INVITE_PER_HOUR * 24),
  ]);
  const lastHour = sends.filter((row) => row.requestedAt > now - SIGN_IN_LINK_WINDOW_MS);
  if (lastHour.length >= SIGN_IN_TRUSTED_SENDS_PER_INVITE_PER_HOUR) {
    return;
  }
  const onFile = traveller?.email ? await signInRecipientDigest(traveller.email) : null;
  const vouched = new Set(sends.map((row) => row.recipientDigest));
  const allowed =
    recipientDigest === onFile ||
    vouched.has(recipientDigest) ||
    vouched.size < SIGN_IN_ADDRESSES_PER_INVITE;
  return allowed ? inviteTokenHash : undefined;
}

/** Why a sign-in link request was not recorded; see `lib/customerAppSignIn.ts`. */
const refusalValidator = v.union(
  v.literal("busy"),
  v.literal("device_limited"),
  v.literal("domain_limited"),
  v.literal("inbox_limited")
);

/**
 * Records one sign-in link request, unless a limit refuses it. A refused request's Better Auth
 * verification row (written before `sendMagicLink` runs, holding the address) is deleted here,
 * so nothing of it outlives the refusal. Rows older than a day go with the daily purge
 * (`crm/customerAppSignInRetention`).
 */
export const recordSignInLink = internalMutation({
  args: {
    deviceDigest: v.string(),
    domainDigest: v.optional(v.string()),
    /** The SHA-256 of the trip invite the app holds, if any; only a pending invite counts. */
    inviteTokenHash: v.optional(v.string()),
    /** The address already has a login. */
    knownAccount: v.boolean(),
    recipientDigest: v.string(),
    tokenDigest: v.string(),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const since = now - SIGN_IN_LINK_WINDOW_MS;
    const vouchedBy = await inviteVouchingFor(ctx, args.inviteTokenHash, args.recipientDigest, now);
    // A customer, or a traveller Operations invited: never held back by domain or volume.
    const trusted = args.knownAccount || vouchedBy !== undefined;
    const domainDigest = trusted ? undefined : args.domainDigest;
    const [inbox, domain, device, overall] = await Promise.all([
      ctx.db
        .query("customerAppSignInLinks")
        .withIndex("by_recipientDigest_and_requestedAt", (q) =>
          q.eq("recipientDigest", args.recipientDigest).gt("requestedAt", since)
        )
        .take(SIGN_IN_LINKS_PER_HOUR),
      domainDigest === undefined
        ? Promise.resolve([])
        : ctx.db
            .query("customerAppSignInLinks")
            .withIndex("by_domainDigest_and_requestedAt", (q) =>
              q.eq("domainDigest", domainDigest).gt("requestedAt", since)
            )
            .take(SIGN_IN_LINKS_PER_DOMAIN_PER_HOUR),
      ctx.db
        .query("customerAppSignInLinks")
        .withIndex("by_deviceDigest_and_requestedAt", (q) =>
          q.eq("deviceDigest", args.deviceDigest).gt("requestedAt", since)
        )
        .take(SIGN_IN_LINKS_PER_DEVICE_PER_HOUR),
      ctx.db
        .query("customerAppSignInLinks")
        .withIndex("by_requestedAt", (q) => q.gt("requestedAt", since))
        .take(SIGN_IN_LINKS_OVERALL_PER_HOUR),
    ]);
    let refusal: "busy" | "device_limited" | "domain_limited" | "inbox_limited" | null = null;
    if (inbox.length >= SIGN_IN_LINKS_PER_HOUR) {
      refusal = "inbox_limited";
    } else if (domain.length >= SIGN_IN_LINKS_PER_DOMAIN_PER_HOUR) {
      refusal = "domain_limited";
    } else if (device.length >= SIGN_IN_LINKS_PER_DEVICE_PER_HOUR) {
      refusal = "device_limited";
    } else if (overall.length >= SIGN_IN_LINKS_OVERALL_PER_HOUR && !trusted) {
      refusal = "busy";
    }
    if (refusal === "domain_limited") {
      console.warn(JSON.stringify({ event: "customer_app.sign_in_domain_limit" }));
    }
    if (overall.length >= SIGN_IN_LINKS_OVERALL_PER_HOUR) {
      // An alarm, not a lockout: someone is asking for far more links than customers do.
      console.warn(
        JSON.stringify({ event: "customer_app.sign_in_overall_ceiling", served: refusal === null })
      );
    }
    if (refusal) {
      await deleteSignInVerifications(ctx, [args.tokenDigest]);
      return refusal;
    }
    await ctx.db.insert("customerAppSignInLinks", {
      deviceDigest: args.deviceDigest,
      domainDigest,
      inviteTokenHash: vouchedBy,
      recipientDigest: args.recipientDigest,
      requestedAt: now,
      tokenDigest: args.tokenDigest,
    });
    return "recorded" as const;
  },
  returns: v.union(v.literal("recorded"), refusalValidator),
});

/** A sign-in link the app will not send (no device binding, or a staff address): forget it. */
export const discardSignInLink = internalMutation({
  args: { tokenDigest: v.string() },
  handler: async (ctx, args) => {
    await deleteSignInVerifications(ctx, [args.tokenDigest]);
    return null;
  },
  returns: v.null(),
});

const deviceArgs = { deviceSecret: v.string(), tokenDigest: v.string() };

/** The sign-in request behind a link, for the phone that made it only. */
async function linkOfDevice(
  ctx: QueryCtx | MutationCtx,
  args: { deviceSecret: string; tokenDigest: string }
) {
  if (!SIGN_IN_DEVICE_SECRET_PATTERN.test(args.deviceSecret)) {
    return null;
  }
  const row = await ctx.db
    .query("customerAppSignInLinks")
    .withIndex("by_tokenDigest", (q) => q.eq("tokenDigest", args.tokenDigest))
    .first();
  if (!row || Date.now() - row.requestedAt > SIGN_IN_LINK_ROW_TTL_MS) {
    return null;
  }
  return (await sha256Hex(args.deviceSecret)) === row.deviceDigest ? row : null;
}

/**
 * Whether the device presenting a sign-in link is the one that asked for it. A match is used up,
 * so a second open of the same link fails here too.
 */
export const consumeSignInDevice = internalMutation({
  args: deviceArgs,
  handler: async (ctx, args) => {
    const row = await linkOfDevice(ctx, args);
    if (!row || row.consumedAt !== undefined) {
      return false;
    }
    // Kept, used, so it still counts toward the hour's limits until the daily purge.
    await ctx.db.patch("customerAppSignInLinks", row._id, { consumedAt: Date.now() });
    return true;
  },
  returns: v.boolean(),
});

/** Remembers the session a link opened, before the phone gets its answer. */
export const recordSignInSession = internalMutation({
  args: { sessionId: v.string(), tokenDigest: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("customerAppSignInLinks")
      .withIndex("by_tokenDigest", (q) => q.eq("tokenDigest", args.tokenDigest))
      .first();
    if (row?.consumedAt !== undefined) {
      await ctx.db.patch("customerAppSignInLinks", row._id, { sessionId: args.sessionId });
    }
    return null;
  },
  returns: v.null(),
});

/** One row of a Better Auth table by its id, or null when it is gone. */
async function authRow(ctx: QueryCtx, model: "session" | "user", id: string) {
  const row = await ctx.runQuery(components.betterAuth.adapter.findOne, {
    model,
    where: [{ field: "_id", value: id }],
  });
  return isRuntimeObject(row) ? row : null;
}

/**
 * The token of the session a used link opened, for the same phone whose answer was lost, or null.
 * A session that has ended (signed out, password reset, account deleted) is never brought back,
 * and an address that is now staff's or no longer the account's gets nothing.
 */
export const reopenableSignInSession = internalQuery({
  args: deviceArgs,
  handler: async (ctx, args) => {
    const link = await linkOfDevice(ctx, args);
    if (
      link?.consumedAt === undefined ||
      link.sessionId === undefined ||
      Date.now() - link.consumedAt > SIGN_IN_LINK_REOPEN_MS
    ) {
      return null;
    }
    const session = await authRow(ctx, "session", link.sessionId);
    if (!(session && isRuntimeString(session.token) && isRuntimeString(session.userId))) {
      return null;
    }
    const user = await authRow(ctx, "user", session.userId);
    if (
      !(user && isRuntimeString(user.email)) ||
      (await signInRecipientDigest(user.email)) !== link.recipientDigest ||
      (await belongsToStaff(ctx, user.email))
    ) {
      return null;
    }
    return session.token;
  },
  returns: v.union(v.string(), v.null()),
});
