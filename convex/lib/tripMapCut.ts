import { Inflate } from "pako";
import { fetchHeights, type Height } from "./tripMapHeights";
import {
  MAX_REQUESTS_AT_ONCE,
  openRequests,
  type Requests,
  readUpTo,
  WorldRefused,
} from "./tripMapRequests";

/**
 * Cuts chosen squares of the world map out of OpenFreeMap's weekly file (PMTiles 3) by byte ranges,
 * into one small file for the customer app. The file is made while it is read, so it is never held
 * whole: Convex's runtime has 64 MB.
 *
 * The file: 4 bytes with the length of the index (unsigned, little-endian); the index as JSON,
 * `{"v":1,"tiles":[["z/x/y",offset,length],...]}`, offsets counted from its end; then the squares,
 * gzipped as in the world file. Equal squares (the sea) share one offset. Length 0: the world file
 * has nothing there. With heights for the hills (`tripMapHeights`) the index also has
 * `"heights":[["z/x/y",offset,length],...]`, and their pictures follow the squares.
 */

export const TRIP_MAP_FORMAT = 1;

const WORLD = "https://btrfs.openfreemap.com";
/** Pieces of the world file closer than this are read in one request. */
const JOIN_GAP_BYTES = 64 * 1024;
const MAX_REQUEST_BYTES = 2 * 1024 * 1024;
const MAX_LIST_BYTES = 1024 * 1024;
/** PMTiles: the header and the first directory lie in the first 16 KB. */
const ROOT_BYTES = 16 * 1024;
const MAX_DIRECTORY_DEPTH = 3;
/** The largest real directories are 48 KB, and 128 KB unpacked. */
const MAX_PACKED_DIRECTORY_BYTES = 512 * 1024;
export const MAX_DIRECTORY_BYTES = 1024 * 1024;
const GZIP = 2;
const LISTED = /^areas\/planet\/(\d{8}_\d{6}_pt)\/(done|tiles\.pmtiles)$/;

/** The squares together pass the limit, so trying again cannot help. */
export class TripMapTooLarge extends Error {}

interface Entry {
  id: number;
  length: number;
  offset: number;
  /** 0: the entry is another directory. */
  run: number;
}
interface Piece {
  from: number;
  length: number;
}
interface Range {
  from: number;
  pieces: Piece[];
  to: number;
}

/** Where a square is along its depth's Hilbert curve, after all shallower depths (PMTiles). */
function tileId(square: string) {
  const [z = 0, x = 0, y = 0] = square.split("/").map(Number);
  let id = (4 ** z - 1) / 3;
  let [column, row] = [x, y];
  for (let size = 2 ** (z - 1); size >= 1; size /= 2) {
    const right = Math.floor(column / size) % 2;
    const low = Math.floor(row / size) % 2;
    // The quarters in the curve's order: upper left, lower left, lower right, upper right.
    const quarter = right === 0 ? low : 3 - low;
    id += size * size * quarter;
    if (low === 0) {
      if (right === 1) {
        [column, row] = [size - 1 - (column % size), size - 1 - (row % size)];
      }
      [column, row] = [row, column];
    }
  }
  return id;
}

/** Unpacks a directory, and stops as soon as it is larger than any real one. */
function unpackDirectory(packed: Uint8Array) {
  const parts: Uint8Array[] = [];
  let size = 0;
  const unpacking = new Inflate();
  unpacking.onData = (part) => {
    // SAFETY: without the `to` option pako gives bytes, never text.
    const bytes = part as Uint8Array;
    size += bytes.length;
    if (size > MAX_DIRECTORY_BYTES) {
      throw new WorldRefused("A directory of the world file is too large");
    }
    parts.push(bytes);
  };
  unpacking.onEnd = () => undefined;
  if (!unpacking.push(packed, true)) {
    throw new Error("A directory of the world file cannot be unpacked");
  }
  const whole = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    whole.set(part, at);
    at += part.length;
  }
  return whole;
}

/** Plain sums, no shifts: the planet's ids and offsets pass 32 bits. */
function readDirectory(bytes: Uint8Array): Entry[] {
  let at = 0;
  const next = () => {
    let value = 0;
    for (let scale = 1; ; scale *= 128) {
      const byte = bytes[at];
      at += 1;
      if (byte === undefined) {
        throw new Error("A directory of the world file is cut short");
      }
      value += (byte % 128) * scale;
      if (byte < 128) {
        return value;
      }
    }
  };
  const count = next();
  if (count * 4 > bytes.length) {
    throw new Error("Not a directory of the world file");
  }
  const entries = Array.from({ length: count }, () => ({ id: 0, length: 0, offset: 0, run: 0 }));
  let id = 0;
  for (const entry of entries) {
    id += next();
    entry.id = id;
  }
  for (const entry of entries) {
    entry.run = next();
  }
  for (const entry of entries) {
    entry.length = next();
  }
  let end = 0;
  for (const entry of entries) {
    const offset = next();
    entry.offset = offset === 0 ? end : offset - 1;
    end = entry.offset + entry.length;
  }
  return entries;
}

/** The last entry that starts at or before this id. */
function entryBefore(entries: Entry[], id: number) {
  let [low, high] = [0, entries.length - 1];
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if ((entries[middle]?.id ?? 0) <= id) {
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return entries[high];
}

function joinPieces(pieces: Piece[]) {
  const ranges: Range[] = [];
  let last: Range | undefined;
  for (const piece of [...pieces].sort((a, b) => a.from - b.from)) {
    const to = piece.from + piece.length;
    if (last && piece.from - last.to <= JOIN_GAP_BYTES && to - last.from <= MAX_REQUEST_BYTES) {
      last.to = Math.max(last.to, to);
      last.pieces.push(piece);
    } else {
      last = { from: piece.from, pieces: [piece], to };
      ranges.push(last);
    }
  }
  return ranges;
}

/** The newest weekly file that is complete. Old ones are deleted, so it is looked up for each cut. */
async function newestVersion(world: Requests) {
  const list = await world.ask(`${WORLD}/files.txt`, {}, async (answer) => {
    if (!answer.ok) {
      throw new Error(`The list of world files answered ${answer.status}`);
    }
    return new TextDecoder().decode(await readUpTo(answer, MAX_LIST_BYTES));
  });
  const parts = new Map<string, Set<string>>();
  for (const line of list.split("\n")) {
    const [, version, part] = LISTED.exec(line.trim()) ?? [];
    if (version && part) {
      parts.set(version, (parts.get(version) ?? new Set()).add(part));
    }
  }
  const [newest] = [...parts]
    .filter(([, found]) => found.size === 2)
    .map(([version]) => version)
    .sort((a, b) => b.localeCompare(a));
  if (!newest) {
    throw new Error("No complete world file is listed");
  }
  return newest;
}

/** Reads ranges of one version, and stops if the file is replaced under way. */
function rangeReader(world: Requests, version: string) {
  let known: string | null = null;
  return (from: number, length: number) =>
    world.ask(
      `${WORLD}/areas/planet/${version}/tiles.pmtiles`,
      { headers: { Range: `bytes=${from}-${from + length - 1}` } },
      async (answer) => {
        if (answer.status >= 400 && answer.status < 500 && answer.status !== 429) {
          throw new WorldRefused(`The world file answered ${answer.status}`);
        }
        if (answer.status !== 206) {
          throw new Error(`The world file answered ${answer.status}`);
        }
        const etag = answer.headers.get("etag") ?? "";
        known ??= etag;
        if (etag !== known) {
          throw new WorldRefused("The world file changed during the cut");
        }
        const bytes = await readUpTo(answer, length);
        if (bytes.length !== length) {
          throw new Error(`The world file sent ${bytes.length} bytes instead of ${length}`);
        }
        return bytes;
      }
    );
}
type ReadRange = ReturnType<typeof rangeReader>;

async function readHeader(read: ReadRange) {
  const head = await read(0, ROOT_BYTES);
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const long = (at: number) => view.getUint32(at, true) + view.getUint32(at + 4, true) * 2 ** 32;
  if (new TextDecoder().decode(head.subarray(0, 7)) !== "PMTiles" || head[7] !== 3) {
    throw new Error("The world file is not PMTiles 3");
  }
  if (head[97] !== GZIP || head[98] !== GZIP) {
    throw new Error("The world file is not gzipped");
  }
  const rootAt = long(8);
  return {
    leavesAt: long(40),
    root: readDirectory(unpackDirectory(head.subarray(rootAt, rootAt + long(16)))),
    squaresAt: long(56),
  };
}

/** Where each square lies in the world file, for those it has. */
async function findSquares(read: ReadRange, squares: string[]) {
  const { leavesAt, root, squaresAt } = await readHeader(read);
  const found = new Map<string, Piece>();
  type Open = Map<number, { length: number; wanted: string[] }>;
  const look = (entries: Entry[], wanted: string[], deeper: Open) => {
    for (const square of wanted) {
      const id = tileId(square);
      const entry = entryBefore(entries, id);
      if (entry?.run === 0) {
        if (entry.length > MAX_PACKED_DIRECTORY_BYTES) {
          throw new WorldRefused("A directory of the world file is too large");
        }
        const at = leavesAt + entry.offset;
        const leaf = deeper.get(at) ?? { length: entry.length, wanted: [] };
        leaf.wanted.push(square);
        deeper.set(at, leaf);
      } else if (entry && id < entry.id + entry.run) {
        found.set(square, { from: squaresAt + entry.offset, length: entry.length });
      }
    }
  };
  let open: Open = new Map();
  look(root, squares, open);
  for (let depth = 0; open.size > 0; depth += 1) {
    if (depth === MAX_DIRECTORY_DEPTH) {
      throw new Error("The world file's directories are too deep");
    }
    const [now, deeper]: [Open, Open] = [open, new Map()];
    const ranges = joinPieces([...now].map(([from, { length }]) => ({ from, length })));
    // biome-ignore lint/performance/noAwaitInLoops: each depth is known only from the one above it.
    await Promise.all(
      ranges.map(async (range) => {
        const bytes = await read(range.from, range.to - range.from);
        for (const { from, length } of range.pieces) {
          const leaf = bytes.subarray(from - range.from, from - range.from + length);
          look(readDirectory(unpackDirectory(leaf)), now.get(from)?.wanted ?? [], deeper);
        }
      })
    );
    open = deeper;
  }
  return found;
}

/** Where each square goes: in the order of the world file, equal squares once. */
function layOut(squares: string[], found: Map<string, Piece>) {
  const pieces = new Map<number, Piece>();
  for (const piece of found.values()) {
    if (piece.length > 0) {
      pieces.set(piece.from, piece);
    }
  }
  const ordered = [...pieces.values()].sort((a, b) => a.from - b.from);
  const offsets = new Map<number, number>();
  let size = 0;
  for (const { from, length } of ordered) {
    offsets.set(from, size);
    size += length;
  }
  const tiles = squares.map((square) => {
    const piece = found.get(square);
    return [square, (piece && offsets.get(piece.from)) ?? 0, piece?.length ?? 0];
  });
  return { pieces: ordered, size, tiles };
}
type Layout = ReturnType<typeof layOut>;

function writeHead({ size, tiles }: Layout, heights: Height[]) {
  let end = size;
  const places = heights.map(({ picture, square }) => {
    const offset = end;
    end += picture.length;
    return [square, offset, picture.length];
  });
  const more = places.length > 0 ? `,"heights":${JSON.stringify(places)}` : "";
  const index = new TextEncoder().encode(
    `{"v":${TRIP_MAP_FORMAT},"tiles":${JSON.stringify(tiles)}${more}}`
  );
  const head = new Uint8Array(4 + index.length);
  new DataView(head.buffer).setUint32(0, index.length, true);
  head.set(index, 4);
  return { bytes: head.length + end, head };
}

/** The squares of one answer, moved to its front over the gaps, so nothing more is held. */
function squaresOnly(bytes: Uint8Array<ArrayBuffer>, range: Range) {
  let kept = 0;
  for (const { from, length } of range.pieces) {
    const at = from - range.from;
    if (bytes[at] !== 0x1f || bytes[at + 1] !== 0x8b) {
      throw new Error("A square of the world file is not gzip");
    }
    bytes.copyWithin(kept, at, at + length);
    kept += length;
  }
  return bytes.subarray(0, kept);
}

async function* fileParts(
  read: ReadRange,
  { head, heights, pieces }: { head: Uint8Array<ArrayBuffer>; heights: Height[]; pieces: Piece[] }
) {
  yield head;
  const ranges = joinPieces(pieces);
  const ahead: Promise<Uint8Array<ArrayBuffer>>[] = [];
  let next = 0;
  for (const range of ranges) {
    // Never more answers held than requests at once.
    for (const { from, to } of ranges.slice(next, next + MAX_REQUESTS_AT_ONCE - ahead.length)) {
      const answer = read(from, to - from);
      // Its error is met when its turn comes; until then it must not count as unhandled.
      answer.catch(() => null);
      ahead.push(answer);
      next += 1;
    }
    const answer = ahead.shift();
    if (answer) {
      // biome-ignore lint/performance/noAwaitInLoops: the file is made in order.
      yield squaresOnly(await answer, range);
    }
  }
  for (const { picture } of heights) {
    yield picture;
  }
}

/**
 * Finds the squares (sorted "z/x/y") in the newest world file, and the heights that can be had.
 * `parts` then gives the new file in order, `bytes` long. Call `close` when done with it, however
 * that ended.
 */
export function openTripMapCut({ endsAt, maxBytes }: { endsAt: number; maxBytes: number }) {
  const world = openRequests(endsAt);
  return {
    close: world.close,
    async plan(squares: string[], wantedHeights: string[] = []) {
      const version = await newestVersion(world);
      const read = rangeReader(world, version);
      const layout = layOut(squares, await findSquares(read, squares));
      const flat = writeHead(layout, []);
      if (flat.bytes > maxBytes) {
        throw new TripMapTooLarge(`${flat.bytes} bytes`);
      }
      const heights = await fetchHeights(world, wantedHeights, maxBytes - flat.bytes);
      const { bytes, head } = writeHead(layout, heights);
      const { pieces } = layout;
      return { bytes, parts: () => fileParts(read, { head, heights, pieces }), version };
    },
  };
}
