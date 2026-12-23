"use client";

import { api } from "@convex/_generated/api";
import { useEffect, useRef, useState } from "react";
import { markPortalNavigationFirstContent } from "@/lib/portal/navigationPerformance";
import { reportPortalDestinationReady } from "@/lib/portal/portalDestinationReady";
import { useTrackedQuery as useQuery } from "@/lib/portal/trackedConvexSubscriptions";
import {
  type CalendarWeek,
  calendarRange,
  layoutMonth,
  monthAgenda,
  monthOfDay,
  nextTrip,
  tripsInMonth,
} from "@/lib/portal/travelCalendar";
import type { QueriesViewProps, QueryCalendarSlice } from "../portalViewTypes";
import { useActiveLocalReferenceDate } from "../usePortalReferenceClock";
import { CalendarHeader, CalendarNotes, StateKey } from "./CalendarHeader";
import { calendarNotes } from "./calendarNotes";
import { TravelAgenda } from "./TravelAgenda";
import { TravelMonthGrid } from "./TravelMonthGrid";
import { type PanelContent, TripPanel } from "./TripPanel";
import { type CalendarTrip, monthLabel, tripCount } from "./tripPresentation";
import { useCalendarNavigation } from "./useCalendarNavigation";

/** What staff asked the panel for. With nothing asked it shows the next trip of the month. */
type PanelChoice = { day: string; kind: "day" } | { fromDay?: string; id: string; kind: "trip" };

const NO_TRIPS: CalendarTrip[] = [];
const NO_RANGE = {};
const LOADING_CONTENT: PanelContent = { kind: "text", text: "Loading trips" };

/** What was asked for, while the month and filters still hold it. */
function chosenContent(
  choice: PanelChoice | null,
  rows: CalendarTrip[],
  weeks: CalendarWeek<CalendarTrip>[],
  incomplete: boolean
): Exclude<PanelContent, { kind: "text" }> | null {
  const dayOnScreen = (wanted: string | undefined) =>
    weeks.flatMap((week) => week.days).find(({ day }) => day === wanted);
  if (choice?.kind === "day") {
    const day = dayOnScreen(choice.day);
    return day ? { day, incomplete, kind: "day" } : null;
  }
  const trip = choice && rows.find((row) => row.id === choice.id);
  return trip
    ? {
        fromDay: dayOnScreen(choice.fromDay)?.day,
        heading: "Trip details",
        kind: "trip",
        trip,
      }
    : null;
}

/** The panel while nothing is chosen. */
function defaultContent({
  historyScope,
  incomplete,
  label,
  monthTrips,
  upcoming,
}: {
  historyScope: "active" | "lost";
  incomplete: boolean;
  label: string;
  monthTrips: number;
  upcoming: CalendarTrip | undefined;
}): PanelContent {
  if (upcoming) {
    const heading = historyScope === "lost" ? "Next by travel date" : "Next upcoming trip";
    return { heading, kind: "trip", trip: upcoming };
  }
  if (monthTrips > 0) {
    const none = incomplete ? "None of the trips shown starts" : "No trip starts";
    return {
      kind: "text",
      text: `${none} later in ${label}. Select one to see its details.`,
    };
  }
  return {
    kind: "text",
    text: incomplete
      ? `No trip is shown for ${label}, but some may be missing.`
      : `There is no trip to show for ${label}.`,
  };
}

export function QueryTravelCalendar({
  calendar,
  createdRange = NO_RANGE,
  filtersActive,
  historyScope,
}: {
  calendar: QueryCalendarSlice;
  createdRange?: QueriesViewProps["createdRange"];
  filtersActive: boolean;
  historyScope: "active" | "lost";
}) {
  const { filters } = calendar;
  const today = useActiveLocalReferenceDate(true);
  const month = calendar.month ?? monthOfDay(today);
  const label = monthLabel(month);
  const answer = useQuery(
    api.crm.queries.travelCalendar,
    filters ? { ...filters, ...calendarRange(month) } : "skip"
  );
  const undated = useQuery(api.crm.queries.travelCalendarUndated, filters ?? "skip");
  const loading = answer === undefined;
  const incomplete = Boolean(answer?.moreExist);
  const rows = answer?.rows ?? NO_TRIPS;
  const weeks = layoutMonth(month, rows);
  const monthTrips = tripsInMonth(month, rows).length;

  const [choice, setChoice] = useState<PanelChoice | null>(null);
  const calendarRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const navigation = useCalendarNavigation(calendarRef, month, today);

  useEffect(() => {
    if (!loading) {
      reportPortalDestinationReady("/portal/queries");
      markPortalNavigationFirstContent("queries", monthTrips > 0 ? "row" : "empty");
    }
  }, [loading, monthTrips]);

  const chosen = loading ? null : chosenContent(choice, rows, weeks, incomplete);
  if (choice && !(loading || chosen)) {
    // The month or the filters dropped it. Coming back must not select it again.
    setChoice(null);
  }
  const content =
    chosen ??
    (loading
      ? LOADING_CONTENT
      : defaultContent({
          historyScope,
          incomplete,
          label,
          monthTrips,
          upcoming: nextTrip(month, rows, today),
        }));
  const selectedId = chosen?.kind === "trip" ? chosen.trip.id : undefined;

  const showInPanel = (next: PanelChoice, { moveFocus }: { moveFocus: boolean }) => {
    setChoice(next);
    if (!moveFocus) {
      return;
    }
    const from = document.activeElement;
    if (from instanceof HTMLElement && calendarRef.current?.contains(from)) {
      returnFocusRef.current = from;
    }
    requestAnimationFrame(() => panelRef.current?.focus());
  };
  const selectTrip = ({ id }: CalendarTrip) => {
    const calendarBottom = calendarRef.current?.getBoundingClientRect().bottom ?? 0;
    const panelTop = panelRef.current?.getBoundingClientRect().top ?? 0;
    // Beside the calendar the panel is in view already; below it, go there.
    showInPanel({ id, kind: "trip" }, { moveFocus: panelTop >= calendarBottom });
  };
  const selectFromDay = ({ id }: CalendarTrip, fromDay: string) =>
    showInPanel({ fromDay, id, kind: "trip" }, { moveFocus: true });
  const openDay = (day: string) => showInPanel({ day, kind: "day" }, { moveFocus: true });
  const backToCalendar = () => {
    if (returnFocusRef.current?.isConnected) {
      returnFocusRef.current.focus();
    } else {
      navigation.focusDayButton(navigation.activeDay);
    }
  };

  const summary = loading ? "Loading trips" : tripCount(monthTrips, incomplete);

  return (
    <section aria-label="Travel calendar" className="@container">
      <p aria-atomic="true" className="sr-only" role="status">
        {label}. {summary}.
      </p>
      <div className="grid @4xl:grid-cols-[minmax(0,1fr)_17.5rem] items-start gap-4">
        <div
          className="min-w-0 overflow-hidden rounded-xl border border-brand-border bg-portal-panel"
          ref={calendarRef}
        >
          <CalendarHeader
            label={label}
            month={month}
            onStep={navigation.stepMonth}
            onToday={navigation.showToday}
            summary={summary}
          />
          <CalendarNotes
            notes={calendarNotes({
              created: createdRange,
              filtersActive,
              label,
              month: answer && {
                moreExist: answer.moreExist,
                trips: monthTrips,
                unreadable: answer.unreadable,
              },
              undated,
            })}
          />
          <div className="@[40rem]:block hidden">
            <TravelMonthGrid
              activeDay={navigation.activeDay}
              incomplete={incomplete}
              label={label}
              loading={loading}
              onMoveToDay={navigation.moveToDay}
              onOpenDay={openDay}
              onSelectTrip={selectTrip}
              onStepMonth={navigation.moveToSameDay}
              selectedId={selectedId}
              today={today}
              weeks={weeks}
            />
          </div>
          <div className="@[40rem]:hidden border-brand-border border-t">
            <TravelAgenda
              groups={monthAgenda(month, rows)}
              label={label}
              onSelectTrip={selectTrip}
              selectedId={selectedId}
              today={today}
            />
          </div>
          <StateKey trips={rows} />
        </div>
        <TripPanel
          content={content}
          onBackToCalendar={backToCalendar}
          onBackToDay={openDay}
          onSelectTrip={selectFromDay}
          panelRef={panelRef}
          showBack={chosen !== null}
        />
      </div>
    </section>
  );
}
