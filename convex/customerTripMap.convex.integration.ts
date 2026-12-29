import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { ungzip } from "pako";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import betterAuthSchema from "./betterAuth/schema";
import { type Actor, actor, NOW, seed, harness as tripHarness } from "./crm/appTrip.fixture";
import { endTravellerAppAccess } from "./customerTripInvites";
import { eraseCustomerAccount } from "./lib/accountErasure";
import { MAX_REQUESTS_AT_ONCE } from "./lib/tripMapCut";
import {
  CUT_LEASE_MS,
  CUT_PAUSES_MS,
  KEEP_UNASKED_MS,
  MAX_MAP_BYTES,
  MAX_MAP_TILES,
  MAX_MAPS_PER_TRIP,
  MAX_NEW_MAPS_PER_TRIP_A_DAY,
  TRIP_MAP_CONTENT_TYPE,
} from "./lib/tripMaps";
import {
  MORE_SQUARES,
  playWorld,
  readTripMap,
  SEA,
  VERSION,
  WORLD,
  WORLD_SQUARES,
  worldFile,
} from "./tripMapWorld.fixture";

// Synthetic data only; OpenFreeMap and Convex's storage addresses are played by `play`.
const betterAuthModules = import.meta.glob(["./betterAuth/**/*.ts", "!./betterAuth/**/*.test.ts"]);
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const TILES = ["1/0/0", "1/0/1", "1/1/0", "1/1/1", "0/0/0"];
const STORAGE = "https://some-deployment.convex.cloud/api/storage/";
const realTimeout = globalThis.setTimeout;

function harness() {
  const t = tripHarness();
  rateLimiterTest.register(t, "rateLimiter");
  t.registerComponent("betterAuth", betterAuthSchema, betterAuthModules);
  return t;
}
type Harness = ReturnType<typeof harness>;
type World = ReturnType<typeof playWorld>;
/** What becomes of a file whose upload has arrived. */
type Upload = (stored: { storageId: Id<"_storage"> }) => Promise<Response> | Response;

const told: Upload = (stored) => Response.json(stored);
const never: Upload = () => new Promise<Response>(() => undefined);

function play(t: Harness, world: World = playWorld(), upload: Upload = told) {
  vi.stubGlobal("fetch", async (address: string | URL, init?: RequestInit) => {
    const url = String(address);
    if (url.startsWith(`${STORAGE}upload`)) {
      const parts: Uint8Array<ArrayBuffer>[] = [];
      // SAFETY: the upload under test sends a stream of bytes.
      const body = init?.body as ReadableStream<Uint8Array<ArrayBuffer>>;
      const reader = body.getReader();
      for (let part = await reader.read(); !part.done; part = await reader.read()) {
        parts.push(part.value.slice());
      }
      const type = new Headers(init?.headers).get("content-type") ?? "";
      const storageId = await t.run((ctx) => ctx.storage.store(new Blob(parts, { type })));
      return await upload({ storageId });
    }
    if (url.startsWith(STORAGE)) {
      const file = await t.run(async (ctx) => {
        const stored = await ctx.db.system.query("_storage").collect();
        const row = stored.find(({ sha256 }) => url.endsWith(sha256));
        const blob = row ? await ctx.storage.get(row._id) : null;
        return blob ? await blob.arrayBuffer() : null;
      });
      return new Response(file, { status: file ? 200 : 404 });
    }
    return await world.answer(url, init);
  });
  return world;
}

function rows(t: Harness) {
  return t.run(async (ctx) => ({
    cuts: await ctx.db.query("customerTripMapCuts").collect(),
    files: await ctx.db.system.query("_storage").collect(),
    maps: await ctx.db.query("customerTripMaps").collect(),
  }));
}

/** Lets time pass in steps, with room between them for what does not wait on a clock. */
async function pass(ms: number, steps = 20) {
  for (let step = 0; step < steps; step += 1) {
    await vi.advanceTimersByTimeAsync(ms / steps);
    await new Promise((resolve) => realTimeout(resolve, 0));
  }
}

/** Until no cut is under way and none is due. */
async function cutAll(t: Harness) {
  for (let turn = 0; turn < 60; turn += 1) {
    await pass(400);
    const { cuts, maps } = await rows(t);
    const due = maps.some((map) => map.state === "waiting" && map.nextCutAt <= Date.now());
    if (cuts.length === 0 && !due) {
      return;
    }
  }
  throw new Error("The cuts did not end");
}

const ask = (t: Harness, key: Actor, tripId: string, tiles: string[] = TILES) =>
  actor(t, key).mutation(api.customerTripMap.ask, { tiles, tripId });
const get = (t: Harness, who: Actor, tripId: string, key: string) =>
  actor(t, who).query(api.customerTripMap.get, { key, tripId });
const pathOf = (tripId: string, key: string) => `/customer/trip-map?trip=${tripId}&key=${key}`;
const download = (t: Harness, who: Actor, tripId: string, key: string) =>
  actor(t, who).fetch(pathOf(tripId, key));

async function keyOf(asked: Promise<{ key: string } | null>) {
  const answer = await asked;
  if (!answer) {
    throw new Error("The piece was refused");
  }
  return answer.key;
}

async function open() {
  const t = harness();
  const trip = await seed(t);
  return { ...trip, t };
}

/** A trip whose piece is ready. */
async function withMap() {
  const trip = await open();
  const world = play(trip.t);
  const key = await keyOf(ask(trip.t, "asha", trip.tripOf.asha));
  await cutAll(trip.t);
  return { ...trip, key, world };
}

const worldFileReads = (world: World) => world.asked.filter(({ url }) => url.endsWith(".pmtiles"));
const cutsOf = (world: World) => world.asked.filter(({ url }) => url === `${WORLD}/files.txt`);

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("one cut for a trip", () => {
  test("two travellers asking at once get one key, one cut and the same file", async () => {
    const { t, tripOf } = await open();
    const world = play(t);
    const [asha, ravi] = await Promise.all([
      ask(t, "asha", tripOf.asha),
      ask(t, "ravi", tripOf.ravi, [...TILES].reverse()),
    ]);
    expect(asha).not.toBeNull();
    expect(ravi).toEqual(asha);
    const key = asha?.key ?? "";
    expect(await get(t, "asha", tripOf.asha, key)).toBeNull();
    expect((await download(t, "asha", tripOf.asha, key)).status).toBe(404);
    await cutAll(t);

    expect(cutsOf(world)).toHaveLength(1);
    const { files, maps } = await rows(t);
    expect(maps).toHaveLength(1);
    expect(files).toHaveLength(1);
    const ready = { bytes: files[0]?.size, version: VERSION };
    expect(await get(t, "asha", tripOf.asha, key)).toEqual(ready);
    expect(await get(t, "ravi", tripOf.ravi, key)).toEqual(ready);
    const bodies = await Promise.all(
      [download(t, "asha", tripOf.asha, key), download(t, "ravi", tripOf.ravi, key)].map(
        async (response) => new Uint8Array(await (await response).arrayBuffer())
      )
    );
    expect(bodies[0]?.length).toBe(ready.bytes);
    expect(bodies[1]).toEqual(bodies[0]);

    // Asking again is free.
    expect(await ask(t, "asha", tripOf.asha)).toEqual(asha);
    await cutAll(t);
    expect(cutsOf(world)).toHaveLength(1);
  });

  test("the file is what the contract says, square for square", async () => {
    const { key, t, tripOf } = await withMap();
    const response = await download(t, "asha", tripOf.asha, key);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/octet-stream");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const { index, of } = readTripMap(new Uint8Array(await response.arrayBuffer()));
    expect(index.v).toBe(1);
    expect(index.tiles.map(([square]) => square)).toEqual([...TILES].sort());
    expect(of["0/0/0"]).toEqual(WORLD_SQUARES["0/0/0"]);
    expect(of["1/0/0"]).toEqual(SEA);
    expect(of["1/1/0"]).toEqual(WORLD_SQUARES["1/1/0"]);
    expect(of["1/1/1"]).toHaveLength(0);
    expect(new TextDecoder().decode(ungzip(of["1/0/0"] ?? new Uint8Array()))).toBe("sea");
    const placeOf = (name: string) => index.tiles.find(([square]) => square === name)?.slice(1);
    // Equal squares are kept once.
    expect(placeOf("1/0/1")).toEqual(placeOf("1/0/0"));
    expect(placeOf("1/1/1")?.[1]).toBe(0);
  });

  test("it is cut again only when the trip's places change", async () => {
    const { key, t, tripOf, world } = await withMap();
    await pass(2 * DAY);
    expect(await ask(t, "ravi", tripOf.ravi)).toEqual({ key });
    await cutAll(t);
    expect(cutsOf(world)).toHaveLength(1);
    const changed = await keyOf(ask(t, "asha", tripOf.asha, [...TILES, "2/0/0"]));
    expect(changed).not.toBe(key);
    await cutAll(t);
    expect(cutsOf(world)).toHaveLength(2);
    expect(await get(t, "asha", tripOf.asha, changed)).not.toBeNull();
    // Someone whose phone has not heard of the change still has the one they asked for.
    expect(await get(t, "ravi", tripOf.ravi, key)).not.toBeNull();
  });
});

describe("limits", () => {
  const many = (count: number) =>
    Array.from({ length: count }, (_, index) => `14/${index}/${16_383 - index}`);

  test.each([
    ["none", []],
    ["one more than allowed", many(MAX_MAP_TILES + 1)],
    ["the same one too often", Array.from({ length: MAX_MAP_TILES + 1 }, () => "1/0/0")],
    ["deeper than 14", ["15/0/0"]],
    ["outside the world", ["2/4/0"]],
    ["below the world", ["2/0/4"]],
    ["negative", ["2/-1/0"]],
    ["a fraction", ["2/1.5/0"]],
    ["another way to write one", ["2/01/0"]],
    ["words", ["2/0/0/../../files.txt"]],
    ["a line more", ["2/0/0\n"]],
    ["one bad among good", [...TILES, "x"]],
  ])("squares refused: %s", async (_name, tiles) => {
    const { t, tripOf } = await open();
    const world = play(t);
    expect(await ask(t, "asha", tripOf.asha, tiles)).toBeNull();
    await cutAll(t);
    expect(world.asked).toEqual([]);
    expect((await rows(t)).maps).toEqual([]);
  });

  test("the most squares allowed are taken, to the edge of the world", async () => {
    const { t, tripOf } = await open();
    play(t);
    expect(await ask(t, "asha", tripOf.asha, many(MAX_MAP_TILES))).not.toBeNull();
  });

  test("a piece over the size limit is not stored, and is refused from then on", async () => {
    const { t, tripOf } = await open();
    // Not real gzip, but it starts as gzip does, and only its size counts here.
    const town = new Uint8Array(MAX_MAP_BYTES);
    town.set([0x1f, 0x8b]);
    const world = play(t, playWorld(worldFile({ town })));
    const key = await keyOf(ask(t, "asha", tripOf.asha));
    await cutAll(t);
    expect(await get(t, "asha", tripOf.asha, key)).toBeNull();
    expect((await rows(t)).files).toEqual([]);
    // Found from the directories: the squares themselves were never read.
    expect(worldFileReads(world).length).toBeLessThanOrEqual(3);
    expect(await ask(t, "ravi", tripOf.ravi)).toBeNull();
    await cutAll(t);
    expect(cutsOf(world)).toHaveLength(1);
  });

  test("a trip gets so many new pieces a day, and another trip is not held up by it", async () => {
    const { t, tripOf } = await open();
    const world = play(t);
    const lists = MORE_SQUARES.slice(0, MAX_NEW_MAPS_PER_TRIP_A_DAY + 1).map((square) => [square]);
    const answers: Awaited<ReturnType<typeof ask>>[] = [];
    for (const tiles of lists) {
      answers.push(await ask(t, "asha", tripOf.asha, tiles));
    }
    expect(answers.filter(Boolean)).toHaveLength(MAX_NEW_MAPS_PER_TRIP_A_DAY);
    expect(answers[MAX_NEW_MAPS_PER_TRIP_A_DAY]).toBeNull();
    // The same trip through another traveller; and a piece it has stays free to ask for.
    expect(await ask(t, "ravi", tripOf.ravi, ["2/0/0"])).toBeNull();
    expect(await ask(t, "ravi", tripOf.ravi, lists[0])).toEqual(answers[0]);
    const other = await secondTrip(t);
    expect(await ask(t, "ravi", other.tripId, ["2/0/0"])).not.toBeNull();
    await cutAll(t);
    expect(cutsOf(world)).toHaveLength(MAX_NEW_MAPS_PER_TRIP_A_DAY + 1);
    await pass(DAY);
    expect(await ask(t, "asha", tripOf.asha, ["2/0/0"])).not.toBeNull();
  });

  test("a trip keeps so many pieces, and the one asked for longest ago goes with its file", async () => {
    const { t, tripOf } = await open();
    play(t, playWorld(worldFile({ more: MORE_SQUARES.length })));
    const keys: string[] = [];
    for (const square of MORE_SQUARES.slice(0, MAX_MAPS_PER_TRIP)) {
      keys.push(await keyOf(ask(t, "asha", tripOf.asha, [square])));
      await cutAll(t);
      await pass(2 * HOUR);
    }
    const [first = "", second = "", ...later] = keys;
    // The first is asked for again, so the second is now the one asked for longest ago.
    await ask(t, "ravi", tripOf.ravi, MORE_SQUARES.slice(0, 1));
    await pass(2 * HOUR);
    const last = await keyOf(ask(t, "asha", tripOf.asha, ["2/0/0"]));
    await cutAll(t);
    expect(await get(t, "asha", tripOf.asha, second)).toBeNull();
    for (const key of [first, ...later, last]) {
      expect(await get(t, "asha", tripOf.asha, key)).not.toBeNull();
    }
    expect((await rows(t)).files).toHaveLength(MAX_MAPS_PER_TRIP);
  });

  test("cuts of all trips run one at a time, with few requests at once", async () => {
    const { t, tripOf } = await open();
    const other = await secondTrip(t);
    // Too far apart to be read together, so each square is a request of its own.
    const world = playWorld(worldFile({ gap: 70_000, more: MORE_SQUARES.length }));
    let mostCuts = 0;
    play(t, {
      ...world,
      answer: async (url, init) => {
        const answer = await world.answer(url, init);
        mostCuts = Math.max(mostCuts, (await rows(t)).cuts.length);
        return answer;
      },
    });
    const keys = await Promise.all([
      keyOf(ask(t, "asha", tripOf.asha, MORE_SQUARES)),
      keyOf(ask(t, "asha", tripOf.asha, [...MORE_SQUARES, "1/1/0"])),
      keyOf(ask(t, "ravi", other.tripId, MORE_SQUARES)),
    ]);
    await cutAll(t);
    expect(await get(t, "asha", tripOf.asha, keys[0])).not.toBeNull();
    expect(await get(t, "asha", tripOf.asha, keys[1])).not.toBeNull();
    expect(await get(t, "ravi", other.tripId, keys[2])).not.toBeNull();
    expect(cutsOf(world)).toHaveLength(3);
    expect(mostCuts).toBe(1);
    // It does use what it may: a limit that is never reached would prove nothing.
    expect(world.state.mostAtOnce).toBe(MAX_REQUESTS_AT_ONCE);
  });
});

/** Another trip, of Ravi's, whose Job Card nobody else is on. */
function secondTrip(t: Harness) {
  return t.run(async (ctx) => {
    const [job] = await ctx.db.query("jobCards").collect();
    const [link] = (await ctx.db.query("customerJourneyEntitlements").collect()).filter(
      ({ authUserId }) => authUserId.endsWith("|ravi")
    );
    if (!(job && link)) {
      throw new Error("Seed the trip first");
    }
    const { _creationTime: _made, _id: _was, ...jobFields } = job;
    const { _creationTime: _linked, _id: _old, travellerId: _none, ...linkFields } = link;
    const jobCardId = await ctx.db.insert("jobCards", { ...jobFields, jobCode: "JC-DAY-02" });
    const tripId = await ctx.db.insert("customerJourneyEntitlements", {
      ...linkFields,
      jobCardId,
      role: "organizer",
    });
    return { jobCardId, tripId };
  });
}

describe("who can learn of a piece, and fetch it", () => {
  async function answers(t: Harness, who: Actor | "signed out", tripId: string, key: string) {
    const caller = who === "signed out" ? t : actor(t, who);
    const response = await caller.fetch(pathOf(tripId, key));
    const text = await response.text();
    expect(text).not.toContain(STORAGE);
    return {
      ask: await caller.mutation(api.customerTripMap.ask, { tiles: TILES, tripId }),
      fetch: response.status,
      get: await caller.query(api.customerTripMap.get, { key, tripId }),
    };
  }
  const NOTHING = { ask: null, fetch: 404, get: null };

  test("only people the trip is open to; everyone else gets the answer for a piece that is not there", async () => {
    const { key, t, tripOf } = await withMap();
    const other = await secondTrip(t);
    const bytes = (await rows(t)).files[0]?.size;
    const all = { ask: { key }, fetch: 200, get: { bytes, version: VERSION } };
    expect(await answers(t, "asha", tripOf.asha, key)).toEqual(all);
    expect(await answers(t, "ravi", tripOf.ravi, key)).toEqual(all);

    expect(await answers(t, "signed out", tripOf.asha, key)).toEqual({ ...NOTHING, fetch: 401 });
    // Another customer with this traveller's trip id, and with the key on a trip of their own.
    expect(await answers(t, "ravi", tripOf.asha, key)).toEqual(NOTHING);
    expect(await get(t, "ravi", other.tripId, key)).toBeNull();
    expect((await download(t, "ravi", other.tripId, key)).status).toBe(404);
    for (const staff of ["ops-head", "sales", "tm"] as const) {
      expect(await answers(t, staff, tripOf.asha, key)).toEqual(NOTHING);
    }
    for (const [tripId, asked] of [
      [tripOf.asha, "0".repeat(64)],
      [tripOf.asha, ""],
      ["", key],
      ["not-an-id", key],
    ] as const) {
      expect((await download(t, "asha", tripId, asked)).status).toBe(404);
    }
  });

  test("a traveller taken off the trip loses it at once, and the others keep it", async () => {
    const { key, t, travellerOf, tripOf } = await withMap();
    await t.run((ctx) => endTravellerAppAccess(ctx, travellerOf.asha));
    expect(await answers(t, "asha", tripOf.asha, key)).toEqual(NOTHING);
    expect((await download(t, "ravi", tripOf.ravi, key)).status).toBe(200);
  });

  test("a trip that is closed in the app gives nothing", async () => {
    const { jobCardId, key, t, tripOf } = await withMap();
    await t.run(async (ctx) => {
      const job = await ctx.db.get("jobCards", jobCardId);
      if (job?.appPilot) {
        await ctx.db.patch("jobCards", jobCardId, {
          appPilot: { ...job.appPilot, enabled: false },
        });
      }
    });
    expect(await answers(t, "asha", tripOf.asha, key)).toEqual(NOTHING);
  });

  test("storage that does not answer reads as: try later", async () => {
    const { key, t, tripOf } = await withMap();
    vi.stubGlobal("fetch", () => Promise.resolve(new Response(`${STORAGE}x`, { status: 500 })));
    const refused = await download(t, "asha", tripOf.asha, key);
    expect(refused.status).toBe(503);
    expect(await refused.text()).not.toContain(STORAGE);
    vi.stubGlobal("fetch", () => Promise.reject(new Error(`${STORAGE}x`)));
    const broken = await download(t, "asha", tripOf.asha, key);
    expect(broken.status).toBe(503);
    expect(await broken.text()).not.toContain(STORAGE);
  });
});

describe("a piece goes with its trip", () => {
  async function deleteTrip(t: Harness, jobCardId: Id<"jobCards">) {
    await t.run(async (ctx) => {
      const [head] = (await ctx.db.query("staffUsers").collect()).filter(({ authUserId }) =>
        authUserId?.endsWith("|ops-head")
      );
      if (head) {
        await ctx.db.patch("staffUsers", head._id, { roles: ["Admin"] });
      }
    });
    await actor(t, "ops-head").mutation(api.crm.jobCards.remove, { jobCardId });
    await pass(1000, 200);
  }

  test("trip deleted: its pieces and files are gone with it, another trip's stay", async () => {
    const { jobCardId, t } = await withMap();
    const other = await secondTrip(t);
    await ask(t, "ravi", other.tripId);
    await cutAll(t);
    expect((await rows(t)).files).toHaveLength(2);
    await deleteTrip(t, jobCardId);
    const { files, maps } = await rows(t);
    expect(maps.map((map) => map.jobCardId)).toEqual([other.jobCardId]);
    expect(files.map((file) => file._id)).toEqual(maps.map((map) => map.storageId));
  });

  test("trip deleted during a cut: the file that still arrives is deleted, and the queue goes on", async () => {
    const { jobCardId, t, tripOf } = await open();
    const other = await secondTrip(t);
    let arrive: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    play(t, playWorld(), async (stored) => {
      await held;
      return Response.json(stored);
    });
    await ask(t, "asha", tripOf.asha);
    await pass(400);
    expect((await rows(t)).files).toHaveLength(1);
    await deleteTrip(t, jobCardId);
    // Still the one cut: the next must wait, or two would ask OpenFreeMap at once.
    await ask(t, "ravi", other.tripId);
    await pass(400);
    expect((await rows(t)).cuts).toHaveLength(1);
    arrive();
    await cutAll(t);
    const { files, maps } = await rows(t);
    expect(maps.map((map) => [map.jobCardId, map.state])).toEqual([[other.jobCardId, "ready"]]);
    expect(files.map((file) => file._id)).toEqual(maps.map((map) => map.storageId));
  });

  test("account deleted: their access ends at once; the piece names nobody and stays for the others", async () => {
    const { key, t, tripOf } = await withMap();
    const { authUserId } = await t.run(async (ctx) => {
      const link = await ctx.db.get("customerJourneyEntitlements", tripOf.asha);
      return { authUserId: link?.authUserId ?? "" };
    });
    await t.run((ctx) =>
      eraseCustomerAccount(ctx, {
        betterAuthUserIds: [],
        entitlements: "revoke",
        identityIds: [authUserId],
        loginEmails: [],
        now: Date.now(),
        tombstone: "deleted-account",
      })
    );
    expect(await get(t, "asha", tripOf.asha, key)).toBeNull();
    expect((await download(t, "asha", tripOf.asha, key)).status).toBe(404);
    expect(await get(t, "ravi", tripOf.ravi, key)).not.toBeNull();
    expect(JSON.stringify((await rows(t)).maps)).not.toContain("asha");
  });

  test("a piece nobody asks for any more goes with its file; one still asked for stays", async () => {
    const { key, t, tripOf } = await withMap();
    await pass(KEEP_UNASKED_MS - DAY);
    await ask(t, "ravi", tripOf.ravi);
    await pass(2 * DAY);
    expect(await get(t, "ravi", tripOf.ravi, key)).not.toBeNull();
    await pass(KEEP_UNASKED_MS);
    expect(await rows(t)).toEqual({ cuts: [], files: [], maps: [] });
  });
});

describe("a cut that goes wrong", () => {
  const once = (fail: () => Response) => {
    let failed = false;
    return ({ headers, url }: { headers: Headers; url: string }) => {
      // The first answer with squares: what came before it was fine.
      const isSquares = url.endsWith(".pmtiles") && !headers.get("range")?.startsWith("bytes=0-");
      if (failed || !isSquares) {
        return;
      }
      failed = true;
      return fail();
    };
  };

  test("OpenFreeMap learns which app asks, and nothing of a traveller or a trip", async () => {
    const { jobCardId, key, tripOf, world } = await withMap();
    expect(world.asked.length).toBeGreaterThan(2);
    for (const { headers, url } of world.asked) {
      expect(headers.get("user-agent")).toBe("CitiusTraveller/1.0 (com.citiusholidays.app)");
      const sent = JSON.stringify([url, ...headers]);
      for (const secret of [key, jobCardId, tripOf.asha, "asha", "Srinagar"]) {
        expect(sent).not.toContain(secret);
      }
      expect([...headers.keys()].filter((name) => name !== "range")).toEqual(["user-agent"]);
    }
  });

  test("a file replaced under way leaves nothing, and is cut again after a pause", async () => {
    const { t, tripOf } = await open();
    const changed = () =>
      new Response(new Uint8Array(1), { headers: { ETag: '"two"' }, status: 206 });
    const world = play(t, playWorld(worldFile(), once(changed)));
    const key = await keyOf(ask(t, "asha", tripOf.asha));
    await cutAll(t);
    expect(await get(t, "asha", tripOf.asha, key)).toBeNull();
    expect((await rows(t)).files).toEqual([]);
    // The traveller sees no error, and asking again does not hurry it.
    expect(await ask(t, "ravi", tripOf.ravi)).toEqual({ key });
    await cutAll(t);
    expect(cutsOf(world)).toHaveLength(1);
    await pass(CUT_PAUSES_MS[0] ?? 0);
    await cutAll(t);
    expect(cutsOf(world)).toHaveLength(2);
    expect(await get(t, "asha", tripOf.asha, key)).not.toBeNull();
  });

  test("a short trouble is waited out within the cut", async () => {
    const { t, tripOf } = await open();
    const world = play(
      t,
      playWorld(
        worldFile(),
        once(() => new Response(null, { status: 503 }))
      )
    );
    const key = await keyOf(ask(t, "asha", tripOf.asha));
    await cutAll(t);
    expect(cutsOf(world)).toHaveLength(1);
    expect(await get(t, "asha", tripOf.asha, key)).not.toBeNull();
  });

  test("a file that storage kept only in part is deleted", async () => {
    const { t, tripOf } = await open();
    let first = true;
    play(t, playWorld(), async (stored) => {
      if (!first) {
        return Response.json(stored);
      }
      first = false;
      const partly = await t.run(async (ctx) => {
        await ctx.storage.delete(stored.storageId);
        return await ctx.storage.store(new Blob(["half"], { type: TRIP_MAP_CONTENT_TYPE }));
      });
      return Response.json({ storageId: partly });
    });
    const key = await keyOf(ask(t, "asha", tripOf.asha));
    await cutAll(t);
    expect(await get(t, "asha", tripOf.asha, key)).toBeNull();
    expect((await rows(t)).files).toEqual([]);
    await pass(CUT_PAUSES_MS[0] ?? 0);
    await cutAll(t);
    expect(await get(t, "asha", tripOf.asha, key)).not.toBeNull();
  });

  test("stopped between 'file stored' and 'trip told': the lost file goes, the piece is cut again", async () => {
    const { t, tripOf } = await open();
    let stops = 1;
    play(t, playWorld(), (stored) => {
      stops -= 1;
      return stops >= 0 ? never(stored) : told(stored);
    });
    // Someone else's upload of the same minute, which is not ours to delete.
    const [theirs, key] = await Promise.all([
      t.run((ctx) => ctx.storage.store(new Blob(["x"], { type: "image/webp" }))),
      keyOf(ask(t, "asha", tripOf.asha)),
    ]);
    await pass(1000);
    const [lost] = (await rows(t)).files.filter((file) => file._id !== theirs);
    expect(lost).toBeDefined();
    await pass(CUT_LEASE_MS);
    expect((await rows(t)).files.map((file) => file._id)).toEqual([theirs]);
    await pass(CUT_PAUSES_MS[0] ?? 0);
    await cutAll(t);
    expect(await get(t, "asha", tripOf.asha, key)).not.toBeNull();
    // The clean-up after the good cut leaves its file alone.
    await pass(2 * CUT_LEASE_MS);
    expect(await get(t, "asha", tripOf.asha, key)).not.toBeNull();
    expect((await download(t, "asha", tripOf.asha, key)).status).toBe(200);
    expect((await rows(t)).files).toHaveLength(2);
  });

  test("a cut that reports after its time has its file deleted", async () => {
    const { t, tripOf } = await open();
    play(t, playWorld(), never);
    await ask(t, "asha", tripOf.asha);
    await pass(1000);
    const [cut] = (await rows(t)).cuts;
    if (!cut) {
      throw new Error("No cut is under way");
    }
    await pass(CUT_LEASE_MS);
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob(["late"])));
    await t.mutation(internal.customerTripMap.finishCut, {
      cutId: cut._id,
      result: { bytes: 4, kind: "stored", storageId, version: VERSION },
    });
    const { files, maps } = await rows(t);
    expect(files).toEqual([]);
    expect(maps.map((map) => map.state)).toEqual(["waiting"]);
  });

  test("when it never works it is given up for a day, and stops costing anything", async () => {
    const { t, tripOf } = await open();
    const world = play(
      t,
      playWorld(worldFile(), () => new Response(null, { status: 404 }))
    );
    const key = await keyOf(ask(t, "asha", tripOf.asha));
    await cutAll(t);
    for (const pause of CUT_PAUSES_MS) {
      await pass(pause);
      await cutAll(t);
    }
    expect((await rows(t)).maps.map((map) => map.state)).toEqual(["gaveUp"]);
    const requests = world.asked.length;
    expect(await ask(t, "asha", tripOf.asha)).toEqual({ key });
    await pass(20 * HOUR);
    expect(world.asked).toHaveLength(requests);
    play(t);
    await pass(5 * HOUR);
    expect(await ask(t, "asha", tripOf.asha)).toEqual({ key });
    await cutAll(t);
    expect(await get(t, "asha", tripOf.asha, key)).not.toBeNull();
  });
});
