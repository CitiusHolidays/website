import type { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { formatDisplayDate } from "@/lib/formatDate";
import type { TravellerAppPartId } from "./travellerAppParts";

export type TravellerAppSummary = FunctionReturnType<typeof api.crm.travellerAppParts.summary>;

/** Where a part stands, in one short line. */
export interface PartLine {
  /** Someone has to do something. The words say what; the dot only draws the eye. */
  attention?: boolean;
  text: string;
}

export type PartLines = Record<TravellerAppPartId, PartLine>;

const counted = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

function dayPlanLine({ dayPlan }: TravellerAppSummary) {
  const { draftChanges, drafts, firstDrafts, groupsWithOwnPlan, version } = dayPlan;
  if (draftChanges > 0) {
    return `Draft changes ${counted(draftChanges, "thing")}`;
  }
  if (firstDrafts > 0) {
    return version > 0 ? "Group draft, not published yet" : "Draft, not published yet";
  }
  if (drafts > 0) {
    return "Draft, nothing changed yet";
  }
  if (version > 0) {
    return `Version ${version}, published`;
  }
  return groupsWithOwnPlan > 0
    ? counted(groupsWithOwnPlan, "group has a plan", "groups have a plan")
    : "No plan yet";
}

function photoLine({
  groups,
  moreGroups,
  photo: { groupsWithOwnPhoto: own, trip },
}: TravellerAppSummary) {
  if (moreGroups) {
    // Not every group was looked at, so this says nothing about all of them.
    return `${trip ? "Trip photo" : "No trip photo"}, ${groups}+ groups`;
  }
  if (own > 0) {
    return trip
      ? `Trip photo, ${own} with ${own === 1 ? "its" : "their"} own`
      : `${own} of ${counted(groups, "group")} ${own === 1 ? "has" : "have"} one`;
  }
  if (!trip) {
    return "No photo chosen";
  }
  if (groups < 2) {
    return "One photo";
  }
  return `One photo, ${groups === 2 ? "both" : `all ${groups}`} groups`;
}

function flightsLine({
  flights: { clashing, groups, without },
  travelling,
}: TravellerAppSummary): PartLine {
  if (groups === 0) {
    return { text: "No flights yet" };
  }
  if (without === null || clashing === null || travelling === 0) {
    return { text: "Flights added" };
  }
  if (clashing > 0) {
    return {
      attention: true,
      text:
        without > 0
          ? `${without} with no flight, ${clashing} with a booking clash`
          : counted(clashing, "traveller has a booking clash", "travellers have a booking clash"),
    };
  }
  return without > 0
    ? {
        attention: true,
        text: counted(without, "traveller has no flight", "travellers have no flight"),
      }
    : { text: "Everyone has a flight" };
}

function contactsLine({ contacts: { hidden, shown } }: TravellerAppSummary) {
  if (hidden + shown === 0) {
    return "None added";
  }
  return hidden > 0 ? `${shown} shown, ${hidden} hidden` : `${shown} shown`;
}

function announcementsLine({ announcements: { lastSentAt, more, sent } }: TravellerAppSummary) {
  return lastSentAt === null
    ? "None sent"
    : `${more ? `More than ${sent}` : sent} sent, last on ${formatDisplayDate(lastSentAt)}`;
}

function checklistLine({ checklist, travelling }: TravellerAppSummary): PartLine {
  const { behind, published, started } = checklist;
  if (!published) {
    return { text: started ? "Draft, not published yet" : "Not started" };
  }
  if (behind === null || travelling === 0) {
    return { text: "Published" };
  }
  return behind > 0
    ? { attention: true, text: `${counted(behind, "traveller")} behind` }
    : { text: "Nobody is behind" };
}

function destinationLine({ destination }: TravellerAppSummary) {
  return destination
    ? `${destination.title}, ${destination.published ? "published" : "draft"}`
    : "None chosen";
}

function invitesLine({ invites: { ready } }: TravellerAppSummary) {
  if (ready === null) {
    return "Too many travellers to count";
  }
  return ready > 0 ? `${ready} ready to invite` : "Nobody ready to invite";
}

function feedbackLine(
  { feedback: { closed, opensOn }, shownToTravellers }: TravellerAppSummary,
  today: string
) {
  if (closed) {
    return "Closed";
  }
  if (!opensOn) {
    return "Needs the trip's dates";
  }
  if (today < opensOn) {
    return `Opens on ${formatDisplayDate(opensOn)}`;
  }
  return shownToTravellers ? "Open" : "Travellers cannot see it yet";
}

/** The line under each part in the list. `today` is this computer's day, as YYYY-MM-DD. */
export function partLines(summary: TravellerAppSummary, today: string) {
  return {
    announcements: { text: announcementsLine(summary) },
    checklist: checklistLine(summary),
    contacts: { text: contactsLine(summary) },
    "day-plan": { text: dayPlanLine(summary) },
    destination: { text: destinationLine(summary) },
    feedback: { text: feedbackLine(summary, today) },
    "hotels-flights": flightsLine(summary),
    invites: { text: invitesLine(summary) },
    photo: { text: photoLine(summary) },
  } satisfies PartLines;
}

/** Under the switch: how many of the people going have opened the trip in their app. */
export function usingAppLine({ travelling, usingApp }: TravellerAppSummary) {
  if (travelling === null || usingApp === null) {
    return "Too many travellers to count";
  }
  if (travelling === 0) {
    return "No travellers yet";
  }
  return `${usingApp} of ${travelling} ${usingApp === 1 ? "uses" : "use"} the app`;
}
