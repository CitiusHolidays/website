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
const RETRY_PAUSE_MS = 1000;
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

/** Says nothing of a trip or a traveller. */
export function logHeightsLeftOut(leftOut: number, wanted: number) {
  console.warn(`Heights left out of a trip map: ${leftOut} of ${wanted}`);
}

/** Null when there is none to be had; an error when another try may help. */
async function fetchHeight(requests: Requests, square: string, until: number) {
  const asked = requests.ask(
    `${SOURCE}/${square}.png`,
    { patience: PATIENCE_MS, tries: 1, until },
    async (answer) => {
      if (answer.status >= 400 && answer.status < 500 && answer.status !== 429) {
        throw new WorldRefused(`There is no height ${square}`);
      }
      if (answer.status !== 200) {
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
  return await asked.catch((error) => {
    if (error instanceof WorldRefused) {
      return null;
    }
    throw error;
  });
}

const zoomOf = (square: string) => Number(square.split("/")[0]);

/**
 * Holds the pictures that fit in `room` bytes with their entries in the index. When there are too
 * many the last in order go, whatever order they arrived in, and no later one is taken any more.
 */
function shelf(room: number) {
  const held = new Map<number, Height>();
  let left = room;
  let end = Number.POSITIVE_INFINITY;
  return {
    held,
    put(index: number, height: Height) {
      if (index >= end) {
        return;
      }
      held.set(index, height);
      left -= height.picture.length + INDEX_ENTRY_BYTES;
      while (left < 0) {
        end = Math.max(...held.keys());
        left += (held.get(end)?.picture.length ?? 0) + INDEX_ENTRY_BYTES;
        held.delete(end);
      }
    },
    takes: (index: number) => index < end,
  };
}

/**
 * Those of the wanted heights (sorted "z/x/y") that can be had in time and in `room` bytes. The
 * lowest zooms come first, so what does not fit is of the highest.
 */
export async function fetchHeights(requests: Requests, wanted: string[], room: number) {
  const until = Date.now() + HEIGHTS_MS;
  const { held, put, takes } = shelf(Math.min(room, MAX_HEIGHTS_BYTES));
  const waiting = [...wanted]
    .sort((a, b) => zoomOf(a) - zoomOf(b))
    .map((square, index) => ({ index, square, turn: 1 }));

  async function tryOne({ index, square, turn }: (typeof waiting)[number]) {
    try {
      if (turn > 1) {
        await new Promise((resolve) => setTimeout(resolve, RETRY_PAUSE_MS));
      }
      const picture = await fetchHeight(requests, square, until);
      if (picture) {
        put(index, { picture, square });
      }
    } catch {
      // Behind all others, so one that does not answer holds up only itself.
      if (turn < TRIES) {
        waiting.push({ index, square, turn: turn + 1 });
      }
    }
  }
  async function work() {
    for (let next = waiting.shift(); next && Date.now() < until; next = waiting.shift()) {
      if (takes(next.index)) {
        // biome-ignore lint/performance/noAwaitInLoops: each worker asks for one at a time.
        await tryOne(next);
      }
    }
  }
  await Promise.all(Array.from({ length: MAX_REQUESTS_AT_ONCE }, work));
  if (held.size < wanted.length) {
    logHeightsLeftOut(wanted.length - held.size, wanted.length);
  }
  return [...held.values()].sort((a, b) => (a.square < b.square ? -1 : 1));
}
