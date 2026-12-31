import type { Box, MapCamera, MapView } from "./types";

const RADIANS = Math.PI / 180;
const HALF_FIELD_OF_VIEW = 17 * RADIANS;
/** How far down the camera looks: from high above for all of India, lower when it is close. */
const FAR_PITCH = 54;
const NEAR_PITCH = 39;
const NEAR_PITCH_ZOOM = 6;
const FIT_ROUNDS = 9;

export const FIELD_OF_VIEW = 34;
export const FOCAL = 1 / Math.tan(HALF_FIELD_OF_VIEW);

export const clamp = (low: number, value: number, high: number) =>
  Math.min(high, Math.max(low, value));

export function pitchAt(zoom: number) {
  const closeness = clamp(0, Math.log(zoom) / Math.log(NEAR_PITCH_ZOOM), 1);
  return (FAR_PITCH - (FAR_PITCH - NEAR_PITCH) * closeness) * RADIANS;
}

/** Where the camera is. It looks at the water at (x, z) and never turns sideways. */
export function eyeOf(camera: MapCamera) {
  const pitch = pitchAt(camera.zoom);
  const away = camera.distance / camera.zoom;
  return {
    away,
    pitch,
    x: camera.x,
    y: Math.sin(pitch) * away,
    z: camera.z + Math.cos(pitch) * away,
  };
}

/** Pixels that one unit of ground takes up at a distance from the camera. */
export const pixelsPerUnit = (height: number, depth: number) => ((height / 2) * FOCAL) / depth;

export function toScreen(camera: MapCamera, x: number, y: number, z: number) {
  const eye = eyeOf(camera);
  const sin = Math.sin(eye.pitch);
  const cos = Math.cos(eye.pitch);
  const up = y - eye.y;
  const back = z - eye.z;
  const depth = -up * sin - back * cos;
  const right = ((x - eye.x) / depth) * FOCAL * (camera.height / camera.width) + camera.shiftX;
  const above = ((up * cos - back * sin) / depth) * FOCAL + camera.shiftY;
  return {
    depth,
    x: (right * 0.5 + 0.5) * camera.width,
    y: (0.5 - above * 0.5) * camera.height,
  };
}

/** The spot on the water under a point of the picture. */
export function toGround(camera: MapCamera, screenX: number, screenY: number) {
  const eye = eyeOf(camera);
  const sin = Math.sin(eye.pitch);
  const cos = Math.cos(eye.pitch);
  const right =
    (((screenX / camera.width) * 2 - 1 - camera.shiftX) * (camera.width / camera.height)) / FOCAL;
  const above = (1 - (screenY / camera.height) * 2 - camera.shiftY) / FOCAL;
  const fall = Math.min(above * cos - sin, -1e-4);
  const reach = -eye.y / fall;
  return { x: eye.x + right * reach, z: eye.z + (-above * sin - cos) * reach };
}

/** The camera that shows every lamp inside a part of the picture. */
export function fitCamera(
  size: { height: number; width: number },
  room: Box,
  spots: readonly { x: number; z: number }[]
): MapCamera {
  const home: MapView = { x: 0, z: 0, zoom: 1 };
  let camera: MapCamera = { ...size, ...home, distance: 40, shiftX: 0, shiftY: 0 };
  for (let round = 0; round < FIT_ROUNDS; round += 1) {
    const current = camera;
    const points = spots.map((spot) => toScreen(current, spot.x, 0.2, spot.z));
    const xs = points.map((point) => point.x);
    const ys = points.map((point) => point.y);
    const [left, right] = [Math.min(...xs), Math.max(...xs)];
    const [top, bottom] = [Math.min(...ys), Math.max(...ys)];
    camera = {
      ...current,
      distance:
        current.distance *
        Math.max(
          (right - left) / Math.max(1, room.width),
          (bottom - top) / Math.max(1, room.height),
          1e-3
        ),
      shiftX: current.shiftX + ((room.x + room.width / 2 - (left + right) / 2) * 2) / size.width,
      shiftY: current.shiftY - ((room.y + room.height / 2 - (top + bottom) / 2) * 2) / size.height,
    };
  }
  return camera;
}

/** Moves the view so that a ground spot stays under the same point of the picture. */
export function zoomAround(camera: MapCamera, zoom: number, screenX: number, screenY: number) {
  const next = { ...camera, zoom };
  const before = toGround(camera, screenX, screenY);
  const after = toGround(next, screenX, screenY);
  return { x: camera.x + before.x - after.x, z: camera.z + before.z - after.z, zoom };
}
