import { expo } from "@better-auth/expo";
import { createClient } from "@convex-dev/better-auth";
import { convex, JWT_COOKIE_NAME } from "@convex-dev/better-auth/plugins";
import {
  type GenericCtx,
  requireActionCtx,
  requireRunMutationCtx,
} from "@convex-dev/better-auth/utils";
import {
  type BetterAuthOptions,
  betterAuth,
  type GenericEndpointContext,
  type Session,
  type User,
} from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { magicLink } from "better-auth/plugins/magic-link";
import type { GenericActionCtx } from "convex/server";
import { components, internal } from "../_generated/api";
import type { DataModel } from "../_generated/dataModel";
import authConfig from "../auth.config";
import { scheduleAppSignInLink } from "../customerAppSignInDelivery";
import {
  AUTH_ATTEMPT_LIMITED_PATHS,
  authAttemptKeyDigest,
  authAttemptKindForPath,
} from "../lib/authAttemptLimits";
import {
  AUTH_EMAIL_TOKEN_TTL_SECONDS,
  authEmailCorrelationSecretFromUrl,
  authRecoveryAreaFromUrl,
  deliverTransactionalAuthEmail,
  reportAuthEmailFailure,
  resolveAuthEmailControlKey,
} from "../lib/authEmailDelivery";
import { AUTH_EMAIL_BRAND, prepareAuthEmailMessage } from "../lib/authEmailHtml";
import { resolveAuthOrigin } from "../lib/authOriginPolicy";
import {
  APP_SIGN_IN_LINK_TTL_SECONDS,
  SIGN_IN_DEVICE_HEADER,
  sha256Hex,
} from "../lib/customerAppSignIn";
import { failureName } from "../lib/failureName";
import { NATIVE_APP_TRUSTED_ORIGINS } from "../lib/nativeAppOrigins";
import { isRuntimeString } from "../lib/runtimeValues";
import schema from "./schema";

const THIRTY_DAYS_IN_SECONDS = 30 * 24 * 60 * 60;
const TWENTY_FOUR_HOURS_IN_SECONDS = 24 * 60 * 60;
export const authComponent = createClient<DataModel, typeof schema>(components.betterAuth, {
  local: { schema },
  verbose: false,
});

/**
 * Lets a customer app sign-in link through to Better Auth on the phone that asked for it, once.
 * The same phone opening it again within a few minutes lost its answer, so it is answered here with
 * the session the link already opened. Everything else is refused.
 */
async function openSignInLink(
  ctx: GenericActionCtx<DataModel>,
  hookCtx: GenericEndpointContext
): Promise<{ session: Session; token: string; user: User } | undefined> {
  const token = hookCtx.query?.token;
  const deviceSecret = hookCtx.headers?.get(SIGN_IN_DEVICE_HEADER);
  const refusal = new APIError("UNAUTHORIZED", { code: "INVALID_TOKEN", message: "INVALID_TOKEN" });
  if (!(isRuntimeString(token) && token && deviceSecret)) {
    throw refusal;
  }
  const presented = { deviceSecret, tokenDigest: await sha256Hex(token) };
  if (await ctx.runMutation(internal.customerAppAuth.consumeSignInDevice, presented)) {
    return;
  }
  const sessionToken: string | null = await ctx.runQuery(
    internal.customerAppAuth.reopenableSignInSession,
    presented
  );
  const opened = sessionToken && (await hookCtx.context.internalAdapter.findSession(sessionToken));
  if (!opened) {
    throw refusal;
  }
  await setSessionCookie(hookCtx, opened);
  // Answering here skips the plugins' own hooks, so an earlier login's token is cleared as they do.
  const convexToken = hookCtx.context.createAuthCookie(JWT_COOKIE_NAME, { maxAge: 0 });
  hookCtx.setCookie(convexToken.name, "", convexToken.attributes);
  const { session, user } = opened;
  return hookCtx.json({ session, token: session.token, user });
}

export const createAuthOptions = (ctx: GenericCtx<DataModel>) => {
  const baseURL = resolveAuthOrigin(process.env);
  const secret = process.env.BETTER_AUTH_SECRET ?? "";
  const googleClientId = process.env.GOOGLE_CLIENT_ID;
  const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const secureCookiesOverride = process.env.BETTER_AUTH_SECURE_COOKIES;
  let useSecureCookies = baseURL.startsWith("https://");
  if (secureCookiesOverride === "true") {
    useSecureCookies = true;
  } else if (secureCookiesOverride === "false") {
    useSecureCookies = false;
  }

  // Only enable Google provider if credentials are configured
  const socialProviders: BetterAuthOptions["socialProviders"] = {};
  if (googleClientId && googleClientSecret) {
    socialProviders.google = {
      clientId: googleClientId,
      clientSecret: googleClientSecret,
      scope: ["email", "profile"],
    };
  }

  return {
    account: {
      accountLinking: {
        allowDifferentEmails: false,
        enabled: true,
        // Link Google into an existing email/password account only after that account's email
        // is verified. Otherwise anyone could sign up with a victim's address and their own
        // password, wait for the victim's first Google sign-in to link and verify the row, and
        // then sign in with that password. Better Auth makes this gate unconditional next minor.
        requireLocalEmailVerified: true,
        trustedProviders: googleClientId ? ["google"] : [],
        updateUserInfoOnLink: true,
      },
    },
    advanced: {
      // In Convex dev deployments NODE_ENV can still be "production".
      // Derive secure cookie behavior from URL/override so localhost auth works.
      useSecureCookies,
      // Use default cookie configuration - don't override cookiePrefix
    },
    appName: AUTH_EMAIL_BRAND,
    baseURL,
    database: authComponent.adapter(ctx),
    databaseHooks: {
      session: {
        create: {
          after: async (session) => {
            try {
              const authUser = await authComponent.getAnyUserById(ctx, session.userId);
              if (!authUser?.email) {
                return;
              }
              await requireRunMutationCtx(ctx).scheduler.runAfter(
                0,
                internal.authSync.syncFromIdentity,
                {
                  authUserId: session.userId,
                  email: authUser.email,
                  image: authUser.image ?? undefined,
                  name: authUser.name,
                }
              );
            } catch (err) {
              console.error("Failed to queue auth sync after session create:", failureName(err));
            }
          },
        },
      },
      user: {
        create: {
          after: async (user) => {
            if (!user.email) {
              return;
            }
            try {
              await requireRunMutationCtx(ctx).scheduler.runAfter(
                0,
                internal.authSync.syncFromIdentity,
                {
                  authUserId: user.id,
                  email: user.email,
                  image: user.image ?? undefined,
                  name: user.name,
                }
              );
            } catch (err) {
              console.error("Failed to queue auth sync after user create:", failureName(err));
            }
          },
        },
      },
    },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      onExistingUserSignUp: async ({ user }) => {
        if (!user.email) {
          return;
        }
        try {
          await requireRunMutationCtx(ctx).scheduler.runAfter(
            0,
            internal.authAccountLinking.handleExistingSignUpEmail,
            { email: user.email }
          );
        } catch {
          console.error(JSON.stringify({ event: "existing_user_recovery_queue_failed" }));
        }
      },
      // A reset link proves the inbox, so a staff member's password set through one is theirs to
      // keep when their staff access is set up (crm/staffPasswordSetup).
      onPasswordReset: async ({ user }) => {
        try {
          await requireRunMutationCtx(ctx).runMutation(
            internal.crm.staffPasswordSetup.recordPasswordSetByLink,
            { email: user.email }
          );
        } catch {
          console.error(JSON.stringify({ event: "staff_password_set_by_link_record_failed" }));
        }
      },
      requireEmailVerification: true,
      resetPasswordTokenExpiresIn: AUTH_EMAIL_TOKEN_TTL_SECONDS,
      // A reset is how someone takes an account back, so it signs out every existing session:
      // a stolen cookie or a session opened with the old password must not outlive it.
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url, token }) => {
        // Keep the sign-in area the request came from, so the reset page returns there.
        const resetQuery = new URLSearchParams({ token });
        const area = authRecoveryAreaFromUrl(url);
        if (area) {
          resetQuery.set("from", area);
        }
        const resetUrl = token ? `${baseURL}/auth/reset-password?${resetQuery}` : url;
        try {
          const message = await prepareAuthEmailMessage({
            ctaHref: resetUrl,
            greetingName: user.name || "there",
            purpose: "password_reset",
          });
          const outcome = await deliverTransactionalAuthEmail(requireActionCtx(ctx), {
            controlKey: await resolveAuthEmailControlKey(
              requireActionCtx(ctx),
              url,
              token,
              "password_reset",
              user.email
            ),
            correlationSecret: authEmailCorrelationSecretFromUrl(url, token),
            expiresAt: Date.now() + AUTH_EMAIL_TOKEN_TTL_SECONDS * 1000,
            html: message.html,
            purpose: "password_reset",
            recipient: user.email,
            subject: message.subject,
            text: message.text,
          });
          if (outcome.status !== "sent") {
            reportAuthEmailFailure(outcome);
          }
        } catch {
          reportAuthEmailFailure({ purpose: "password_reset" });
        }
      },
    },
    emailVerification: {
      afterEmailVerification: async (user) => {
        if (!user.email) {
          return;
        }
        try {
          await requireRunMutationCtx(ctx).scheduler.runAfter(
            0,
            internal.crm.staffAction.sendPasswordSetupAfterVerification,
            { email: user.email }
          );
        } catch {
          console.error(JSON.stringify({ event: "staff_password_setup_queue_failed" }));
        }
      },
      // Opening the link proves the inbox, so it signs the person in: a traveller lands in their
      // Travel Account. Staff verify once, from an invitation; pending setup still removes a
      // password the link did not set (crm/staffPasswordSetup).
      autoSignInAfterVerification: true,
      expiresIn: AUTH_EMAIL_TOKEN_TTL_SECONDS,
      sendOnSignIn: true,
      sendOnSignUp: true,
      sendVerificationEmail: async ({ user, url, token }) => {
        try {
          const message = await prepareAuthEmailMessage({
            ctaHref: url,
            greetingName: user.name || "there",
            purpose: "verification",
          });
          const outcome = await deliverTransactionalAuthEmail(requireActionCtx(ctx), {
            controlKey: await resolveAuthEmailControlKey(
              requireActionCtx(ctx),
              url,
              token,
              "verification",
              user.email
            ),
            correlationSecret: authEmailCorrelationSecretFromUrl(url, token),
            expiresAt: Date.now() + AUTH_EMAIL_TOKEN_TTL_SECONDS * 1000,
            html: message.html,
            purpose: "verification",
            recipient: user.email,
            subject: message.subject,
            text: message.text,
          });
          if (outcome.status !== "sent") {
            reportAuthEmailFailure(outcome);
          }
        } catch {
          reportAuthEmailFailure({ purpose: "verification" });
        }
      },
    },
    hooks: {
      // The session a sign-in link opened is noted before its answer leaves, so that the same phone
      // can be given it again. Without the note the person is still signed in.
      after: createAuthMiddleware(async (hookCtx) => {
        const token = hookCtx.query?.token;
        const opened = hookCtx.context.newSession;
        if (!(hookCtx.path === "/magic-link/verify" && opened && isRuntimeString(token))) {
          return;
        }
        try {
          await requireActionCtx(ctx).runMutation(internal.customerAppAuth.recordSignInSession, {
            sessionId: opened.session.id,
            tokenDigest: await sha256Hex(token),
          });
        } catch {
          console.error(JSON.stringify({ event: "customer_app.sign_in_session_record_failed" }));
        }
      }),
      // A sign-in link opens a session only on the device that asked for it (ADR 0020).
      before: createAuthMiddleware(async (hookCtx) => {
        const attemptKind = authAttemptKindForPath(hookCtx.path);
        // Only requests from outside count: the backend's own calls (staff provisioning, the
        // recovery email after a repeated sign-up) carry no request and were already counted.
        if (attemptKind && hookCtx.request) {
          const email = hookCtx.body?.email;
          if (!isRuntimeString(email) || email.length === 0) {
            return;
          }
          const outcome = await requireActionCtx(ctx).runMutation(
            internal.authAttemptLimits.consumeAuthAttempt,
            { keyDigest: await authAttemptKeyDigest(attemptKind, email), kind: attemptKind }
          );
          if (!outcome.ok) {
            // The same answer Better Auth's own limiter gives, whether or not the account exists.
            throw new APIError(
              "TOO_MANY_REQUESTS",
              { code: "TOO_MANY_REQUESTS", message: "Too many requests. Please try again later." },
              { "X-Retry-After": String(outcome.retryAfterSeconds) }
            );
          }
          return;
        }
        if (hookCtx.path !== "/magic-link/verify") {
          return;
        }
        return await openSignInLink(requireActionCtx(ctx), hookCtx);
      }),
    },
    // Its own logger adds what it caught, which can quote the account it was saving.
    logger: {
      log: (level, message, ...details) => {
        const causes = details.filter((detail) => detail instanceof Error).map(failureName);
        console[level](["[Better Auth]", message, ...causes].join(" "));
      },
    },
    // Send `/api/auth/error` on to the site's own error page rather than Better Auth's default.
    onAPIError: { errorURL: `${baseURL}/auth/error` },
    // expo() lets the installed apps exchange sessions through their URL schemes; the issuer and
    // Convex token path stay the same as the web, so identities match (ADR 0009).
    plugins: [
      expo(),
      convex({ authConfig }),
      magicLink({
        expiresIn: APP_SIGN_IN_LINK_TTL_SECONDS,
        // Answers at once, the same way whatever happens: the checks and the email run in the
        // background (customerAppSignInDelivery), so nothing is held open and the response time
        // reveals nothing about the address.
        sendMagicLink: async ({ email, metadata, token }) => {
          await scheduleAppSignInLink(requireActionCtx(ctx), secret, { email, metadata, token });
        },
        storeToken: "hashed",
      }),
    ],
    rateLimit: {
      // Better Auth keys its limiter on the client IP, which a Convex HTTP action cannot trust, so
      // without one every caller shares one bucket per path. Paths limited durably elsewhere skip
      // it: password sign-in and auth emails per address (lib/authAttemptLimits), and the
      // customer app's email link per inbox, domain and phone (ADR 0020).
      customRules: Object.fromEntries(
        [...AUTH_ATTEMPT_LIMITED_PATHS, "/sign-in/magic-link", "/magic-link/verify"].map((path) => [
          path,
          false as const,
        ])
      ),
      enabled: true,
      max: 10,
      window: 60,
    },
    secret,
    session: {
      expiresIn: THIRTY_DAYS_IN_SECONDS,
      updateAge: TWENTY_FOUR_HOURS_IN_SECONDS,
    },
    socialProviders,
    trustedOrigins: [...NATIVE_APP_TRUSTED_ORIGINS],
    user: {
      additionalFields: {
        phoneNumber: {
          required: false,
          type: "string",
        },
      },
    },
  } satisfies BetterAuthOptions;
};

// SAFETY: Better Auth inspects configuration without using a runtime Convex context at module initialization.
const configurationContext = {} as GenericCtx<DataModel>;

export const options = createAuthOptions(configurationContext);

export const createAuth = (ctx: GenericCtx<DataModel>) => betterAuth(createAuthOptions(ctx));
