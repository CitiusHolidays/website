import lampsFile from "./assets/still-lamps.webp";
import lightFile from "./assets/still-light.webp";
import waterFile from "./assets/still-water.webp";
import { toScreen } from "./camera";
import { LAMP_CUT, LIGHT_CUT, type PictureCut } from "./stillCuts";
import type { LampDrawing, LampFrame } from "./types";

/*
 * The night water as a still picture, for browsers that cannot draw it live and for the small maps.
 * Water, lamps and light were photographed from the 3D scene by
 * scripts/bake-sacred-lamp-pictures.ts, so the two look alike.
 */

const NIGHT_WATER = "#031a45";
const RING = "#ffffff";
const CHOSEN = "#ff993d";
const SHARPEST = 2;

async function readPicture(src: string) {
  const picture = new Image();
  picture.src = src;
  await picture.decode();
  return picture;
}

export async function loadStillParts() {
  const [lamps, light, water] = await Promise.all([
    readPicture(lampsFile.src),
    readPicture(lightFile.src),
    readPicture(waterFile.src),
  ]);
  return { lamps, light, water };
}

export type StillParts = Awaited<ReturnType<typeof loadStillParts>>;

function closestTurn(yaws: readonly number[], yaw: number) {
  const degrees = (yaw * 180) / Math.PI;
  const distances = yaws.map((turn) => Math.abs(turn - degrees));
  return distances.indexOf(Math.min(...distances));
}

interface Spot {
  radius: number;
  x: number;
  y: number;
}

export function createDrawingStill(parts: StillParts): LampDrawing {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  let size = { height: 0, width: 0 };
  let sharpness = 1;

  const stamp = (
    paper: CanvasRenderingContext2D,
    picture: HTMLImageElement,
    cut: PictureCut,
    yaw: number,
    { radius, x, y }: Spot
  ) => {
    const side = cut.width * radius;
    paper.drawImage(
      picture,
      closestTurn(cut.yaws, yaw) * cut.pixels,
      0,
      cut.pixels,
      cut.pixels,
      x - side / 2,
      y - cut.above * radius,
      side,
      side
    );
  };

  const drawWater = (paper: CanvasRenderingContext2D) => {
    paper.fillStyle = NIGHT_WATER;
    paper.fillRect(0, 0, size.width, size.height);
    const { naturalHeight, naturalWidth } = parts.water;
    const scale = Math.max(size.width / naturalWidth, size.height / naturalHeight);
    const [width, height] = [naturalWidth * scale, naturalHeight * scale];
    const [left, top] = [(size.width - width) / 2, (size.height - height) / 2];
    paper.drawImage(parts.water, left, top, width, height);
  };

  const drawRing = (paper: CanvasRenderingContext2D, spot: Spot, colour: string, reach: number) => {
    paper.strokeStyle = colour;
    paper.lineWidth = Math.max(1.5, spot.radius * 0.17);
    paper.beginPath();
    paper.ellipse(
      spot.x,
      spot.y,
      spot.radius * reach,
      spot.radius * reach * 0.81,
      0,
      0,
      Math.PI * 2
    );
    paper.stroke();
  };

  const drawFlag = (paper: CanvasRenderingContext2D, { radius, x, y }: Spot) => {
    const tall = Math.max(10, radius * 3.4);
    const foot = y - radius * 1.2;
    const top = foot - tall;
    paper.strokeStyle = RING;
    paper.fillStyle = RING;
    paper.lineWidth = Math.max(1.25, radius * 0.14);
    paper.beginPath();
    paper.moveTo(x, foot);
    paper.lineTo(x, top);
    paper.stroke();
    paper.beginPath();
    paper.moveTo(x, top);
    paper.lineTo(x + tall * 0.46, top + tall * 0.2);
    paper.lineTo(x, top + tall * 0.4);
    paper.fill();
  };

  const drawRoute = (paper: CanvasRenderingContext2D, from: Spot, to: Spot) => {
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    const gap = from.radius * 2.1;
    if (length <= gap * 2.4) {
      return;
    }
    const [stepX, stepY] = [((to.x - from.x) / length) * gap, ((to.y - from.y) / length) * gap];
    paper.strokeStyle = "rgb(255 255 255 / 0.85)";
    paper.lineWidth = 2.4;
    paper.lineCap = "round";
    paper.setLineDash([2.6, 6.5]);
    paper.beginPath();
    paper.moveTo(from.x + stepX, from.y + stepY);
    paper.lineTo(to.x - stepX, to.y - stepY);
    paper.stroke();
    paper.setLineDash([]);
  };

  const paint = (paper: CanvasRenderingContext2D, frame: LampFrame) => {
    const { camera, lamps, radius, x, z } = frame;
    const spots = lamps.map((_, index): Spot => {
      const point = toScreen(camera, x[index], 0, z[index]);
      const edge = toScreen(camera, x[index] + radius, 0, z[index]);
      return { radius: edge.x - point.x, x: point.x, y: point.y };
    });
    const nearLast = lamps.map((_, index) => index).sort((one, other) => z[one] - z[other]);
    paper.setTransform(sharpness, 0, 0, sharpness, 0, 0);
    drawWater(paper);
    for (const [from, to] of frame.route) {
      drawRoute(paper, spots[from], spots[to]);
    }
    for (const index of nearLast) {
      paper.globalAlpha = lamps[index].dimmed ? 0.2 : 1;
      stamp(paper, parts.lamps, LAMP_CUT, lamps[index].yaw, spots[index]);
    }
    paper.globalCompositeOperation = "lighter";
    for (const [index, lamp] of lamps.entries()) {
      if (lamp.glow > 0 && !lamp.dimmed) {
        paper.globalAlpha = lamp.glow;
        stamp(paper, parts.light, LIGHT_CUT, lamp.yaw, spots[index]);
      }
    }
    paper.globalAlpha = 1;
    paper.globalCompositeOperation = "source-over";
    for (const index of frame.planned) {
      drawRing(paper, spots[index], RING, 1.66);
      drawFlag(paper, spots[index]);
    }
    if (frame.chosen !== null) {
      drawRing(paper, spots[frame.chosen], CHOSEN, 1.92);
    }
  };

  return {
    canvas,
    dispose() {
      canvas.width = 0;
      canvas.height = 0;
      canvas.remove();
    },
    draw(frame) {
      if (context && size.width > 0) {
        paint(context, frame);
      }
    },
    kind: "still",
    resize(width, height) {
      size = { height, width };
      sharpness = Math.min(window.devicePixelRatio || 1, SHARPEST);
      canvas.width = Math.round(width * sharpness);
      canvas.height = Math.round(height * sharpness);
    },
  };
}
