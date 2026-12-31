/**
 * Draws the Contact page's office maps from OpenStreetMap data, in the page's wavy-line engraving.
 * The site serves only the finished pictures, so a visitor's browser never contacts a map service.
 *
 *   bun scripts/generate-office-maps.ts [--skin day|night|blueprint] [--data <saved Overpass answers>]
 *
 * Map data © OpenStreetMap contributors (ODbL). The page credits them beside each map.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import sharp from "sharp";
import { hasOwnKey } from "../src/lib/runtimeValues";

interface Point {
  lat: number;
  lon: number;
}
interface MapElement {
  geometry?: Point[];
  members?: { geometry?: Point[]; role?: string }[];
  tags?: Record<string, string>;
}
interface Office {
  id: string;
  labels: readonly string[];
  /** The building the pin stands on. */
  pin: Point;
}
interface Rgb {
  b: number;
  g: number;
  r: number;
}
interface Skin {
  ground: Rgb;
  ink: Rgb;
  /** How much of each line is ink, 0 to 1. */
  tones: Record<"building" | "ground" | "park" | "rail" | "road" | "water", number>;
}

const WIDTH = 1200;
const HEIGHT = 720;
const METRES_ACROSS = 820;
const LINE_PERIOD = 6;
const OVERPASS = "https://overpass.private.coffee/api/interpreter";

const OFFICES: readonly Office[] = [
  {
    id: "kolkata",
    labels: ["Rajdanga Main Road"],
    pin: { lat: 22.513_74, lon: 88.394_26 },
  },
  {
    id: "mumbai",
    labels: ["Pokhran Road 2"],
    pin: { lat: 19.216_65, lon: 72.972_12 },
  },
  {
    id: "bengaluru",
    labels: ["3rd Cross Road", "Outer Ring Road", "Banaswadi Main Road"],
    pin: { lat: 13.018_76, lon: 77.652_12 },
  },
];

const SKINS = {
  blueprint: {
    ground: { b: 131, g: 42, r: 16 },
    ink: { b: 255, g: 255, r: 255 },
    tones: { building: 0.05, ground: 0.13, park: 0.3, rail: 0.7, road: 1, water: 0 },
  },
  day: {
    ground: { b: 246, g: 251, r: 253 },
    ink: { b: 131, g: 42, r: 16 },
    tones: { building: 0.66, ground: 0.24, park: 0.13, rail: 0.75, road: 0, water: 0.92 },
  },
  night: {
    ground: { b: 43, g: 17, r: 12 },
    ink: { b: 255, g: 201, r: 168 },
    tones: { building: 0.52, ground: 0.17, park: 0.08, rail: 0.5, road: 0, water: 0.8 },
  },
} as const satisfies Record<string, Skin>;

const ROAD_WIDTHS = {
  living_street: 9,
  primary: 22,
  residential: 10,
  secondary: 19,
  tertiary: 15,
  trunk: 26,
  unclassified: 10,
} as const;
const ROAD_LINK_WIDTH = 13;

function query({ pin }: Office) {
  const box = [pin.lat - 0.0045, pin.lon - 0.006, pin.lat + 0.0045, pin.lon + 0.006].join(",");
  const parts = [
    `way["highway"](${box})`,
    `way["building"](${box})`,
    `way["railway"](${box})`,
    `way["waterway"](${box})`,
    `way["natural"="water"](${box})`,
    `relation["natural"="water"](${box})`,
    `way["leisure"~"park|garden|pitch"](${box})`,
    `way["landuse"~"grass|forest|recreation_ground"](${box})`,
  ];
  return `[out:json][timeout:40];(${parts.join(";")};);out body geom;`;
}

async function readElements(office: Office, folder: string | undefined): Promise<MapElement[]> {
  const saved = folder ? join(folder, `${office.id}.json`) : "";
  if (saved && existsSync(saved)) {
    return JSON.parse(readFileSync(saved, "utf8")).elements;
  }
  const response = await fetch(OVERPASS, {
    body: new URLSearchParams({ data: query(office) }),
    method: "POST",
  });
  if (!response.ok) {
    throw new Error(`The map data for ${office.id} returned HTTP ${response.status}`);
  }
  return (await response.json()).elements;
}

function projector({ pin }: Office) {
  const scale = WIDTH / METRES_ACROSS;
  const metresPerDegree = 111_320;
  const shrink = Math.cos((pin.lat * Math.PI) / 180);
  return ({ lat, lon }: Point) => ({
    x: WIDTH / 2 + (lon - pin.lon) * metresPerDegree * shrink * scale,
    y: HEIGHT / 2 - (lat - pin.lat) * metresPerDegree * scale,
  });
}

type Project = ReturnType<typeof projector>;

const path = (points: readonly Point[], project: Project) =>
  points
    .map(project)
    .map(({ x, y }, index) => `${index === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`)
    .join("");

/** Paths and tracks have no width here, so the map leaves them out. */
function widthOfRoad(highway = "") {
  const road = highway.replace("_link", "");
  if (!hasOwnKey(ROAD_WIDTHS, road)) {
    return 0;
  }
  return highway === road ? ROAD_WIDTHS[road] : ROAD_LINK_WIDTH;
}

/** The map as greys: the lighter the grey, the more ink the engraving puts there. */
function toneSvg(elements: readonly MapElement[], project: Project, { tones }: Skin) {
  const grey = (tone: number) => {
    const level = Math.round(tone * 255);
    return `rgb(${level},${level},${level})`;
  };
  const area = (element: MapElement, tone: number) => {
    const rings = element.geometry
      ? [element.geometry]
      : (element.members ?? []).flatMap((member) => (member.geometry ? [member.geometry] : []));
    const d = rings.map((ring) => `${path(ring, project)}Z`).join("");
    return `<path d="${d}" fill="${grey(tone)}" fill-rule="evenodd"/>`;
  };
  const line = (element: MapElement, tone: number, width: number, extra = "") =>
    `<path d="${path(element.geometry ?? [], project)}" fill="none" stroke="${grey(tone)}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" ${extra}/>`;
  const layers = { building: "", park: "", rail: "", road: "", water: "" };
  for (const element of elements) {
    const tags = element.tags ?? {};
    const roadWidth = widthOfRoad(tags.highway);
    if (tags.building) {
      layers.building += area(element, tones.building);
    } else if (tags.natural === "water") {
      layers.water += area(element, tones.water);
    } else if (tags.waterway && element.geometry) {
      layers.water += line(element, tones.water, 12);
    } else if (tags.leisure || tags.landuse) {
      layers.park += area(element, tones.park);
    } else if (tags.railway === "rail" && element.geometry) {
      layers.rail += line(element, tones.rail, 4, 'stroke-dasharray="14 6"');
    } else if (roadWidth && element.geometry) {
      layers.road += line(element, tones.road, roadWidth);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}"><rect width="100%" height="100%" fill="${grey(tones.ground)}"/>${layers.park}${layers.water}${layers.building}${layers.rail}${layers.road}</svg>`;
}

/** Turns the greys into wavy horizontal lines that swell where the map is dark. */
async function engrave(svg: string, skin: Skin) {
  const { data } = await sharp(Buffer.from(svg))
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const out = Buffer.alloc(WIDTH * HEIGHT * 3);
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) {
      const at = y * WIDTH + x;
      const tone = (data[at] ?? 0) / 255;
      const wave =
        2.6 * Math.sin(x / 34 + Math.sin(y / 90) * 1.4) + 1.2 * Math.sin(x / 13 + y / 60);
      const phase = ((((y + wave) / LINE_PERIOD) % 1) + 1) % 1;
      const half = (tone * LINE_PERIOD) / 2;
      const fromLine = Math.abs(phase - 0.5) * LINE_PERIOD;
      const ink =
        tone >= 0.99 ? 1 : Math.min(1, Math.max(0, half - fromLine + 0.5)) * (tone > 0.02 ? 1 : 0);
      out[at * 3] = Math.round(skin.ground.r + (skin.ink.r - skin.ground.r) * ink);
      out[at * 3 + 1] = Math.round(skin.ground.g + (skin.ink.g - skin.ground.g) * ink);
      out[at * 3 + 2] = Math.round(skin.ground.b + (skin.ink.b - skin.ground.b) * ink);
    }
  }
  return sharp(out, { raw: { channels: 3, height: HEIGHT, width: WIDTH } });
}

interface Label {
  angle: number;
  left: number;
  text: string;
  top: number;
}
interface Box {
  bottom: number;
  left: number;
  right: number;
  top: number;
}

/** The pin and the credit, in picture pixels, on the narrowest map the page shows. */
const TAKEN: readonly Box[] = [
  { bottom: 385, left: 505, right: 695, top: 195 },
  { bottom: HEIGHT, left: 480, right: WIDTH, top: 620 },
];
const LETTER_WIDTH = 23;
const LABEL_HEIGHT = 48;
const STEP = 12;

const overlaps = (one: Box, other: Box) =>
  one.left < other.right &&
  one.right > other.left &&
  one.top < other.bottom &&
  one.bottom > other.top;

/** Points along a road, one every few pixels. */
function walk(points: readonly { x: number; y: number }[]) {
  return points.flatMap((start, index) => {
    const end = points[index + 1];
    if (!end) {
      return [start];
    }
    const steps = Math.max(1, Math.floor(Math.hypot(end.x - start.x, end.y - start.y) / STEP));
    return Array.from({ length: steps }, (_, step) => ({
      x: start.x + ((end.x - start.x) * step) / steps,
      y: start.y + ((end.y - start.y) * step) / steps,
    }));
  });
}

interface Spot {
  box: Box;
  label: Label;
  score: number;
}

/** The name centred on one point of its street and turned along it. Straight, level spots score low. */
function spotAt(points: readonly { x: number; y: number }[], index: number, text: string) {
  const half = (text.length * LETTER_WIDTH) / 2;
  const reach = Math.ceil(Math.min(half, 130) / STEP);
  const from = points[Math.max(0, index - reach)];
  const to = points[Math.min(points.length - 1, index + reach)];
  const middle = points[index];
  if (!(from && to && middle)) {
    return [];
  }
  const turn = Math.atan((to.y - from.y) / (to.x - from.x || Number.EPSILON));
  const wide = Math.abs(Math.cos(turn)) * half + LABEL_HEIGHT / 2;
  const tall = Math.abs(Math.sin(turn)) * half + LABEL_HEIGHT / 2;
  const bend = Math.hypot(middle.x - (from.x + to.x) / 2, middle.y - (from.y + to.y) / 2);
  const percent = (value: number, whole: number) => Math.round((value / whole) * 1000) / 10;
  const spot: Spot = {
    box: {
      bottom: middle.y + tall,
      left: middle.x - wide,
      right: middle.x + wide,
      top: middle.y - tall,
    },
    label: {
      angle: Math.round((turn * 180) / Math.PI),
      left: percent(middle.x, WIDTH),
      text,
      top: percent(middle.y, HEIGHT),
    },
    score: Math.abs(turn) * 60 + bend * 4 + Math.abs(middle.y - HEIGHT / 2) / 10,
  };
  return [spot];
}

const isInside = ({ bottom, left, right, top }: Box) =>
  left > 0 && right < WIDTH && top > 0 && bottom < HEIGHT;

/** Puts each street name on its street, whole, clear of the pin, the credit and the other names. */
function placeLabels(names: readonly string[], elements: readonly MapElement[], project: Project) {
  const taken = [...TAKEN];
  return names.flatMap((text) => {
    const [best] = elements
      .filter(({ tags = {} }) => tags.highway && (tags["name:en"] ?? tags.name) === text)
      .flatMap(({ geometry = [] }) => {
        const points = walk(geometry.map(project));
        return points.slice(1, -1).flatMap((_, index) => spotAt(points, index + 1, text));
      })
      .filter(({ box }) => isInside(box) && !taken.some((other) => overlaps(box, other)))
      .toSorted((one, other) => one.score - other.score);
    if (!best) {
      console.warn(`No room for the name ${text}`);
      return [];
    }
    taken.push(best.box);
    return [best.label];
  });
}

const args = process.argv.slice(2);
const option = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const dataFolder = option("--data");
const skinName = option("--skin") ?? "day";
if (!hasOwnKey(SKINS, skinName)) {
  throw new Error(`No skin named ${skinName}. Choose one of ${Object.keys(SKINS).join(", ")}`);
}
const chosenSkin = SKINS[skinName];
const outFolder = resolve(import.meta.dir, "../public/images/contact");
mkdirSync(outFolder, { recursive: true });
const labels: Record<string, Label[]> = {};
await Promise.all(
  OFFICES.map(async (office) => {
    const elements = await readElements(office, dataFolder);
    const project = projector(office);
    labels[office.id] = placeLabels(office.labels, elements, project);
    const picture = await engrave(toneSvg(elements, project, chosenSkin), chosenSkin);
    const file = join(outFolder, `map-${office.id}-${skinName}.png`);
    const { size } = await picture
      .png({ colours: 4, compressionLevel: 9, dither: 0, palette: true })
      .toFile(file);
    console.log(`${file} ${Math.round(size / 1024)} KB`);
  })
);
writeFileSync(
  resolve(import.meta.dir, "../src/data/officeMapLabels.json"),
  `${JSON.stringify(labels, Object.keys(labels).sort().concat("angle", "left", "text", "top"), 2)}\n`
);
