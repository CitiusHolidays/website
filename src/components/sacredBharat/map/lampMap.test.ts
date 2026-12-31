import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { SITES } from "@/data/sacredBharat/sites";
import { forRandomCases } from "../../../../test-helpers/randomCases";
import { toGround, toScreen } from "./camera";
import { createLampField, flattenPlaces } from "./lampField";
import { createLampMap } from "./lampMap";
import type { LampDrawing, LampFrame, LampMapState } from "./types";

const SIZE = { height: 540, width: 576 };
const REPLACED = [
  "AbortController",
  "IntersectionObserver",
  "ResizeObserver",
  "cancelAnimationFrame",
  "document",
  "requestAnimationFrame",
  "window",
];
const before = new Map<string, unknown>();
let dom: JSDOM;
let wantsLessMotion = true;
let frameCallbacks: FrameRequestCallback[] = [];

class QuietObserver {
  disconnect() {
    // Nothing is watched in this fixture.
  }
  observe() {
    // Nothing is watched in this fixture.
  }
}

beforeEach(() => {
  wantsLessMotion = true;
  for (const name of REPLACED) {
    before.set(name, Object.getOwnPropertyDescriptor(globalThis, name)?.value);
  }
  dom = new JSDOM("<!doctype html><div data-map-stage><div id='map'></div></div>");
  frameCallbacks = [];
  dom.window.matchMedia = (media) =>
    Object.assign(new dom.window.EventTarget(), {
      addListener: () => undefined,
      matches: wantsLessMotion,
      media,
      onchange: null,
      removeListener: () => undefined,
    });
  dom.window.Element.prototype.getBoundingClientRect = () => new dom.window.DOMRect(0, 0, 576, 540);
  Object.assign(globalThis, {
    AbortController: dom.window.AbortController,
    cancelAnimationFrame: () => undefined,
    document: dom.window.document,
    IntersectionObserver: QuietObserver,
    ResizeObserver: QuietObserver,
    requestAnimationFrame: (callback: FrameRequestCallback) => frameCallbacks.push(callback),
    window: dom.window,
  });
});
afterEach(() => {
  Object.assign(globalThis, Object.fromEntries(before));
  dom.window.close();
});

/** Runs the frames that were asked for, until the map rests. */
function letItRest(frameMs = 16) {
  let time = 1000;
  let frames = 0;
  while (frameCallbacks.length > 0 && frames < 2000) {
    const waiting = frameCallbacks;
    frameCallbacks = [];
    time += frameMs;
    frames += 1;
    for (const callback of waiting) {
      callback(time);
    }
  }
  return { frames, lasted: time - 1000 };
}

function openMap(kind: LampDrawing["kind"] = "still", rise = false) {
  const host = dom.window.document.querySelector<HTMLElement>("#map");
  if (!host) {
    throw new Error("The fixture has no map");
  }
  const frames: LampFrame[] = [];
  const drawing: LampDrawing = {
    canvas: dom.window.document.createElement("canvas"),
    dispose: () => undefined,
    draw: (frame) => {
      frames.push({ ...frame, lamps: frame.lamps.map((lamp) => ({ ...lamp })) });
    },
    kind,
    resize: () => undefined,
  };
  const map = createLampMap(
    host,
    SITES,
    { padding: 30, press: { onHover: () => undefined, onPick: () => undefined }, rise },
    { chosen: "chosen", name: "name" }
  );
  return { drawing, frames, map };
}

const stateWith = (change: Partial<LampMapState>): LampMapState => ({
  dimmed: new Set(),
  labels: [],
  lit: new Set(),
  picked: null,
  planned: new Set(),
  route: [],
  ...change,
});

describe("The map of lamps", () => {
  test("Burns exactly the lamps it is told to, whatever came before, and then rests", async () => {
    const { drawing, frames, map } = openMap();
    map.paintWith(drawing);
    const ids = SITES.map(({ id }) => id);
    await forRandomCases(40, ({ chance, int, note, pick }) => {
      const lit = new Set(Array.from({ length: int(0, 30) }, () => pick(ids)));
      const planned = new Set(Array.from({ length: int(0, 9) }, () => pick(ids)));
      note(`lit ${[...lit].join()}`);
      map.update(stateWith({ lit, planned }));
      if (chance(2)) {
        map.show(pick(ids), int(1, 14));
      }
      letItRest();
      const last = frames.at(-1);
      const burning = last?.lamps.filter(({ glow }) => glow === 1).map(({ id }) => id);
      expect(new Set(burning)).toEqual(lit);
      expect(map.litPlaces()).toEqual(ids.filter((id) => lit.has(id)));
      const flags = last?.planned.map((index) => ids[index]);
      expect(new Set(flags)).toEqual(new Set([...planned].filter((id) => !lit.has(id))));
      expect(map.stats().isDrawing).toBe(false);
    });
    map.stop();
  });

  test.each([
    ["the still picture", "still", false],
    ["the live scene", "3d", false],
    ["the live scene with reduced motion", "3d", true],
  ] as const)("Lights every marked place of a passport in %s", (_, kind, lessMotion) => {
    wantsLessMotion = lessMotion;
    const visited = ["kedarnath", "somnath", "meenakshi", "udupi", "konark"];
    // The state comes before the picture, as on a page that was just opened.
    const { drawing, frames, map } = openMap(kind, true);
    map.update(stateWith({ labels: visited, lit: new Set(visited) }));
    map.paintWith(drawing);
    letItRest();
    expect(new Set(map.litPlaces())).toEqual(new Set(visited));
    expect(frames.at(-1)?.lamps.filter(({ glow }) => glow === 1)).toHaveLength(visited.length);
    expect(map.stats().isDrawing).toBe(false);
    map.stop();
  });

  test("Lights all lamps as soon on a slow device as on a quick one", () => {
    wantsLessMotion = false;
    const visited = SITES.slice(0, 40).map(({ id }) => id);
    for (const frameMs of [16, 250]) {
      const { drawing, map } = openMap("3d", true);
      map.paintWith(drawing);
      map.update(stateWith({ lit: new Set(visited) }));
      const { lasted } = letItRest(frameMs);
      expect(map.litPlaces()).toHaveLength(visited.length);
      expect(lasted).toBeLessThan(9000);
      map.stop();
    }
  });

  test("Keeps the marked places lit when the live scene takes over from the still picture", () => {
    wantsLessMotion = false;
    const visited = new Set(["kedarnath", "somnath", "meenakshi"]);
    const { drawing, frames, map } = openMap("still", true);
    map.update(stateWith({ lit: visited }));
    map.paintWith(drawing);
    map.paintWith({ ...drawing, kind: "3d" });
    expect(frames.at(-1)?.lamps.filter(({ glow }) => glow === 1)).toHaveLength(visited.size);
    letItRest();
    expect(new Set(map.litPlaces())).toEqual(visited);
    map.stop();
  });

  test("Takes the arrow keys to every lamp", () => {
    const { drawing, map } = openMap();
    map.paintWith(drawing);
    map.update(stateWith({}));
    letItRest();
    const reached = new Set(["kashi-vishwanath"]);
    for (const id of reached) {
      for (const [right, down] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const next = map.step(id, right, down);
        if (next) {
          reached.add(next);
        }
      }
    }
    expect(SITES.map(({ id }) => id).filter((id) => !reached.has(id))).toEqual([]);
    map.stop();
  });
});

describe("Where the lamps float", () => {
  const { spots } = flattenPlaces(SITES);

  test("Never lets two lamps cover each other, and brings them home when you come close", () => {
    const field = createLampField(spots, { minRadius: 3.6, unitPixels: 18 });
    const [x, z] = [new Float32Array(spots.length), new Float32Array(spots.length)];
    for (const zoom of [1, 1.3, 2, 3.4, 5, 6, 10, 14]) {
      const radius = field(zoom, x, z);
      let closest = Number.POSITIVE_INFINITY;
      for (let one = 0; one < spots.length; one += 1) {
        for (let other = one + 1; other < spots.length; other += 1) {
          closest = Math.min(closest, Math.hypot(x[one] - x[other], z[one] - z[other]));
        }
      }
      expect(closest).toBeGreaterThan(radius * 1.5);
    }
    const furthest = Math.max(
      ...spots.map((spot, at) => Math.hypot(x[at] - spot.x, z[at] - spot.z))
    );
    expect(furthest).toBeLessThan(0.5);
  });

  test("Finds the ground under a point of the picture again", () => {
    const camera = { ...SIZE, distance: 42, shiftX: 0.3, shiftY: -0.1, x: 2, z: -3, zoom: 2.6 };
    const ground = toGround(camera, 120, 400);
    const back = toScreen(camera, ground.x, 0, ground.z);
    expect(back.x).toBeCloseTo(120, 6);
    expect(back.y).toBeCloseTo(400, 6);
  });
});
