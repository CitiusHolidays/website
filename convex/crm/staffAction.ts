"use node";

import crypto from "node:crypto";
import { ConvexError, type Infer, v } from "convex/values";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { type ActionCtx, action, internalAction } from "../_generated/server";
import { authComponent, createAuth } from "../betterAuth/auth";
import {
  createTrustedAuthEmailCorrelation,
  getAuthEmailDeliveryOutcome,
} from "../lib/authEmailDelivery";
import { resolveAuthOrigin } from "../lib/authOriginPolicy";
import { sendPasswordSetupEmail, sendVerificationEmail } from "../lib/betterAuthEmail";
import { findAuthUserByEmail } from "../lib/betterAuthLookup";
import { isRuntimeObject } from "../lib/runtimeValues";
import { staffOnboardingResultValidator } from "./staffSettingsReturnContracts";

function isExistingUserError(cause: unknown) {
  let message = String(cause);
  if (cause instanceof Error) {
    ({ message } = cause);
  } else if (isRuntimeObject(cause) && cause && "message" in cause) {
    const causeMessage = "message" in cause ? cause.message : undefined;
    message = String(causeMessage);
  }
  const lower = message.toLowerCase();
  return lower.includes("already") || lower.includes("exists") || lower.includes("duplicate");
}

async function resolveCanonicalAuthUserId(ctx: ActionCtx, email: string, fallbackId?: string) {
  const authUser = await findAuthUserByEmail(ctx, email);
  if (authUser?._id) {
    return String(authUser._id);
  }
  return fallbackId;
}

async function ensureStaffAuthLink(
  ctx: ActionCtx,
  staffId: Id<"staffUsers">,
  email: string,
  name: string,
  authUserId?: string
) {
  const canonicalAuthUserId =
    (await resolveCanonicalAuthUserId(ctx, email, authUserId)) ?? authUserId;
  if (!canonicalAuthUserId) {
    return;
  }

  await ctx.runMutation(internal.crm.staff.linkAuthUserId, {
    authUserId: canonicalAuthUserId,
    email,
    name,
    staffId,
  });
  return canonicalAuthUserId;
}

type ProvisionResult =
  | { ok: true; step: "verification_sent" | "password_setup_sent" }
  | { ok: false; step: "error"; message: string };

const provisionResultValidator = v.union(
  v.object({
    ok: v.literal(true as const),
    step: v.union(
      v.literal("verification_sent" as const),
      v.literal("password_setup_sent" as const)
    ),
  }),
  v.object({ message: v.string(), ok: v.literal(false), step: v.literal("error") })
);

async function recoverExistingStaffAuth(
  ctx: ActionCtx,
  args: { staffId: Id<"staffUsers">; email: string; name: string },
  auth: ReturnType<typeof createAuth>
): Promise<ProvisionResult | null> {
  const existing = await findAuthUserByEmail(ctx, args.email);
  if (
    existing?._id &&
    (await ctx.runQuery(internal.crm.staff.isAuthUserLinkedElsewhere, {
      authUserId: String(existing._id),
      staffId: args.staffId,
    }))
  ) {
    // Sign-in needs exactly one staff match: reusing another staff record's account would lock
    // both out, and would hand an employee's account to an external tour manager login.
    return {
      message: "This email's sign-in account belongs to another staff record",
      ok: false,
      step: "error",
    };
  }
  if (existing?._id) {
    // The account was there before the office added this person: its password is not theirs.
    await ctx.runMutation(internal.crm.staffPasswordSetup.discardPasswordNotSetByLink, {
      authUserId: String(existing._id),
      staffId: args.staffId,
    });
  }
  const [, , authUser] = await Promise.all([
    ctx.runMutation(internal.crm.staff.markPendingOnboarding, {
      staffId: args.staffId,
    }),
    ensureStaffAuthLink(ctx, args.staffId, args.email, args.name),
    findAuthUserByEmail(ctx, args.email),
  ]);
  if (authUser?.emailVerified) {
    const passwordDelivery = await sendPasswordSetupEmail(
      ctx,
      auth,
      args.email,
      "email.auth.staff_setup"
    );
    if (passwordDelivery.sent) {
      await ctx.runMutation(internal.crm.staff.clearPendingPasswordSetup, {
        staffId: args.staffId,
      });
      return { ok: true, step: "password_setup_sent" };
    }
  }

  const verification = await sendVerificationEmail(ctx, auth, args.email, "email.auth.staff_setup");
  if (verification.sent) {
    return { ok: true, step: "verification_sent" };
  }
  const passwordDelivery = await sendPasswordSetupEmail(
    ctx,
    auth,
    args.email,
    "email.auth.staff_setup"
  );
  return passwordDelivery.sent ? { ok: true, step: "password_setup_sent" } : null;
}

async function provisionStaffCore(
  ctx: ActionCtx,
  args: { staffId: Id<"staffUsers">; email: string; name: string }
): Promise<ProvisionResult> {
  const auth = createAuth(ctx);
  try {
    if ((await findAuthUserByEmail(ctx, args.email))?._id) {
      // Better Auth answers a sign-up for an existing address with a generic success and its own
      // recovery email, not one correlated with this staff setup. Use the account directly so
      // there is one onboarding email and its delivery is verified under staff_setup.
      const recovery = await recoverExistingStaffAuth(ctx, args, auth);
      if (recovery) {
        return recovery;
      }
      return { message: "Verification email delivery failed", ok: false, step: "error" };
    }

    const tempPassword = `${crypto.randomUUID()}A1!`;
    const siteUrl = resolveAuthOrigin(process.env);
    const verificationCorrelation = await createTrustedAuthEmailCorrelation(
      ctx,
      "verification",
      `${siteUrl}/auth/email-verified`,
      args.email,
      "email.auth.staff_setup"
    );
    const result = await auth.api.signUpEmail({
      body: {
        callbackURL: verificationCorrelation.callbackUrl,
        email: args.email,
        name: args.name,
        password: tempPassword,
      },
    });

    if (!result?.user) {
      return { message: "Failed to create auth user", ok: false, step: "error" };
    }

    const authUserId = await resolveCanonicalAuthUserId(ctx, args.email, result.user.id);
    if (!authUserId) {
      return { message: "Failed to resolve auth user", ok: false, step: "error" };
    }

    await ctx.runMutation(internal.crm.staff.linkAuthUserId, {
      authUserId,
      email: args.email,
      name: args.name,
      staffId: args.staffId,
    });

    if (authUserId !== result.user.id) {
      // Better Auth answered a sign-up for an address that already had an account as if it had
      // created one: that account's password was chosen by whoever signed up, not this person.
      await ctx.runMutation(internal.crm.staffPasswordSetup.discardPasswordNotSetByLink, {
        authUserId,
        staffId: args.staffId,
      });
    }

    await ctx.runMutation(internal.crm.staff.markPendingOnboarding, {
      staffId: args.staffId,
    });

    const delivery = await getAuthEmailDeliveryOutcome(
      ctx,
      verificationCorrelation.correlationDigest
    );
    if (delivery?.status !== "sent") {
      return { message: "Verification email delivery failed", ok: false, step: "error" };
    }

    return { ok: true, step: "verification_sent" };
  } catch (err) {
    if (isExistingUserError(err)) {
      const recovery = await recoverExistingStaffAuth(ctx, args, auth);
      if (recovery) {
        return recovery;
      }
    }
    console.error(
      JSON.stringify({
        event: "staff_provision_failed",
        failureCode: isExistingUserError(err) ? "existing_user_recovery_failed" : "auth_api_failed",
      })
    );
    return {
      message: "Authentication provisioning failed",
      ok: false,
      step: "error",
    };
  }
}

export const provisionStaffUser = internalAction({
  args: {
    email: v.string(),
    name: v.string(),
    staffId: v.id("staffUsers"),
  },
  handler: async (ctx, { staffId }): Promise<Infer<typeof provisionResultValidator>> => {
    // The person as they are now: the office may have corrected the email, or let them go, since
    // this was planned.
    const staff = await ctx.runQuery(internal.crm.staff.getStaffForOnboarding, { staffId });
    if (!staff?.active) {
      return { message: "Staff member is not active", ok: false, step: "error" };
    }
    const { email, name } = staff;
    const result = await provisionStaffCore(ctx, { email, name, staffId });
    await inviteIfCorrectedSince(ctx, staffId, email);
    return result;
  },
  returns: provisionResultValidator,
});

export const sendPasswordSetupAfterVerification = internalAction({
  args: {
    email: v.string(),
  },
  handler: async (ctx, args) => {
    const staff = await ctx.runQuery(internal.crm.staff.getStaffPendingPasswordSetup, {
      email: args.email,
    });
    if (!staff?.active) {
      return { reason: "staff_not_pending" as const, sent: false };
    }

    const authUserId = await ensureStaffAuthLink(
      ctx,
      staff.staffId,
      staff.email,
      staff.name,
      staff.authUserId
    );
    if (authUserId) {
      // Verified now, so a password set at sign-up would start to work: only the link sets it.
      await ctx.runMutation(internal.crm.staffPasswordSetup.discardPasswordNotSetByLink, {
        authUserId,
        staffId: staff.staffId,
      });
    }

    const auth = createAuth(ctx);
    const delivery = await sendPasswordSetupEmail(ctx, auth, args.email, "email.auth.staff_setup");
    if (!delivery.sent) {
      console.error(
        JSON.stringify({ event: "staff_password_setup_delivery_failed", reason: delivery.reason })
      );
      return { reason: delivery.reason, sent: false };
    }

    await ctx.runMutation(internal.crm.staff.clearPendingPasswordSetup, {
      staffId: staff.staffId,
    });

    return { sent: true };
  },
  returns: v.object({ reason: v.optional(v.string()), sent: v.boolean() }),
});

interface StaffToOnboard {
  authUserId?: string;
  email: string;
  name: string;
  staffId: Id<"staffUsers">;
}

async function startOnboarding(
  ctx: ActionCtx,
  staff: StaffToOnboard
): Promise<Infer<typeof staffOnboardingResultValidator>> {
  const signIn = staff.authUserId
    ? await ctx.runMutation(internal.crm.staffPasswordSetup.moveSignInToStaffEmail, {
        staffId: staff.staffId,
      })
    : "unlinked";
  if (!staff.authUserId || signIn === "unlinked") {
    const result = await provisionStaffCore(ctx, {
      email: staff.email,
      name: staff.name,
      staffId: staff.staffId,
    });
    if (!result.ok) {
      throw new ConvexError(result.message ?? "Failed to start onboarding");
    }
    return {
      message:
        result.step === "password_setup_sent"
          ? "Password setup email sent."
          : "Verification email sent. They must verify before setting a password.",
      step: result.step,
    };
  }

  await ctx.runMutation(internal.crm.staff.markPendingOnboarding, {
    staffId: staff.staffId,
  });

  const auth = createAuth(ctx);
  const linkedAuthUserId = await ensureStaffAuthLink(
    ctx,
    staff.staffId,
    staff.email,
    staff.name,
    staff.authUserId
  );

  let emailVerified = false;
  if (linkedAuthUserId) {
    const authUser = await authComponent.getAnyUserById(ctx, linkedAuthUserId);
    emailVerified = Boolean(authUser?.emailVerified);
  } else {
    const authUser = await findAuthUserByEmail(ctx, staff.email);
    emailVerified = Boolean(authUser?.emailVerified);
  }

  if (emailVerified) {
    const passwordDelivery = await sendPasswordSetupEmail(
      ctx,
      auth,
      staff.email,
      "email.auth.staff_setup"
    );
    if (!passwordDelivery.sent) {
      throw new ConvexError("Failed to send password setup email");
    }
    await ctx.runMutation(internal.crm.staff.clearPendingPasswordSetup, {
      staffId: staff.staffId,
    });
    return {
      message: "Password setup email sent.",
      step: "password_setup_sent" as const,
    };
  }

  const verification = await sendVerificationEmail(
    ctx,
    auth,
    staff.email,
    "email.auth.staff_setup"
  );
  if (verification.sent) {
    return {
      message:
        "Verification email sent. After they verify, they will receive a password setup link.",
      step: "verification_sent" as const,
    };
  }

  const passwordDelivery = await sendPasswordSetupEmail(
    ctx,
    auth,
    staff.email,
    "email.auth.staff_setup"
  );
  if (!passwordDelivery.sent) {
    throw new ConvexError("Failed to send onboarding email");
  }

  await ctx.runMutation(internal.crm.staff.clearPendingPasswordSetup, {
    staffId: staff.staffId,
  });

  return {
    message: "Password setup email sent.",
    step: "password_setup_sent" as const,
  };
}

async function inviteUnverified(ctx: ActionCtx, staffId: Id<"staffUsers">) {
  const staff = await ctx.runQuery(internal.crm.staff.getStaffForOnboarding, { staffId });
  // Somebody who left is not invited back by a correction to their record.
  if (!(staff?.active && staff.authUserId)) {
    return;
  }
  const account = await authComponent.getAnyUserById(ctx, staff.authUserId);
  if (account && !account.emailVerified) {
    await startOnboarding(ctx, staff);
  }
}

/** For an email corrected while its first invitation was made, before there was an account to move. */
async function inviteIfCorrectedSince(ctx: ActionCtx, staffId: Id<"staffUsers">, email: string) {
  const latest = await ctx.runQuery(internal.crm.staff.getStaffForOnboarding, { staffId });
  if (latest && latest.email !== email) {
    await inviteUnverified(ctx, staffId);
  }
}

/**
 * Runs after the office changes a staff email. Someone who never verified the old address has no
 * way in yet, so they are invited at the new one, as if it had been right from the start. Someone
 * already signing in keeps doing so until the office sends the setup email.
 */
export const inviteAtCorrectedEmail = internalAction({
  args: { staffId: v.id("staffUsers") },
  handler: async (ctx, args) => {
    await inviteUnverified(ctx, args.staffId);
    return null;
  },
  returns: v.null(),
});

export const startStaffOnboarding = action({
  args: {
    staffId: v.string(),
  },
  handler: async (ctx, args): Promise<Infer<typeof staffOnboardingResultValidator>> => {
    const access = await ctx.runQuery(api.crm.staff.getMyPortalAccess);
    if (!(access?.allowed && access.permissions.includes("manage:staff"))) {
      throw new ConvexError("FORBIDDEN");
    }

    // SAFETY: the public action validator accepts a staffUsers ID string and Convex revalidates it on lookup.
    const staffId = args.staffId as Id<"staffUsers">;
    const staff = await ctx.runQuery(internal.crm.staff.getStaffForOnboarding, {
      staffId,
    });
    if (!staff) {
      throw new ConvexError("Staff member not found");
    }

    return await startOnboarding(ctx, staff);
  },
  returns: staffOnboardingResultValidator,
});
