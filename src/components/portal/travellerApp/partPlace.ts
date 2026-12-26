"use client";

import { createContext, use } from "react";
import type { TravellerAppPartId } from "./travellerAppParts";

/** Where a part is on screen. PartFrame reads it; a part itself seldom needs to. */
export interface PartPlace {
  /** The part has the whole page because it was opened large, not because the screen is small. */
  full: boolean;
  jobCardId: string;
  jobCode: string;
  /** The Job Card's client, for the chips of a full page. */
  jobName: string;
  /** The part has the page to itself: opened large, or on a phone, where parts take turns with the list. */
  page: boolean;
  part: TravellerAppPartId;
  title: string;
}

export const PartPlaceContext = createContext<PartPlace | null>(null);

export function usePartPlace(): PartPlace {
  const place = use(PartPlaceContext);
  if (!place) {
    throw new Error("A part of the Traveller app needs its PartPlaceContext.");
  }
  return place;
}
