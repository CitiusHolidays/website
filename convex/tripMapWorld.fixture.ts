import { gzip } from "pako";

/**
 * A small world file for tests, built from the PMTiles 3 spec and not from the code under test:
 * a first directory, leaf directories below it, and equal squares stored once.
 */

export const WORLD = "https://btrfs.openfreemap.com";
export const VERSION = "20261227_080001_pt";
const ROOT_BYTES = 16_384;
const RANGE = /^bytes=(\d+)-(\d+)$/;

const squareOf = (text: string) => gzip(new TextEncoder().encode(text));
export const SEA = squareOf("sea");
/** By id along the curve; the names beside them are from the spec's own table and by hand. */
const TOWN = squareOf("town ".repeat(40));
const LAND = squareOf("land");

/** What the fixture holds, by name. Depth 1 in the curve's order is 0/0, 0/1, 1/1, 1/0. */
export const WORLD_SQUARES = {
  "0/0/0": LAND,
  "1/0/0": SEA,
  "1/0/1": SEA,
  "1/1/0": TOWN,
  // 1/1/1 is missing: the world file has nothing there.
  "2/0/0": SEA,
} as const;

function varints(values: number[]) {
  return values.flatMap((value) => {
    const bytes: number[] = [];
    let rest = value;
    while (rest >= 128) {
      bytes.push((rest % 128) + 128);
      rest = Math.floor(rest / 128);
    }
    return [...bytes, rest];
  });
}

interface Entry {
  id: number;
  length: number;
  offset: number;
  run: number;
}

function directory(entries: Entry[]) {
  const steps = entries.map(({ id }, index) => id - (entries[index - 1]?.id ?? 0));
  return gzip(
    Uint8Array.from(
      varints([
        entries.length,
        ...steps,
        ...entries.map(({ run }) => run),
        ...entries.map(({ length }) => length),
        ...entries.map(({ offset }) => offset + 1),
      ])
    )
  );
}

function joined(parts: Uint8Array[]) {
  return new Uint8Array(parts.flatMap((part) => [...part]));
}

interface WorldOptions {
  /** Bytes of other places between squares, and between directories, so reads are not joined. */
  gap?: number;
  /** How many more squares follow, from the first of depth 3 on, each in its own directory. */
  more?: number;
  town?: Uint8Array;
}

/** The first squares of depth 3 in the curve's order, which `more` fills. */
export const MORE_SQUARES = ["0/0", "1/0", "1/1", "0/1", "0/2", "0/3", "1/3", "1/2"].map(
  (place) => `3/${place}`
);

export function worldFile({ gap = 0, more = 0, town = TOWN }: WorldOptions = {}) {
  const between = new Uint8Array(gap);
  const others = Array.from({ length: more }, (_, index) => squareOf(`more ${index}`));
  const squares = joined([
    LAND,
    between,
    SEA,
    between,
    town,
    ...others.flatMap((other) => [between, other]),
  ]);
  const seaAt = LAND.length + gap;
  const land = { length: LAND.length, offset: 0 };
  const sea = { length: SEA.length, offset: seaAt };
  const townAt = { length: town.length, offset: seaAt + SEA.length + gap };
  let end = townAt.offset + town.length;
  const moreAt = others.map(({ length }, index) => {
    const offset = end + gap;
    end = offset + length;
    return { id: 21 + index, length, offset, run: 1 };
  });
  const leaves = [
    // 1/0/0 and 1/0/1 are one entry, as neighbours with equal bytes are in a world file.
    directory([
      { id: 0, run: 1, ...land },
      { id: 1, run: 2, ...sea },
    ]),
    directory([
      { id: 4, run: 1, ...townAt },
      { id: 5, run: 1, ...sea },
    ]),
    ...moreAt.map((entry) => directory([entry])),
  ];
  let leafEnd = 0;
  const root = directory(
    [0, 4, ...moreAt.map(({ id }) => id)].map((id, index) => {
      const offset = leafEnd;
      const length = leaves[index]?.length ?? 0;
      leafEnd += length + gap;
      return { id, length, offset, run: 0 };
    })
  );
  const allLeaves = joined(leaves.flatMap((leaf) => [leaf, between]));
  const head = new Uint8Array(ROOT_BYTES);
  head.set(new TextEncoder().encode("PMTiles"));
  head[7] = 3;
  head[97] = 2;
  head[98] = 2;
  const view = new DataView(head.buffer);
  const leafBytes = allLeaves.length;
  for (const [at, value] of [
    [8, 127],
    [16, root.length],
    [40, ROOT_BYTES],
    [48, leafBytes],
    [56, ROOT_BYTES + leafBytes],
    [64, squares.length],
  ] as const) {
    view.setBigUint64(at, BigInt(value), true);
  }
  head.set(root, 127);
  return joined([head, allLeaves, squares]);
}

const listOf = (version: string, parts = ["tiles.pmtiles", "done"]) =>
  parts.map((part) => `areas/planet/${version}/${part}`).join("\n");

/** An older complete file, the newest, and one still being written. */
export const WORLD_LIST = [
  listOf("20261220_080001_pt"),
  "areas/monaco/20261229_033001_pt/tiles.pmtiles",
  "areas/monaco/20261229_033001_pt/done",
  listOf(VERSION),
  listOf("20270103_080001_pt", ["tiles.pmtiles"]),
].join("\n");

export const HEIGHTS = "https://elevation-tiles-prod.s3.amazonaws.com/terrarium/";

/** A picture of heights as PNG says: its size first, then `bytes` of points, then its end. */
export function pictureOf(bytes = 40, [width, height] = [256, 256]) {
  const chunk = (kind: string, data: Uint8Array) => {
    const whole = new Uint8Array(12 + data.length);
    new DataView(whole.buffer).setUint32(0, data.length);
    whole.set(new TextEncoder().encode(kind), 4);
    whole.set(data, 8);
    return whole;
  };
  const size = new Uint8Array(13);
  new DataView(size.buffer).setUint32(0, width);
  new DataView(size.buffer).setUint32(4, height);
  size.set([8, 2], 8);
  const parts = [
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    chunk("IHDR", size),
    chunk("IDAT", new Uint8Array(bytes).fill(7)),
    chunk("IEND", new Uint8Array()),
  ];
  const picture = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0));
  let at = 0;
  for (const part of parts) {
    picture.set(part, at);
    at += part.length;
  }
  return picture;
}

/** For `playWorld`: what the source of the heights answers for a square, or nothing for a 404. */
export function heightsFrom(answer: (square: string) => Promise<Response> | Response | undefined) {
  return ({ url }: { url: string }) =>
    url.startsWith(HEIGHTS) ? answer(url.slice(HEIGHTS.length, -".png".length)) : undefined;
}

interface Asked {
  headers: Headers;
  url: string;
}
type Answer = (asked: Asked) => Promise<Response | undefined> | Response | undefined;

/** Plays OpenFreeMap. `before` may answer in its place; what was asked is kept for the test. */
export function playWorld(file: Uint8Array = worldFile(), before: Answer = () => undefined) {
  const asked: Asked[] = [];
  const state = { atOnce: 0, mostAtOnce: 0 };
  const answer = async (url: string, init?: RequestInit) => {
    const request = { headers: new Headers(init?.headers), url };
    asked.push(request);
    state.atOnce += 1;
    state.mostAtOnce = Math.max(state.mostAtOnce, state.atOnce);
    try {
      // Long enough for others to be asked for meanwhile.
      await new Promise((resolve) => setTimeout(resolve, 1));
      init?.signal?.throwIfAborted();
      // As on the real web, a request that is given up ends, also while nobody answers.
      const givenUp = new Promise<never>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new Error("The request was given up"))
        );
      });
      const other = await Promise.race([before(request), givenUp]);
      if (other) {
        return other;
      }
      if (url === `${WORLD}/files.txt`) {
        return new Response(WORLD_LIST);
      }
      const [, from, to] = RANGE.exec(request.headers.get("range") ?? "") ?? [];
      if (url !== `${WORLD}/areas/planet/${VERSION}/tiles.pmtiles` || !(from && to)) {
        return new Response(null, { status: 404 });
      }
      return new Response(file.slice(Number(from), Number(to) + 1), {
        headers: { ETag: '"one"' },
        status: 206,
      });
    } finally {
      state.atOnce -= 1;
    }
  };
  return { answer, asked, state };
}

/** Reads a cut file by the contract with the app. */
export function readTripMap(file: Uint8Array) {
  const length = new DataView(file.buffer, file.byteOffset).getUint32(0, true);
  type Places = [string, number, number][];
  const index: { heights?: Places; tiles: Places; v: number } = JSON.parse(
    new TextDecoder().decode(file.subarray(4, 4 + length))
  );
  const squares = file.subarray(4 + length);
  const contentOf = (places: Places = []) =>
    Object.fromEntries(
      places.map(([square, offset, size]) => [square, squares.slice(offset, offset + size)])
    );
  return { heights: contentOf(index.heights), index, of: contentOf(index.tiles) };
}
