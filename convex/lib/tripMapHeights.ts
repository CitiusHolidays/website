import { MAX_REQUESTS_AT_ONCE, type Requests, readUpTo, WorldRefused } from "./tripMapRequests";

/**
 * The heights that make the hills of a trip's map: pictures of 256 by 256 points from the open
 * Terrain Tiles, kept as they are. The map never waits long for them and never fails for them: what
 * is slow, missing, broken or too much is left out.
 */

const SOURCE = "https://elevation-tiles-prod.s3.amazonaws.com/terrarium";

/** A picture's points take 196,864 bytes before any packing, so an honest one is never larger. */
export const MAX_HEIGHT_BYTES = 256 * 1024;
/** Unlike the squares they are held until the file is made. The largest trip seen has 5 MB. */
export const MAX_HEIGHTS_BYTES = 10 * 1000 * 1000;
/** For all of them together. Afterwards the map needs its time. */
export const HEIGHTS_MS = 20_000;
const PATIENCE_MS = 6000;
const TRIES = 2;
/** The most one entry of the index can take: `["12/4095/4095",20000000,262144],` */
const INDEX_ENTRY_BYTES = 40;

const SIDE = 256;
const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export interface Height {
  picture: Uint8Array<ArrayBuffer>;
  square: string;
}

/** Whether these bytes are one PNG of the right size from its first to its last byte. */
function isHeightPicture(bytes: Uint8Array) {
  if (bytes.length < SIGNATURE.length || SIGNATURE.some((byte, index) => bytes[index] !== byte)) {
    return false;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = SIGNATURE.length;
  for (let chunk = 0; at + 12 <= bytes.length; chunk += 1) {
    const length = view.getUint32(at);
    const kind = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const next = at + 12 + length;
    if (chunk === 0) {
      const rightSize =
        kind === "IHDR" &&
        length === 13 &&
        next <= bytes.length &&
        view.getUint32(at + 8) === SIDE &&
        view.getUint32(at + 12) === SIDE;
      if (!rightSize) {
        return false;
      }
    }
    if (kind === "IEND") {
      return next === bytes.length;
    }
    at = next;
  }
  return false;
}

async function fetchHeight(requests: Requests, square: string, until: number) {
  return await requests.ask(
    `${SOURCE}/${square}.png`,
    { patience: PATIENCE_MS, tries: TRIES, until },
    async (answer) => {
      if (answer.status >= 400 && answer.status < 500 && answer.status !== 429) {
        throw new WorldRefused(`There is no height ${square}`);
      }
      if (answer.status !== 200 || answer.redirected) {
        throw new Error(`The source of the heights answered ${answer.status}`);
      }
      const bytes = await readUpTo(answer, MAX_HEIGHT_BYTES);
      if (!isHeightPicture(bytes)) {
        throw new WorldRefused(`The height ${square} is not a picture`);
      }
      // A copy of just the picture: `bytes` is a view into room for the largest one.
      return bytes.slice();
    }
  );
}

const zoomOf = (square: string) => Number(square.split("/")[0]);

/**
 * Those of the wanted heights (sorted "z/x/y") that can be had in time and in `room` bytes with
 * their entries in the index. The lowest zooms come first, so what does not fit is of the highest.
 */
export async function fetchHeights(requests: Requests, wanted: string[], room: number) {
  const until = Date.now() + HEIGHTS_MS;
  const lowestFirst = [...wanted].sort((a, b) => zoomOf(a) - zoomOf(b));
  const heights: Height[] = [];
  const ahead: Promise<Uint8Array<ArrayBuffer> | null>[] = [];
  let left = Math.min(room, MAX_HEIGHTS_BYTES);
  let next = 0;
  for (const square of lowestFirst) {
    // Asked for in order and never more than may run at once, so few are held beyond the room.
    for (const later of lowestFirst.slice(next, next + MAX_REQUESTS_AT_ONCE - ahead.length)) {
      ahead.push(fetchHeight(requests, later, until).catch(() => null));
      next += 1;
    }
    // biome-ignore lint/performance/noAwaitInLoops: whether one fits depends on those before it.
    const picture = await ahead.shift();
    left -= picture ? picture.length + INDEX_ENTRY_BYTES : 0;
    if (left < 0 || Date.now() >= until) {
      break;
    }
    if (picture) {
      heights.push({ picture, square });
    }
  }
  // Those still under way are not waited for by the map, and end by themselves in time.
  return heights.sort((a, b) => (a.square < b.square ? -1 : 1));
}
