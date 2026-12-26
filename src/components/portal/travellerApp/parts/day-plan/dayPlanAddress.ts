"use client";

import { useSearchParams } from "next/navigation";
import { useSideBySideFrame } from "@/components/portal/shell/usePortalViewport";
import { usePortalColumnChoices } from "@/lib/portal/portalColumnChoices";
import { travellerAppHref } from "../../travellerAppAddress";

export type PlanView = "board" | "days";

/** Changes the address without a step in the history, and keeps where the page was opened from. */
function replaceParam(name: string, value: string | null) {
  const url = new URL(window.location.href);
  if (value) {
    url.searchParams.set(name, value);
  } else {
    url.searchParams.delete(name);
  }
  const { portalCameFrom } = window.history.state ?? {};
  // Next adds its own state, and follows the address only when it is not already there.
  window.history.replaceState({ portalCameFrom }, "", `${url.pathname}${url.search}`);
}

export function dayPlanHref(
  jobCardId: string,
  { group = "trip", view = "days" }: { group?: string; view?: PlanView } = {}
) {
  const href = travellerAppHref(jobCardId, "day-plan", { full: true });
  const extra = new URLSearchParams();
  if (group !== "trip") {
    extra.set("group", group);
  }
  if (view === "board") {
    extra.set("view", view);
  }
  return extra.size > 0 ? `${href}&${extra}` : href;
}

/**
 * Which plan is on screen and in which view: `&group=<batch>` and `&view=board`. Without a view the
 * last one chosen in this browser opens. A phone has no room for the board and always shows Days.
 */
export function useDayPlanAddress() {
  const params = useSearchParams();
  const { choices, choose } = usePortalColumnChoices("day-plan");
  const roomForBoard = useSideBySideFrame();
  const named = params.get("view");
  const board = named ? named === "board" : choices.board === true;
  const view: PlanView = roomForBoard && board ? "board" : "days";
  return {
    /** Whether the board shows the trip's plan under a group's. */
    compareTrip: choices.trip !== false,
    group: params.get("group") ?? "trip",
    roomForBoard,
    setCompareTrip: (shown: boolean) => choose("trip", shown),
    setGroup: (group: string) => replaceParam("group", group === "trip" ? null : group),
    setView: (next: PlanView) => {
      choose("board", next === "board");
      replaceParam("view", next);
    },
    view,
  };
}

export type DayPlanAddress = ReturnType<typeof useDayPlanAddress>;
