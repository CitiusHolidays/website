// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import type { DayPlanStop } from "@convex/lib/dayPlan";
import { Plus } from "lucide-react";
import { type ReactNode, type Ref, useEffect, useId, useRef, useState } from "react";
import { BoardCard, CardFact, CardSlot, CarriedCard } from "./BoardCard";
import type { CardDrag, Slot } from "./boardDrag";
import type { DragParts } from "./dragParts";
import type { ServerPlan } from "./planDesk";
import { findStop, outOfOrder, planProblems, type StopProblem } from "./planEdits";
import { type PlanMarks, people, peopleWho, shortDate, versionOf } from "./planWords";
import { StopActions } from "./StopActions";
import { StopFields } from "./StopFields";
import { StopPanel } from "./StopPanel";
import { type NumberedPlanDay, numbered, type ShownPlan } from "./shownPlan";
import { stopMark } from "./stopMark";
import type { PlanHands, PlanPlace } from "./usePlanHands";

const HEAD = "block w-full truncate text-left font-heading font-semibold text-sm";

/** A day's name and date over its stops. While the plan is written, it leads to where both are changed. */
function ColumnHead({ day, onEdit }: { day: NumberedPlanDay; onEdit: (() => void) | null }) {
  const name = day.title || "No title";
  const ink = day.title ? "text-brand-dark" : "text-brand-muted";
  return (
    <header className="px-0.5 pt-3.5 pb-2.5">
      <h3 title={name}>
        {onEdit ? (
          <button
            aria-label={`${name}, day ${day.day}: edit date and title`}
            className={`portal-press rounded-md hover:text-citius-blue focus-visible:outline focus-visible:outline-2 focus-visible:outline-citius-blue ${HEAD} ${ink}`}
            onClick={onEdit}
            type="button"
          >
            {name}
          </button>
        ) : (
          <span className={`${HEAD} ${ink}`}>{name}</span>
        )}
      </h3>
      <p className="truncate text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
        Day {day.day}, {shortDate(day.date)}
      </p>
    </header>
  );
}

const COLUMN = "flex min-w-0 flex-col";
const STOPS = "grid gap-2";

interface BoardProps {
  drag: DragParts | null;
  /** Null while the plan is only read. */
  hands: PlanHands | null;
  marks: PlanMarks;
  onEditDay: (dayKey: string) => void;
  onToggleStop: (dayKey: string, stopId: string) => void;
  openStopId: string | null;
  panelId: string;
  problems: readonly StopProblem[];
}

function DayColumn({
  day,
  drag,
  dropRef,
  hands,
  marks,
  onEditDay,
  onToggleStop,
  openStopId,
  panelId,
  problems,
  slot,
}: BoardProps & {
  day: NumberedPlanDay;
  dropRef: Ref<HTMLElement> | undefined;
  slot: Slot | null;
}) {
  // A stop being given another time finds its place when it is left, so it is not called out of order.
  const late = hands ? outOfOrder(hands.settled(day).stops) : new Set<string>();
  const card = (stop: DayPlanStop, cardDrag: CardDrag | null) => (
    <BoardCard
      drag={cardDrag}
      key={stop.id}
      mark={stopMark(stop, { late, marks, problems: stop.id === openStopId ? [] : problems })}
      onToggle={() => onToggleStop(day.key, stop.id)}
      open={stop.id === openStopId}
      panelId={panelId}
      stop={stop}
    />
  );
  const entries: ReactNode[] = day.stops.flatMap((stop, index) => [
    ...(slot?.before === stop.id ? [<CardSlot key="slot" />] : []),
    drag && hands ? (
      <drag.DragCard id={stop.id} key={stop.id} spot={{ day: day.day, index, time: stop.time }}>
        {(cardDrag) => card(stop, cardDrag)}
      </drag.DragCard>
    ) : (
      card(stop, null)
    ),
  ]);
  if (slot && slot.before === null) {
    entries.push(<CardSlot key="slot" />);
  }
  return (
    <section aria-label={`Day ${day.day}`} className={COLUMN} data-day-key={day.key} ref={dropRef}>
      <ColumnHead day={day} onEdit={hands ? () => onEditDay(day.key) : null} />
      {hands && late.size > 0 ? (
        <button
          className="portal-quiet-btn -mt-1.5 -ml-[0.5rem] self-start text-sm!"
          onClick={() => hands.sortDay(day.key)}
          type="button"
        >
          Sort by time
        </button>
      ) : null}
      {entries.length > 0 ? <ul className={STOPS}>{entries}</ul> : null}
      {hands ? (
        <button
          aria-label={`Add a stop to day ${day.day}`}
          className="portal-quiet-btn mt-1.5 mr-0! gap-1.5 self-start text-sm!"
          data-add-stop
          onClick={() => hands.addStop(day.key)}
          type="button"
        >
          <Plus aria-hidden size={16} />
          Stop
        </button>
      ) : null}
      {hands || day.stops.length > 0 ? null : (
        <p className="px-0.5 text-brand-muted text-sm">No stops</p>
      )}
    </section>
  );
}

/** A group's published day beside the trip's: what differs, and how much is the same. */
function DifferentStops({ day, ...board }: BoardProps & { day: NumberedPlanDay }) {
  const { marks, onEditDay, onToggleStop, openStopId, panelId, problems } = board;
  const differing = day.stops.filter(({ id }) => marks.stops.has(id));
  const same = day.stops.length - differing.length;
  return (
    <section aria-label={`Day ${day.day}`} className={COLUMN} data-day-key={day.key}>
      <ColumnHead day={day} onEdit={board.hands ? () => onEditDay(day.key) : null} />
      <ul className={STOPS}>
        {differing.map((stop) => (
          <BoardCard
            drag={null}
            key={stop.id}
            mark={stopMark(stop, { late: new Set(), marks, problems })}
            onToggle={() => onToggleStop(day.key, stop.id)}
            open={stop.id === openStopId}
            panelId={panelId}
            stop={stop}
          />
        ))}
        {same > 0 || !marks.days.has(day.day) ? (
          <li className="rounded-lg bg-brand-light px-2.5 py-2 text-brand-muted text-sm">
            {marks.days.has(day.day) ? `${same} the same as the trip` : "Same as the trip"}
          </li>
        ) : null}
      </ul>
    </section>
  );
}

/** The plan's own days side by side. While it is written, stops are dragged within and between them. */
function PlanLane({
  columns,
  days,
  differsOnly,
  ...board
}: BoardProps & {
  columns: string;
  days: readonly NumberedPlanDay[];
  /** The trip's plan stands under this one, which is only read: what is the same is counted. */
  differsOnly: boolean;
}) {
  const { drag, hands, marks } = board;
  const lane = (columnOf: (day: NumberedPlanDay) => ReactNode) => (
    <div className="grid gap-3" style={{ gridTemplateColumns: columns }}>
      {days.map(columnOf)}
    </div>
  );
  if (differsOnly) {
    return lane((day) => <DifferentStops {...board} day={day} key={day.key} />);
  }
  if (!(drag && hands)) {
    return lane((day) => (
      <DayColumn {...board} day={day} dropRef={undefined} key={day.key} slot={null} />
    ));
  }
  const stops = days.flatMap((day) => day.stops);
  return (
    <drag.BoardDrag
      copy={(stopId) => {
        const carried = stops.find(({ id }) => id === stopId);
        return carried ? (
          <CarriedCard
            mark={stopMark(carried, { late: new Set(), marks, problems: [] })}
            stop={carried}
          />
        ) : null;
      }}
      days={days.map(({ day, key, stops: held }) => ({
        key,
        name: `day ${day}`,
        stops: held.map((stop) => ({ id: stop.id, name: stop.place || "New stop" })),
      }))}
      onMove={(stopId, key, index) => hands.moveStop(stopId, key, index, true)}
    >
      {lane((day) => (
        <drag.DropDay day={day.day} dayKey={day.key} key={day.key}>
          {({ ref, slot }) => <DayColumn {...board} day={day} dropRef={ref} slot={slot} />}
        </drag.DropDay>
      ))}
    </drag.BoardDrag>
  );
}

/** What the panel holds for a stop that is being written: the day list's own fields and commands. */
function OpenStop({
  day,
  days,
  hands,
  index,
  isNew,
  onRemoved,
  problems,
}: {
  day: NumberedPlanDay;
  days: readonly NumberedPlanDay[];
  hands: PlanHands;
  index: number;
  isNew: boolean;
  onRemoved: () => void;
  problems: readonly StopProblem[];
}) {
  const stop = day.stops[index];
  return (
    <>
      <StopFields
        isNew={isNew}
        onChange={(patch) => hands.changeStop(stop.id, patch)}
        onLeaveField={hands.endTyping}
        problems={problems.filter(({ stopId }) => stopId === stop.id)}
        stop={stop}
      />
      <div className="@container/stop mt-2">
        <StopActions
          days={days}
          index={index}
          name={stop.place || "this stop"}
          onCopy={(key) => hands.copyStop(stop.id, key)}
          onMove={(key, to) => hands.moveStop(stop.id, key, to, true)}
          onRemove={() => {
            hands.removeStop(stop.id);
            onRemoved();
          }}
          stopCount={day.stops.length}
          today={day.key}
        />
      </div>
    </>
  );
}

function LaneName({ children, name }: { children: ReactNode; name: string }) {
  return (
    <p className="sticky left-0 flex w-fit items-baseline gap-2.5 px-0.5 pt-3.5 text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
      <b className="font-heading font-semibold text-brand-dark text-sm">{name}</b>
      {children}
    </p>
  );
}

/** The trip's plan under a group's, day under day. */
function TripLane({
  columns,
  groupDays,
  plans,
  trip,
}: {
  columns: string;
  groupDays: number;
  plans: readonly ServerPlan[];
  trip: ShownPlan;
}) {
  return (
    <section
      aria-label="Whole trip"
      className="mt-4 w-full min-w-fit border-brand-border border-t pb-1"
    >
      <LaneName name="Whole trip">
        {peopleWho(trip.server, plans, "this one")},{" "}
        {versionOf(trip.server, trip.reading === "draft")}
      </LaneName>
      <div className="grid gap-3 pt-2.5" style={{ gridTemplateColumns: columns }}>
        {numbered(trip.plan).map((day, index) => (
          <section aria-label={`Day ${day.day} of the trip`} className={COLUMN} key={day.key}>
            {index < groupDays ? null : <ColumnHead day={day} onEdit={null} />}
            {day.stops.length > 0 ? (
              <ul className={STOPS}>
                {day.stops.map((stop) => (
                  <CardFact
                    key={stop.id}
                    mark={stopMark(stop, { late: new Set(), marks: trip.marks, problems: [] })}
                    stop={stop}
                  />
                ))}
              </ul>
            ) : (
              <p className="px-0.5 text-brand-muted text-sm">No stops</p>
            )}
          </section>
        ))}
      </div>
    </section>
  );
}

/** Puts a stop's day, or a day, in sight inside the board. The page itself does not move. */
function showDay(board: HTMLElement | null, dayKey: string | null, stopId: string | null) {
  const named = (name: "dayKey" | "stopId", value: string | null) =>
    [
      ...(board?.querySelectorAll<HTMLElement>(
        name === "dayKey" ? "[data-day-key]" : "[data-stop-id]"
      ) ?? []),
    ].find(({ dataset }) => dataset[name] === value);
  const column =
    named("stopId", stopId)?.closest<HTMLElement>("[data-day-key]") ?? named("dayKey", dayKey);
  if (board && column) {
    const outer = board.getBoundingClientRect();
    const { left, right } = column.getBoundingClientRect();
    if (left < outer.left) {
      board.scrollLeft -= outer.left - left;
    } else if (right > outer.right) {
      board.scrollLeft += right - outer.right;
    }
  }
}

/** The whole plan at once: a column for each day, and the open stop beside them. */
export function BoardView({
  beside,
  drag,
  goTo,
  hands,
  onEditDay,
  place,
  plans,
  shown,
  trip,
}: {
  /** Stands beside the board while no stop is open. */
  beside: ReactNode;
  drag: DragParts | null;
  goTo: PlanHands["goTo"];
  hands: PlanHands | null;
  onEditDay: (dayKey: string) => void;
  place: PlanPlace;
  plans: readonly ServerPlan[];
  shown: ShownPlan;
  /** The trip's plan, to stand under a group's. */
  trip: ShownPlan | null;
}) {
  const boardRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const [pressed, setPressed] = useState(false);
  const { marks, plan, server } = shown;
  const days = numbered(plan);
  const problems = planProblems(plan);
  const open = findStop(plan, place.stopId);
  const openDay = open && days.find(({ key }) => key === open.day.key);
  const openStopId = open?.stop.id ?? null;
  const { dayKey } = place;

  useEffect(() => {
    showDay(boardRef.current, dayKey, openStopId);
  }, [dayKey, openStopId]);

  const find = (selector: string) => boardRef.current?.querySelector<HTMLElement>(selector);
  const board: BoardProps = {
    drag,
    hands,
    marks,
    onEditDay,
    onToggleStop: (key, stopId) => {
      setPressed(true);
      goTo(key, stopId === openStopId ? null : stopId);
    },
    openStopId,
    panelId,
    problems,
  };
  const columns = `repeat(${Math.max(days.length, trip?.plan.days.length ?? 0)}, minmax(11rem, 24rem))`;
  const side =
    open && openDay ? (
      <StopPanel
        day={openDay}
        id={panelId}
        index={open.index}
        onClose={() => {
          goTo(openDay.key);
          find(`[data-stop-id="${CSS.escape(open.stop.id)}"] button`)?.focus();
        }}
        plan={plan}
        takesFocus={pressed && !place.isNew}
      >
        {hands ? (
          <OpenStop
            day={openDay}
            days={days}
            hands={hands}
            index={open.index}
            isNew={place.isNew}
            key={open.stop.id}
            onRemoved={() =>
              find(`[data-day-key="${CSS.escape(openDay.key)}"] [data-add-stop]`)?.focus()
            }
            problems={problems}
          />
        ) : null}
      </StopPanel>
    ) : (
      beside
    );

  return (
    <div
      className={
        side
          ? "grid @[52rem]/part:grid-cols-[minmax(0,1fr)_20rem] grid-cols-[minmax(0,1fr)_17rem] gap-6"
          : ""
      }
    >
      <div className="min-w-0">
        <div className="-mx-1 overflow-x-auto overscroll-x-contain px-1 pb-2" ref={boardRef}>
          {trip ? (
            <LaneName name={server.groupCode ?? ""}>
              {people(server.travellerCount)}, own plan,{" "}
              {versionOf(server, shown.reading === "draft")}
            </LaneName>
          ) : null}
          <PlanLane
            {...board}
            columns={columns}
            days={days}
            differsOnly={trip !== null && !hands}
          />
          {trip ? (
            <TripLane columns={columns} groupDays={days.length} plans={plans} trip={trip} />
          ) : null}
        </div>
        {hands ? (
          <button
            className="portal-quiet-btn mt-2 -ml-[0.6rem] gap-1.5 text-sm!"
            onClick={hands.addDay}
            type="button"
          >
            <Plus aria-hidden size={16} />
            Add a day
          </button>
        ) : null}
      </div>
      {side ? <div className="min-w-0 border-brand-border border-l">{side}</div> : null}
    </div>
  );
}
