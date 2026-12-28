import type {
  AwayReason,
  CheckInRequirement,
  EnforcementMode,
  GeofenceReason,
  GeolocationErrorCode,
  LocationReading,
  NetworkEntryKind,
  NetworkReason,
  SignalOutcome,
} from "@convex/crm/officeCheckInVerification";
import { canClockOutLate as sharedCanClockOutLate } from "@convex/crm/officeCheckInVerification";
import { displayDateFromIsoDay } from "@/lib/formatDate";
import type { OfficeCheckInSubmitCode } from "./submit";

/**
 * Plain-language copy and time helpers for the Office check-in view.
 *
 * Every signal is evidence, never proof: the copy says what was observed
 * ("your device reported a location inside the office area") and never
 * claims that a network or a location proves someone was in the office.
 */

export type RuleRequirement = CheckInRequirement | "not_configured";

/**
 * The four answers to "What should we check?", in the order the setup form
 * lists them, each with a one-line explanation for the person choosing.
 */
export const REQUIREMENT_CHOICES = [
  {
    help: "Their phone or laptop must report a location within the radius of the office pin.",
    label: "Location",
    value: "geofence",
  },
  {
    help: "They must be connected through one of the office's internet addresses.",
    label: "Office internet",
    value: "network",
  },
  {
    help: "Passes when either the location or the office internet passes.",
    label: "Either one",
    value: "network_or_geofence",
  },
  {
    help: "Passes only when the location and the office internet both pass.",
    label: "Both",
    value: "network_and_geofence",
  },
] as const satisfies readonly { help: string; label: string; value: CheckInRequirement }[];

/** One line for an office card: what the office checks, in plain words. */
export function describeOfficeCheck(requirement: RuleRequirement) {
  switch (requirement) {
    case "network":
      return "Checks office internet";
    case "geofence":
      return "Checks location";
    case "network_and_geofence":
      return "Checks location and office internet";
    case "network_or_geofence":
      return "Checks location or office internet";
    default:
      return "Nothing to check yet";
  }
}

export function describeRule(requirement: RuleRequirement) {
  switch (requirement) {
    case "network":
      return "This office checks that you're on the office internet.";
    case "geofence":
      return "This office checks your location.";
    case "network_and_geofence":
      return "This office checks your location and that you're on the office internet.";
    case "network_or_geofence":
      return "This office checks your location or the office internet. Either one is enough.";
    default:
      return "This office has no check-in rule yet. Your times are recorded and marked uncertain.";
  }
}

export function describeEnforcement(mode: EnforcementMode) {
  return mode === "enforce"
    ? "If a check doesn't pass, a manager reviews it before it counts."
    : "Results are recorded for review. Nothing is blocked during the pilot.";
}

export const ENFORCEMENT_LABELS = {
  enforce: "Enforce",
  report_only: "Report only",
} satisfies Record<EnforcementMode, string>;

export const NETWORK_KIND_LABELS = {
  office: "Office only",
  office_shared_with_vpn: "Office, shared with VPN",
  vpn_or_proxy_exit: "VPN or proxy",
} satisfies Record<NetworkEntryKind, string>;

/** The answers to "Where are you working today?", asked when a clock-in check fails. */
export const AWAY_REASON_LABELS = {
  market_visit: "Sales call",
  on_tour: "On tour",
  out_of_office: "Work from home",
} satisfies Record<AwayReason, string>;

export const OUTCOME_LABELS = {
  fail: "Fail",
  pass: "Pass",
  uncertain: "Uncertain",
} satisfies Record<SignalOutcome, string>;

const OUTCOME_TONES = {
  fail: "red",
  pass: "green",
  uncertain: "amber",
} satisfies Record<SignalOutcome, "green" | "red" | "amber">;

/**
 * A check that didn't pass reads Fail or Uncertain only while the person hasn't said where they
 * are. Once they have, the badge says what the answer means: On tour and Sales call wait for
 * a manager to check, and Work from home simply wasn't at the office. The evidence is unchanged.
 */
const AWAY_CHECK_BADGES = {
  market_visit: { label: "Under review", tone: "amber" },
  on_tour: { label: "Under review", tone: "amber" },
  out_of_office: { label: "Not in office", tone: "gray" },
} satisfies Record<AwayReason, { label: string; tone: "amber" | "gray" }>;

export function checkBadgeFor(outcome: SignalOutcome, awayReason?: AwayReason) {
  if (outcome !== "pass" && awayReason) {
    return AWAY_CHECK_BADGES[awayReason];
  }
  return { label: OUTCOME_LABELS[outcome], tone: OUTCOME_TONES[outcome] };
}

export function describeNetworkReason(reason: NetworkReason, matchedLabel?: string | null) {
  switch (reason) {
    case "matched_office":
      return matchedLabel
        ? `Connected through the office internet (${matchedLabel}).`
        : "Connected through the office internet.";
    case "shared_with_vpn":
      return "Connected through an address the office shares with VPN users, so it can't confirm the office.";
    case "vpn_or_proxy_exit":
      return "Connected through a VPN or proxy, so the internet address can't confirm the office.";
    case "outside_allowlist":
      return "Not connected through the office internet.";
    case "ip_unavailable":
      return "The internet address couldn't be read for this check.";
    default:
      return "No office internet addresses are set up for this office yet.";
  }
}

export const NETWORK_REASON_SHORT = {
  ip_unavailable: "Not readable",
  matched_office: "Office internet",
  no_networks_configured: "No addresses set up",
  outside_allowlist: "Not on the office list",
  shared_with_vpn: "Shared with VPN",
  vpn_or_proxy_exit: "VPN or proxy exit",
} satisfies Record<NetworkReason, string>;

// The browser reports one "denied" code whether the site setting or the computer's own location
// setting blocked it, so the copy names both instead of guessing which.
const GEOLOCATION_ERROR_COPY = {
  not_supported: "This browser can't share location.",
  permission_denied: "Location wasn't shared. The browser or the device's settings blocked it.",
  position_unavailable: "The device couldn't work out its location.",
  timeout: "The device took too long to find its location.",
} satisfies Record<GeolocationErrorCode, string>;

export function describeGeofenceReason(reason: GeofenceReason, accuracyMeters?: number | null) {
  switch (reason) {
    case "inside":
      return "The device reported a location inside the office area.";
    case "outside":
      return "The device reported a location outside the office area.";
    case "boundary_uncertain":
      return "The location was too close to the edge of the office area to tell.";
    case "accuracy_too_low":
      return accuracyMeters
        ? `The location wasn't precise enough (about ${Math.round(accuracyMeters)} m).`
        : "The location wasn't precise enough.";
    case "stale_reading":
      return "The device sent an old location reading.";
    case "invalid_reading":
      return "The device sent a location that couldn't be used.";
    case "not_provided":
      return "No location was sent with this check.";
    case "no_geofence_configured":
      return "No office location is set up for this office yet.";
    default:
      return GEOLOCATION_ERROR_COPY[reason];
  }
}

const LOCATION_ADVICE = {
  accuracy_too_low:
    "turn on precise location for your browser, or use your phone near a window, then check again.",
  boundary_uncertain: "move further inside, or near a window, then check again.",
  not_supported: "try another browser or your phone.",
  outside: "check again. If it still says outside, ask an admin to check the office's location.",
  permission_denied: "allow location for this site, then check again.",
  position_unavailable: "check that location is on for this device, then check again.",
  stale_reading:
    "wait a moment, keep location on, then check again. If it still uses an old location, reload the page.",
  timeout: "check again, near a window if you can.",
} satisfies Partial<Record<GeofenceReason, string>>;

/**
 * A laptop has no satellite location: it works out where it is from the Wi-Fi networks around it,
 * so it needs Wi-Fi on even when a cable carries the internet.
 */
const LAPTOP_WIFI_ADVICE =
  "turn Wi-Fi on, even if you use a cable, then check again. If that doesn't work, open this page on your phone and press Check again there.";
const LAPTOP_LOCATION_ADVICE = {
  ...LOCATION_ADVICE,
  accuracy_too_low: LAPTOP_WIFI_ADVICE,
  boundary_uncertain: LAPTOP_WIFI_ADVICE,
  position_unavailable: LAPTOP_WIFI_ADVICE,
  stale_reading:
    "turn Wi-Fi on, even if you use a cable, wait a moment, then reload this page and check again. If that doesn't work, open this page on your phone and press Check again there.",
  timeout: LAPTOP_WIFI_ADVICE,
} satisfies Partial<Record<GeofenceReason, string>>;

const NETWORK_ADVICE = {
  outside_allowlist: "connect to the office internet, then check again.",
  vpn_or_proxy_exit: "turn off your VPN, then check again.",
} satisfies Partial<Record<NetworkReason, string>>;

const NETWORK_FIXES = new Map<NetworkReason, string>([
  ["outside_allowlist", NETWORK_ADVICE.outside_allowlist],
  ["vpn_or_proxy_exit", NETWORK_ADVICE.vpn_or_proxy_exit],
]);

const SETUP_ADVICE = "ask an admin to check this office's setup.";

function adviceFor<Reason extends string>(
  advice: Partial<Record<Reason, string>>,
  signal: { outcome: SignalOutcome; reason: Reason } | undefined
) {
  return signal && signal.outcome !== "pass" ? (advice[signal.reason] ?? SETUP_ADVICE) : null;
}

const isLaptop = (platform: LocationHelpPlatform | null) =>
  platform === "mac" || platform === "windows";

/**
 * What someone who is at the office can do about a clock-in check that didn't pass. On a phone,
 * location comes first: it is the one they can usually fix themselves. On a laptop, being on the
 * office internet is surer than its location, so that comes first when it is what's missing.
 */
export function describeNextStep(
  check: {
    geofence?: { outcome: SignalOutcome; reason: GeofenceReason };
    network?: { outcome: SignalOutcome; reason: NetworkReason };
  },
  platform: LocationHelpPlatform | null = null
) {
  const laptop = isLaptop(platform);
  const offNetwork =
    laptop && check.network?.outcome !== "pass" && check.network
      ? NETWORK_FIXES.get(check.network.reason)
      : undefined;
  const step =
    offNetwork ??
    adviceFor<GeofenceReason>(laptop ? LAPTOP_LOCATION_ADVICE : LOCATION_ADVICE, check.geofence) ??
    adviceFor<NetworkReason>(NETWORK_ADVICE, check.network) ??
    SETUP_ADVICE;
  return `If you're at the office, ${step}`;
}

/**
 * Why On tour or Sales call couldn't be saved: both need the person's location, so unlike a
 * clock-in, nothing is recorded without it.
 */
export function describeAwayLocationProblem(code: GeolocationErrorCode) {
  const cause = {
    not_supported: "This browser can't share location. Try your phone, or choose Work from home.",
    permission_denied: "Your browser or device blocked location. The steps below turn it on.",
    position_unavailable:
      "Your device couldn't work out where it is. The steps below check that location is on.",
    timeout: "Your device took too long to find its location. Try again.",
  } satisfies Record<GeolocationErrorCode, string>;
  return `Not saved: On tour and Sales call need your location. ${cause[code]}`;
}

/** "Location at 12:34, accurate to about 20 m" in the office time zone. */
export function describeAwayLocation(
  location: { accuracyMeters: number; capturedAt: number },
  timeZone: string
) {
  return `Location at ${formatOfficeTime(location.capturedAt, timeZone)}, accurate to about ${location.accuracyMeters} m`;
}

/**
 * What the person sees right after the browser declines to give a location.
 * The check-in is still sent; the server records the location as uncertain.
 */
export function describeLocationProblem(code: GeolocationErrorCode) {
  const cause = {
    not_supported:
      "This browser can't share location. Next time, try another browser or your phone.",
    permission_denied: "Your browser or device blocked location. The steps below turn it on.",
    position_unavailable:
      "Your device couldn't work out where it is. The steps below check that location is on.",
    timeout: "Your device took too long to find its location. Try again, or check the steps below.",
  } satisfies Record<GeolocationErrorCode, string>;
  return `Recorded without your location, so this check is marked uncertain. ${cause[code]}`;
}

export type LocationHelpPlatform = "android" | "iphone" | "mac" | "windows";

/** Steps to turn location on, per platform, in the order someone would check them. */
export const LOCATION_HELP = {
  android: {
    label: "On Android",
    steps: [
      "Open Settings, then Location, and turn it on.",
      "In your browser, allow Location for this site. In Chrome: ⋮, Settings, Site settings, Location.",
      "In Settings, open Apps, then your browser, then Permissions, then Location, and turn on Use precise location.",
      "Come back and press the button again.",
    ],
  },
  iphone: {
    label: "On an iPhone or iPad",
    steps: [
      "Open Settings, then Privacy & Security, then Location Services, and turn it on.",
      "In the same list, open your browser (Safari Websites for Safari), choose While Using the App and turn on Precise Location.",
      "Come back and press the button again.",
    ],
  },
  mac: {
    label: "On a Mac",
    steps: [
      "In the browser, click the icon left of the address and set Location to Allow for this site.",
      "Open System Settings, then Privacy & Security, then Location Services. Turn it on, and turn it on for your browser.",
      "Turn Wi-Fi on, even if you use a cable. The computer finds its place from the Wi-Fi around it.",
      "Reload this page and press the button again.",
    ],
  },
  windows: {
    label: "On Windows",
    steps: [
      "In the browser, click the icon left of the address and set Location to Allow for this site.",
      "Open Settings, then Privacy & security, then Location. Turn on Location services and “Let desktop apps access your location”.",
      "Turn Wi-Fi on, even if you use a cable. The computer finds its place from the Wi-Fi around it.",
      "Reload this page and press the button again.",
    ],
  },
} satisfies Record<LocationHelpPlatform, { label: string; steps: string[] }>;

const HELP_PLATFORM_ORDER = ["mac", "windows", "iphone", "android"] as const;
const IOS_AGENT = /iPhone|iPad|iPod/;
const ANDROID_AGENT = /Android/;
const MAC_AGENT = /Macintosh|Mac OS X/;
const WINDOWS_AGENT = /Windows/;

/** Help applies when location could be turned on; an unsupported browser has nothing to turn on. */
export function needsLocationHelp(code: GeolocationErrorCode) {
  return code !== "not_supported";
}

/**
 * The platform to show steps for first, from the browser's user agent. iPadOS reports a Mac user
 * agent, so a Mac with a touch screen is treated as an iPad. Unknown platforms get every set.
 */
export function locationHelpPlatform(device: {
  maxTouchPoints: number;
  userAgent: string;
}): LocationHelpPlatform | null {
  const agent = device.userAgent;
  if (IOS_AGENT.test(agent)) {
    return "iphone";
  }
  if (ANDROID_AGENT.test(agent)) {
    return "android";
  }
  if (MAC_AGENT.test(agent)) {
    return device.maxTouchPoints > 1 ? "iphone" : "mac";
  }
  return WINDOWS_AGENT.test(agent) ? "windows" : null;
}

/** The current platform first, then the others. */
export function locationHelpOrder(platform: LocationHelpPlatform | null) {
  return platform
    ? [platform, ...HELP_PLATFORM_ORDER.filter((entry) => entry !== platform)]
    : [...HELP_PLATFORM_ORDER];
}

const CHECK_IN_ERROR_COPY = {
  ALREADY_CLOCKED_OUT: "You've already clocked out today. A manager can correct your times.",
  FORBIDDEN: "This account can't clock in. Contact an admin if that's wrong.",
  INVALID_REQUEST: "The check-in couldn't be sent. Reload the page and try again.",
  NO_CONNECTION:
    "Citius Connect couldn't be reached, so this may not be recorded. Check your internet, then reload the page to see whether it was recorded before pressing again.",
  NO_OFFICE_ASSIGNED: "You aren't assigned to an office yet. Ask an admin to assign you.",
  NO_STAFF_PROFILE: "Your staff profile isn't active. Contact an admin.",
  NOT_CLOCKED_IN: "You aren't clocked in, so there's nothing to clock out.",
  OFFICE_INACTIVE: "Your office is marked inactive. Ask an admin to check your office.",
  SESSION_LIMIT_REACHED:
    "You've reached the most sessions one day can hold. A manager can correct your times.",
  UNAUTHENTICATED: "Your session has ended. Sign in again, then retry.",
  UNAVAILABLE:
    "Check-in is unavailable right now. Try again in a minute, and tell an admin if it keeps happening.",
} satisfies Record<OfficeCheckInSubmitCode, string>;

/**
 * After a clock-out got no answer (`NO_CONNECTION`), a later press can find
 * the session already closed and read `NOT_CLOCKED_IN`. That does not mean
 * nothing was recorded: reload first instead of believing the clock-out failed.
 */
export const UNCONFIRMED_CLOCK_OUT_COPY =
  "Your clock-out may already be recorded. Reload the page to check your times before pressing again.";

export function describeCheckInError(code: OfficeCheckInSubmitCode) {
  return CHECK_IN_ERROR_COPY[code];
}

/**
 * A session left open past midnight can still be clocked out from the page for
 * this long after it started; later a manager adds the real time.
 */
export function canClockOutLate(session: { clockInAt: number }, now: number) {
  return sharedCanClockOutLate(session, now);
}

/** Phones that share only an approximate location answer with an area at least this wide. */
const APPROXIMATE_METERS = 1000;

/** A phone sharing an approximate location never passes, however long the press waits. */
export function sharesApproximateLocation(
  reading: LocationReading,
  platform: LocationHelpPlatform | null
) {
  return (
    reading.kind === "position" &&
    reading.accuracyMeters >= APPROXIMATE_METERS &&
    (platform === "android" || platform === "iphone")
  );
}

// ---------------------------------------------------------------------------
// Day status

export type DayStatus =
  | "awaiting_review"
  | "checked_in"
  | "checked_out"
  | "not_checked_in"
  | "rejected";

export interface DayStatusRecord {
  admission: "admitted" | "pending_review" | "rejected";
  status: "closed" | "open";
}

export function dayStatusFor(record: DayStatusRecord | null): DayStatus {
  if (!record) {
    return "not_checked_in";
  }
  if (record.admission === "pending_review") {
    return "awaiting_review";
  }
  if (record.admission === "rejected") {
    return "rejected";
  }
  return record.status === "open" ? "checked_in" : "checked_out";
}

export const DAY_STATUS_LABELS = {
  awaiting_review: "Awaiting review",
  checked_in: "Checked in",
  checked_out: "Checked out",
  not_checked_in: "Not checked in",
  rejected: "Rejected",
} satisfies Record<DayStatus, string>;

export const DAY_STATUS_TONES = {
  awaiting_review: "amber",
  checked_in: "blue",
  checked_out: "gray",
  not_checked_in: "gray",
  rejected: "red",
} satisfies Record<DayStatus, "amber" | "blue" | "gray" | "red">;

export type StatusTone = "amber" | "blue" | "gray" | "green" | "red";

export interface TeamStatus {
  label: string;
  tone: StatusTone;
}

export interface TeamStatusRecord extends DayStatusRecord {
  awayReason?: AwayReason;
  clockIn: { outcome: SignalOutcome };
  source: "manager_entry" | "self";
}

/**
 * One status per person for the team list, always in words: where they are
 * ("In", "Out", "Not in") and, for their own check-in, how the check went.
 * Review states replace the presence word because they need the manager.
 */
export function teamStatusFor(record: TeamStatusRecord | null): TeamStatus {
  if (!record) {
    return { label: "Not in", tone: "gray" };
  }
  if (record.admission === "pending_review") {
    return { label: "Awaiting review", tone: "amber" };
  }
  if (record.admission === "rejected") {
    return { label: "Rejected", tone: "red" };
  }
  const presence = record.status === "open" ? "In" : "Out";
  if (record.source === "manager_entry") {
    return { label: `${presence} · Manual entry`, tone: "gray" };
  }
  const { outcome } = record.clockIn;
  if (outcome === "pass") {
    return { label: `${presence} · Pass`, tone: record.status === "open" ? "green" : "gray" };
  }
  // The person's own answer replaces the failed check; the times column says in or out.
  if (record.awayReason) {
    return {
      label: AWAY_REASON_LABELS[record.awayReason],
      tone: record.status === "open" ? "blue" : "gray",
    };
  }
  return { label: `${presence} · ${OUTCOME_LABELS[outcome]}`, tone: OUTCOME_TONES[outcome] };
}

// ---------------------------------------------------------------------------
// Dates and times (always in the office time zone)

const timeFormatters = new Map<string, Intl.DateTimeFormat>();
const partFormatters = new Map<string, Intl.DateTimeFormat>();

function timeFormatter(timeZone: string) {
  let formatter = timeFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      hourCycle: "h23",
      minute: "2-digit",
      timeZone,
    });
    timeFormatters.set(timeZone, formatter);
  }
  return formatter;
}

function partFormatter(timeZone: string) {
  let formatter = partFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-GB", {
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
      minute: "2-digit",
      month: "2-digit",
      second: "2-digit",
      timeZone,
      year: "numeric",
    });
    partFormatters.set(timeZone, formatter);
  }
  return formatter;
}

/** "09:12" in the office time zone, or an em dash when there is no time. */
export function formatOfficeTime(timestamp: number | null | undefined, timeZone: string) {
  if (timestamp === null || timestamp === undefined) {
    return "—";
  }
  return timeFormatter(timeZone).format(new Date(timestamp));
}

/** "DD/MM/YYYY" for a stored `YYYY-MM-DD` work date. */
export function formatWorkDate(workDate: string) {
  return displayDateFromIsoDay(workDate) || workDate;
}

/** "DD/MM/YYYY, HH:MM" in the office time zone. */
export function formatOfficeDateTime(timestamp: number, timeZone: string) {
  const parts = officeParts(timestamp, timeZone);
  return `${parts.day}/${parts.month}/${parts.year}, ${parts.hour}:${parts.minute}`;
}

function officeParts(timestamp: number, timeZone: string) {
  const values: Record<string, string> = {};
  for (const part of partFormatter(timeZone).formatToParts(new Date(timestamp))) {
    values[part.type] = part.value;
  }
  return {
    day: values.day ?? "00",
    hour: values.hour === "24" ? "00" : (values.hour ?? "00"),
    minute: values.minute ?? "00",
    month: values.month ?? "00",
    second: values.second ?? "00",
    year: values.year ?? "0000",
  };
}

function zoneOffsetMs(timestamp: number, timeZone: string) {
  const parts = officeParts(timestamp, timeZone);
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second)
  );
  return asUtc - Math.floor(timestamp / 1000) * 1000;
}

const WORK_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const CLOCK_TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * Converts a work date and an "HH:MM" wall-clock time in the office time zone
 * into a timestamp. Returns null for malformed input.
 */
export function officeTimeToTimestamp(workDate: string, clockTime: string, timeZone: string) {
  const date = WORK_DATE_PATTERN.exec(workDate);
  const time = CLOCK_TIME_PATTERN.exec(clockTime.trim());
  if (!(date && time)) {
    return null;
  }
  const wallClockAsUtc = Date.UTC(
    Number(date[1]),
    Number(date[2]) - 1,
    Number(date[3]),
    Number(time[1]),
    Number(time[2])
  );
  let candidate = wallClockAsUtc - zoneOffsetMs(wallClockAsUtc, timeZone);
  const corrected = wallClockAsUtc - zoneOffsetMs(candidate, timeZone);
  if (corrected !== candidate) {
    candidate = corrected;
  }
  return candidate;
}

/** "HH:MM" wall-clock time in the office time zone for a time input. */
export function timestampToClockTime(timestamp: number | null | undefined, timeZone: string) {
  if (timestamp === null || timestamp === undefined) {
    return "";
  }
  const parts = officeParts(timestamp, timeZone);
  return `${parts.hour}:${parts.minute}`;
}

/** Validates a manager's reason the same way the server does (3 to 500 characters). */
export function reasonProblem(reason: string) {
  const { length } = reason.trim();
  if (length < 3) {
    return "Enter a reason of at least 3 characters. It's saved in the audit log.";
  }
  if (length > 500) {
    return "Keep the reason under 500 characters.";
  }
  return null;
}

// ---------------------------------------------------------------------------
// Sessions (a person may clock out and clock in again on one day)

export interface SessionTimes {
  clockInAt: number;
  clockOutAt?: number;
}

/** "09:12 → 13:00", or "14:05 → open" while the session is still running. */
export function formatSessionSpan(session: SessionTimes, timeZone: string) {
  const out =
    session.clockOutAt === undefined ? "open" : formatOfficeTime(session.clockOutAt, timeZone);
  return `${formatOfficeTime(session.clockInAt, timeZone)} → ${out}`;
}

/** Oldest first, for reading a day left to right. */
export function chronological<Session extends SessionTimes>(sessions: readonly Session[]) {
  return [...sessions].sort((left, right) => left.clockInAt - right.clockInAt);
}

/** "09:12 → 13:00 · 14:05 → open" */
export function formatSessionsLine(sessions: readonly SessionTimes[], timeZone: string) {
  return chronological(sessions)
    .map((session) => formatSessionSpan(session, timeZone))
    .join(" · ");
}

/** First clock-in to last clock-out of a day, "—" for a still-open last session. */
export function formatDaySpan(sessions: readonly SessionTimes[], timeZone: string) {
  const ordered = chronological(sessions);
  const [first] = ordered;
  const last = ordered.at(-1);
  if (!(first && last)) {
    return "—";
  }
  return `${formatOfficeTime(first.clockInAt, timeZone)} → ${formatOfficeTime(last.clockOutAt, timeZone)}`;
}

/** Who may delete and what is kept: Admin erases, Directors leave a trail. */
export type SessionDeletion = "erase" | "trail";

export const DELETE_SESSION_COPY = {
  erase: "This removes the session and its history completely.",
  trail: "This removes the session. A record of the deletion and your reason is kept.",
} satisfies Record<SessionDeletion, string>;

/** Directors must give a reason; for Admin it is optional and not stored. */
export function deleteReasonProblem(reason: string, deletion: SessionDeletion) {
  if (deletion === "erase" && reason.trim().length === 0) {
    return null;
  }
  return reasonProblem(reason);
}
