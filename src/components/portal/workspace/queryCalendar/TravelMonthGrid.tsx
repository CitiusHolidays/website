"use client";

import type { KeyboardEvent } from "react";
import {
  type CalendarDay,
  type CalendarWeek,
  shiftCalendarDay,
  type TripBar,
  weekdayIndex,
} from "@/lib/portal/travelCalendar";
import {
  type CalendarTrip,
  fullDayLabel,
  tripCount,
  tripName,
  tripState,
  tripTitle,
} from "./tripPresentation";

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
/** Pixels: the day number's row, one bar with its gap, and the rows every week keeps. */
const DAY_ROW = 32;
const LANE_ROW = 26;
const MIN_LANES = 3;

/** How far each key moves in days; months are handled by the calendar. */
function dayAfterKey(key: string, day: string) {
  switch (key) {
    case "ArrowLeft":
      return shiftCalendarDay(day, -1);
    case "ArrowRight":
      return shiftCalendarDay(day, 1);
    case "ArrowUp":
      return shiftCalendarDay(day, -7);
    case "ArrowDown":
      return shiftCalendarDay(day, 7);
    case "Home":
      return shiftCalendarDay(day, -weekdayIndex(day));
    case "End":
      return shiftCalendarDay(day, 6 - weekdayIndex(day));
    default:
      return null;
  }
}

interface TravelMonthGridProps {
  activeDay: string;
  /** The month has trips that were not sent. */
  incomplete: boolean;
  label: string;
  loading: boolean;
  onMoveToDay: (day: string) => void;
  onOpenDay: (day: string) => void;
  onSelectTrip: (trip: CalendarTrip) => void;
  onStepMonth: (months: number, fromDay: string) => void;
  selectedId: string | undefined;
  today: string;
  weeks: CalendarWeek<CalendarTrip>[];
}

function TripBarButton({
  bar,
  onSelectTrip,
  selected,
}: {
  bar: TripBar<CalendarTrip>;
  onSelectTrip: (trip: CalendarTrip) => void;
  selected: boolean;
}) {
  const { continuesAfter, continuesBefore, lane, span, trip } = bar;
  const { icon: Icon, iconClassName, label, surfaceClassName } = tripState(trip);
  const select = () => onSelectTrip(trip);
  return (
    // The keyboard reaches trips through their day, so a full month is not sixty tab stops.
    <button
      aria-label={tripName(trip)}
      aria-pressed={selected}
      className={`@container absolute z-10 flex h-6 items-center gap-1 border px-1.5 text-left text-brand-dark text-xs hover:border-portal-control ${surfaceClassName} ${
        continuesBefore ? "" : "rounded-l-md"
      } ${continuesAfter ? "" : "rounded-r-md"} ${
        selected ? "outline outline-2 outline-citius-blue -outline-offset-1" : ""
      }`}
      onClick={select}
      style={{
        left: continuesBefore ? 0 : 4,
        top: DAY_ROW + lane * LANE_ROW,
        // The cells are one pixel apart.
        width: `calc(${span * 100}% + ${span - 1 - (continuesBefore ? 0 : 4) - (continuesAfter ? 0 : 4)}px)`,
      }}
      tabIndex={-1}
      title={tripName(trip)}
      type="button"
    >
      <Icon aria-hidden="true" className={`shrink-0 ${iconClassName}`} size={13} />
      <span className="min-w-0 flex-1 truncate font-medium">{tripTitle(trip)}</span>
      <span className="@[15rem]:inline hidden shrink-0 text-brand-muted">{label}</span>
      <span className="shrink-0 tabular-nums">
        {trip.paxCount}
        <span className="@[8rem]:inline hidden"> pax</span>
      </span>
    </button>
  );
}

function DayCell({
  bars,
  day,
  grid,
  lanes,
}: {
  bars: TripBar<CalendarTrip>[];
  day: CalendarDay<CalendarTrip>;
  grid: TravelMonthGridProps;
  lanes: number;
}) {
  const { activeDay, loading, onMoveToDay, onOpenDay, onSelectTrip, onStepMonth, today } = grid;
  const count = loading ? "" : `, ${tripCount(day.trips.length, grid.incomplete)}`;
  const isToday = day.day === today;
  const openDay = () => onOpenDay(day.day);
  const handleKeyDown = (event: KeyboardEvent) => {
    const target = dayAfterKey(event.key, day.day);
    if (target) {
      event.preventDefault();
      onMoveToDay(target);
    } else if (event.key === "PageUp" || event.key === "PageDown") {
      event.preventDefault();
      onStepMonth(event.key === "PageUp" ? -1 : 1, day.day);
    }
  };
  let numberClassName = day.inMonth ? "text-brand-dark" : "text-brand-muted";
  if (isToday) {
    numberClassName = "bg-citius-blue text-white";
  }
  return (
    <td
      className={`relative p-0 align-top ${day.inMonth ? "bg-portal-panel" : "bg-portal-canvas"}`}
      style={{ height: DAY_ROW + lanes * LANE_ROW + 4 }}
    >
      <button
        aria-current={isToday ? "date" : undefined}
        aria-label={`${fullDayLabel(day.day)}${count}`}
        className={`m-1 grid h-6 min-w-6 place-items-center rounded-full px-1 font-medium text-xs tabular-nums hover:ring-1 hover:ring-portal-control ${numberClassName}`}
        data-day={day.day}
        onClick={openDay}
        onKeyDown={handleKeyDown}
        tabIndex={day.day === activeDay ? 0 : -1}
        type="button"
      >
        {Number(day.day.slice(8))}
      </button>
      {bars.map((bar) => (
        <TripBarButton
          bar={bar}
          key={bar.trip.id}
          onSelectTrip={onSelectTrip}
          selected={bar.trip.id === grid.selectedId}
        />
      ))}
      {day.hidden > 0 ? (
        <button
          aria-label={`${day.hidden} more on ${fullDayLabel(day.day)}`}
          className="absolute inset-x-1 h-6 rounded-md px-1.5 text-left font-semibold text-citius-blue text-xs hover:bg-portal-accent-soft"
          onClick={openDay}
          style={{ top: DAY_ROW + (lanes - 1) * LANE_ROW }}
          tabIndex={-1}
          type="button"
        >
          {day.hidden} more
        </button>
      ) : null}
    </td>
  );
}

export function TravelMonthGrid(grid: TravelMonthGridProps) {
  return (
    <table
      aria-busy={grid.loading || undefined}
      aria-label={`Trips by travel date, ${grid.label}`}
      className="w-full table-fixed border-separate bg-brand-border"
      // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: Arrow keys move between the days, which is what role="grid" announces.
      role="grid"
      style={{ borderSpacing: 1 }}
    >
      <thead>
        <tr>
          {WEEKDAYS.map((name) => (
            <th
              abbr={name}
              className="bg-portal-panel px-2 py-2 text-left font-medium text-brand-muted text-xs"
              key={name}
              scope="col"
            >
              {name.slice(0, 3)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {grid.weeks.map((week) => {
          const usedLanes = Math.max(0, ...week.bars.map((bar) => bar.lane + 1));
          const crowded = week.days.some((day) => day.hidden > 0);
          const lanes = Math.max(MIN_LANES, usedLanes + Number(crowded));
          return (
            <tr key={week.days[0].day}>
              {week.days.map((day, column) => (
                <DayCell
                  bars={week.bars.filter((bar) => bar.column === column)}
                  day={day}
                  grid={grid}
                  key={day.day}
                  lanes={lanes}
                />
              ))}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
