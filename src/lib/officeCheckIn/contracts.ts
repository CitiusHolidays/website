import type { LocationReading } from "@convex/crm/officeCheckInVerification";
import { isRuntimeNumber, isRuntimeString } from "@convex/lib/runtimeValues";
import { isJsonObject } from "@/lib/jsonValue";

export const OFFICE_CHECK_IN_PATH = "/api/portal/office-check-in";
export const OFFICE_CHECK_IN_BODY_LIMIT_BYTES = 2048;

export type OfficeCheckInAction = "clock_in" | "clock_out";

/**
 * Browser request body. It carries the device location reading and one press
 * id per button press. The client IP is never part of the body: the route
 * reads it from the edge.
 */
export interface OfficeCheckInRequest {
  action: OfficeCheckInAction;
  location: LocationReading;
  /**
   * Generated once per press and reused by the automatic retry, so the server
   * replays the session that press already recorded or closed.
   */
  pressId?: string;
  /** The open session the browser displayed when a clock-out was pressed. */
  targetCheckInId?: string;
}

export const OFFICE_CHECK_IN_ERROR_CODES = [
  "ALREADY_CLOCKED_OUT",
  "FORBIDDEN",
  "INVALID_REQUEST",
  "NO_OFFICE_ASSIGNED",
  "NO_STAFF_PROFILE",
  "NOT_CLOCKED_IN",
  "OFFICE_INACTIVE",
  "SESSION_LIMIT_REACHED",
  "UNAUTHENTICATED",
  "UNAVAILABLE",
] as const;
export type OfficeCheckInErrorCode = (typeof OFFICE_CHECK_IN_ERROR_CODES)[number];

export type OfficeCheckInResponse =
  | { ok: true; replayed: boolean }
  | { code: OfficeCheckInErrorCode; error: string; ok: false };

/** The caller's own public address, or null while the site isn't set up to read addresses. */
export type OfficeConnectionResponse =
  | { address: string | null; ok: true }
  | { code: OfficeCheckInErrorCode; error: string; ok: false };

const GEOLOCATION_ERRORS = [
  "permission_denied",
  "position_unavailable",
  "timeout",
  "not_supported",
] as const;

/** Opaque, URL-safe press identifier; 64 characters keeps it well inside the body limit. */
const PRESS_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
/** Opaque Convex session id; table ids and synthetic test ids stay URL-safe and bounded. */
const TARGET_CHECK_IN_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

function finiteNumber<Value>(value: Value): number | null {
  return isRuntimeNumber(value) && Number.isFinite(value) ? value : null;
}

function parseLocation<Value>(value: Value): LocationReading | null {
  if (!isJsonObject(value)) {
    return null;
  }
  if (value.kind === "not_requested") {
    return { kind: "not_requested" };
  }
  if (value.kind === "error") {
    const code = GEOLOCATION_ERRORS.find((known) => known === value.code);
    return code ? { code, kind: "error" } : null;
  }
  if (value.kind !== "position") {
    return null;
  }
  const latitude = finiteNumber(value.latitude);
  const longitude = finiteNumber(value.longitude);
  const accuracyMeters = finiteNumber(value.accuracyMeters);
  const capturedAt = finiteNumber(value.capturedAt);
  if (latitude === null || longitude === null || accuracyMeters === null || capturedAt === null) {
    return null;
  }
  const reading: LocationReading = {
    accuracyMeters,
    capturedAt,
    kind: "position",
    latitude,
    longitude,
  };
  const readAt = finiteNumber(value.readAt);
  return readAt === null ? reading : { ...reading, readAt };
}

/**
 * Parses a JSON body at the route boundary. Only the action, a valid press id
 * (optional for legacy pages), a valid clock-out target session and a rebuilt
 * location reading survive; unknown keys (including any `ip`) are dropped.
 */
export function parseOfficeCheckInRequest<Value>(value: Value): OfficeCheckInRequest | null {
  if (!isJsonObject(value)) {
    return null;
  }
  const action = value.action === "clock_in" || value.action === "clock_out" ? value.action : null;
  const location = parseLocation(value.location);
  const { pressId, targetCheckInId } = value;
  if (pressId !== undefined && !(isRuntimeString(pressId) && PRESS_ID_PATTERN.test(pressId))) {
    return null;
  }
  if (!(action && location)) {
    return null;
  }
  if (
    targetCheckInId !== undefined &&
    (action !== "clock_out" ||
      !isRuntimeString(targetCheckInId) ||
      !TARGET_CHECK_IN_ID_PATTERN.test(targetCheckInId))
  ) {
    return null;
  }
  const request: OfficeCheckInRequest = { action, location };
  if (pressId !== undefined) {
    request.pressId = pressId;
  }
  if (targetCheckInId !== undefined) {
    request.targetCheckInId = targetCheckInId;
  }
  return request;
}
