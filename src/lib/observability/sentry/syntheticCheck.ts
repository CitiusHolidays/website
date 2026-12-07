import { timingSafeSecretEqual } from "@/lib/serverSecret";
import { normalizeSentryDsn } from "./policy.mjs";

/**
 * Gate for the Preview synthetic `next-server` check (POST /api/monitoring/synthetic-error).
 * Every condition must hold, so the route cannot fire in Production even if a secret leaks:
 *
 * - `VERCEL_ENV` is exactly `preview` or `development` (unset, `production`, or anything else is
 *   refused);
 * - SENTRY_SYNTHETIC_CHECK_SECRET is set, at least 32 characters, and matches the request header;
 * - a valid server DSN is configured, so the thrown error has somewhere to go.
 */

export const SYNTHETIC_CHECK_HEADER = "x-citius-synthetic-check";
export const SYNTHETIC_CHECK_MESSAGE = "Citius synthetic next-server monitoring check";
const MIN_SECRET_LENGTH = 32;
const NON_PRODUCTION_TARGETS = new Set(["development", "preview"]);

export interface SyntheticCheckEnvironment {
  secret: string | undefined;
  serverDsn: string | undefined;
  vercelEnv: string | undefined;
}

export function syntheticCheckAllowed(
  environment: SyntheticCheckEnvironment,
  providedSecret: string | null
) {
  const secret = environment.secret?.trim() ?? "";
  return (
    NON_PRODUCTION_TARGETS.has(environment.vercelEnv ?? "") &&
    secret.length >= MIN_SECRET_LENGTH &&
    normalizeSentryDsn(environment.serverDsn) !== undefined &&
    timingSafeSecretEqual(secret, providedSecret)
  );
}
