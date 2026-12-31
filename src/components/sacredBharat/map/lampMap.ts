import { clamp, fitCamera, pixelsPerUnit, toGround, toScreen, zoomAround } from "./camera";
import { listenForGestures } from "./gestures";
import { createLabels } from "./labels";
import {
  createLampField,
  flattenPlaces,
  type LampField,
  MAX_ZOOM,
  seedOf,
  yawOf,
} from "./lampField";
import type {
  Box,
  Lamp,
  LampDrawing,
  LampMapHandle,
  LampMapOptions,
  LampMapState,
  MapCamera,
  MapPlace,
  MapView,
} from "./types";

const DEFAULT_MIN_RADIUS = 3.6;
/** Movement carries on this long after the last touch or change, and then the map rests. */
const RESTLESS_MS = 4800;
const SETTLING_MS = 2500;
const LONGEST_FRAME_MS = 50;
const FIRST_FRAME_MS = 16;
const LIGHT_UP_MS = 210;
const GO_OUT_MS = 110;
const FLIGHT_MS = 620;
const RETURN_FLIGHT_MS = 900;
const LOOK_AT_NEW_LAMP_MS = 3000;
const VISIT_ZOOM = 3.6;
const RISE_START_MS = 350;
const RISE_STEP_MS = 130;
const RISE_LONGEST_MS = 1600;
const HOVER_REACH = 6;
/** A thumb can cover many lamps. More than this is not a list anyone reads, and the map can zoom. */
const LONGEST_PICK = 8;

interface Flight {
  dip: number;
  from: MapView;
  /** Starts fast and settles, for a zoom the player asked for. */
  isQuick: boolean;
  lasts: number;
  startedAt: number | null;
  to: MapView;
}

interface MapLamp extends Lamp {
  glow: number;
  waits: number;
}

const HOME: MapView = { x: 0, z: 0, zoom: 1 };
const NOTHING: LampMapState = {
  dimmed: new Set(),
  labels: [],
  lit: new Set(),
  picked: null,
  planned: new Set(),
  route: [],
};

const easeBoth = (share: number) => (share < 0.5 ? 4 * share ** 3 : 1 - (-2 * share + 2) ** 3 / 2);
const easeOut = (share: number) => 1 - (1 - share) ** 3;

const boxInside = (host: DOMRect, element: Element): Box => {
  const box = element.getBoundingClientRect();
  return { height: box.height, width: box.width, x: box.left - host.left, y: box.top - host.top };
};

/**
 * One map on the page: where the camera is, which lamps burn, and what a press means. It paints
 * through whichever drawing it is given, and can be given another at any moment.
 *
 * Around it, `data-map-room` marks the part of the stage the lamps should fill and
 * `data-map-avoid` whatever a name must not cover.
 */
export function createLampMap(
  host: HTMLElement,
  places: readonly MapPlace[],
  options: LampMapOptions,
  classes: { chosen: string; name: string }
) {
  const { halfDepth, halfWidth, spots } = flattenPlaces(places, options.spanDegrees);
  const corners = [
    ...spots,
    ...(options.spanDegrees
      ? [
          { x: -halfWidth, z: -halfDepth },
          { x: halfWidth, z: halfDepth },
        ]
      : []),
  ];
  const lamps: MapLamp[] = places.map(({ id }, index) => ({
    dimmed: false,
    glow: 0,
    id,
    seed: seedOf(index),
    waits: 0,
    yaw: yawOf(index),
  }));
  const indexById = new Map(places.map(({ id }, index) => [id, index]));
  const x = new Float32Array(places.length);
  const z = new Float32Array(places.length);
  const stage = host.closest("[data-map-stage]") ?? host;
  const labels = createLabels(host, classes);
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const listening = new AbortController();

  let drawing: LampDrawing | null = null;
  let home: MapCamera | null = null;
  let field: LampField | null = null;
  let radius = 1;
  let view = HOME;
  let flight: Flight | null = null;
  let state = NOTHING;
  let isFirstState = true;
  let hasMoved = true;
  let restless = 0;
  let clock = 0;
  let lastFrameAt = 0;
  let request = 0;
  let isSeen = true;
  let isCalm = false;
  let isStopped = false;
  let hovered: string | null = null;
  let frames = 0;
  let wayBack: { timer: number; view: MapView } | null = null;

  const isStill = () => reducedMotion.matches || isCalm || drawing?.kind !== "3d";
  const cameraAt = (at: MapView): MapCamera | null => home && { ...home, ...at };
  const goal = () => flight?.to ?? view;

  const hold = ({ x: viewX, z: viewZ, zoom }: MapView): MapView => {
    const reach = zoom > 1.01 ? 1 - 0.55 / zoom : 0;
    return {
      x: clamp(-halfWidth * reach, viewX, halfWidth * reach),
      z: clamp(-halfDepth * reach, viewZ, halfDepth * reach),
      zoom,
    };
  };

  const wake = (stirs = false) => {
    if (stirs && !isStill()) {
      restless = RESTLESS_MS;
    }
    if (request === 0 && !isStopped) {
      request = requestAnimationFrame(paint);
    }
  };

  const spotAt = (index: number) => {
    const camera = cameraAt(view);
    if (!camera) {
      return null;
    }
    const point = toScreen(camera, x[index], radius * 0.25, z[index]);
    return {
      radius: pixelsPerUnit(camera.height, point.depth) * radius,
      x: point.x,
      y: point.y,
    };
  };
  const spotOf = (id: string) => {
    const index = indexById.get(id);
    return index === undefined ? null : spotAt(index);
  };

  const settle = () => {
    const camera = cameraAt(view);
    if (!(camera && field)) {
      return;
    }
    radius = field(view.zoom, x, z);
    // At rest the page scrolls under a finger. Closer in, the same finger moves the map.
    const touch = view.zoom > 1.01 ? "none" : "pan-y";
    if (options.press && host.style.touchAction !== touch) {
      host.style.touchAction = touch;
    }
  };

  const fly = (now: number) => {
    if (!flight) {
      return false;
    }
    flight.startedAt ??= now;
    const share = clamp(0, (now - flight.startedAt) / flight.lasts, 1);
    if (share === 1) {
      view = flight.to;
      flight = null;
      hasMoved = true;
      return false;
    }
    const { dip, from, isQuick, to } = flight;
    const eased = isQuick ? easeOut(share) : easeBoth(share);
    const zoom = Math.exp(
      Math.log(from.zoom) + Math.log(to.zoom / from.zoom) * eased - dip * Math.sin(Math.PI * eased)
    );
    view = hold({
      x: from.x + (to.x - from.x) * eased,
      z: from.z + (to.z - from.z) * eased,
      zoom: clamp(1, zoom, MAX_ZOOM),
    });
    hasMoved = true;
    return true;
  };

  /** Brings one flame closer to lit or out. */
  const burnOne = (lamp: MapLamp, wanted: number, elapsed: number) => {
    if (isStill()) {
      lamp.waits = 0;
      lamp.glow = wanted;
      return;
    }
    if (lamp.waits > 0) {
      lamp.waits -= elapsed;
      return;
    }
    const pace = wanted ? LIGHT_UP_MS : GO_OUT_MS;
    const next = lamp.glow + (wanted - lamp.glow) * (1 - Math.exp(-elapsed / pace));
    lamp.glow = Math.abs(wanted - next) < 0.008 ? wanted : next;
  };
  /** Says whether any flame changed and whether any still will. */
  const burn = (elapsed: number) => {
    let changed = false;
    let isBusy = false;
    for (const lamp of lamps) {
      const wanted = state.lit.has(lamp.id) ? 1 : 0;
      if (lamp.glow !== wanted) {
        burnOne(lamp, wanted, elapsed);
        changed = true;
        isBusy ||= lamp.glow !== wanted;
      }
    }
    return { changed, isBusy };
  };

  /** How much the water and the flames move now. It fades out when nothing has happened for a while. */
  const calmingDown = (isActive: boolean, elapsed: number) => {
    if (isStill()) {
      restless = 0;
    } else {
      restless = isActive ? RESTLESS_MS : Math.max(0, restless - elapsed);
    }
    const share = Math.min(1, restless / SETTLING_MS);
    // The water does not jump after a long frame.
    clock += (Math.min(elapsed, LONGEST_FRAME_MS) / 1000) * share;
    return state.lit.size > 0 ? share : 0;
  };

  const indicesOf = (ids: Iterable<string>) => [...ids].flatMap((id) => indexById.get(id) ?? []);

  /** Planned places that show their flag: not visited yet, and not left out by a filter. */
  const flagged = () =>
    indicesOf(state.planned).filter(
      (index) => !(state.lit.has(lamps[index].id) || lamps[index].dimmed)
    );
  const ways = () => {
    const stops = indicesOf(state.route);
    return stops.slice(1).map((to, index) => [stops[index], to] as const);
  };

  const writeNames = () => {
    if (!home) {
      return;
    }
    const hostBox = host.getBoundingClientRect();
    const covered = [...stage.querySelectorAll("[data-map-avoid]")].map((element) =>
      boxInside(hostBox, element)
    );
    const flames = [...state.lit, ...state.planned].flatMap((id): Box[] => {
      const spot = spotOf(id);
      return spot
        ? [
            {
              height: spot.radius * 3,
              width: spot.radius * 2.6,
              x: spot.x - spot.radius * 1.3,
              y: spot.y - spot.radius * 2,
            },
          ]
        : [];
    });
    labels.show({
      chosen: state.picked,
      nameOf: (id) => places[indexById.get(id) ?? -1]?.name ?? null,
      names: state.labels,
      size: home,
      spotOf,
      taken: [...covered, ...flames],
    });
  };

  /**
   * How long since the frame before. Lamps and rests go by the real time, however slow the device.
   * The first frame after a rest has none before it, and counts as a quick one.
   */
  const tick = (now: number | null) => {
    if (now === null) {
      return { elapsed: 0, sinceLast: 0 };
    }
    const sinceLast = lastFrameAt ? Math.max(0, now - lastFrameAt) : 0;
    lastFrameAt = now;
    return { elapsed: sinceLast || FIRST_FRAME_MS, sinceLast };
  };
  /** A map at rest, out of sight or in a hidden tab asks for no more frames. */
  const goOn = (isActive: boolean, motion: number) => {
    if (isActive || (motion > 0 && isSeen && !document.hidden)) {
      wake();
    } else {
      lastFrameAt = 0;
    }
  };

  /** `now` is the browser's frame time, or null for a repaint in between that no time passes for. */
  function paint(now: number | null) {
    request = 0;
    const camera = cameraAt(view);
    if (!(drawing && camera)) {
      return;
    }
    const { elapsed, sinceLast } = tick(now);
    const isFlying = now === null ? flight !== null : fly(now);
    const { changed, isBusy } = burn(elapsed);
    if (hasMoved) {
      settle();
    }
    const motion = calmingDown(isFlying || isBusy, elapsed);
    drawing.draw({
      camera: { ...camera, ...view },
      chosen: state.picked ? (indexById.get(state.picked) ?? null) : null,
      elapsed: sinceLast,
      lamps,
      lightChanged: changed,
      motion,
      moved: hasMoved,
      planned: flagged(),
      radius,
      route: ways(),
      time: clock,
      x,
      z,
    });
    frames += 1;
    if (hasMoved || changed) {
      writeNames();
    }
    hasMoved = false;
    goOn(isFlying || isBusy, motion);
  }

  const measure = () => {
    const box = host.getBoundingClientRect();
    const size = { height: Math.round(box.height), width: Math.round(box.width) };
    if (size.width === 0 || size.height === 0) {
      return;
    }
    const roomElement = stage.querySelector("[data-map-room]");
    const room = roomElement ? boxInside(box, roomElement) : { ...size, x: 0, y: 0 };
    const { padding } = options;
    home = fitCamera(
      size,
      {
        height: room.height - padding * 2,
        width: room.width - padding * 2,
        x: room.x + padding,
        y: room.y + padding,
      },
      corners
    );
    field = createLampField(spots, {
      minRadius: options.minRadius ?? DEFAULT_MIN_RADIUS,
      unitPixels: pixelsPerUnit(size.height, home.distance),
    });
    drawing?.resize(size.width, size.height);
    hasMoved = true;
    labels.forgetSizes();
    // A canvas goes blank when its size changes, so it is painted again before anyone sees it.
    cancelAnimationFrame(request);
    request = 0;
    settle();
    paint(null);
  };

  const goTo = (to: MapView, lasts = FLIGHT_MS, isQuick = false) => {
    const target = hold(to);
    if (isStill()) {
      view = target;
      flight = null;
      hasMoved = true;
    } else {
      const far =
        (Math.hypot(target.x - view.x, target.z - view.z) * Math.min(target.zoom, view.zoom)) / 26;
      flight = {
        dip: Math.min(Math.log(Math.min(view.zoom, target.zoom)) * 0.7, far * 0.55),
        from: view,
        isQuick,
        lasts: lasts * (1 + clamp(0, far, 0.9)),
        startedAt: null,
        to: target,
      };
    }
    wake(true);
  };

  const stay = () => {
    if (wayBack) {
      clearTimeout(wayBack.timer);
      wayBack = null;
    }
  };

  const zoomAt = (factor: number, screenX: number, screenY: number, isDirect: boolean) => {
    const camera = cameraAt(goal());
    if (!camera) {
      return;
    }
    const zoom = clamp(1, camera.zoom * factor, MAX_ZOOM);
    const next = zoomAround(camera, zoom, screenX, screenY);
    if (isDirect) {
      flight = null;
      view = hold(next);
      hasMoved = true;
      wake(true);
    } else {
      goTo(next, 380, true);
    }
  };

  const under = (screenX: number, screenY: number, reach: number) =>
    lamps
      .flatMap((lamp, index) => {
        const spot = lamp.dimmed ? null : spotAt(index);
        const apart = spot ? Math.hypot(spot.x - screenX, spot.y - screenY) : Number.NaN;
        return spot && apart - spot.radius * 1.1 <= reach ? [{ apart, id: lamp.id }] : [];
      })
      .sort((one, other) => one.apart - other.apart)
      .map(({ id }) => id);

  const show = (id: string, zoom?: number) => {
    const index = indexById.get(id);
    const from = goal();
    const target = { ...from, zoom: Math.max(from.zoom, zoom ?? 0) };
    const camera = cameraAt(target);
    if (index === undefined || !(camera && field)) {
      return;
    }
    const [thereX, thereZ] = [new Float32Array(places.length), new Float32Array(places.length)];
    field(target.zoom, thereX, thereZ);
    const spot = toScreen(camera, thereX[index], 0, thereZ[index]);
    const isAtEdge =
      spot.x < 40 || spot.x > camera.width - 40 || spot.y < 50 || spot.y > camera.height - 80;
    if ((zoom || isAtEdge) && target.zoom > 1.01) {
      goTo({ ...target, x: thereX[index], z: thereZ[index] });
    }
    wake(true);
  };

  if (options.press) {
    const { onHover, onPick } = options.press;
    const hover = (id: string | null) => {
      if (id !== hovered) {
        hovered = id;
        host.style.cursor = id ? "pointer" : "grab";
        onHover(id);
      }
    };
    host.style.cursor = "grab";
    const stopListening = listenForGestures(host, {
      canPan: () => view.zoom > 1.01,
      onDoublePress: (point) => {
        if (under(point.x, point.y, HOVER_REACH).length === 0) {
          stay();
          zoomAt(2, point.x, point.y, false);
        }
      },
      onHover: (point) => {
        if (point) {
          wake(true);
        }
        hover(point ? (under(point.x, point.y, HOVER_REACH)[0] ?? null) : null);
      },
      onPan: (from, to) => {
        const camera = cameraAt(view);
        if (camera) {
          const [before, after] = [toGround(camera, from.x, from.y), toGround(camera, to.x, to.y)];
          flight = null;
          view = hold({
            x: view.x + before.x - after.x,
            z: view.z + before.z - after.z,
            zoom: view.zoom,
          });
          hasMoved = true;
          wake(true);
        }
      },
      onPress: (point, reach, onlyNearest) => {
        const found = under(point.x, point.y, reach);
        onPick(found.slice(0, onlyNearest ? 1 : LONGEST_PICK));
      },
      onTouch: stay,
      onZoom: (factor, point) => zoomAt(factor, point.x, point.y, true),
    });
    listening.signal.addEventListener("abort", stopListening, { once: true });
  }

  const resizeWatch = new ResizeObserver(measure);
  resizeWatch.observe(host);
  const sightWatch = new IntersectionObserver(([entry]) => {
    isSeen = entry.isIntersecting;
    if (isSeen) {
      wake(true);
    }
  });
  sightWatch.observe(host);
  document.addEventListener(
    "visibilitychange",
    () => {
      if (!document.hidden) {
        lastFrameAt = 0;
        wake(true);
      }
    },
    { signal: listening.signal }
  );
  document.fonts?.ready.then(() => {
    labels.forgetSizes();
    hasMoved = true;
    wake();
  });

  const handle: LampMapHandle = {
    goHome() {
      stay();
      goTo(HOME);
    },
    litPlaces: () => lamps.filter((lamp) => lamp.glow > 0.5).map((lamp) => lamp.id),
    show,
    spotOf,
    stats: () => ({ frames, isDrawing: request !== 0, kind: drawing?.kind ?? "loading" }),
    step(from, right, down) {
      const start = spotOf(from);
      let best: { cost: number; id: string } | null = null;
      for (const [index, lamp] of lamps.entries()) {
        const spot = lamp.id === from || lamp.dimmed ? null : spotAt(index);
        if (start && spot) {
          const ahead = (spot.x - start.x) * right + (spot.y - start.y) * down;
          const aside = Math.abs((spot.x - start.x) * down) + Math.abs((spot.y - start.y) * right);
          const cost = ahead + aside * 1.8;
          if (
            ahead >= 1 &&
            aside <= ahead * 1.6 &&
            cost < (best?.cost ?? Number.POSITIVE_INFINITY)
          ) {
            best = { cost, id: lamp.id };
          }
        }
      }
      return best?.id ?? null;
    },
    stop() {
      isStopped = true;
      stay();
      cancelAnimationFrame(request);
      resizeWatch.disconnect();
      sightWatch.disconnect();
      listening.abort();
      labels.remove();
      drawing?.canvas.remove();
    },
    update(next) {
      const before = state;
      state = next;
      let risen = 0;
      for (const lamp of lamps) {
        lamp.dimmed = next.dimmed.has(lamp.id);
        if (next.lit.has(lamp.id) && !before.lit.has(lamp.id)) {
          if (!isFirstState) {
            // On the way to a lamp that was just marked, it lights as the camera arrives.
            lamp.waits = flight ? flight.lasts * 0.55 : 0;
          } else if (options.rise) {
            lamp.waits = RISE_START_MS + Math.min(risen * RISE_STEP_MS, RISE_LONGEST_MS);
            risen += 1;
          } else {
            lamp.glow = 1;
          }
        }
      }
      isFirstState = false;
      hasMoved = true;
      wake(true);
    },
    visit(id) {
      if (isStill()) {
        return;
      }
      const back = wayBack?.view ?? goal();
      stay();
      show(id, VISIT_ZOOM);
      wayBack = {
        timer: window.setTimeout(() => {
          wayBack = null;
          goTo(back, RETURN_FLIGHT_MS);
        }, LOOK_AT_NEW_LAMP_MS),
        view: back,
      };
    },
    zoomBy(factor) {
      if (home) {
        stay();
        zoomAt(
          factor,
          (home.shiftX * 0.5 + 0.5) * home.width,
          (0.5 - home.shiftY * 0.5) * home.height,
          false
        );
      }
    },
    zoomLevel: () => goal().zoom,
  };

  return {
    ...handle,
    /** Less movement from now on, for a device that cannot keep up. */
    calmDown() {
      isCalm = true;
    },
    /** Paints with this drawing from now on. The view and the lamps stay as they are. */
    paintWith(next: LampDrawing) {
      if (isStopped) {
        return;
      }
      drawing?.canvas.remove();
      drawing = next;
      next.canvas.setAttribute("aria-hidden", "true");
      next.canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block";
      host.prepend(next.canvas);
      measure();
    },
  };
}

export type LampMap = ReturnType<typeof createLampMap>;
