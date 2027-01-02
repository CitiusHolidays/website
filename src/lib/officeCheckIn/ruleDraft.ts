import {
  type CheckInRequirement,
  DEFAULT_OFFICE_TIME_ZONE,
  type EnforcementMode,
  type GeofenceRule,
  type NetworkEntryKind,
  parseCidr,
  requiresLocation,
  requiresNetwork,
  validateBranchRule,
} from "@convex/crm/officeCheckInVerification";
import {
  ENFORCEMENT_LABELS,
  NETWORK_KIND_LABELS,
  REQUIREMENT_CHOICES,
  reasonProblem,
} from "./presentation";

/**
 * The office settings form as plain text, and the checks that turn it into a
 * `saveRule` payload. Kept out of the component so the parsing is testable on
 * its own and the form stays a thin view.
 */

const DEFAULT_RADIUS_METERS = 150;
const DEFAULT_ACCURACY_METERS = 75;

export interface NetworkDraft {
  cidr: string;
  key: string;
  kind: NetworkEntryKind;
  label: string;
}

export interface RuleDraft {
  accuracy: string;
  location: string;
  mode: EnforcementMode;
  networks: NetworkDraft[];
  radius: string;
  reason: string;
  requirement: CheckInRequirement | "";
  timeZone: string;
}

interface SavedRule {
  enforcementMode: EnforcementMode;
  geofence?: GeofenceRule | null;
  networks: { cidr: string; kind: NetworkEntryKind; label: string }[];
  requirement: CheckInRequirement;
  timeZone: string;
}

export type CoordinatesResult =
  | { kind: "empty" }
  | { kind: "invalid"; message: string }
  | { kind: "ok"; latitude: number; longitude: number }
  | { kind: "swapped"; latitude: number; longitude: number };

const NUMBER = String.raw`(-?\d{1,3}(?:\.\d+)?)`;
// "19.2183687, 72.9705434", "19.2183687 72.9705434", "(19.21, 72.97)"
const PAIR_PATTERN = new RegExp(String.raw`^\(?\s*${NUMBER}\s*(?:,\s*|\s+)${NUMBER}\s*\)?$`);
// A pasted Google Maps link: ".../@19.2183687,72.9705434,17z" or "?q=19.21,72.97"
const MAP_LINK_PATTERN = new RegExp(String.raw`(?:@|[?&]q=|[?&]ll=)${NUMBER},\s*${NUMBER}`);

const isLatitude = (value: number) => value >= -90 && value <= 90;
const isLongitude = (value: number) => value >= -180 && value <= 180;

/**
 * Reads the coordinates people copy from Google Maps (right-click on the pin,
 * then click the numbers). Latitude comes first. When the first number can
 * only be a longitude, the pair is reported as swapped with the corrected order.
 */
export function parseCoordinates(text: string): CoordinatesResult {
  const trimmed = text.trim().replaceAll("°", "");
  if (!trimmed) {
    return { kind: "empty" };
  }
  const match = PAIR_PATTERN.exec(trimmed) ?? MAP_LINK_PATTERN.exec(trimmed);
  if (!match) {
    return {
      kind: "invalid",
      message:
        "Paste two numbers separated by a comma, as Google Maps shows them, for example 19.2183687, 72.9705434.",
    };
  }
  const first = Number(match[1]);
  const second = Number(match[2]);
  if (isLatitude(first) && isLongitude(second)) {
    return { kind: "ok", latitude: first, longitude: second };
  }
  if (isLatitude(second) && isLongitude(first)) {
    return { kind: "swapped", latitude: second, longitude: first };
  }
  return {
    kind: "invalid",
    message: "These numbers aren't a place on the map. Copy them again from Google Maps.",
  };
}

export function formatCoordinates(latitude: number, longitude: number) {
  return `${latitude}, ${longitude}`;
}

export function mapLinkFor(latitude: number, longitude: number) {
  return `https://www.google.com/maps?q=${latitude},${longitude}`;
}

function numberText(value: number | undefined, fallback: number) {
  return String(value ?? fallback);
}

export function draftFromRule(rule: SavedRule | null, officeName: string): RuleDraft {
  const geofence = rule?.geofence ?? null;
  return {
    accuracy: numberText(geofence?.maxAccuracyMeters, DEFAULT_ACCURACY_METERS),
    location: geofence ? formatCoordinates(geofence.latitude, geofence.longitude) : "",
    mode: rule?.enforcementMode ?? "report_only",
    networks: (rule?.networks ?? []).map((entry, index) => ({ ...entry, key: `saved-${index}` })),
    radius: numberText(geofence?.radiusMeters, DEFAULT_RADIUS_METERS),
    reason: rule ? `Updated ${officeName} settings` : `Set up ${officeName}`,
    requirement: rule?.requirement ?? "",
    timeZone: rule?.timeZone ?? DEFAULT_OFFICE_TIME_ZONE,
  };
}

/** What the form calls each part that two people can both change. The reason is each one's own. */
const PART_LABELS = {
  accuracy: "Accuracy limit (metres)",
  location: "Office location",
  mode: "Mode",
  networks: "Office internet addresses",
  radius: "Radius (metres)",
  requirement: "What should we check?",
  timeZone: "Time zone",
} satisfies Partial<Record<keyof RuleDraft, string>>;
type Part = keyof typeof PART_LABELS;
// SAFETY: the keys of an object written out above.
const PARTS = Object.keys(PART_LABELS) as Part[];

const addressText = (networks: readonly NetworkDraft[]) =>
  networks
    .flatMap(({ cidr, kind, label }) =>
      cidr.trim() || label.trim() ? [`${label} ${cidr} (${NETWORK_KIND_LABELS[kind]})`.trim()] : []
    )
    .join(", ");

function partInWords(draft: RuleDraft, part: Part) {
  switch (part) {
    case "mode":
      return ENFORCEMENT_LABELS[draft.mode];
    case "networks":
      return addressText(draft.networks);
    case "requirement":
      return REQUIREMENT_CHOICES.find(({ value }) => value === draft.requirement)?.label ?? "";
    default:
      return draft[part];
  }
}

const sameAddress = (one: NetworkDraft, other: NetworkDraft) =>
  one.cidr.trim() === other.cidr.trim() &&
  one.kind === other.kind &&
  one.label.trim() === other.label.trim();
const atAddress = (networks: readonly NetworkDraft[], { cidr }: NetworkDraft) =>
  networks.find((entry) => entry.cidr.trim() === cidr.trim());

/**
 * The addresses one by one, so that what a colleague added, changed or removed stays beside what this
 * person typed. Each line keeps the key it has on the screen. `isClash`: both changed the same line.
 */
function overNewerAddresses(
  typed: readonly NetworkDraft[],
  opened: readonly NetworkDraft[],
  saved: readonly NetworkDraft[]
) {
  let isClash = false;
  const now = saved.map((entry) => {
    const key = atAddress(opened, entry)?.key ?? crypto.randomUUID();
    return { ...entry, key };
  });
  const networks = now.flatMap((entry) => {
    const before = opened.find(({ key }) => key === entry.key);
    const mine = typed.find(({ key }) => key === entry.key);
    if (!before) {
      // New from the colleague. The same address added here as well is one line.
      const added = atAddress(typed, entry);
      isClash ||= added !== undefined && !sameAddress(added, entry);
      return added ? [] : [entry];
    }
    const isTheirs = !sameAddress(before, entry);
    if (!mine) {
      isClash ||= isTheirs;
      return [];
    }
    if (sameAddress(mine, before)) {
      return [entry];
    }
    isClash ||= isTheirs && !sameAddress(mine, entry);
    return [mine];
  });
  const kept = new Set(networks.map(({ key }) => key));
  for (const mine of typed) {
    const before = opened.find(({ key }) => key === mine.key);
    // A line that was left alone and is not saved any more went with the colleague's save.
    if (!(kept.has(mine.key) || (before && sameAddress(mine, before)))) {
      isClash ||= before !== undefined && before.cidr.trim() !== "";
      networks.push(mine);
    }
  }
  return { isClash, networks, now };
}

/**
 * A colleague saved the settings while this form was open. The form goes on from what is saved now:
 * `opened` is that, and in `draft` a part this person left alone takes it, while a part they changed
 * keeps what they typed. `told` says what changed under their hands, or nothing when nobody changed the
 * same part.
 */
export function overNewerRule(draft: RuleDraft, opened: RuleDraft, now: RuleDraft) {
  const addresses = overNewerAddresses(draft.networks, opened.networks, now.networks);
  const isSame = (one: RuleDraft, other: RuleDraft, part: Part) =>
    partInWords(one, part).trim() === partInWords(other, part).trim();
  const untouched = PARTS.filter((part) => isSame(draft, opened, part));
  const clashes = PARTS.filter((part) =>
    part === "networks"
      ? addresses.isClash
      : !(isSame(draft, opened, part) || isSame(now, opened, part) || isSame(now, draft, part))
  ).map((part) => {
    const words = partInWords(now, part).trim();
    return words ? `“${PART_LABELS[part]}” is now ${words}` : `“${PART_LABELS[part]}” is now empty`;
  });
  return {
    draft: {
      ...draft,
      ...Object.fromEntries(untouched.map((part) => [part, now[part]])),
      networks: addresses.networks,
      reason: draft.reason === opened.reason ? now.reason : draft.reason,
    },
    opened: { ...now, networks: addresses.now },
    told: clashes.length > 0 ? `${clashes.join(". ")}. ${SAVED_MEANWHILE}` : "",
  };
}
const SAVED_MEANWHILE =
  "Someone else saved that while this form was open, so your change is not saved yet. What you typed is still here. Check it, then save again to keep it.";

function wholeNumber(text: string) {
  const trimmed = text.trim();
  const value = Number(trimmed);
  return trimmed && Number.isFinite(value) ? value : null;
}

/** The field an address keeps its two answers in, as the form names them. */
export const addressField = (key: string) => `address-${key}`;
export const addressNameField = (key: string) => `address-name-${key}`;

type Problems = Record<string, string>;

function geofenceFromDraft(draft: RuleDraft, problems: Problems): GeofenceRule | null {
  const coordinates = parseCoordinates(draft.location);
  if (coordinates.kind === "empty") {
    problems.location = "Paste the office's location from Google Maps.";
  } else if (coordinates.kind === "invalid") {
    problems.location = coordinates.message;
  } else if (coordinates.kind === "swapped") {
    problems.location = `The location numbers look the wrong way round. Latitude comes first: ${formatCoordinates(coordinates.latitude, coordinates.longitude)}.`;
  }
  const radiusMeters = wholeNumber(draft.radius);
  const maxAccuracyMeters = wholeNumber(draft.accuracy);
  if (radiusMeters === null) {
    problems.radius = "Enter the radius in metres, for example 150.";
  }
  if (maxAccuracyMeters === null) {
    problems.accuracy = "Enter the accuracy limit in metres, for example 75.";
  }
  if (coordinates.kind !== "ok" || radiusMeters === null || maxAccuracyMeters === null) {
    return null;
  }
  const { latitude, longitude } = coordinates;
  return { latitude, longitude, maxAccuracyMeters, radiusMeters };
}

function networksFromDraft(draft: RuleDraft, problems: Problems) {
  const networks = draft.networks.flatMap((entry) => {
    const cidr = entry.cidr.trim();
    const label = entry.label.trim();
    return cidr || label ? [{ cidr, key: entry.key, kind: entry.kind, label }] : [];
  });
  for (const entry of networks) {
    if (!parseCidr(entry.cidr)) {
      problems[addressField(entry.key)] =
        `"${entry.cidr || entry.label}" isn't an internet address. Ask IT for the office's public address, for example 203.0.113.10.`;
    } else if (!entry.label) {
      problems[addressNameField(entry.key)] = `Give ${entry.cidr} a name, for example "Main line".`;
    }
  }
  return networks.map(({ cidr, kind, label }) => ({ cidr, kind, label }));
}

export interface RuleSubmission {
  enforcementMode: EnforcementMode;
  geofence: GeofenceRule | null;
  networks: { cidr: string; kind: NetworkEntryKind; label: string }[];
  reason: string;
  requirement: CheckInRequirement;
  timeZone: string;
}

/** The field a server rule is about. A rule about several fields keeps no field of its own. */
function ruleField(message: string, networks: readonly NetworkDraft[]) {
  if (message.startsWith("Office coordinates")) {
    return "location";
  }
  if (message.startsWith("Radius")) {
    return "radius";
  }
  if (message.startsWith("Accuracy limit")) {
    return "accuracy";
  }
  const entry = networks.find(({ cidr }) => cidr.trim() && message.includes(`"${cidr.trim()}"`));
  if (!entry) {
    return "rule";
  }
  return message.startsWith("Network") ? addressNameField(entry.key) : addressField(entry.key);
}

export interface RuleDraftCheck {
  /** What each field needs, by the name the form gives it. */
  problems: Problems;
  submission: RuleSubmission | null;
}

/**
 * Checks the form the way the server will, in plain words. A part the chosen
 * check doesn't use is hidden in the form, so the saved values for it are sent
 * back unchanged rather than silently cleared.
 */
export function checkRuleDraft(draft: RuleDraft, saved: SavedRule | null): RuleDraftCheck {
  const problems: Problems = {};
  const { requirement } = draft;
  if (!requirement) {
    problems.requirement = "Choose what this office should check.";
  }
  const usesLocation = requirement !== "" && requiresLocation(requirement);
  const usesNetwork = requirement !== "" && requiresNetwork(requirement);
  const geofence = usesLocation ? geofenceFromDraft(draft, problems) : (saved?.geofence ?? null);
  const networks = usesNetwork ? networksFromDraft(draft, problems) : (saved?.networks ?? []);
  const reasonError = reasonProblem(draft.reason);
  if (reasonError) {
    problems.reason = reasonError;
  }
  if (!requirement || Object.keys(problems).length > 0) {
    return { problems, submission: null };
  }
  const rule = { enforcementMode: draft.mode, geofence, networks, requirement };
  for (const message of validateBranchRule(rule)) {
    problems[ruleField(message, draft.networks)] ??= message;
  }
  if (Object.keys(problems).length > 0) {
    return { problems, submission: null };
  }
  return {
    problems,
    submission: {
      enforcementMode: draft.mode,
      geofence,
      networks,
      reason: draft.reason.trim(),
      requirement,
      timeZone: draft.timeZone.trim() || DEFAULT_OFFICE_TIME_ZONE,
    },
  };
}
