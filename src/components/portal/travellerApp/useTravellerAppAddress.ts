"use client";

import { useSearchParams } from "next/navigation";
import { type MouseEvent, useEffect } from "react";
import { useSideBySideFrame } from "@/components/portal/shell/usePortalViewport";
import { leavePageFor } from "@/lib/portal/pageLeave";
import {
  jobCardHref,
  movedSectionPart,
  readTravellerAppAddress,
  type TravellerAppAddress,
  travellerAppHref,
} from "./travellerAppAddress";
import { FIRST_PART } from "./travellerAppParts";

/** The address a step into a part or a full page came from, kept on its history entry. */
interface StepState {
  portalCameFrom?: string;
}

const currentHref = () => `${window.location.pathname}${window.location.search}`;

/**
 * Goes to another address of this Job Card without asking the server for the page again. A step back
 * to where this entry came from uses Back, so the two never pile up in the history.
 */
function move(href: string) {
  const state: StepState | null = window.history.state;
  if (state?.portalCameFrom === href) {
    window.history.back();
  } else if (currentHref() !== href) {
    const next: StepState = { portalCameFrom: currentHref() };
    window.history.pushState(next, "", href);
  }
}

/** For buttons and tabs. A link's click is already held when it would lose unsaved work. */
export function goToTravellerApp(href: string) {
  leavePageFor(href, () => move(href));
}

/** For links to these addresses: a plain click stays on the page, any other opens as links do. */
export function followTravellerAppLink(event: MouseEvent<HTMLAnchorElement>) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return;
  }
  event.preventDefault();
  const { pathname, search } = new URL(event.currentTarget.href);
  move(`${pathname}${search}`);
}

/** The part an address shows here: beside the list the first one is open when none is named. */
function shownPart({ part, tab }: TravellerAppAddress, sideBySide: boolean) {
  return tab === "app" ? (part ?? (sideBySide ? FIRST_PART : null)) : null;
}

/**
 * What the Job Card's page shows, from its address. `allowed` is false for someone the server lets
 * read none of the parts: they stay on the Job Card whatever the address says.
 */
export function useTravellerAppAddress(jobCardId: string, allowed: boolean) {
  const params = useSearchParams();
  const sideBySide = useSideBySideFrame();
  const named = readTravellerAppAddress(new URLSearchParams(params.toString()));
  const { full, part, tab }: TravellerAppAddress = allowed
    ? { ...named, part: shownPart(named, sideBySide) }
    : { full: false, part: null, tab: "card" };

  // A phone turned on its side opens the first part; naming it keeps it, and what is typed, when the
  // phone is turned back.
  const unnamed = tab === "app" && named.part === null && part !== null;
  useEffect(() => {
    if (unnamed) {
      const { portalCameFrom }: StepState = window.history.state ?? {};
      // Next adds its own state, and follows the address only when it is not already there.
      window.history.replaceState(
        { portalCameFrom } satisfies StepState,
        "",
        travellerAppHref(jobCardId, FIRST_PART)
      );
    }
  }, [jobCardId, unnamed]);

  useEffect(() => {
    if (!allowed) {
      return;
    }
    const followMovedSection = () => {
      const moved = movedSectionPart(window.location.hash);
      if (moved) {
        window.history.replaceState(null, "", travellerAppHref(jobCardId, moved));
      }
    };
    followMovedSection();
    window.addEventListener("hashchange", followMovedSection);
    return () => window.removeEventListener("hashchange", followMovedSection);
  }, [allowed, jobCardId]);

  return {
    full,
    /** Whether an address takes the open part away. Making it larger or smaller does not. */
    leavesPart: (to: URL) =>
      to.pathname !== jobCardHref(jobCardId) ||
      shownPart(readTravellerAppAddress(to.searchParams), sideBySide) !== part,
    part,
    sideBySide,
    tab,
  };
}
