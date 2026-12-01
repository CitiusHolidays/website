import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  CircleGeometry,
  Color,
  DirectionalLight,
  DoubleSide,
  EqualStencilFunc,
  Fog,
  Group,
  HemisphereLight,
  IcosahedronGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  ReplaceStencilOp,
  Scene,
  Sprite,
  SpriteMaterial,
  TubeGeometry,
  Vector3,
  WebGLRenderer,
} from "three";

/*
 * Mount Kailash from the south across Lake Mansarovar, with the kora traced round its base, drawn
 * in the Citius palette only. The shape follows reference photographs of the south face from the
 * Barkha plain and the inner kora: a squat snow cap over a wall of banded rock. Every face takes its
 * colour from the palette below (baked into vertex colours); the lights are neutral white and
 * Citius blue, so shading only lightens or darkens a swatch and never shifts its hue. Orange appears
 * as dawn catching the eastern rim, and as the kora with its walker.
 */

const PALETTE = {
  citiusBlue: "#1a4387",
  deepBlue: "#10295a",
  green: "#75bf44",
  ground: "#102a83",
  lime: "#b8d432",
  orange: "#f7941d",
  orangeLight: "#ffc06a",
  snow: "#ffffff",
  snowShade: "#d5e0f3",
  tintDeep: "#244f96",
  tintLight: "#5b82c0",
  tintMid: "#3463ab",
};

/** First light: low in the east (screen right), about ten degrees above the horizon. */
const SUN = new Vector3(0.97, 0.18, -0.16).normalize();
const KORA_SECONDS = 70;
const UP = new Vector3(0, 1, 0);
const SWAY_SECONDS = 46;
const SWAY_DEGREES = 3.2;

const swatch = (hex) => new Color(hex);
const clamp01 = (value) => Math.min(1, Math.max(0, value));
const smoothstep = (edge0, edge1, value) => {
  const t = clamp01((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};

/* Deterministic value noise, so the landscape is the same on every visit. */
function hash2(x, z) {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43_758.5453;
  return s - Math.floor(s);
}

function valueNoise(x, z) {
  const x0 = Math.floor(x);
  const z0 = Math.floor(z);
  const fx = x - x0;
  const fz = z - z0;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(x0, z0);
  const b = hash2(x0 + 1, z0);
  const c = hash2(x0, z0 + 1);
  const d = hash2(x0 + 1, z0 + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm(x, z) {
  return (
    valueNoise(x, z) * 0.55 +
    valueNoise(x * 2.1, z * 2.1) * 0.3 +
    valueNoise(x * 4.3, z * 4.3) * 0.15
  );
}

function ridgeNoise(x, z) {
  const n = 1 - Math.abs(valueNoise(x, z) * 2 - 1);
  const m = 1 - Math.abs(valueNoise(x * 2.3 + 7, z * 2.3) * 2 - 1);
  return n * n * 0.7 + m * m * 0.3;
}

/** Linear lookup in a `[[key, value], ...]` table sorted by key, clamped at both ends. */
function lookup(table, key) {
  if (key <= table[0][0]) {
    return table[0][1];
  }
  for (let i = 1; i < table.length; i += 1) {
    const [k1, v1] = table[i];
    if (key <= k1) {
      const [k0, v0] = table[i - 1];
      return v0 + ((v1 - v0) * (key - k0)) / (k1 - k0);
    }
  }
  return table.at(-1)[1];
}

/* ---------- Layout ---------- */

/*
 * Heights on the mountain are fractions of its whole south face, from the rock toe (0) to the crest
 * (1). Widths are fractions of W, the face's width at the right-shoulder datum (h = 0.33), measured
 * from the crest. Above the datum the exposed pyramid is about 2.6 times as wide as it is high.
 */
const KAILASH_TOE = 0.45;
const KAILASH_FACE = 3.1;
const KAILASH_WIDTH = 5.5;
/** Turned a few degrees, so the south face is nearly square to the camera and the east face shows. */
const KAILASH_TURN = -0.12;
/** The beds dip about three degrees down to the east. */
const STRATA_DIP = 0.05;

/** Left of the crest: a short convex top, a rock prow, then a steep cliff to the toe. */
const LEFT_PROFILE = [
  [0, 0.5],
  [0.15, 0.49],
  [0.33, 0.46],
  [0.49, 0.41],
  [0.61, 0.29],
  [0.75, 0.21],
  [0.92, 0.1],
  [0.97, 0.065],
  [0.99, 0.035],
  [1, 0],
];
/** Right of the crest: a longer shoulder that eases into a low snowy shelf. */
const RIGHT_PROFILE = [
  [0, 0.72],
  [0.12, 0.7],
  [0.25, 0.64],
  [0.33, 0.54],
  [0.41, 0.49],
  [0.6, 0.4],
  [0.8, 0.26],
  [0.93, 0.13],
  [0.97, 0.085],
  [0.99, 0.05],
  [1, 0],
];

/**
 * Snow shelves: rock ledges with snow lying on their tops, tilted down to the east. One dominant
 * shelf across the middle of the face (the anchor), two on the lower cliff, and three short rock
 * steps showing through the snow under the crown. `cut` breaks a shelf into long runs; `span`
 * limits a crown step to [centre, length] in W. Each shelf is a rock riser under a snow top.
 */
const BEDS = [
  { cut: 0.4, h: 0.2, riser: 0.026, thickness: 0.024 },
  { cut: 0.3, h: 0.35, riser: 0.03, thickness: 0.03 },
  { anchor: true, cut: 0.1, h: 0.5, riser: 0.045, thickness: 0.05, tilt: 0.05 },
  { h: 0.775, riser: 0.016, span: [0.06, 0.22], thickness: 0.012 },
  { h: 0.81, riser: 0.013, span: [0.13, 0.12], thickness: 0.01 },
  { h: 0.84, riser: 0.011, span: [0.03, 0.09], thickness: 0.008 },
];

/** Mansarovar runs out of the frame on both sides, below the plain. */
const LAKE = { radiusX: 12, radiusZ: 1.7, x: 0.4, z: 8.4 };
const KORA = { radiusX: 5, radiusZ: 4.4, x: 0.4 };

/* ---------- Ground ---------- */

function lakeDistance(x, z) {
  return ((x - LAKE.x) / LAKE.radiusX) ** 2 + ((z - LAKE.z) / LAKE.radiusZ) ** 2;
}

const blob = (x, z, cx, cz, radius) => Math.exp(-((x - cx) ** 2 + (z - cz) ** 2) / radius ** 2);

/** Two low foothills between the kora and the lake: one hides the lower right of the face. */
function foothills(x, z) {
  return blob(x, z, 5.6, 5.2, 2.8) * 1.25 + blob(x, z, -5.8, 5.4, 2.4) * 0.6;
}

/**
 * Ground height: a plateau round Kailash, foothills in front of its foot, ridges behind and beside
 * it, and the lake bed. The far ridges stay well below Kailash's crest from the camera.
 */
function terrainHeight(x, z) {
  const back = smoothstep(-4, -14, z);
  const side = smoothstep(6.5, 15, Math.abs(x)) * smoothstep(9, 2, z);
  const ridges = ridgeNoise(x * 0.2 + 3, z * 0.2);
  let height = 0.25 + fbm(x * 0.35, z * 0.35) * 0.45;
  height += back * (0.3 + ridges * 0.8) + side * (0.12 + ridges * 0.55);
  const plateau = 1 - smoothstep(4.6, 7.5, Math.hypot((x - KORA.x) / 1.15, z));
  height += (0.42 + fbm(x, z) * 0.12 - height) * plateau;
  height += foothills(x, z);
  const lake = 1 - smoothstep(0.75, 1.35, lakeDistance(x, z));
  height += (-0.5 - height) * lake;
  return height;
}

/** The ground mesh: a grid of `columns` × `rows` cells over `width` × `depth`, centred on 0. */
const TERRAIN = { columns: 52, depth: 46, rows: 36, width: 64 };

/**
 * The height of the drawn ground at (x, z). The mesh is faceted, so between its vertices it can sit
 * well above or below `terrainHeight`; props are placed on this surface instead. Each grid cell is
 * split along the diagonal from its (0, 1) corner to its (1, 0) corner, as PlaneGeometry splits it.
 */
function groundAt(x, z) {
  const cellX = TERRAIN.width / TERRAIN.columns;
  const cellZ = TERRAIN.depth / TERRAIN.rows;
  const gx = (x + TERRAIN.width / 2) / cellX;
  const gz = (z + TERRAIN.depth / 2) / cellZ;
  const ix = Math.min(Math.max(Math.floor(gx), 0), TERRAIN.columns - 1);
  const iz = Math.min(Math.max(Math.floor(gz), 0), TERRAIN.rows - 1);
  const u = gx - ix;
  const v = gz - iz;
  const corner = (dx, dz) =>
    terrainHeight((ix + dx) * cellX - TERRAIN.width / 2, (iz + dz) * cellZ - TERRAIN.depth / 2);
  const a = corner(0, 0);
  const b = corner(0, 1);
  const c = corner(1, 1);
  const d = corner(1, 0);
  if (u + v <= 1) {
    return a + (d - a) * u + (b - a) * v;
  }
  return c + (b - c) * (1 - u) + (d - c) * (1 - v);
}

/** Push one flat-shaded triangle and its single palette colour into growing arrays. */
function pushTriangle(target, a, b, c, color) {
  target.positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  for (let i = 0; i < 3; i += 1) {
    target.colors.push(color.r, color.g, color.b);
  }
}

function geometryFrom(target) {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(target.positions), 3));
  geometry.setAttribute("color", new BufferAttribute(new Float32Array(target.colors), 3));
  geometry.computeVertexNormals();
  return geometry;
}

const faceNormal = (a, b, c) =>
  new Vector3().subVectors(b, a).cross(new Vector3().subVectors(c, a)).normalize();

/**
 * Dawn on snow: only high faces turned to the low eastern sun, and the east lip of the crest, catch
 * a dilute gold. The broad south face stays cool.
 */
function dawnLight(color, normal, h) {
  const east = smoothstep(0.55, 0.92, normal.dot(SUN)) * smoothstep(0.6, 0.95, h);
  const lip = smoothstep(0.93, 0.99, h) * smoothstep(0.05, 0.45, normal.x) * 0.7;
  const warmth = Math.max(east, lip);
  if (warmth <= 0.02) {
    return color;
  }
  return color.clone().lerp(swatch(PALETTE.orangeLight), warmth * 0.75);
}

/* ---------- Kailash ---------- */

const FRONT_LEFT = 14;
const FRONT_RIGHT = 17;
const SIDE_POINTS = 12;
/** The south face's points: left run, five through the cleft, right run; then east, north, west. */
const CLEFT_FIRST = FRONT_LEFT;
const EAST_FIRST = FRONT_LEFT + 4 + FRONT_RIGHT;
const NORTH_FIRST = EAST_FIRST + SIDE_POINTS;
const WEST_FIRST = NORTH_FIRST + SIDE_POINTS;
const RING_POINTS = WEST_FIRST + SIDE_POINTS;

/** Above this height the crest rounds over into a snow dome rather than a point. */
const DOME_START = 0.86;
const DOME_RINGS = [0.25, 0.5, 0.7, 0.85, 0.95];

function extentAt(table, h) {
  if (h <= DOME_START) {
    return lookup(table, h) * KAILASH_WIDTH;
  }
  const t = (h - DOME_START) / (1 - DOME_START);
  // Leaves the flank at its own slope and meets the top level, so the crest is a rounded crown.
  return lookup(table, DOME_START) * KAILASH_WIDTH * Math.sqrt(1 - t) * (1 - 0.15 * t);
}

const leftAt = (h) => extentAt(LEFT_PROFILE, h);
const rightAt = (h) => extentAt(RIGHT_PROFILE, h);
/** How far the faces reach towards and away from the camera: a four-sided pyramid. */
const depthAt = (h) => ((leftAt(h) + rightAt(h)) / 2) * 0.75;

/** The left basal buttress juts towards the camera below the shoulder. */
function buttress(x, h) {
  const width = KAILASH_WIDTH;
  return 0.08 * width * smoothstep(-0.15 * width, -0.4 * width, x) * (1 - smoothstep(0.2, 0.45, h));
}

/** Vertical buttresses on the lower cliff: broad ribs that stand forward, with gullies between. */
function ribAt(x, h) {
  return valueNoise(x * 1.5 + 2, 0.5 + h * 0.6);
}

function ribDepth(x, h) {
  return (ribAt(x, h) - 0.5) * 0.36 * (1 - smoothstep(0.3, 0.58, h));
}

/**
 * The cleft (the "stairway"): a gully that starts just under the crown, a little left of the crest,
 * and curves right as it descends, its width wavering and tapering at both ends. It steps slightly
 * where it crosses the dominant shelf and fades out two-thirds of the way down the bare cliff.
 */
function cleftAt(h) {
  const s = clamp01((0.86 - h) / 0.7);
  let centre = -0.025 + 0.15 * s * s;
  if (h > 0.525) {
    centre -= 0.01;
  }
  const taper = smoothstep(0.13, 0.32, h) * (1 - smoothstep(0.72, 0.86, h));
  const waver = 0.8 + 0.4 * valueNoise(h * 9, 1.7);
  return {
    centre: centre * KAILASH_WIDTH,
    width: 0.026 * KAILASH_WIDTH * taper * waver,
  };
}

/** The outline of the mountain at height `h`, as local (x, z) points, south face first. */
function outlineAt(h) {
  const left = leftAt(h);
  const right = rightAt(h);
  const depth = depthAt(h);
  const front = (x) => depth + buttress(x, h) + ribDepth(x, h);
  const points = [];
  const cleft = cleftAt(h);
  const core = cleft.width / 2;
  const wall = cleft.width * 0.25;
  const outerLeft = Math.max(-left * 0.9, cleft.centre - core - wall);
  const outerRight = Math.min(right * 0.9, cleft.centre + core + wall);
  for (let i = 0; i < FRONT_LEFT; i += 1) {
    const x = -left + ((outerLeft + left) * i) / FRONT_LEFT;
    points.push([x, front(x)]);
  }
  // The cleft: outer wall, bank, floor (a little off centre, so the walls differ), bank, wall.
  const groove = cleft.width * 0.25;
  const across = [
    [outerLeft, 0],
    [cleft.centre - core, groove * 0.55],
    [cleft.centre + core * 0.25, groove],
    [cleft.centre + core, groove * 0.45],
    [outerRight, 0],
  ];
  for (const [x, inset] of across) {
    points.push([x, front(x) - inset]);
  }
  for (let j = 1; j < FRONT_RIGHT; j += 1) {
    const x = outerRight + ((right - outerRight) * j) / FRONT_RIGHT;
    points.push([x, front(x)]);
  }
  const corners = [
    [right, front(right)],
    [right * 0.92, -depth],
    [-left * 0.92, -depth],
    [-left, front(-left)],
  ];
  for (let side = 0; side < 3; side += 1) {
    const [ax, az] = corners[side];
    const [bx, bz] = corners[side + 1];
    for (let k = 0; k < SIDE_POINTS; k += 1) {
      const t = k / SIDE_POINTS;
      points.push([ax + (bx - ax) * t, az + (bz - az) * t]);
    }
  }
  return points;
}

/**
 * Ring heights: the foot, then each shelf as a riser and a snow top, with filler rings between, and
 * a few rings that round the crown over.
 */
function buildLevels() {
  const levels = [
    { h: -0.3, kind: "rock" },
    { h: 0, kind: "rock" },
  ];
  let previous = 0;
  const fill = (from, to) => {
    const steps = Math.floor((to - from) / 0.06);
    for (let s = 1; s <= steps; s += 1) {
      levels.push({ h: from + ((to - from) * s) / (steps + 1), kind: "face" });
    }
  };
  BEDS.forEach((bed, index) => {
    const snowBottom = bed.h - bed.thickness / 2;
    const riserBottom = snowBottom - bed.riser;
    fill(previous, riserBottom);
    levels.push(
      { bed: index, h: riserBottom, kind: "face" },
      { bed: index, h: snowBottom, kind: "riser" },
      { bed: index, h: bed.h + bed.thickness / 2, kind: "shelf" }
    );
    previous = bed.h + bed.thickness / 2;
  });
  fill(previous, DOME_START);
  levels.push({ h: DOME_START, kind: "face" });
  for (const t of DOME_RINGS) {
    levels.push({ h: DOME_START + (1 - DOME_START) * t, kind: "face" });
  }
  return levels;
}

/**
 * A ring of world-space points. Shelves dip east (the anchor more steeply) and wave a little, riser
 * and snow top together; the snow on top varies in depth along the shelf.
 */
function ringAt(level) {
  const bed = level.bed === undefined ? null : BEDS[level.bed];
  return outlineAt(level.h).map(([x, z], index) => {
    let y = KAILASH_TOE + level.h * KAILASH_FACE - STRATA_DIP * x;
    if (bed) {
      y += (valueNoise(index * 0.45, level.bed * 3.1) - 0.5) * 0.014 * KAILASH_FACE;
      y -= (bed.tilt ?? 0) * x;
    }
    if (level.kind === "shelf") {
      y += valueNoise(index * 0.3 + level.bed, 5.1) * bed.thickness * KAILASH_FACE * 0.6;
    }
    return new Vector3(x, y, z).applyAxisAngle(UP, KAILASH_TURN);
  });
}

/** Which part of the mountain the face from outline point `column` to the next belongs to. */
function faceRole(column) {
  if (column >= WEST_FIRST) {
    return "west";
  }
  if (column >= NORTH_FIRST) {
    return "north";
  }
  if (column >= EAST_FIRST) {
    return "east";
  }
  const offset = column - CLEFT_FIRST;
  return ["wallLeft", "coreLeft", "coreRight", "wallRight"][offset] ?? "south";
}

/**
 * Where snow settles: rock is the lower face, and the snow mantle starts about halfway up on the
 * left and a third of the way up on the right, with a scalloped edge. Steep faces stay bare, the
 * west face holds less snow, and the rock prow on the left stays bare higher still.
 */
function holdsSnow(role, x, h, normal) {
  const width = KAILASH_WIDTH;
  let snowline = 0.5 - 0.17 * smoothstep(-0.1 * width, 0.45 * width, x);
  snowline += (valueNoise(x * 0.9 + 3, h * 7) - 0.5) * 0.12;
  if (role === "west") {
    snowline += 0.15;
  }
  if (role === "east") {
    snowline += 0.08;
  }
  if (x < -0.3 * width) {
    snowline = Math.max(snowline, 0.62);
  }
  return h > snowline && (normal.y > 0.42 || h > 0.85);
}

/**
 * Bare rock in Citius blues, shaded by buttress: the ribs that stand forward are lighter, the
 * gullies between them darker.
 */
function rockColor(x, h, normal) {
  const rib = ribAt(x, h);
  if (rib > 0.62) {
    return swatch(PALETTE.tintMid);
  }
  if (rib < 0.32 || normal.y < 0.25) {
    return swatch(PALETTE.citiusBlue);
  }
  return swatch(PALETTE.tintDeep);
}

const CLEFT_ROLES = new Set(["coreLeft", "coreRight", "wallLeft", "wallRight"]);
/** The south face's snow is a shade cooler than the snow in the cleft and on the sunlit east. */
const COOL_SNOW = swatch(PALETTE.snow).lerp(swatch(PALETTE.snowShade), 0.45);
/** The cleft's shaded west-facing wall: a soft blue-grey, never an outline. */
const CLEFT_SHADOW = swatch(PALETTE.snowShade).lerp(swatch(PALETTE.tintLight), 0.3);

/**
 * The cleft: bright snow inside; a soft shadow on the wall turned away from the sun; the sunward
 * wall matches the face around it, so there is no edge on that side.
 */
function cleftColor(role, snowy, face) {
  if (role === "wallLeft") {
    return face();
  }
  if (role === "wallRight") {
    return snowy ? CLEFT_SHADOW.clone() : swatch(PALETTE.citiusBlue);
  }
  if (role === "coreRight") {
    return swatch(PALETTE.snow).lerp(CLEFT_SHADOW, snowy ? 0.5 : 0.3);
  }
  return swatch(snowy ? PALETTE.snow : PALETTE.snowShade);
}

/**
 * How fully a shelf shows at `x`, from 0 (not at all) to 1: long runs that thin out at their ends,
 * or a short step under the crown.
 */
function shelfShows(bed, x) {
  const { cut = 0, span } = BEDS[bed];
  if (span) {
    return Math.abs(x / KAILASH_WIDTH - span[0]) < span[1] / 2 ? 1 : 0;
  }
  return smoothstep(cut, cut + 0.1, valueNoise(x * 0.9 + bed * 7.3, bed * 3.7));
}

/** A shelf's riser is soft blue-grey rock; its top is snow. */
function shelfColor(kind, snow) {
  return kind === "shelf" ? snow() : swatch(PALETTE.tintLight);
}

function kailashFaceColor({ bed, column, h, kind, normal, x }) {
  if (kind === "rock") {
    return rockColor(x, h, normal);
  }
  const role = faceRole(column);
  const snowy = holdsSnow(role, x, h, normal);
  const sunlit = role === "east" || role === "north";
  const snow = () => dawnLight(sunlit ? swatch(PALETTE.snow) : COOL_SNOW.clone(), normal, h);
  const face = () => (snowy ? snow() : rockColor(x, h, normal));
  const shows = kind === "riser" || kind === "shelf" ? shelfShows(bed, x) : 0;
  if (shows > 0) {
    // A shelf thins into the face around it at the ends of a run, rather than stopping square.
    return face().lerp(shelfColor(kind, snow), shows);
  }
  if (CLEFT_ROLES.has(role)) {
    return cleftColor(role, snowy, face);
  }
  return face();
}

function buildKailashGeometry() {
  const levels = buildLevels();
  const rings = levels.map(ringAt);
  const target = { colors: [], positions: [] };
  const centroid = new Vector3();
  const local = new Vector3();
  for (let r = 0; r < rings.length - 1; r += 1) {
    const lower = rings[r];
    const upper = rings[r + 1];
    const { bed, kind } = levels[r + 1];
    const h = (levels[r].h + levels[r + 1].h) / 2;
    for (let i = 0; i < RING_POINTS; i += 1) {
      const j = (i + 1) % RING_POINTS;
      centroid.copy(lower[i]).add(lower[j]).add(upper[j]).add(upper[i]).divideScalar(4);
      local.copy(centroid).applyAxisAngle(UP, -KAILASH_TURN);
      const normal = faceNormal(lower[i], lower[j], upper[j]);
      const color = kailashFaceColor({ bed, column: i, h, kind, normal, x: local.x });
      pushTriangle(target, lower[i], lower[j], upper[j], color);
      pushTriangle(target, lower[i], upper[j], upper[i], color);
    }
  }
  // Close the dome.
  const top = rings.at(-1);
  const apex = new Vector3(0, KAILASH_TOE + KAILASH_FACE, 0);
  for (let i = 0; i < RING_POINTS; i += 1) {
    const j = (i + 1) % RING_POINTS;
    const normal = faceNormal(top[i], top[j], apex);
    pushTriangle(target, top[i], top[j], apex, dawnLight(COOL_SNOW.clone(), normal, 1));
  }
  return geometryFrom(target);
}

/* ---------- Landscape ---------- */

/** Snow on the far ridges, half-lost in the haze so it never competes with Kailash's cap. */
const FAR_SNOW = swatch(PALETTE.snowShade).lerp(swatch(PALETTE.tintLight), 0.45);

function terrainFaceColor(centroid, normal) {
  const { x, y, z } = centroid;
  // The foothills are the darkest ground, so they read as near and overlap Kailash's foot.
  if (foothills(x, z) > 0.18 && y > 0.05) {
    return swatch(normal.x > 0.25 ? PALETTE.citiusBlue : PALETTE.deepBlue);
  }
  const steep = 1 - normal.y;
  const snowLine = 1.05 + fbm(x * 0.5, z * 0.5) * 0.5;
  if (y > snowLine) {
    return steep > 0.62 && normal.y < 0.5 ? swatch(PALETTE.citiusBlue) : FAR_SNOW.clone();
  }
  if (y < 0.05) {
    return swatch(PALETTE.tintDeep);
  }
  if (steep > 0.35) {
    return swatch(PALETTE.citiusBlue);
  }
  // The plain stays quiet: two close mid blues, so Kailash and the kora carry the picture.
  return swatch(fbm(x * 0.8 + 11, z * 0.8) > 0.55 ? PALETTE.tintMid : PALETTE.tintDeep);
}

function buildTerrainGeometry() {
  const plane = new PlaneGeometry(TERRAIN.width, TERRAIN.depth, TERRAIN.columns, TERRAIN.rows);
  plane.rotateX(-Math.PI / 2);
  const source = plane.toNonIndexed();
  plane.dispose();
  const position = source.getAttribute("position");
  for (let i = 0; i < position.count; i += 1) {
    position.setY(i, terrainHeight(position.getX(i), position.getZ(i)));
  }
  const target = { colors: [], positions: [] };
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  const centroid = new Vector3();
  for (let i = 0; i < position.count; i += 3) {
    a.fromBufferAttribute(position, i);
    b.fromBufferAttribute(position, i + 1);
    c.fromBufferAttribute(position, i + 2);
    centroid.copy(a).add(b).add(c).divideScalar(3);
    pushTriangle(target, a, b, c, terrainFaceColor(centroid, faceNormal(a, b, c)));
  }
  source.dispose();
  return geometryFrom(target);
}

/** A sky that is the page's own blue at the top and a lighter Citius blue at the horizon. */
function buildSky() {
  const skyY = 12;
  const geometry = new PlaneGeometry(240, 80, 1, 16);
  const colors = [];
  const position = geometry.getAttribute("position");
  const top = swatch(PALETTE.ground);
  const horizon = swatch(PALETTE.tintMid);
  for (let i = 0; i < position.count; i += 1) {
    // Pure page blue from well below the canvas's top edge, so the hero has no seam.
    const color = horizon.clone().lerp(top, smoothstep(0, 9, position.getY(i) + skyY));
    colors.push(color.r, color.g, color.b);
  }
  geometry.setAttribute("color", new BufferAttribute(new Float32Array(colors), 3));
  const sky = new Mesh(
    geometry,
    new MeshBasicMaterial({ depthWrite: false, fog: false, vertexColors: true })
  );
  sky.position.set(0, skyY, -40);
  sky.renderOrder = -1;
  return sky;
}

/** A few long, thin, pale streaks on the still water. */
function buildRipples() {
  const target = { colors: [], positions: [] };
  const color = swatch(PALETTE.tintLight);
  for (let k = 0; k < 14; k += 1) {
    const x = LAKE.x + (hash2(k, 1.3) - 0.5) * LAKE.radiusX * 1.3;
    const z = LAKE.z + (hash2(k, 4.7) - 0.5) * LAKE.radiusZ * 1.3;
    const half = 0.5 + hash2(k, 8.9) * 1.4;
    if (lakeDistance(x - half, z) < 0.8 && lakeDistance(x + half, z) < 0.8) {
      const a = new Vector3(x - half, 0.012, z);
      const b = new Vector3(x + half, 0.012, z);
      const c = new Vector3(x + half, 0.012, z - 0.035);
      const d = new Vector3(x - half, 0.012, z - 0.035);
      pushTriangle(target, a, b, c, color);
      pushTriangle(target, a, c, d, color);
    }
  }
  return geometryFrom(target);
}

/* ---------- Kora ---------- */

function buildKoraCurve() {
  const points = [];
  const count = 72;
  for (let i = 0; i < count; i += 1) {
    const angle = (i / count) * Math.PI * 2;
    const wobble = 1 + (valueNoise(angle * 2.2, 4.1) - 0.5) * 0.1;
    const x = KORA.x + Math.sin(angle) * KORA.radiusX * wobble;
    const z = Math.cos(angle) * KORA.radiusZ * wobble;
    // Clear of the highest corner of the ground cell under it, so no facet rises through the path.
    const clearance = Math.max(groundAt(x, z), groundAt(x + 0.3, z), groundAt(x, z + 0.3));
    points.push(new Vector3(x, clearance + 0.16, z));
  }
  return new CatmullRomCurve3(points, true, "centripetal");
}

/** A dashed tube: build a thin tube, then keep every other run of segments. */
function buildKoraGeometry(curve) {
  const segments = 240;
  const radial = 5;
  const tube = new TubeGeometry(curve, segments, 0.045, radial, true);
  const index = tube.getIndex();
  const kept = [];
  const perSegment = radial * 6;
  for (let s = 0; s < segments; s += 1) {
    if (Math.floor(s / 3) % 2 === 0) {
      for (let k = 0; k < perSegment; k += 1) {
        kept.push(index.getX(s * perSegment + k));
      }
    }
  }
  tube.setIndex(kept);
  return tube;
}

function glowTexture() {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (context) {
    const half = size / 2;
    const gradient = context.createRadialGradient(half, half, 0, half, half, half);
    gradient.addColorStop(0, "rgba(255,226,170,1)");
    gradient.addColorStop(0.32, "rgba(247,148,29,0.95)");
    gradient.addColorStop(0.62, "rgba(247,148,29,0.35)");
    gradient.addColorStop(1, "rgba(247,148,29,0)");
    context.fillStyle = gradient;
    context.fillRect(0, 0, size, size);
  }
  return new CanvasTexture(canvas);
}

/* ---------- Prayer flags ---------- */

/** The prayer-flag colours, in the Citius palette: the only place green and lime appear. */
const FLAG_COLORS = [PALETTE.citiusBlue, PALETTE.snow, PALETTE.orange, PALETTE.green, PALETTE.lime];

/** How far a pennant hangs below its line, and the least gap it keeps above the ground. */
const PENNANT_DROP = 0.15;
const PENNANT_CLEARANCE = 0.06;
const PENNANTS = 10;
const STRAND_SAG = 0.16;

/** A point `t` of the way along a strand, sagging in a shallow catenary (near enough a parabola). */
function strandPoint(top, end, t) {
  const point = top.clone().lerp(end, t);
  point.y -= 4 * STRAND_SAG * t * (1 - t);
  return point;
}

/** The pennants on a strand, each as its two top corners and its tip. */
function pennantsOn(top, end) {
  return Array.from({ length: PENNANTS }, (_, i) => {
    const p0 = strandPoint(top, end, (i + 0.15) / PENNANTS);
    const p1 = strandPoint(top, end, (i + 0.85) / PENNANTS);
    const tip = p0.clone().lerp(p1, 0.5);
    tip.y -= PENNANT_DROP;
    return [p0, p1, tip];
  });
}

const clearOfGround = (point) => point.y >= groundAt(point.x, point.z) + PENNANT_CLEARANCE;

/** A thin upright post facing the camera, from just under the ground to `height` above it. */
function pushPost(target, base, height, halfWidth, color) {
  const at = (dx, y) => new Vector3(base.x + dx, y, base.z);
  // Starts a little below the surface, so it meets sloping ground without a gap.
  const bottom = base.y - 0.05;
  const top = base.y + height;
  pushTriangle(target, at(-halfWidth, bottom), at(halfWidth, bottom), at(halfWidth, top), color);
  pushTriangle(target, at(-halfWidth, bottom), at(halfWidth, top), at(-halfWidth, top), color);
}

/**
 * A string of prayer flags from a pole beside the kora down to a short stake, as at the start of
 * the walk. The stake is raised until every pennant hangs clear of the ground; the scene is static
 * apart from the camera, so the strand never moves into the ground. The stake stands out to the
 * left of the pole, away from the path, so on screen the strand never crosses the kora's dashes at
 * any framing or point of the camera's sway (it runs off the left edge on a phone).
 */
function buildPrayerFlags() {
  const target = { colors: [], positions: [] };
  const foot = new Vector3(-4.75, 0, 2.5);
  foot.y = groundAt(foot.x, foot.z);
  const top = foot.clone().setY(foot.y + 1.05);
  const end = new Vector3(-5.8, 0, 3);
  const endGround = groundAt(end.x, end.z);
  let stake = 0.3;
  let pennants = [];
  for (let attempt = 0; attempt < 20; attempt += 1) {
    end.y = endGround + stake;
    pennants = pennantsOn(top, end);
    if (pennants.flat().every(clearOfGround)) {
      break;
    }
    stake += 0.05;
  }
  const postColor = swatch(PALETTE.deepBlue);
  pushPost(target, foot, 1.05, 0.018, postColor);
  pushPost(target, end.clone().setY(endGround), stake, 0.012, postColor);
  pennants.forEach(([p0, p1, tip], i) => {
    pushTriangle(target, p0, p1, tip, swatch(FLAG_COLORS[i % FLAG_COLORS.length]));
  });
  return geometryFrom(target);
}

/* ---------- Scene ---------- */

function buildWorld(scene) {
  scene.add(buildSky());

  const landMaterial = new MeshLambertMaterial({ flatShading: true, vertexColors: true });
  scene.add(new Mesh(buildTerrainGeometry(), landMaterial));
  const kailashGeometry = buildKailashGeometry();
  scene.add(new Mesh(kailashGeometry, landMaterial));

  // The lake marks the stencil, so Kailash's reflection is drawn only on the water.
  const lake = new Mesh(
    new CircleGeometry(1, 64),
    new MeshLambertMaterial({
      color: PALETTE.citiusBlue,
      stencilRef: 1,
      stencilWrite: true,
      stencilZPass: ReplaceStencilOp,
    })
  );
  lake.rotation.x = -Math.PI / 2;
  lake.scale.set(LAKE.radiusX * 1.08, LAKE.radiusZ * 1.12, 1);
  lake.position.set(LAKE.x, 0, LAKE.z);
  scene.add(lake);

  const reflection = new Mesh(
    kailashGeometry,
    new MeshBasicMaterial({
      color: PALETTE.tintLight,
      depthTest: false,
      depthWrite: false,
      fog: false,
      opacity: 0.12,
      side: DoubleSide,
      stencilFunc: EqualStencilFunc,
      stencilRef: 1,
      stencilWrite: true,
      transparent: true,
      // The mountain's own colours, tinted blue, so its snow and ledges show faintly in the water.
      vertexColors: true,
    })
  );
  reflection.scale.y = -1;
  reflection.renderOrder = 2;
  scene.add(reflection);

  const ripples = new Mesh(
    buildRipples(),
    new MeshBasicMaterial({ opacity: 0.5, transparent: true, vertexColors: true })
  );
  ripples.renderOrder = 3;
  scene.add(ripples);

  scene.add(
    new Mesh(
      buildPrayerFlags(),
      new MeshLambertMaterial({ flatShading: true, side: DoubleSide, vertexColors: true })
    )
  );

  const curve = buildKoraCurve();
  scene.add(
    new Mesh(buildKoraGeometry(curve), new MeshBasicMaterial({ color: PALETTE.orange, fog: false }))
  );

  const walker = new Group();
  walker.add(
    new Mesh(
      new IcosahedronGeometry(0.11, 1),
      new MeshBasicMaterial({ color: PALETTE.orangeLight, fog: false })
    )
  );
  const glow = new Sprite(
    new SpriteMaterial({ depthWrite: false, fog: false, map: glowTexture(), transparent: true })
  );
  glow.scale.setScalar(0.7);
  walker.add(glow);
  scene.add(walker);

  scene.add(new HemisphereLight(PALETTE.snowShade, PALETTE.citiusBlue, 1.9));
  // A soft fill from the front-left keeps the south face readable but cool.
  const fill = new DirectionalLight("#ffffff", 1.6);
  fill.position.set(-5, 7, 14);
  scene.add(fill);
  // The low eastern sun grazes the east face and the crest.
  const sun = new DirectionalLight("#ffffff", 1.4);
  sun.position.copy(SUN).multiplyScalar(20);
  scene.add(sun);

  return { curve, glow, walker };
}

/**
 * Frames the camera for the canvas shape. Wide canvases (every viewport from 640px up has the same
 * 3:2 canvas) show the crest just under the hero's buttons, with the massif and the kora above the
 * fold; narrow ones widen the view so the kora fits across a phone. The projection is shifted
 * rather than the camera tilted, so the kora keeps its shallow, ground-level angle.
 */
function frameCamera(camera, width, height) {
  camera.aspect = width / height;
  const narrow = 1 - smoothstep(0.75, 1.45, camera.aspect);
  const horizontalFov = 46 - 20 * narrow;
  const vertical = 2 * Math.atan(Math.tan((horizontalFov * Math.PI) / 360) / camera.aspect);
  camera.fov = Math.min((vertical * 180) / Math.PI, 72);
  const lift = 0.125 + 0.065 * narrow;
  camera.setViewOffset(width, height, 0, lift * height, width, height);
  camera.updateProjectionMatrix();
}

export function hasWebGL() {
  try {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("webgl2") || canvas.getContext("webgl");
    context?.getExtension("WEBGL_lose_context")?.loseContext();
    return Boolean(context);
  } catch {
    return false;
  }
}

function disposeScene(scene) {
  const materials = new Set();
  const geometries = new Set();
  scene.traverse((object) => {
    if (object.geometry) {
      geometries.add(object.geometry);
    }
    if (object.material) {
      materials.add(object.material);
    }
  });
  for (const geometry of geometries) {
    geometry.dispose();
  }
  for (const material of materials) {
    material.map?.dispose();
    material.dispose();
  }
}

/**
 * Mounts the scene into `host` and returns `dispose`. `onFirstFrame` fires once the first frame
 * is on screen; `onLost` fires if the WebGL context is lost, so the caller can fall back.
 */
export function mountKailashScene(host, onFirstFrame, onLost) {
  const renderer = new WebGLRenderer({
    antialias: true,
    powerPreference: "low-power",
    stencil: true,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(PALETTE.ground, 1);
  const canvas = renderer.domElement;
  canvas.style.display = "block";
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  host.append(canvas);

  const scene = new Scene();
  scene.fog = new Fog(PALETTE.ground, 26, 66);
  const camera = new PerspectiveCamera(40, 1, 0.1, 140);
  const { curve, glow, walker } = buildWorld(scene);

  const target = new Vector3(0, 1.5, 0);
  const radius = 24;
  const eyeHeight = 3.6;
  const pointer = { x: 0, y: 0 };
  const eased = { x: 0, y: 0 };
  const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)").matches;

  const resize = () => {
    const width = host.clientWidth;
    const height = host.clientHeight;
    if (width === 0 || height === 0) {
      return;
    }
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    frameCamera(camera, width, height);
    camera.updateProjectionMatrix();
  };
  resize();

  let elapsed = 0;
  let last = 0;
  let running = false;
  let firstFrame = true;
  let onScreen = true;
  let contextLost = false;

  const render = (now) => {
    const delta = last ? Math.min((now - last) / 1000, 0.1) : 0;
    last = now;
    elapsed += delta;

    const follow = Math.min(1, delta * 2.5);
    eased.x += (pointer.x - eased.x) * follow;
    eased.y += (pointer.y - eased.y) * follow;
    const phase = (elapsed / SWAY_SECONDS) * Math.PI * 2;
    const yaw = ((Math.sin(phase) * SWAY_DEGREES + eased.x * 1.6) * Math.PI) / 180;
    camera.position.set(
      Math.sin(yaw) * radius,
      eyeHeight + eased.y * 0.35 + Math.sin(phase * 2) * 0.08,
      Math.cos(yaw) * radius
    );
    camera.lookAt(target);

    walker.position.copy(curve.getPointAt((elapsed / KORA_SECONDS) % 1));
    walker.position.y += 0.06;
    glow.scale.setScalar(0.62 + Math.sin(elapsed * 2.4) * 0.08);

    renderer.render(scene, camera);
    if (firstFrame) {
      firstFrame = false;
      onFirstFrame();
    }
  };

  const start = () => {
    if (running || contextLost || !onScreen || document.hidden) {
      return;
    }
    running = true;
    last = 0;
    renderer.setAnimationLoop(render);
  };
  const stop = () => {
    running = false;
    renderer.setAnimationLoop(null);
  };

  const intersection = new IntersectionObserver(([entry]) => {
    onScreen = entry.isIntersecting;
    if (onScreen) {
      start();
    } else {
      stop();
    }
  });
  intersection.observe(host);

  const sizeObserver = new ResizeObserver(() => {
    resize();
    if (!(running || contextLost)) {
      render(performance.now());
    }
  });
  sizeObserver.observe(host);

  const onVisibility = () => {
    if (document.hidden) {
      stop();
    } else {
      start();
    }
  };
  document.addEventListener("visibilitychange", onVisibility);

  const onPointer = (event) => {
    const rect = host.getBoundingClientRect();
    pointer.x = clamp01((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = clamp01((event.clientY - rect.top) / rect.height) * 2 - 1;
  };
  if (finePointer) {
    window.addEventListener("pointermove", onPointer, { passive: true });
  }

  const onContextLost = (event) => {
    event.preventDefault();
    contextLost = true;
    stop();
    onLost();
  };
  canvas.addEventListener("webglcontextlost", onContextLost);

  start();

  return function dispose() {
    stop();
    intersection.disconnect();
    sizeObserver.disconnect();
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("pointermove", onPointer);
    canvas.removeEventListener("webglcontextlost", onContextLost);
    disposeScene(scene);
    renderer.dispose();
    renderer.forceContextLoss();
    canvas.remove();
  };
}
