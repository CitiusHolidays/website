import { APICallError } from "ai";
import { isJsonObject } from "../jsonValue";
import { isRuntimeNumber, isRuntimeString } from "../runtimeValues";

const MINUTE_MS = 60_000;
/** Gone from the free list: no use asking again soon. */
const GONE_REST_MS = 60 * MINUTE_MS;
const BUSY_REST_MS = MINUTE_MS;
const SILENT_REST_MS = MINUTE_MS;
/** Credits can be bought at any moment, so even a used-up day is asked about again after this. */
const ALLOWANCE_REST_MS = 10 * MINUTE_MS;

const ALLOWANCE_PATTERN = /free-models-per-(?:day|min)/i;

export class ModelSilentError extends Error {
  constructor() {
    super("The model said nothing in time");
    this.name = "ModelSilentError";
  }
}

/** OpenRouter's free requests are counted for the whole account, so no other free model can help. */
export class AllowanceUsedUpError extends Error {
  readonly restMs: number;
  constructor(restMs: number, options?: ErrorOptions) {
    super("The account's free AI requests are used up", options);
    this.name = "AllowanceUsedUpError";
    this.restMs = restMs;
  }
}

function failureStatus(cause: unknown): number | undefined {
  if (APICallError.isInstance(cause)) {
    return cause.statusCode;
  }
  return isJsonObject(cause) && isRuntimeNumber(cause.code) ? cause.code : undefined;
}

function failureText(cause: unknown): string {
  if (APICallError.isInstance(cause)) {
    return `${cause.message} ${cause.responseBody ?? ""}`;
  }
  return isJsonObject(cause) && isRuntimeString(cause.message) ? cause.message : "";
}

function allowanceRestMs(cause: unknown, now: number): number {
  const reset = APICallError.isInstance(cause)
    ? Number(cause.responseHeaders?.["x-ratelimit-reset"])
    : Number.NaN;
  return reset > now ? Math.min(reset - now, ALLOWANCE_REST_MS) : BUSY_REST_MS;
}

/** One busy model and a used-up account both answer 429; only the account's names its free limit. */
export function asAllowanceUsedUp(cause: unknown, now: number): AllowanceUsedUpError | null {
  if (cause instanceof AllowanceUsedUpError) {
    return cause;
  }
  return failureStatus(cause) === 429 && ALLOWANCE_PATTERN.test(failureText(cause))
    ? new AllowanceUsedUpError(allowanceRestMs(cause, now), { cause })
    : null;
}

function restAfterMs(cause: unknown): number {
  const status = failureStatus(cause);
  if (status === 404) {
    return GONE_REST_MS;
  }
  if (status === 429) {
    return BUSY_REST_MS;
  }
  return cause instanceof ModelSilentError ? SILENT_REST_MS : 0;
}

/**
 * What this server has just learned about the models, so the next visitor does not pay to learn it
 * again. It lives in memory: a new server starts with a clean sheet and finds out in one request.
 */
export class ModelAvailability {
  private allowanceBackAt = 0;
  private readonly now: () => number;
  private readonly restingUntil = new Map<string, number>();

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  /** The models worth asking, in order. With every one resting, the first is asked anyway. */
  ready(models: readonly string[]): readonly string[] {
    const now = this.now();
    if (this.allowanceBackAt > now) {
      throw new AllowanceUsedUpError(this.allowanceBackAt - now);
    }
    const awake = models.filter((model) => (this.restingUntil.get(model) ?? 0) <= now);
    return awake.length > 0 ? awake : models.slice(0, 1);
  }

  learnFrom(model: string, cause: unknown): void {
    const now = this.now();
    if (cause instanceof AllowanceUsedUpError) {
      this.allowanceBackAt = now + cause.restMs;
      return;
    }
    const restMs = restAfterMs(cause);
    if (restMs > 0) {
      this.restingUntil.set(model, now + restMs);
    }
  }
}
