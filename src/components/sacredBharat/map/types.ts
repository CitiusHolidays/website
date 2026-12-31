/** What the screens and a lamp map say to each other. Neither side knows how the other works. */

export interface MapPlace {
  id: string;
  lat: number;
  lon: number;
  name: string;
}

export interface Box {
  height: number;
  width: number;
  x: number;
  y: number;
}

/** Everything a screen wants to see on the map. The map keeps no list of its own. */
export interface LampMapState {
  /** Places kept in the dark, because a search or a filter left them out. */
  dimmed: ReadonlySet<string>;
  /** Places to name, the most wanted first. A name without room is left out. */
  labels: readonly string[];
  lit: ReadonlySet<string>;
  /** The place under the pointer or the arrow keys. */
  picked: string | null;
  planned: ReadonlySet<string>;
  /** Places joined by a dashed line, in order. */
  route: readonly string[];
}

export interface LampMapOptions {
  /** The smallest a lamp may be drawn, in pixels. */
  minRadius?: number;
  /** Room left around the lamps, in pixels. */
  padding: number;
  /** Lets people press, drag and zoom. Without it the map is a picture. */
  press?: {
    onHover: (id: string | null) => void;
    /** Every lamp under the press, nearest first. Empty when none is. */
    onPick: (ids: string[]) => void;
  };
  /** Light the lamps one after another when the map first appears. */
  rise?: boolean;
  /** Show at least this many degrees across, so a small collection is not blown up. */
  spanDegrees?: number;
}

/** One lamp as it should be drawn now. */
export interface Lamp {
  dimmed: boolean;
  /** 0 is out and 1 is burning. */
  glow: number;
  readonly id: string;
  /** A number from 0 to 1 that keeps lamps from flickering together. */
  readonly seed: number;
  /** The way the spout points, in radians. */
  readonly yaw: number;
}

/** Where the camera stands. Ground is in degrees of the flattened map, north is negative z. */
export interface MapView {
  x: number;
  z: number;
  /** 1 shows every lamp. */
  zoom: number;
}

export interface MapCamera extends MapView {
  /** From the camera to the water when zoom is 1. */
  distance: number;
  height: number;
  /** Moves the middle of the view, in units of half the picture. */
  shiftX: number;
  shiftY: number;
  width: number;
}

export interface LampFrame {
  camera: MapCamera;
  /** The chosen lamp, by its place in `lamps`. */
  chosen: number | null;
  /** Milliseconds since the frame before, 0 for the first after a rest. */
  elapsed: number;
  lamps: readonly Lamp[];
  /** Some lamp is brighter or dimmer than in the frame before. */
  lightChanged: boolean;
  /** 0 is still water and 1 is moving water and flickering flames. */
  motion: number;
  /** The camera or a lamp moved since the frame before. */
  moved: boolean;
  planned: readonly number[];
  /** The size of a lamp on the ground. */
  radius: number;
  route: readonly (readonly [from: number, to: number])[];
  /** Seconds of movement so far. */
  time: number;
  x: Float32Array;
  z: Float32Array;
}

/** A way to paint a frame. The 3D scene and the still picture are the two we have. */
export interface LampDrawing {
  readonly canvas: HTMLCanvasElement;
  dispose: () => void;
  draw: (frame: LampFrame) => void;
  readonly kind: "3d" | "still";
  resize: (width: number, height: number) => void;
}

/** "slow" asks for less movement, "lost" and "too-slow" for another drawing. */
export type DrawingTrouble = "lost" | "slow" | "too-slow";

export interface LampMapHandle {
  goHome: () => void;
  litPlaces: () => string[];
  /** Brings a lamp into view, closer when a zoom is given. */
  show: (id: string, zoom?: number) => void;
  /** Where a lamp is on the map, in pixels. */
  spotOf: (id: string) => { radius: number; x: number; y: number } | null;
  stats: () => LampMapStats;
  /** The next lamp in a direction, for the arrow keys. */
  step: (from: string, right: number, down: number) => string | null;
  stop: () => void;
  update: (state: LampMapState) => void;
  /** Goes to a lamp that was just marked, watches it light, and comes back. */
  visit: (id: string) => void;
  zoomBy: (factor: number) => void;
  zoomLevel: () => number;
}

export interface LampMapStats {
  frames: number;
  isDrawing: boolean;
  kind: "3d" | "loading" | "still";
}
