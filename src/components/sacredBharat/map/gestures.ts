/** Turns fingers, a mouse and a trackpad into presses, drags and pinches on the map. */

interface Point {
  x: number;
  y: number;
}

const DRAG_STARTS_AT = 7;
const FINGER_REACH = 20;
const MOUSE_REACH = 5;

export interface GestureTarget {
  /** Whether the map is closer than the whole of India, so that dragging moves it. */
  canPan: () => boolean;
  onDoublePress: (point: Point) => void;
  onHover: (point: Point | null) => void;
  onPan: (from: Point, to: Point) => void;
  onPress: (point: Point, reach: number, onlyNearest: boolean) => void;
  onTouch: () => void;
  onZoom: (factor: number, point: Point) => void;
}

const between = (one: Point, other: Point) => ({
  apart: Math.hypot(one.x - other.x, one.y - other.y),
  x: (one.x + other.x) / 2,
  y: (one.y + other.y) / 2,
});

export function listenForGestures(surface: HTMLElement, target: GestureTarget) {
  const down = new Map<number, Point>();
  const listening = new AbortController();
  let start: Point = { x: 0, y: 0 };
  let hasMoved = false;
  let pinch: ReturnType<typeof between> | null = null;

  const pointOf = (event: MouseEvent): Point => {
    const box = surface.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  const on = <Name extends keyof HTMLElementEventMap>(
    name: Name,
    act: (event: HTMLElementEventMap[Name]) => void
  ) => surface.addEventListener(name, act, { passive: false, signal: listening.signal });

  on("pointerdown", (event) => {
    if (event.button !== 0) {
      return;
    }
    surface.setPointerCapture(event.pointerId);
    const point = pointOf(event);
    down.set(event.pointerId, point);
    target.onTouch();
    pinch = null;
    hasMoved = down.size > 1;
    start = point;
  });

  on("pointermove", (event) => {
    const point = pointOf(event);
    const before = down.get(event.pointerId);
    if (!before) {
      if (event.pointerType === "mouse") {
        target.onHover(point);
      }
      return;
    }
    down.set(event.pointerId, point);
    if (down.size === 1) {
      hasMoved ||= Math.hypot(point.x - start.x, point.y - start.y) > DRAG_STARTS_AT;
      if (hasMoved && target.canPan()) {
        target.onPan(before, point);
      }
      return;
    }
    const [one, other] = down.values();
    const next = between(one, other);
    if (pinch) {
      target.onPan(pinch, next);
      target.onZoom(next.apart / Math.max(1, pinch.apart), next);
    }
    pinch = next;
  });

  const lift = (event: PointerEvent) => {
    const wasDown = down.delete(event.pointerId);
    pinch = null;
    if (event.type === "pointerup" && wasDown && !hasMoved && down.size === 0) {
      const isMouse = event.pointerType === "mouse";
      target.onPress(pointOf(event), isMouse ? MOUSE_REACH : FINGER_REACH, isMouse);
    }
  };
  on("pointerup", lift);
  on("pointercancel", lift);
  on("pointerleave", () => target.onHover(null));
  on("dblclick", (event) => target.onDoublePress(pointOf(event)));
  on("wheel", (event) => {
    // A plain wheel scrolls the page. A pinch on a trackpad arrives as a wheel with ctrl held.
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      target.onTouch();
      target.onZoom(Math.exp(-event.deltaY * 0.01), pointOf(event));
    }
  });
  return () => listening.abort();
}
