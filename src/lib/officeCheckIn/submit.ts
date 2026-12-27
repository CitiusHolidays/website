import { isRuntimeObject, isRuntimeString } from "@/lib/runtimeValues";
import {
  OFFICE_CHECK_IN_ERROR_CODES,
  OFFICE_CHECK_IN_PATH,
  type OfficeCheckInErrorCode,
  type OfficeCheckInRequest,
  type OfficeCheckInResponse,
} from "./contracts";

function unavailable(): OfficeCheckInResponse {
  return { code: "UNAVAILABLE", error: "Check-in is unavailable.", ok: false };
}

/** Reads the route's JSON body without trusting its shape. */
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- This is the parser at the fetch I/O boundary; it validates every field before use.
export function parseOfficeCheckInResponse(value: unknown): OfficeCheckInResponse {
  if (!isRuntimeObject(value)) {
    return unavailable();
  }
  if ("ok" in value && value.ok === true) {
    return { ok: true, replayed: "replayed" in value && value.replayed === true };
  }
  const code = "code" in value ? value.code : undefined;
  const errorCode = OFFICE_CHECK_IN_ERROR_CODES.find((candidate) => candidate === code);
  if (!errorCode) {
    return unavailable();
  }
  const error = "error" in value && isRuntimeString(value.error) ? value.error : "";
  return { code: errorCode, error, ok: false };
}

/** `NO_CONNECTION` never comes from the route: no answer arrived, so it may or may not be recorded. */
export type OfficeCheckInSubmitCode = OfficeCheckInErrorCode | "NO_CONNECTION";
export type OfficeCheckInSubmitResult =
  | { ok: true; replayed: boolean }
  | { code: OfficeCheckInSubmitCode; ok: false };

/** Long enough for a slow phone connection, short enough that a lost one doesn't look stuck. */
const ANSWER_TIMEOUT_MS = 15_000;
const RETRY_DELAY_MS = 1000;

/** The one route call this module makes; a narrower type than `fetch` for test doubles. */
export type OfficeCheckInFetcher = (input: string, init?: RequestInit) => Promise<Response>;

/** One value per button press; the automatic retry reuses it so the server replays this press. */
function newPressId() {
  const uuid = globalThis.crypto?.randomUUID?.();
  if (uuid) {
    return uuid;
  }
  return `press-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** One request, or null when no answer came back. */
async function send(body: OfficeCheckInRequest, fetcher: OfficeCheckInFetcher) {
  try {
    const response = await fetcher(OFFICE_CHECK_IN_PATH, {
      body: JSON.stringify(body),
      cache: "no-store",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      // Lets the browser finish sending when the person closes the page right after pressing.
      keepalive: true,
      method: "POST",
      signal: AbortSignal.timeout(ANSWER_TIMEOUT_MS),
    });
    return parseOfficeCheckInResponse(await response.json().catch(() => null));
  } catch {
    return null;
  }
}

/**
 * Sends a clock-in or clock-out for one press to the portal route. The body
 * carries the action, the location reading and a fresh press id. The route
 * reads the client IP from the edge, so the browser never sends one.
 *
 * A request that gets no answer, or finds check-in briefly unavailable, is
 * sent once more with the same press id. That is safe across office midnight:
 * the server replays the session this press already recorded or closed.
 */
export async function submitOfficeCheckIn(
  request: OfficeCheckInRequest,
  fetcher: OfficeCheckInFetcher = fetch,
  retryDelayMs = RETRY_DELAY_MS
): Promise<OfficeCheckInSubmitResult> {
  const body: OfficeCheckInRequest = {
    action: request.action,
    location: request.location,
    pressId: newPressId(),
  };
  if (request.targetCheckInId !== undefined) {
    body.targetCheckInId = request.targetCheckInId;
  }
  const first = await send(body, fetcher);
  if (first && (first.ok || first.code !== "UNAVAILABLE")) {
    return first;
  }
  await new Promise((resolve) => globalThis.setTimeout(resolve, retryDelayMs));
  const second = await send(body, fetcher);
  if (!second) {
    return { code: "NO_CONNECTION", ok: false };
  }
  // The first one may have been recorded with its answer lost, so a repeat is this press's result.
  return second.ok ? { ok: true, replayed: false } : second;
}
