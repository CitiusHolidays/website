// Photographs the 3D lamps of the sacred places map for its still version.
//
//   bun run sacred-lamps:bake
//
// Writes still-water.webp, still-lamps.webp and still-light.webp beside the map's code. Run it again
// after changing the lamp, its light or the water. The lamp is cut out by drawing it on black and on
// white. The light is what a burning lamp adds to the picture of an unlit one.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { build, file as fileAt, serve } from "bun";
import sharp from "sharp";
import { LAMP_CUT, LIGHT_CUT } from "../src/components/sacredBharat/map/stillCuts";

const WATER_SIZE = { height: 800, width: 1280 };
const root = join(import.meta.dir, "..");
const mapFolder = join(root, "src/components/sacredBharat/map");
const assetFolder = join(mapFolder, "assets");

const page = `
import { Scene } from "three";
import { createDrawing3d, loadSceneParts } from "${mapFolder}/drawing3d.ts";
import { toScreen } from "${mapFolder}/camera.ts";
const backdrop = { colour: null };
Scene.prototype.onBeforeRender = (renderer, scene) => {
  const water = scene.children.find((mesh) => mesh.renderOrder === -10);
  if (!water) return;
  water.visible = backdrop.colour === null;
  if (backdrop.colour !== null) { renderer.setClearColor(backdrop.colour, 1); renderer.clear(); }
};
const parts = await loadSceneParts();
const drawing = createDrawing3d(parts, 1, (trouble) => { throw new Error(trouble); });
const photograph = (width, height, radiusPixels, yaw, glow, colour) => {
  backdrop.colour = colour;
  drawing.resize(width, height);
  const camera = { distance: 46, height, shiftX: 0, shiftY: 0, width, x: 0, z: 0, zoom: 1 };
  const unit = toScreen(camera, 1, 0, 0).x - toScreen(camera, 0, 0, 0).x;
  drawing.draw({ camera, chosen: null, elapsed: 0, lamps: [{ dimmed: false, glow, id: "", seed: 0.3, yaw: yaw * Math.PI / 180 }],
    lightChanged: true, motion: 0, moved: true, planned: [], radius: radiusPixels / unit, route: [], time: 3, x: new Float32Array(1), z: new Float32Array(1) });
  return drawing.canvas.toDataURL("image/png");
};
window.photograph = photograph;
`;

const entry = join(root, ".scratch/bake-sacred-lamps.ts");
mkdirSync(join(root, ".scratch"), { recursive: true });
writeFileSync(entry, page);
const built = await build({ entrypoints: [entry], format: "esm", target: "browser" });
const [code] = built.outputs;
if (!(built.success && code)) {
  throw new Error(`The scene did not build: ${built.logs.join("\n")}`);
}
const script = await code.text();
const server = serve({
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/") {
      return new Response('<script type="module" src="/scene.js"></script>', {
        headers: { "content-type": "text/html" },
      });
    }
    if (pathname === "/scene.js") {
      return new Response(script, { headers: { "content-type": "text/javascript" } });
    }
    const file = fileAt(join(mapFolder, pathname));
    return (await file.exists()) ? new Response(file) : new Response(null, { status: 404 });
  },
  port: 0,
});

const browser = await chromium.launch({
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
});
const tab = await browser.newPage();
tab.on("pageerror", (error) => console.error(error));
// Without a graphics card the browser draws in software, which the scene refuses for visitors.
await tab.addInitScript(`
  const ask = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, options) {
    return ask.call(this, kind, { ...options, failIfMajorPerformanceCaveat: false });
  };
`);
await tab.goto(server.url.href);
await tab.waitForFunction("window.photograph");

type Shot = [width: number, height: number, radius: number, yaw: number, glow: number];
async function photograph(shot: Shot, colour: number | null) {
  const picture = await tab.evaluate(
    `window.photograph(${[...shot, colour].map(String).join(",")})`
  );
  const data = Buffer.from(String(picture).split(",")[1], "base64");
  return await sharp(data).removeAlpha().raw().toBuffer({ resolveWithObject: true });
}

/** Cuts a square out of a picture whose middle is the lamp, and hands each pixel to `mix`. */
function cutOut(
  picture: { height: number; width: number },
  cut: typeof LAMP_CUT,
  channels: number,
  mix: (from: number, across: number, down: number) => number[]
) {
  const perRadius = cut.pixels / cut.width;
  const left = Math.round(picture.width / 2 - cut.pixels / 2);
  const top = Math.round(picture.height / 2 - cut.above * perRadius);
  const out = Buffer.alloc(cut.pixels * cut.pixels * channels);
  for (let down = 0; down < cut.pixels; down += 1) {
    for (let across = 0; across < cut.pixels; across += 1) {
      const from = ((top + down) * picture.width + left + across) * 3;
      out.set(mix(from, across, down), (down * cut.pixels + across) * channels);
    }
  }
  return out;
}

async function joinCuts(cuts: Buffer[], pixels: number, channels: 3 | 4, name: string) {
  const strip = sharp({
    create: {
      background: { alpha: channels === 4 ? 0 : 1, b: 0, g: 0, r: 0 },
      channels,
      height: pixels,
      width: pixels * cuts.length,
    },
  }).composite(
    cuts.map((input, index) => ({
      input,
      left: index * pixels,
      raw: { channels, height: pixels, width: pixels },
      top: 0,
    }))
  );
  const { size } = await strip
    .webp({ alphaQuality: 90, effort: 6, quality: 86 })
    .toFile(join(assetFolder, name));
  console.log(`${name}: ${Math.round(size / 1024)} KB`);
}

try {
  const lampCuts: Buffer[] = [];
  const side = 512;
  for (const yaw of LAMP_CUT.yaws) {
    const shot: Shot = [side, side, LAMP_CUT.pixels / LAMP_CUT.width, yaw, 0];
    // biome-ignore lint/performance/noAwaitInLoops: one canvas takes one picture at a time.
    const onBlack = await photograph(shot, 0x00_00_00);
    const onWhite = await photograph(shot, 0xff_ff_ff);
    lampCuts.push(
      cutOut(onBlack.info, LAMP_CUT, 4, (from) => {
        const seeThrough = (onWhite.data[from + 1] - onBlack.data[from + 1]) / 255;
        const solid = Math.min(1, Math.max(0, 1 - seeThrough));
        const colour = (part: number) =>
          solid < 0.004 ? 0 : Math.min(255, onBlack.data[from + part] / solid);
        return [colour(0), colour(1), colour(2), solid * 255];
      })
    );
  }
  await joinCuts(lampCuts, LAMP_CUT.pixels, 4, "still-lamps.webp");

  const lightCuts: Buffer[] = [];
  for (const yaw of LIGHT_CUT.yaws) {
    const radius = LIGHT_CUT.pixels / LIGHT_CUT.width;
    // biome-ignore lint/performance/noAwaitInLoops: one canvas takes one picture at a time.
    const burning = await photograph([side, side, radius, yaw, 1], null);
    const out = await photograph([side, side, radius, yaw, 0], null);
    lightCuts.push(
      cutOut(burning.info, LIGHT_CUT, 3, (from, across, down) => {
        const edge = Math.min(across, down, LIGHT_CUT.pixels - across, LIGHT_CUT.pixels - down);
        const fade = Math.min(1, edge / 40);
        return [0, 1, 2].map(
          (part) => Math.max(0, burning.data[from + part] - out.data[from + part]) * fade
        );
      })
    );
  }
  await joinCuts(lightCuts, LIGHT_CUT.pixels, 3, "still-light.webp");

  const water = await photograph([WATER_SIZE.width, WATER_SIZE.height, 0, 0, 0], null);
  const { size } = await sharp(water.data, {
    raw: { channels: 3, height: water.info.height, width: water.info.width },
  })
    .webp({ effort: 6, quality: 72 })
    .toFile(join(assetFolder, "still-water.webp"));
  console.log(`still-water.webp: ${Math.round(size / 1024)} KB`);
} finally {
  await browser.close();
  await server.stop(true);
}
