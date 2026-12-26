// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { type KeyboardEvent, type PointerEvent, type RefObject, useRef, useState } from "react";
import {
  type Focus,
  insidePhoto,
  isLow,
  nameStart,
  type PhotoPart,
  partInHeader,
  steadied,
} from "./photoCrop";
import type { Photo } from "./usePhotoDesk";

/** The tallest the photo stands, so a portrait one leaves room for what is under it. */
const MOST_HEIGHT = "30rem";
const STEP = 0.01;
const LONG_STEP = 0.1;
const MOVES = new Map<string, Focus>([
  ["ArrowDown", { x: 0, y: 1 }],
  ["ArrowLeft", { x: -1, y: 0 }],
  ["ArrowRight", { x: 1, y: 0 }],
  ["ArrowUp", { x: 0, y: -1 }],
]);

const percent = (share: number) => `${share * 100}%`;
const rounded = ({ x, y }: Focus) => ({
  x: Math.round(x * 1000) / 1000,
  y: Math.round(y * 1000) / 1000,
});

/** What the trip page does with the point. */
function follows({ height, width, y }: PhotoPart, focus: Focus, nameFrom: number) {
  if (isLow(focus)) {
    return (focus.y - y) / height < nameFrom
      ? "The point is low, so the trip page keeps it clear of the trip's name."
      : "The point is low and this name is long, so the name covers part of it.";
  }
  if (width < 1) {
    return "Left and right choose what the trip page shows of this photo.";
  }
  return height < 1
    ? "Up and down choose what the trip page shows of this photo."
    : "The trip page shows this whole photo.";
}

/** A thinner band than this has no room for its words. */
const LEAST_BAND = 0.1;

/** The bright part of the photo, with the band the trip's name covers: from `nameFrom` down. */
function KeptPart({ nameFrom, part }: { nameFrom: number; part: PhotoPart }) {
  return (
    <div
      className="pointer-events-none absolute text-white starting:opacity-0 shadow-[0_0_0_999rem_rgb(16_32_72/0.6)] outline outline-1 outline-white transition-opacity duration-(--portal-t-state)"
      data-testid="photo-kept"
      style={{
        height: percent(part.height),
        left: percent(part.x),
        top: percent(part.y),
        width: percent(part.width),
      }}
    >
      {nameFrom < 1 ? (
        <div
          className="absolute inset-x-0 bottom-0 flex items-end justify-center bg-[rgb(10_40_88/0.62)] px-1 pb-2 text-center text-[length:var(--portal-meta-size)] leading-tight"
          style={{ top: percent(nameFrom) }}
        >
          {nameFrom <= 1 - LEAST_BAND ? "Name and dates" : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * The photo with what a phone keeps of it, and the point that decides that. The point is dragged,
 * moved with the arrow keys, or put where the photo is pressed.
 */
export function PhotoEditor({
  focus,
  name,
  onMove,
  photo,
  pointRef,
}: {
  focus: Focus;
  /** The trip's name on the cover: it decides how much of the photo it covers. */
  name: string;
  onMove: (focus: Focus) => void;
  photo: Photo;
  pointRef: RefObject<HTMLDivElement | null>;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  /** Where the point was when it was taken, and how far from its middle it is held. */
  const [held, setHeld] = useState<{ offset: Focus; start: Focus } | null>(null);
  const part = partInHeader(photo, focus);
  const nameFrom = nameStart(name, photo, focus);

  const at = ({ clientX, clientY }: { clientX: number; clientY: number }) => {
    const box = boxRef.current?.getBoundingClientRect();
    return box?.width && box.height
      ? { x: (clientX - box.left) / box.width, y: (clientY - box.top) / box.height }
      : focus;
  };
  const moveTo = (to: Focus) => onMove(rounded(insidePhoto(to)));
  const take = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return;
    }
    const { x, y } = at(event);
    setHeld({ offset: { x: focus.x - x, y: focus.y - y }, start: focus });
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const drag = (event: PointerEvent) => {
    if (held) {
      const { x, y } = at(event);
      moveTo(steadied({ x: x + held.offset.x, y: y + held.offset.y }, focus));
    }
  };
  const press = (event: KeyboardEvent) => {
    if (event.key === "Escape" && held) {
      onMove(held.start);
      setHeld(null);
      return;
    }
    const way = MOVES.get(event.key);
    if (way && !(event.metaKey || event.ctrlKey || event.altKey)) {
      event.preventDefault();
      const step = event.shiftKey ? LONG_STEP : STEP;
      moveTo({ x: focus.x + way.x * step, y: focus.y + way.y * step });
    }
  };
  const [left, top] = [Math.round(focus.x * 100), Math.round(focus.y * 100)];
  return (
    <div>
      <div
        className="relative touch-pan-y select-none"
        ref={boxRef}
        style={{
          aspectRatio: `${photo.width} / ${photo.height}`,
          width: `min(100%, calc(${MOST_HEIGHT} * ${photo.width / photo.height}))`,
        }}
      >
        <div className="absolute inset-0 overflow-hidden rounded-lg bg-brand-dark/10">
          {/* biome-ignore lint/performance/noImgElement: the file the app gets, once, at this size. */}
          <img
            alt="What travellers see of this trip first"
            className="absolute inset-0 h-full w-full"
            draggable={false}
            height={photo.height}
            src={photo.path}
            width={photo.width}
          />
          <KeptPart nameFrom={nameFrom} part={part} />
          {/* The point's own keys do the same, so the keyboard and screen readers pass this by. */}
          <button
            aria-hidden="true"
            className="absolute inset-0 cursor-crosshair bg-transparent!"
            data-testid="photo-press"
            onClick={(event) => {
              moveTo(at(event));
              pointRef.current?.focus({ preventScroll: true });
            }}
            tabIndex={-1}
            type="button"
          />
        </div>
        <div
          aria-label="The point that stays in view"
          aria-valuemax={100}
          aria-valuemin={0}
          aria-valuenow={left}
          aria-valuetext={`${left}% from the left, ${top}% from the top`}
          className={`absolute grid size-8 -translate-x-1/2 -translate-y-1/2 touch-none place-items-center rounded-full border-2 border-white bg-citius-blue shadow-portal outline-offset-2 before:absolute before:-inset-2 before:content-[''] focus-visible:outline focus-visible:outline-2 focus-visible:outline-white ${held ? "cursor-grabbing" : "cursor-grab"}`}
          onKeyDown={press}
          onLostPointerCapture={() => setHeld(null)}
          onPointerDown={take}
          onPointerMove={drag}
          ref={pointRef}
          role="slider"
          style={{ left: percent(focus.x), top: percent(focus.y) }}
          tabIndex={0}
        >
          <span className="size-1.5 rounded-full bg-white" />
        </div>
      </div>
      <p className="mt-3 max-w-prose text-pretty text-[length:var(--portal-meta-size)] text-brand-muted">
        {follows(part, focus, nameFrom)}
      </p>
    </div>
  );
}
