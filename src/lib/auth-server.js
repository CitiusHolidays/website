import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { resolveAuthOrigin } from "@convex/lib/authOriginPolicy";
import { convexBetterAuthNextJs } from "@convex-dev/better-auth/nextjs";
import { fetchAction, fetchMutation, fetchQuery } from "convex/nextjs";
import { anyApi } from "convex/server";
import { ConvexError } from "convex/values";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signInHrefWithReturn } from "@/lib/auth-return-path";
import { getAuthVariantFromCallbackUrl } from "@/lib/auth-sign-in-targets";
import {
  isRuntimeBoolean,
  isRuntimeFunction,
  isRuntimeString,
  propertiesWhen,
} from "./runtimeValues";

export const AUTH_TOKEN_EXCHANGE_KINDS = Object.freeze({
  CONFIGURATION: "configuration",
  MALFORMED: "malformed",
  TRANSIENT: "transient",
});

const RETRYABLE_TOKEN_EXCHANGE_KINDS = new Set([
  AUTH_TOKEN_EXCHANGE_KINDS.MALFORMED,
  AUTH_TOKEN_EXCHANGE_KINDS.TRANSIENT,
]);

/**
 * A failure while exchanging the Better Auth session cookie for a Convex JWT.
 *
 * This error intentionally contains only a short, user-safe message and a
 * correlation id. It never carries the request cookie or the exchanged JWT.
 */
export class AuthTokenExchangeError extends Error {
  constructor(kind, message, { correlationId = randomUUID(), status } = {}) {
    const safeCorrelationId = String(correlationId || randomUUID());
    // Do not attach transport errors as `cause`: adapters can accidentally
    // include request headers in their error text. The correlation id is the
    // safe handle for server-side diagnostics.
    super(`${message} Reference: ${safeCorrelationId}.`);
    this.name = "AuthTokenExchangeError";
    this.code = `AUTH_TOKEN_EXCHANGE_${String(kind).toUpperCase()}`;
    this.correlationId = safeCorrelationId;
    this.kind = kind;
    this.retryable = RETRYABLE_TOKEN_EXCHANGE_KINDS.has(kind);
    if (status !== undefined) {
      this.status = status;
    }
  }
}

function isAuthTokenExchangeError(error) {
  return error instanceof AuthTokenExchangeError;
}

export function isRetryableAuthTokenExchangeError(error) {
  return isAuthTokenExchangeError(error) && error.retryable === true;
}

function tokenExchangeError(kind, message, options) {
  return new AuthTokenExchangeError(kind, message, options);
}

function configurationError(message, options) {
  return tokenExchangeError(AUTH_TOKEN_EXCHANGE_KINDS.CONFIGURATION, message, options);
}

function malformedResponseError(options) {
  return tokenExchangeError(
    AUTH_TOKEN_EXCHANGE_KINDS.MALFORMED,
    "The authentication service returned an invalid session response. Try again.",
    options
  );
}

function transientError(options) {
  return tokenExchangeError(
    AUTH_TOKEN_EXCHANGE_KINDS.TRANSIENT,
    "The authentication service is temporarily unavailable. Try again.",
    options
  );
}

const TRAILING_COLON = /:$/;
const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL ?? "http://127.0.0.1:3210";
const convexSiteUrl =
  process.env.NEXT_PUBLIC_CONVEX_SITE_URL ??
  process.env.NEXT_PUBLIC_CONVEX_URL ??
  "http://127.0.0.1:3211";

const betterAuth = convexBetterAuthNextJs({
  convexSiteUrl,
  convexUrl,
});

export const { handler } = betterAuth;

export function resolveTrustedAppOrigin(env = process.env) {
  try {
    return resolveAuthOrigin(env);
  } catch {
    // biome-ignore lint/style/useErrorCause: authentication configuration errors must not retain raw environment values.
    throw configurationError(
      "Configure a valid trusted application origin for server authentication"
    );
  }
}

function authenticationCookieHeader(cookieHeader) {
  return String(cookieHeader ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => {
      const [name] = part.split("=", 1);
      return (
        name.startsWith("better-auth.") ||
        name.startsWith("__Secure-better-auth.") ||
        name.startsWith("__Host-better-auth.")
      );
    })
    .join("; ");
}

function tokenRequestHeaders(requestHeaders) {
  return {
    accept: "application/json",
    cookie: authenticationCookieHeader(requestHeaders.get("cookie")),
  };
}

function tokenRequestOptions(requestHeaders, timeoutMs) {
  return {
    cache: "no-store",
    headers: requestHeaders,
    method: "GET",
    ...propertiesWhen(
      timeoutMs > 0 && AbortSignal !== undefined && isRuntimeFunction(AbortSignal.timeout),
      () => ({ signal: AbortSignal.timeout(timeoutMs) })
    ),
  };
}

function isRetryableTokenResponse(status) {
  return status === 408 || status === 429 || status >= 500;
}

function isUnauthenticatedTokenResponse(status) {
  return status === 401 || status === 403;
}

function validConvexToken(data) {
  const token = data?.token;
  return isRuntimeString(token) && token.length > 0 && token.trim() === token;
}

function validTokenResponse(response) {
  return (
    response &&
    Number.isInteger(response.status) &&
    isRuntimeBoolean(response.ok) &&
    isRuntimeFunction(response.json)
  );
}

async function exchangeConvexToken({
  attempt,
  attempts,
  correlationId,
  fetchImpl,
  requestHeaders,
  timeoutMs,
  tokenUrl,
}) {
  let tokenResponse;
  try {
    tokenResponse = await fetchImpl(tokenUrl, tokenRequestOptions(requestHeaders, timeoutMs));
  } catch (cause) {
    if (attempt < attempts) {
      return exchangeConvexToken({
        attempt: attempt + 1,
        attempts,
        correlationId,
        fetchImpl,
        requestHeaders,
        timeoutMs,
        tokenUrl,
      });
    }
    throw transientError({ cause, correlationId });
  }

  if (!validTokenResponse(tokenResponse)) {
    if (attempt < attempts) {
      return exchangeConvexToken({
        attempt: attempt + 1,
        attempts,
        correlationId,
        fetchImpl,
        requestHeaders,
        timeoutMs,
        tokenUrl,
      });
    }
    throw malformedResponseError({ correlationId });
  }

  // Better Auth's session middleware uses 401/403 for a missing or expired
  // session. Only those reviewed absence states may become `null`; every
  // other failure must stay visible to the caller instead of redirecting to
  // sign-in and creating a misleading login loop.
  if (isUnauthenticatedTokenResponse(tokenResponse.status)) {
    return null;
  }

  if (isRetryableTokenResponse(tokenResponse.status)) {
    if (attempt < attempts) {
      return exchangeConvexToken({
        attempt: attempt + 1,
        attempts,
        correlationId,
        fetchImpl,
        requestHeaders,
        timeoutMs,
        tokenUrl,
      });
    }
    throw transientError({ correlationId, status: tokenResponse.status });
  }

  if (!tokenResponse.ok) {
    throw configurationError("The authentication service is not configured correctly.", {
      correlationId,
      status: tokenResponse.status,
    });
  }

  let data;
  try {
    data = await tokenResponse.json();
  } catch (cause) {
    if (attempt < attempts) {
      return exchangeConvexToken({
        attempt: attempt + 1,
        attempts,
        correlationId,
        fetchImpl,
        requestHeaders,
        timeoutMs,
        tokenUrl,
      });
    }
    throw malformedResponseError({ cause, correlationId, status: tokenResponse.status });
  }

  if (validConvexToken(data)) {
    return data.token;
  }
  if (attempt < attempts) {
    return exchangeConvexToken({
      attempt: attempt + 1,
      attempts,
      correlationId,
      fetchImpl,
      requestHeaders,
      timeoutMs,
      tokenUrl,
    });
  }
  throw malformedResponseError({ correlationId, status: tokenResponse.status });
}

export async function fetchConvexTokenFromHeaders(
  requestHeaders,
  {
    correlationId = randomUUID(),
    fetchImpl = fetch,
    maxAttempts = 2,
    timeoutMs = 5000,
    trustedOrigin,
    convexSite = convexSiteUrl,
  } = {}
) {
  if (!isRuntimeFunction(fetchImpl)) {
    throw configurationError("Configure a valid authentication token transport", {
      correlationId,
    });
  }

  const forwardedHeaders = tokenRequestHeaders(requestHeaders);
  if (!forwardedHeaders.cookie) {
    return null;
  }

  let parsedOrigin;
  try {
    parsedOrigin = new URL(trustedOrigin ?? resolveTrustedAppOrigin());
  } catch (cause) {
    throw configurationError(
      "Configure a valid trusted application origin for server authentication",
      {
        cause,
        correlationId,
      }
    );
  }
  if (parsedOrigin.protocol !== "http:" && parsedOrigin.protocol !== "https:") {
    throw configurationError(
      "Configure an HTTP(S) trusted application origin for server authentication",
      { correlationId }
    );
  }

  const attempts = Math.min(
    3,
    Math.max(1, Number.isFinite(Number(maxAttempts)) ? Number(maxAttempts) : 2)
  );
  // Ask Convex directly instead of going through this app's /api/auth proxy:
  // one hop fewer on every portal request. The proxy's only additions were the
  // forwarded host and protocol, which come from the configured origin here,
  // never from the incoming request.
  let tokenUrl;
  try {
    tokenUrl = `${new URL(convexSite).origin}/api/auth/convex/token`;
  } catch (cause) {
    throw configurationError("Configure a valid Convex site URL for server authentication", {
      cause,
      correlationId,
    });
  }
  forwardedHeaders["x-better-auth-forwarded-host"] = parsedOrigin.host;
  forwardedHeaders["x-better-auth-forwarded-proto"] = parsedOrigin.protocol.replace(
    TRAILING_COLON,
    ""
  );

  return await exchangeConvexToken({
    attempt: 1,
    attempts,
    correlationId,
    fetchImpl,
    requestHeaders: forwardedHeaders,
    timeoutMs,
    tokenUrl,
  });
}

const getRequestToken = async () => {
  const requestHeaders = await headers();
  return await fetchConvexTokenFromHeaders(requestHeaders);
};

export async function getToken() {
  return await getRequestToken();
}

async function resolveRequestToken(options) {
  return options && Object.hasOwn(options, "token") ? options.token : await getRequestToken();
}

export async function fetchAuthQuery(query, args, options) {
  const token = await resolveRequestToken(options);
  return await fetchQuery(query, args, {
    token: token ?? undefined,
    url: convexUrl,
  });
}

/** Convex gave up on a mutation because others kept changing what it read. It saved nothing. */
function isWriteCollision(error) {
  if (!(error instanceof Error) || error instanceof ConvexError) {
    return false;
  }
  try {
    return JSON.parse(error.message)?.code === "OptimisticConcurrencyControlFailure";
  } catch {
    return false;
  }
}

/** Sent once more after a collision, a little later so that the others are done. Never after a refusal. */
export async function fetchAuthMutation(mutation, args, options) {
  const token = await resolveRequestToken(options);
  const send = () =>
    fetchMutation(mutation, args, {
      token: token ?? undefined,
      url: convexUrl,
    });
  try {
    return await send();
  } catch (error) {
    if (!isWriteCollision(error)) {
      throw error;
    }
  }
  await delay(100 + Math.random() * 200);
  return await send();
}

export async function fetchAuthAction(action, args, options) {
  const token = await resolveRequestToken(options);
  return await fetchAction(action, args, {
    token: token ?? undefined,
    url: convexUrl,
  });
}

export async function getServerUser(options) {
  const token = await resolveRequestToken(options);
  if (!token) {
    return null;
  }
  return await fetchAuthQuery(anyApi.auth.getCurrentUser, {}, { token });
}

/**
 * The signed-in user, or a redirect to the sign-in page for `callbackUrl`'s area. `returnPath`
 * (the page that was asked for) rides along as `returnTo` only when it is inside that area.
 */
export async function requireAuth(callbackUrl, options, { returnPath } = {}) {
  const variant = getAuthVariantFromCallbackUrl(callbackUrl || "/account");
  // Only redirect for true unauthenticated states.
  // Let other errors bubble so we don't trap users in a login loop.
  const user = await getServerUser(options);
  if (!user) {
    redirect(signInHrefWithReturn(returnPath, variant));
  }

  return { session: { user }, user };
}
