"use client";

import {
  createContext,
  type HTMLAttributes,
  type ReactNode,
  type Ref,
  use,
  useId,
  useRef,
  useState,
} from "react";
import {
  type Announcements,
  DndContext,
  type DragEndEvent,
  type DragOverEvent,
  DragOverlay,
  type DragStartEvent,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@/components/ui/foundation/dnd";
import { type BoardSpot, createBoardAim } from "./boardAim";

/** The board's drag code. Reach it through `loadDragParts`, never by importing it. */

export interface BoardDragDay {
  key: string;
  /** "day 3" */
  name: string;
  stops: readonly { id: string; name: string }[];
}

/** What a card needs to be dragged: for the card, and for the button that fills it. */
export interface CardDrag {
  dragging: boolean;
  handle: HTMLAttributes<HTMLButtonElement> & { ref: Ref<HTMLButtonElement> };
  /** It was just put down here with a pointer. */
  landed: boolean;
  ref: Ref<HTMLLIElement>;
}

/** Where a carried stop would go: before this stop of the day, or last. */
export interface Slot {
  before: string | null;
}

interface Landing extends Slot {
  dayKey: string;
  /** Its place among the other stops of that day. */
  index: number;
}

interface Carried {
  /** Null when it would stay where it is, or is over no day. */
  landing: Landing | null;
  stopId: string;
}

const INSTRUCTIONS =
  "Press Enter to open the stop. Press Space to pick it up, the arrow keys to move it within the day or to another day, Space to put it down and Escape to leave it where it was.";

const SENSORS = {
  keyboard: { cancel: ["Escape"], end: ["Space", "Enter"], start: ["Space"] },
  pointer: { distance: 4 },
  /** A finger that moves at once scrolls the board. */
  touch: { delay: 200, tolerance: 8 },
};

const DAY = "day:";

/** Where `overId` puts a stop, or null when that is where it already is. */
function landingAt(
  days: readonly BoardDragDay[],
  stopId: string,
  overId: number | string | undefined
): Landing | null {
  const day = days.find(
    ({ key, stops }) => overId === `${DAY}${key}` || stops.some(({ id }) => id === overId)
  );
  if (!day) {
    return null;
  }
  const others = day.stops.filter(({ id }) => id !== stopId);
  const at = others.findIndex(({ id }) => id === overId);
  const index = at < 0 ? others.length : at;
  return day.stops[index]?.id === stopId
    ? null
    : { before: others[index]?.id ?? null, dayKey: day.key, index };
}

function wordsFor(days: readonly BoardDragDay[]): Announcements {
  const name = (stopId: number | string) =>
    days.flatMap(({ stops }) => stops).find(({ id }) => id === stopId)?.name ?? "The stop";
  const place = (stopId: number | string, overId: number | string | undefined) => {
    const landing = landingAt(days, String(stopId), overId);
    const day = days.find(({ key }) => key === landing?.dayKey);
    return landing && day ? `number ${landing.index + 1} of ${day.name}` : null;
  };
  return {
    onDragCancel: ({ active }) => `${name(active.id)} is back where it was.`,
    onDragEnd: ({ active, over }) => {
      const where = place(active.id, over?.id);
      return where ? `${name(active.id)} is now ${where}.` : `${name(active.id)} is where it was.`;
    },
    onDragOver: ({ active, over }) =>
      over ? `${name(active.id)}, ${place(active.id, over.id) ?? "where it was"}.` : undefined,
    onDragStart: ({ active }) => `Picked up ${name(active.id)}.`,
  };
}

const BoardDragContext = createContext<{
  carried: Carried | null;
  /** True for the click that ends a drag: it opens nothing. */
  isEndOfDrag: () => boolean;
  landedId: string | null;
  /** A press that may start another drag or open a stop. */
  onPress: () => void;
}>({
  carried: null,
  isEndOfDrag: () => false,
  landedId: null,
  onPress: () => undefined,
});

/** The days of a board between which stops are carried. */
export function BoardDrag({
  children,
  copy,
  days,
  onMove,
}: {
  children: ReactNode;
  /** The card that travels with the pointer. */
  copy: (stopId: string) => ReactNode;
  days: readonly BoardDragDay[];
  /** `index` counts the other stops of the day. */
  onMove: (stopId: string, dayKey: string, index: number) => void;
}) {
  const id = useId();
  const [aim] = useState(createBoardAim);
  const [carried, setCarried] = useState<Carried | null>(null);
  const [landedId, setLandedId] = useState<string | null>(null);
  const dragged = useRef(false);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: SENSORS.pointer }),
    useSensor(TouchSensor, { activationConstraint: SENSORS.touch }),
    useSensor(KeyboardSensor, { coordinateGetter: aim.step, keyboardCodes: SENSORS.keyboard })
  );
  const handleDragStart = ({ active }: DragStartEvent) => {
    aim.forget();
    dragged.current = true;
    setLandedId(null);
    setCarried({ landing: null, stopId: String(active.id) });
  };
  const handleDragOver = ({ active, over }: DragOverEvent) => {
    const stopId = String(active.id);
    setCarried({ landing: landingAt(days, stopId, over?.id), stopId });
  };
  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    const stopId = String(active.id);
    const landing = landingAt(days, stopId, over?.id);
    setCarried(null);
    if (landing) {
      setLandedId(stopId);
      onMove(stopId, landing.dayKey, landing.index);
    }
  };
  const isEndOfDrag = () => {
    const ended = dragged.current;
    dragged.current = false;
    return ended;
  };
  const onPress = () => {
    dragged.current = false;
  };
  return (
    <DndContext
      accessibility={{
        announcements: wordsFor(days),
        screenReaderInstructions: { draggable: INSTRUCTIONS },
      }}
      collisionDetection={aim.collide}
      id={id}
      onDragCancel={() => setCarried(null)}
      onDragEnd={handleDragEnd}
      onDragOver={handleDragOver}
      onDragStart={handleDragStart}
      sensors={sensors}
    >
      <BoardDragContext value={{ carried, isEndOfDrag, landedId, onPress }}>
        {children}
      </BoardDragContext>
      <DragOverlay dropAnimation={null}>{carried ? copy(carried.stopId) : null}</DragOverlay>
    </DndContext>
  );
}

/** One day that takes stops. It says where a carried one would go. */
export function DropDay({
  children,
  day,
  dayKey,
}: {
  children: (drop: { ref: Ref<HTMLElement>; slot: Slot | null }) => ReactNode;
  /** The day's place in the plan. */
  day: number;
  dayKey: string;
}) {
  const { carried } = use(BoardDragContext);
  const spot: BoardSpot = { day, index: null, time: null };
  const { setNodeRef } = useDroppable({ data: { spot }, id: `${DAY}${dayKey}` });
  const landing = carried?.landing;
  return <>{children({ ref: setNodeRef, slot: landing?.dayKey === dayKey ? landing : null })}</>;
}

export function DragCard({
  children,
  id,
  spot,
}: {
  children: (drag: CardDrag) => ReactNode;
  id: string;
  spot: BoardSpot;
}) {
  const { isEndOfDrag, landedId, onPress } = use(BoardDragContext);
  const { attributes, isDragging, listeners, setActivatorNodeRef, setNodeRef } = useDraggable({
    data: { spot },
    id,
  });
  const { setNodeRef: setDropRef } = useDroppable({ data: { spot }, id });
  const drag: CardDrag = {
    dragging: isDragging,
    handle: {
      "aria-describedby": attributes["aria-describedby"],
      "aria-roledescription": "movable stop",
      onClickCapture: (event) => {
        if (isEndOfDrag()) {
          event.stopPropagation();
        }
      },
      onKeyDown: (event) => {
        if (event.key === "Enter") {
          onPress();
        }
        listeners?.onKeyDown?.(event);
      },
      onPointerDown: (event) => {
        onPress();
        if (event.pointerType !== "touch") {
          listeners?.onPointerDown?.(event);
        }
      },
      onTouchStart: (event) => listeners?.onTouchStart?.(event),
      ref: setActivatorNodeRef,
    },
    landed: landedId === id,
    ref: (node) => {
      setNodeRef(node);
      setDropRef(node);
    },
  };
  return <>{children(drag)}</>;
}
