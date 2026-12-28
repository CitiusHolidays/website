import type { GeolocationErrorCode, LocationReading } from "@convex/crm/officeCheckInVerification";

/** Options sent to the browser while reading the location for Clock in / Clock out. */
export const LOCATION_REQUEST_OPTIONS: PositionOptions = {
  enableHighAccuracy: true,
  maximumAge: 0,
  timeout: 15_000,
};

/** Used beside the first request when a device can't give a precise position, such as a laptop. */
const COARSE_REQUEST_OPTIONS: PositionOptions = {
  ...LOCATION_REQUEST_OPTIONS,
  enableHighAccuracy: false,
};

/**
 * How long each part of one location wait may take. The browser's own `timeout`
 * only starts once permission is granted, so a permission prompt that is
 * dismissed or left open can leave both callbacks uncalled; `watchdogMs` ends
 * the wait whatever the browser does, and the press continues without a location.
 */
export interface LocationWaits {
  /** After a first failure, how long to keep trying for any position. */
  fallbackMs: number;
  /** Once a reading is close enough to be useful, how long to wait for a better one. */
  refineMs: number;
  /** After a first rough reading, how long to wait for the device to narrow it down. */
  roughMs: number;
  /** Once only a remembered position has arrived, how long to wait for a fresh one. */
  staleMs: number;
  /** Upper bound on the whole wait. */
  watchdogMs: number;
}

const DEFAULT_WAITS: LocationWaits = {
  fallbackMs: 6000,
  refineMs: 3000,
  roughMs: 8000,
  staleMs: 10_000,
  watchdogMs: 30_000,
};

/** Clocking out is never held back by a check, so it doesn't wait as long for a location. */
export const CLOCK_OUT_WAITS = { watchdogMs: 12_000 } satisfies Partial<LocationWaits>;

/** A reading this precise is used at once: waiting longer wouldn't change the result. */
const PRECISE_METERS = 30;
/** Rougher than this, a reading rarely fits inside an office area, so it's worth a longer wait. */
const ROUGH_METERS = 100;

/**
 * A reading counts as taken for this press when the device stamped it no more
 * than this long before the press. Older ones are the device's remembered
 * position (macOS hands that back first after a sleep, even with
 * `maximumAge: 0`), so the wait continues for a fresh one.
 */
const FRESH_READING_SLACK_MS = 10_000;

/**
 * Epoch milliseconds stay below this until about year 5138. Some WebKit builds
 * report `position.timestamp` in microseconds, which the server would reject
 * as a stale reading; those values are scaled back to milliseconds.
 */
const MICROSECOND_TIMESTAMP_FLOOR = 100_000_000_000_000;

function capturedAtMs(timestamp: number) {
  return timestamp >= MICROSECOND_TIMESTAMP_FLOOR ? Math.round(timestamp / 1000) : timestamp;
}

// GeolocationPositionError codes from the Geolocation API specification.
// POSITION_UNAVAILABLE (2) and any unknown code map to "position_unavailable".
const PERMISSION_DENIED = 1;
const TIMEOUT = 3;

function errorCodeFor(code: number): GeolocationErrorCode {
  if (code === PERMISSION_DENIED) {
    return "permission_denied";
  }
  return code === TIMEOUT ? "timeout" : "position_unavailable";
}

function geolocationApi(): Geolocation | null {
  const runtimeNavigator: Navigator | undefined = globalThis.navigator;
  return runtimeNavigator?.geolocation ?? null;
}

type PositionReading = Extract<LocationReading, { kind: "position" }>;

function readingFrom(position: GeolocationPosition): PositionReading {
  return {
    accuracyMeters: position.coords.accuracy,
    capturedAt: capturedAtMs(position.timestamp),
    kind: "position",
    latitude: position.coords.latitude,
    longitude: position.coords.longitude,
  };
}

/**
 * Takes one device location reading for a Clock in / Clock out or away-answer
 * press, and only when the office rule needs location. It listens only until
 * that press has its reading, then stops, and never rejects: every failure
 * becomes a reading the server records as "uncertain".
 *
 * A device's first answer is often not its best one. Phones start with a rough
 * position and narrow it down, laptops can report "unavailable" just before they
 * find one, and a Mac can hand back the position it remembers. So this keeps the
 * most precise reading taken after the press, stops as soon as one is precise,
 * and otherwise gives the device a few seconds to improve on it. A remembered
 * position is sent only when nothing newer arrives; the server marks it uncertain.
 */
export function readLocation(waits: Partial<LocationWaits> = {}): Promise<LocationReading> {
  const { fallbackMs, refineMs, roughMs, staleMs, watchdogMs } = { ...DEFAULT_WAITS, ...waits };
  const geolocation = geolocationApi();
  if (!geolocation) {
    return Promise.resolve({ code: "not_supported", kind: "error" });
  }
  const pressedAt = Date.now();
  return new Promise((settle) => {
    let settled = false;
    const watchIds: number[] = [];
    let best: PositionReading | null = null;
    let remembered: PositionReading | null = null;
    let failure: GeolocationErrorCode | null = null;
    let deadline: ReturnType<typeof setTimeout> | undefined;

    const finish = () => {
      if (settled) {
        return;
      }
      settled = true;
      globalThis.clearTimeout(watchdog);
      globalThis.clearTimeout(deadline);
      globalThis.removeEventListener?.("pagehide", finish);
      for (const id of watchIds) {
        geolocation.clearWatch(id);
      }
      const position = best ?? remembered;
      // `readAt` is the same device clock as `capturedAt`, so the server can tell how old the
      // reading is even when that clock is wrong.
      settle(
        position
          ? { ...position, readAt: Date.now() }
          : { code: failure ?? "timeout", kind: "error" }
      );
    };
    const finishWithin = (milliseconds: number) => {
      globalThis.clearTimeout(deadline);
      deadline = globalThis.setTimeout(finish, milliseconds);
    };

    const onFresh = (reading: PositionReading) => {
      const previous = best?.accuracyMeters ?? Number.POSITIVE_INFINITY;
      if (best && reading.accuracyMeters >= previous) {
        return;
      }
      const first = best === null;
      best = reading;
      if (reading.accuracyMeters <= PRECISE_METERS) {
        finish();
      } else if (reading.accuracyMeters <= ROUGH_METERS && previous > ROUGH_METERS) {
        finishWithin(refineMs);
      } else if (first) {
        finishWithin(roughMs);
      }
    };
    const onPosition = (position: GeolocationPosition) => {
      if (settled) {
        return;
      }
      const reading = readingFrom(position);
      if (reading.capturedAt >= pressedAt - FRESH_READING_SLACK_MS) {
        onFresh(reading);
        return;
      }
      const waiting = remembered !== null || best !== null || failure !== null;
      remembered = reading;
      if (!waiting) {
        finishWithin(staleMs);
      }
    };
    const onError = (error: GeolocationPositionError) => {
      if (settled) {
        return;
      }
      const code = errorCodeFor(error.code);
      const first = failure === null;
      failure = code;
      if (code === "permission_denied") {
        finish();
      } else if (first && !best) {
        // The browser keeps the first watch going after these errors. A second one that accepts
        // a less precise position helps devices without GPS.
        watch(COARSE_REQUEST_OPTIONS);
        finishWithin(fallbackMs);
      }
    };
    const watch = (options: PositionOptions) => {
      if (settled) {
        return;
      }
      try {
        const id = geolocation.watchPosition(onPosition, onError, options);
        if (settled) {
          // The browser answered synchronously, before the id existed to clear.
          geolocation.clearWatch(id);
        } else {
          watchIds.push(id);
        }
      } catch {
        failure ??= "not_supported";
        finish();
      }
    };

    const watchdog = globalThis.setTimeout(finish, watchdogMs);
    // Leaving the page ends the wait, so the press is still sent with what is known by then.
    globalThis.addEventListener?.("pagehide", finish);
    watch(LOCATION_REQUEST_OPTIONS);
  });
}
