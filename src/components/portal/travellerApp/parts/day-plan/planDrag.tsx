"use client";

import { type ReactNode, useId } from "react";
import {
  type Announcements,
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  SortableContext,
  sortableKeyboardCoordinates,
  useSensor,
  useSensors,
  useSortable,
  verticalListSortingStrategy,
} from "@/components/ui/foundation/dnd";
import type { StopDrag } from "./dragParts";

/** The drag code of the day list. Reach it through `loadDragParts`, never by importing it. */

export interface DraggedStop {
  id: string;
  name: string;
}

const INSTRUCTIONS =
  "Press Space to pick up the stop, the arrow keys to move it, Space to put it down and Escape to leave it where it was.";

/** A small move starts a drag with a mouse; the handle takes no other touch, so a finger is the same. */
const LIFT = { activationConstraint: { distance: 4 } };

function wordsFor(stops: readonly DraggedStop[]): Announcements {
  const name = (id: number | string) => stops.find((stop) => stop.id === id)?.name ?? "the stop";
  const place = (id: number | string) => stops.findIndex((stop) => stop.id === id) + 1;
  return {
    onDragCancel: ({ active }) => `${name(active.id)} is back where it was.`,
    onDragEnd: ({ active, over }) =>
      over ? `${name(active.id)} is now number ${place(over.id)} of the day.` : undefined,
    onDragOver: ({ active, over }) =>
      over ? `${name(active.id)}, number ${place(over.id)} of ${stops.length}.` : undefined,
    onDragStart: ({ active }) => `Picked up ${name(active.id)}.`,
  };
}

/** One day's stops in a list that is put in order by hand. */
export function SortableStops({
  children,
  onMove,
  stops,
}: {
  children: ReactNode;
  onMove: (stopId: string, index: number) => void;
  stops: readonly DraggedStop[];
}) {
  const id = useId();
  const sensors = useSensors(
    useSensor(PointerSensor, LIFT),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    const index = stops.findIndex((stop) => stop.id === over?.id);
    if (index >= 0 && over?.id !== active.id) {
      onMove(String(active.id), index);
    }
  };
  return (
    <DndContext
      accessibility={{
        announcements: wordsFor(stops),
        screenReaderInstructions: { draggable: INSTRUCTIONS },
      }}
      collisionDetection={closestCenter}
      id={id}
      onDragEnd={handleDragEnd}
      sensors={sensors}
    >
      <SortableContext items={stops.map((stop) => stop.id)} strategy={verticalListSortingStrategy}>
        {children}
      </SortableContext>
    </DndContext>
  );
}

export function SortableStop({
  children,
  id,
}: {
  children: (drag: StopDrag) => ReactNode;
  id: string;
}) {
  const {
    attributes,
    isDragging,
    listeners,
    setActivatorNodeRef,
    setNodeRef,
    transform,
    transition,
  } = useSortable({ id });
  const drag: StopDrag = {
    dragging: isDragging,
    handle: {
      "aria-describedby": attributes["aria-describedby"],
      "aria-roledescription": "movable stop",
      ...listeners,
      ref: setActivatorNodeRef,
    },
    row: {
      ref: setNodeRef,
      // Up and down only: a stop goes to another day from its menu, or on the board.
      style: transform
        ? { transform: `translate3d(0, ${Math.round(transform.y)}px, 0)`, transition }
        : { transition },
    },
  };
  return <>{children(drag)}</>;
}
