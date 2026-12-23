import type {
  CollisionDetection,
  DroppableContainer,
  KeyboardCoordinateGetter,
} from "@/components/ui/foundation/dnd";
import { indexByTime } from "./planEdits";

/** What each place on the board says about itself: a stop, to go before it, or a day, to go last in it. */
export interface BoardSpot {
  /** The day's place in the plan. */
  day: number;
  /** The stop's place in its day, or null for the day. */
  index: number | null;
  time: string | null;
}

interface Box {
  bottom: number;
  left: number;
  right: number;
  top: number;
}

interface Place extends BoardSpot {
  box: Box;
  id: string;
}

interface DayPlaces {
  day: Place;
  /** In order, without the stop that is carried. */
  stops: Place[];
}

function daysOnBoard(
  containers: readonly DroppableContainer[],
  boxes: { get: (id: number | string) => Box | undefined },
  carriedId: number | string
): DayPlaces[] {
  const days: Place[] = [];
  const stops: Place[] = [];
  for (const { data, id } of containers) {
    const spot: BoardSpot | undefined = data.current?.spot;
    const box = boxes.get(id);
    if (spot && box) {
      (spot.index === null ? days : stops).push({ ...spot, box, id: String(id) });
    }
  }
  return days
    .sort((a, b) => a.day - b.day)
    .map((day) => ({
      day,
      stops: stops
        .filter((stop) => stop.day === day.day && stop.id !== carriedId)
        .sort((a, b) => Number(a.index) - Number(b.index)),
    }));
}

/** Half the space between two days, so a drag from one to the next is always over a day. */
const NEAR = 6;

/** Under a pointer: the first stop of that day whose middle is below it, or the day's end. */
function placeUnder(days: readonly DayPlaces[], { x, y }: { x: number; y: number }) {
  const over = days.find(({ day: { box } }) => x >= box.left - NEAR && x <= box.right + NEAR);
  return over && (over.stops.find(({ box }) => y < (box.top + box.bottom) / 2) ?? over.day);
}

/** One step with an arrow key. In another day a stop first goes where its time puts it. */
function placeAfterKey(
  days: readonly DayPlaces[],
  code: string,
  from: { day: number; index: number },
  time: string | null
) {
  const at = days.findIndex(({ day }) => day.day === from.day);
  if (code === "ArrowLeft" || code === "ArrowRight") {
    const next = days[at + (code === "ArrowRight" ? 1 : -1)];
    return next && (next.stops[indexByTime(next.stops, { time })] ?? next.day);
  }
  const today = days[at];
  const index = from.index + (code === "ArrowDown" ? 1 : -1);
  return today && index >= 0 && index <= today.stops.length
    ? (today.stops[index] ?? today.day)
    : undefined;
}

/** How far a day's name reaches, so a carried stop does not cover it. */
const DAY_NAME = 62;
const ARROWS = new Set(["ArrowDown", "ArrowLeft", "ArrowRight", "ArrowUp"]);

/**
 * Says over which place a carried stop is. A pointer is where it is. The arrow keys go from place to
 * place, so what they last reached is remembered here and does not depend on what has scrolled.
 */
export function createBoardAim() {
  let reached: string | null = null;

  const collide: CollisionDetection = ({
    active,
    droppableContainers,
    droppableRects,
    pointerCoordinates,
  }) => {
    if (!pointerCoordinates) {
      return reached ? [{ id: reached }] : [];
    }
    const days = daysOnBoard(droppableContainers, droppableRects, active.id);
    const place = placeUnder(days, pointerCoordinates);
    return place ? [{ id: place.id }] : [];
  };

  const step: KeyboardCoordinateGetter = (event, { active, context }) => {
    if (!ARROWS.has(event.code)) {
      return;
    }
    event.preventDefault();
    const own: BoardSpot | undefined = context.active?.data.current?.spot;
    const days = daysOnBoard(
      context.droppableContainers.getEnabled(),
      context.droppableRects,
      active
    );
    const now = days
      .flatMap(({ day, stops }) => [...stops, day].map(({ id }, index) => ({ day, id, index })))
      .find(({ id }) => id === reached);
    if (!own) {
      return;
    }
    const from = now
      ? { day: now.day.day, index: now.index }
      : { day: own.day, index: own.index ?? 0 };
    const next = placeAfterKey(days, event.code, from, own.time);
    if (!next) {
      return;
    }
    reached = next.id;
    const last = days.find(({ day }) => day.day === next.day)?.stops.at(-1);
    const end = last ? last.box.bottom : next.box.top + DAY_NAME;
    return { x: next.box.left, y: next.index === null ? end : next.box.top };
  };

  return {
    collide,
    /** A new drag starts from the stop's own place. */
    forget: () => {
      reached = null;
    },
    step,
  };
}
