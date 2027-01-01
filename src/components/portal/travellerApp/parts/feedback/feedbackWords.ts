import {
  TRAVELER_FEEDBACK_CATEGORIES,
  TRAVELER_MAX_PHOTOS,
} from "@convex/lib/travelerFeedbackValidators";
import { formatDisplayDate } from "@/lib/formatDate";

const INDIAN_DAY = new Intl.DateTimeFormat("en-CA", {
  day: "2-digit",
  month: "2-digit",
  timeZone: "Asia/Kolkata",
  year: "numeric",
});

/** The day it is in India, as YYYY-MM-DD: feedback opens by that day, wherever the reader is. */
export const indianDay = (now: number) => INDIAN_DAY.format(now);

/** The form's questions, in the order the app asks them. */
export const QUESTIONS: string[] = TRAVELER_FEEDBACK_CATEGORIES.map(({ label }) => label);
export const QUESTIONS_LINE = QUESTIONS.map((label, index) =>
  index === 0 ? label : label.toLowerCase()
).join(", ");
export const PHOTOS_LINE = `Up to ${TRAVELER_MAX_PHOTOS} from each traveller`;

export interface OwnDay {
  day: string;
  group: string;
}

/** Everything that decides whether travellers can send feedback now. */
export interface Opening {
  /** When staff closed it; null while it is not. */
  closedAt: number | null;
  /** Travellers see this trip in the app. */
  inApp: boolean;
  /** The first day it opens for anyone. Null without dates, undefined when it cannot be read. */
  opensOn: string | null | undefined;
  /** The trip has more than one group, and each may end on a day of its own. */
  severalGroups: boolean;
  /** Today in India, as YYYY-MM-DD. */
  today: string;
}

export const dayReached = ({ opensOn, today }: Opening) => Boolean(opensOn && opensOn <= today);

/** Someone on the trip can send feedback now. */
export const isOpen = (opening: Opening) =>
  opening.closedAt === null && opening.inApp && dayReached(opening);

const NOT_IN_APP = "Nobody can send feedback: travellers do not see this trip in the app yet.";

/** What the first day means for the groups of the trip, for the end of a sentence. */
const onTheDay = ({ severalGroups }: Opening, day: string) =>
  severalGroups
    ? `from ${day}, each group on its own last day`
    : `on ${day}, the last day of the trip`;

/** Whether travellers can send it, in one or two sentences. */
export function openingLine(opening: Opening) {
  const { closedAt, inApp, opensOn } = opening;
  const day = opensOn ? formatDisplayDate(opensOn) : "";
  if (closedAt !== null) {
    const closed = `Closed on ${formatDisplayDate(closedAt)}.`;
    if (dayReached(opening)) {
      return `${closed} Travellers cannot send feedback or add photos.`;
    }
    return day
      ? `${closed} It will not open automatically ${onTheDay(opening, day)}.`
      : `${closed} It will not open automatically on the last day of the trip.`;
  }
  if (!inApp) {
    return NOT_IN_APP;
  }
  if (!day) {
    return `Closed. It opens automatically on the last day of the trip.${opensOn === null ? " This trip has no dates yet." : ""}`;
  }
  return isOpen(opening)
    ? `Open to travellers from ${day}${opening.severalGroups ? ", each group on its own last day" : ""}. Close it when you have what you need.`
    : `Closed. It opens automatically ${onTheDay(opening, day)}.`;
}

/** The button that takes a closing back. It promises only what happens then. */
export function reopenLabel(opening: Opening) {
  if (dayReached(opening)) {
    return opening.inApp ? "Open it again" : "Let it open";
  }
  return opening.opensOn
    ? `Let it open ${opening.severalGroups ? "from" : "on"} ${formatDisplayDate(opening.opensOn)}`
    : "Let it open";
}

/** Under the phone, which shows the form only while someone on the trip has it. */
export function phoneCaption(opening: Opening | null) {
  if (!opening) {
    return "Travellers get the form here while feedback is open.";
  }
  if (isOpen(opening)) {
    return opening.severalGroups ? "Each group gets this form on its own last day." : undefined;
  }
  if (opening.closedAt !== null) {
    return "Closed: travellers have no form here.";
  }
  if (!opening.inApp) {
    return "Travellers have no such screen until they see this trip in the app.";
  }
  return opening.opensOn
    ? `Travellers get the form here ${opening.severalGroups ? "from" : "on"} ${formatDisplayDate(opening.opensOn)}.`
    : "Travellers get the form here on the last day of the trip.";
}

export interface Counted {
  count: number;
  /** There are more than were read. */
  more: boolean;
}

const total = ({ count, more }: Counted) => `${more ? "More than " : ""}${count}`;

/** "63 from the app, 4 from feedback links": a plain count, since nobody counts who could answer. */
export function answersLine({ app, links, more }: { app: number; links: number; more: boolean }) {
  if (app + links === 0) {
    return "No answers yet";
  }
  const parts = [
    app > 0 ? `${app} from the app` : "",
    links > 0 ? `${links} from feedback links` : "",
  ].filter(Boolean);
  return more
    ? `More than ${app + links} answers. The newest: ${parts.join(", ")}`
    : `${app + links === 1 ? "1 answer" : `${app + links} answers`}: ${parts.join(", ")}`;
}

export const notesLine = (notes: Counted) =>
  notes.count === 0 ? "None" : `${total(notes)} ${notes.count === 1 ? "note" : "notes"}`;
