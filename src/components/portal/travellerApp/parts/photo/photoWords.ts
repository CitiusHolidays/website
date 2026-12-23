import type { SaveState } from "../../SaveText";
import type { StandIn } from "./useCover";
import { type PhotoDesk, TRIP, type TripPhotos } from "./usePhotoDesk";

export const WHOLE_TRIP = "Whole trip";
export const SMALL_BUTTON = "portal-small-btn bg-white";

/** What travellers see where neither the trip nor their group has a photo. */
const STAND_IN = {
  "destination page": "the destination page's photo",
  none: "a plain cover",
  website: "Citius's own photo of the destination",
} satisfies Record<StandIn, string>;

export const tripWords = (list: TripPhotos, standIn: StandIn) =>
  list.trip ? "Its own photo" : `No photo of its own. Travellers see ${STAND_IN[standIn]}.`;

export function groupWords(own: boolean, list: TripPhotos, standIn: StandIn) {
  if (own) {
    return "Its own photo";
  }
  if (list.trip) {
    return "Uses the trip's photo";
  }
  return standIn === "none" ? "No photo" : `Uses ${STAND_IN[standIn]}`;
}

export function nameOf(list: TripPhotos, key: string) {
  return key === TRIP
    ? "the whole trip"
    : (list.batches.find(({ travelBatchId }) => travelBatchId === key)?.groupCode ?? "a group");
}

/** The question before a photo goes, with what travellers see after it. */
export function removeWords(list: TripPhotos, key: string, standIn: StandIn) {
  if (key === TRIP) {
    return {
      message:
        "It is deleted. Travellers then see the destination page's photo, one of Citius's own, or a plain cover.",
      title: "Remove the trip's photo?",
    };
  }
  const group = nameOf(list, key);
  return {
    message: `It is deleted. Travellers in ${group} then see ${list.trip ? "the trip's photo" : STAND_IN[standIn]}.`,
    title: `Remove ${group}'s own photo?`,
  };
}

/** What the part's head says about the point on screen. */
export function saveOf({ isMoved, offline, points }: PhotoDesk, key: string) {
  const moved = isMoved(key);
  let save: SaveState | undefined;
  if (points.saving) {
    save = { kind: "saving" };
  } else if (moved && offline) {
    save = { kind: "offline" };
  } else if (moved && points.problem) {
    save = { kind: "failed", reason: points.problem };
  } else if (moved) {
    save = { kind: "unsaved" };
  }
  return save;
}
