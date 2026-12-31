import { fromAny } from "@total-typescript/shoehorn";
import { gzip, ungzip } from "pako";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import betterAuthSchema from "./betterAuth/schema";
import { type Actor, actor, NOW, seed, harness as tripHarness } from "./crm/appTrip.fixture";
import { endTravellerAppAccess } from "./customerTripInvites";
import { downloadTripMap } from "./customerTripMapHttp";
import { eraseCustomerAccount } from "./lib/accountErasure";
import { MAX_DIRECTORY_BYTES, openTripMapCut } from "./lib/tripMapCut";
import { HEIGHTS_MS, MAX_HEIGHT_BYTES, MAX_HEIGHTS_BYTES } from "./lib/tripMapHeights";
import { MAX_REQUESTS_AT_ONCE } from "./lib/tripMapRequests";
import {
  ASKED_LATELY_MS,
  CUT_AND_UPLOAD_MS,
  CUT_LEASE_MS,
  CUT_PAUSES_MS,
  KEEP_UNASKED_MS,
  LAST_LOOK_MS,
  MAX_DOWNLOADS_PER_PERSON_A_DAY,
  MAX_MAP_BYTES,
  MAX_MAP_HEIGHTS,
  MAX_MAP_TILES,
  MAX_MAPS_OF_ONE_PERSON,
  MAX_MAPS_PER_TRIP,
  MAX_NEW_MAPS_PER_PERSON_A_DAY,
  MAX_NEW_MAPS_PER_TRIP_A_DAY,
  TRIP_MAP_CONTENT_TYPE,
} from "./lib/tripMaps";
import {
  HEIGHTS,
  heightsFrom,
  MORE_SQUARES,
  pictureOf,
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
    uses: await ctx.db.query("customerTripMapUses").collect(),
    wants: await ctx.db.query("customerTripMapWants").collect(),
  }));
}

/** One more person on the trip, with an account of their own. */
async function guest(t: Harness, jobCardId: Id<"jobCards">, name: string) {
  const tokenIdentifier = `https://guests.test|${name}`;
  const tripId = await t.run((ctx) =>
    ctx.db.insert("customerJourneyEntitlements", {
      authUserId: tokenIdentifier,
      capabilities: ["view_confirmed_trip"],
      createdAt: NOW,
      jobCardId,
      role: "organizer",
      source: "crm_operator_grant",
      updatedAt: NOW,
    })
  );
  const caller = t.withIdentity({ issuer: "https://guests.test", subject: name, tokenIdentifier });
  return {
    ask: (tiles: string[] = TILES) => caller.mutation(api.customerTripMap.ask, { tiles, tripId }),
    download: async (key: string) => (await caller.fetch(pathOf(tripId, key))).status,
    get: (key: string) => caller.query(api.customerTripMap.get, { key, tripId }),
    tokenIdentifier,
    tripId,
  };
}

/** Any square is as good as another: the small world has none of these, so each piece is empty. */
const junk = (index: number) => [`14/${index}/7`];

/** An action that was stopped does nothing more: no request ends, and nothing is reported. */
const stopped = (): World => ({
  ...playWorld(),
  answer: () => new Promise<Response>(() => undefined),
});

/** What Convex gives a route when the caller's token has expired. */
interface TokenTooOld {
  auth: { getUserIdentity: () => Promise<never> };
}

/** A file of ours that nobody was told of. */
const storeLost = (t: Harness) =>
  t.run((ctx) => ctx.storage.store(new Blob(["lost"], { type: TRIP_MAP_CONTENT_TYPE })));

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
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(async () => {
  // What is still under way ends before the next test; what is only planned never starts.
  await pass(0);
  vi.clearAllTimers();
  await pass(0);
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

  test("a person gets so many new pieces a day for a trip, and nobody else is held up by it", async () => {
    const { t, tripOf } = await open();
    const world = play(t);
    const answers: Awaited<ReturnType<typeof ask>>[] = [];
    for (let index = 0; index < 8; index += 1) {
      answers.push(await ask(t, "asha", tripOf.asha, junk(index)));
    }
    expect(answers.filter(Boolean)).toHaveLength(MAX_NEW_MAPS_PER_PERSON_A_DAY);
    expect(answers[MAX_NEW_MAPS_PER_PERSON_A_DAY]).toBeNull();
    // A piece that is there stays free, and the others on the trip have their own count.
    expect(await ask(t, "asha", tripOf.asha, junk(0))).toEqual(answers[0]);
    expect(await ask(t, "ravi", tripOf.ravi)).not.toBeNull();
    const other = await secondTrip(t);
    expect(await ask(t, "ravi", other.tripId, junk(0))).not.toBeNull();
    await cutAll(t);
    expect(cutsOf(world)).toHaveLength(MAX_NEW_MAPS_PER_PERSON_A_DAY + 2);
    await pass(DAY);
    expect(await ask(t, "asha", tripOf.asha, junk(9))).not.toBeNull();
  });

  test("a trip gets so many new pieces a day in all", async () => {
    const { jobCardId, t } = await open();
    play(t);
    const people = MAX_NEW_MAPS_PER_TRIP_A_DAY / MAX_NEW_MAPS_PER_PERSON_A_DAY + 1;
    let taken = 0;
    for (let person = 0; person < people; person += 1) {
      const { ask: askAs } = await guest(t, jobCardId, `guest-${person}`);
      for (let turn = 0; turn < MAX_NEW_MAPS_PER_PERSON_A_DAY; turn += 1) {
        taken += (await askAs(junk(person * 10 + turn))) ? 1 : 0;
        await cutAll(t);
        // The places on the trip are another limit, so they are kept free here.
        await t.run(async (ctx) => {
          for (const map of await ctx.db.query("customerTripMaps").collect()) {
            await ctx.db.delete("customerTripMaps", map._id);
          }
        });
      }
    }
    expect(taken).toBe(MAX_NEW_MAPS_PER_TRIP_A_DAY);
  });

  test("one person's lists never remove a piece someone else asked for lately", async () => {
    const { key, t, tripOf } = await withMap();
    await ask(t, "ravi", tripOf.ravi);
    let taken = 0;
    // Every day of a week, and asking for Ravi's piece too, to be the last who did.
    for (let day = 0; day < 6; day += 1) {
      for (let index = 0; index < 4; index += 1) {
        taken += (await ask(t, "asha", tripOf.asha, junk(day * 10 + index))) ? 1 : 0;
        await cutAll(t);
      }
      await ask(t, "asha", tripOf.asha);
      await pass(DAY);
      expect((await download(t, "ravi", tripOf.ravi, key)).status).toBe(200);
      expect(await ask(t, "ravi", tripOf.ravi, junk(1000 + day))).not.toBeNull();
      await cutAll(t);
    }
    expect(taken).toBeGreaterThanOrEqual(10);
    // However many lists there were, each of the two counts for their last ones only.
    const { files, maps, wants } = await rows(t);
    expect(wants).toHaveLength(2 * MAX_MAPS_OF_ONE_PERSON);
    expect(maps.length).toBeLessThanOrEqual(MAX_MAPS_PER_TRIP);
    expect(files).toHaveLength(maps.length);
  });

  test("a trip keeps a piece for each of many groups; then the oldest that nobody else uses goes", async () => {
    const { jobCardId, t, tripOf } = await open();
    play(t);
    const groups: { key: string; person: Awaited<ReturnType<typeof guest>> }[] = [];
    for (let index = 0; index < MAX_MAPS_PER_TRIP; index += 1) {
      const person = await guest(t, jobCardId, `group-${index}`);
      groups.push({ key: await keyOf(person.ask(junk(index))), person });
      await cutAll(t);
    }
    const kept = () => Promise.all(groups.map(({ key, person }) => person.get(key)));
    expect(await kept()).not.toContain(null);
    // The next day, so that it is not the count of new pieces that refuses.
    await pass(DAY);
    // Every place is in use by others: refused before anything is cut, and nobody loses a piece.
    expect(await ask(t, "asha", tripOf.asha, junk(500))).toBeNull();
    await cutAll(t);
    expect(await kept()).not.toContain(null);
    // Later only the first still asks for theirs, so the second is the oldest.
    await pass(ASKED_LATELY_MS);
    await groups[0]?.person.ask(junk(0));
    const fresh = await keyOf(ask(t, "asha", tripOf.asha, junk(500)));
    await cutAll(t);
    expect(await get(t, "asha", tripOf.asha, fresh)).not.toBeNull();
    const [first, second, ...others] = await kept();
    expect(first).not.toBeNull();
    expect(second).toBeNull();
    expect(others).not.toContain(null);
    expect((await rows(t)).files).toHaveLength(MAX_MAPS_PER_TRIP);
  });

  type Guest = Awaited<ReturnType<typeof guest>>;

  /** Groups of two people each. */
  async function groupsOf(t: Harness, jobCardId: Id<"jobCards">, count: number) {
    const groups: [Guest, Guest][] = [];
    for (let index = 0; index < count; index += 1) {
      groups.push([
        await guest(t, jobCardId, `group-${index}-a`),
        await guest(t, jobCardId, `group-${index}-b`),
      ]);
    }
    return groups;
  }

  /** Every group gets a new plan, one group after the other; then who has the piece they need? */
  async function nextPlan(t: Harness, groups: [Guest, Guest][], plan: number) {
    const keys: string[] = [];
    for (const [index, people] of groups.entries()) {
      for (const person of people) {
        keys.push((await person.ask(junk(plan * 100 + index)))?.key ?? "refused");
      }
      await cutAll(t);
    }
    return await Promise.all(
      groups.flat().map(async (person, index) => (await person.get(keys[index] ?? "")) !== null)
    );
  }

  test.each([
    ["four groups whose plan changes every day (L1)", 4, 5],
    ["fifteen groups whose plan changes every day", 15, 3],
  ])(
    "everybody is served: %s",
    async (_name, count, plans) => {
      const { jobCardId, t } = await open();
      play(t);
      const groups = await groupsOf(t, jobCardId, count);
      for (let plan = 0; plan < plans; plan += 1) {
        const served = await nextPlan(t, groups, plan);
        expect(served.filter(Boolean)).toHaveLength(2 * count);
        expect((await rows(t)).files.length).toBeLessThanOrEqual(MAX_MAPS_PER_TRIP);
        await pass(DAY + HOUR);
      }
    },
    60_000
  );

  test("two accounts together cannot hold the places of a trip (L2)", async () => {
    const { jobCardId, t, tripOf } = await open();
    play(t);
    const [pair] = await groupsOf(t, jobCardId, 1);
    const lists: number[] = [];
    const askAll = async () => {
      for (const list of lists) {
        await Promise.all((pair ?? []).map((person) => person.ask(junk(list))));
      }
    };
    // Each new list is then asked for by both, over and over.
    for (let day = 0; day < 6; day += 1) {
      for (const [index, person] of [0, 0, 1, 1].entries()) {
        if (await pair?.[person]?.ask(junk(day * 10 + index))) {
          lists.push(day * 10 + index);
        }
        await cutAll(t);
      }
      await askAll();
      await pass(DAY + HOUR);
    }
    expect(lists.length).toBeGreaterThanOrEqual(MAX_MAPS_PER_TRIP);
    expect((await rows(t)).wants).toHaveLength(2 * MAX_MAPS_OF_ONE_PERSON);
    const key = await keyOf(ask(t, "ravi", tripOf.ravi));
    await cutAll(t);
    await askAll();
    expect(await get(t, "ravi", tripOf.ravi, key)).not.toBeNull();
  }, 60_000);

  test("one person on two phones with different app versions keeps both pieces, and cuts nothing twice", async () => {
    const { jobCardId, t, tripOf } = await open();
    const world = play(t);
    const phones = [["1/0/0"], ["1/1/0"]];
    const keys: string[] = [];
    for (const tiles of phones) {
      keys.push(await keyOf(ask(t, "asha", tripOf.asha, tiles)));
      await cutAll(t);
    }
    // Meanwhile the trip runs out of places, because the others' plan keeps changing.
    const others = await groupsOf(t, jobCardId, 8);
    for (let plan = 1; plan <= 3; plan += 1) {
      await nextPlan(t, others, plan);
      await pass(DAY);
    }
    expect((await rows(t)).maps).toHaveLength(MAX_MAPS_PER_TRIP);
    for (const tiles of [...phones, ...phones]) {
      expect(keys).toContain(await keyOf(ask(t, "asha", tripOf.asha, tiles)));
    }
    await cutAll(t);
    expect(cutsOf(world)).toHaveLength(phones.length + 3 * others.length);
  }, 60_000);

  test("a plan that changes back finds its piece still there", async () => {
    const { jobCardId, t } = await open();
    const world = play(t);
    const groups = await groupsOf(t, jobCardId, 9);
    await nextPlan(t, groups, 1);
    await pass(DAY);
    await nextPlan(t, groups, 2);
    await pass(DAY);
    expect(await nextPlan(t, groups, 1)).not.toContain(false);
    expect(cutsOf(world)).toHaveLength(2 * groups.length);
  }, 60_000);

  test("what the most people moved on from goes before what anyone wants now", async () => {
    const { jobCardId, t, tripOf } = await open();
    play(t);
    // The first to ask, and still content with it.
    const content = await guest(t, jobCardId, "content");
    const oldest = await keyOf(content.ask(junk(1)));
    await cutAll(t);
    await pass(HOUR);
    const groups = await groupsOf(t, jobCardId, MAX_MAPS_PER_TRIP / 2);
    await nextPlan(t, groups, 1);
    await pass(DAY);
    await nextPlan(t, groups, 2);
    const wanted = async (plan: number) => {
      const { maps } = await rows(t);
      return maps.filter(({ tiles }) => Number(tiles[0]?.split("/")[1]) >= plan * 100).length;
    };
    expect((await rows(t)).maps).toHaveLength(MAX_MAPS_PER_TRIP);
    const key = await keyOf(ask(t, "ravi", tripOf.ravi, junk(2)));
    await cutAll(t);
    expect(await get(t, "ravi", tripOf.ravi, key)).not.toBeNull();
    expect((await rows(t)).maps).toHaveLength(MAX_MAPS_PER_TRIP);
    expect(await wanted(2)).toBe(groups.length);
    expect(await content.get(oldest)).not.toBeNull();
    // Nobody is noted for a piece that is gone.
    const { maps, wants } = await rows(t);
    expect(maps.map(({ _id }) => _id)).toEqual(
      expect.arrayContaining(wants.map(({ mapId }) => mapId))
    );
  }, 60_000);

  test("what someone wants now stays when another account asks for a piece they moved on from", async () => {
    const { jobCardId, t } = await open();
    play(
      t,
      playWorld(worldFile(), () => new Response(null, { status: 404 }))
    );
    const [mover, other] = await Promise.all([
      guest(t, jobCardId, "mover"),
      guest(t, jobCardId, "other"),
    ]);
    await mover.ask(junk(1));
    await cutAll(t);
    for (const pause of CUT_PAUSES_MS) {
      await pass(pause);
      await cutAll(t);
    }
    // Given up. A day later the web works again, and the plan is another one.
    play(t);
    await pass(DAY + HOUR);
    const now = await keyOf(mover.ask(junk(2)));
    await cutAll(t);
    const people: Guest[] = [];
    for (let index = 0; index < MAX_MAPS_PER_TRIP - 1; index += 1) {
      const person = await guest(t, jobCardId, `full-${index}`);
      people.push(person);
      expect(await person.ask(junk(100 + index))).not.toBeNull();
      await cutAll(t);
      if (index === MAX_MAPS_PER_TRIP / 2) {
        await pass(DAY + HOUR);
      }
    }
    // Every place is taken; the first of them is only what someone wanted before.
    await pass(DAY + HOUR);
    await people[0]?.ask(junk(101));
    const late = await keyOf(other.ask(junk(1)));
    await cutAll(t);
    expect(await other.get(late)).not.toBeNull();
    expect(await mover.get(now)).not.toBeNull();
    expect((await rows(t)).maps.map(({ tiles }) => tiles)).not.toContainEqual(junk(100));
  }, 60_000);

  test("somebody who asks once and never again is counted for a week, then forgotten", async () => {
    const { key, t, tripOf } = await withMap();
    await pass(ASKED_LATELY_MS - DAY);
    expect((await rows(t)).wants).toHaveLength(1);
    await pass(2 * DAY);
    const { files, wants } = await rows(t);
    expect(wants).toEqual([]);
    // Nobody needs the place, so the piece itself may stay.
    expect(files).toHaveLength(1);
    expect(await get(t, "asha", tripOf.asha, key)).not.toBeNull();
  });

  test("a person's downloads are counted over all their trips before the file is touched", async () => {
    const { key, t, tripOf } = await withMap();
    const other = await secondTrip(t);
    const otherKey = await keyOf(ask(t, "ravi", other.tripId));
    await cutAll(t);
    // Asking for what is not there costs nothing.
    expect((await download(t, "ravi", tripOf.ravi, "0".repeat(64))).status).toBe(404);
    const statuses: number[] = [];
    // A phone on a poor line, whose downloads break off half-way: it still gets its piece today.
    for (let turn = 1; turn < MAX_DOWNLOADS_PER_PERSON_A_DAY; turn += 1) {
      const broken = await download(t, "ravi", tripOf.ravi, key);
      await broken.body?.cancel();
      statuses.push(broken.status);
    }
    statuses.push((await download(t, "ravi", other.tripId, otherKey)).status);
    expect(new Set(statuses)).toEqual(new Set([200]));

    const storage = vi.fn(() => Promise.reject(new Error("not to be asked")));
    vi.stubGlobal("fetch", storage);
    // Not 503, which is for trouble that passes: the phone can rest until tomorrow.
    const refused = await download(t, "ravi", tripOf.ravi, key);
    expect(refused.status).toBe(429);
    expect((await download(t, "ravi", other.tripId, otherKey)).status).toBe(429);
    expect(storage).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    play(t);
    expect((await download(t, "asha", tripOf.asha, key)).status).toBe(200);
    await pass(DAY);
    expect((await download(t, "ravi", tripOf.ravi, key)).status).toBe(200);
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

  test("a token too old reads as signed out, so the phone gets a new one", async () => {
    // SAFETY: the route asks who is calling before it uses anything else.
    const response: Response = await fromAny<
      { _handler: (ctx: TokenTooOld, request: Request) => Promise<Response> },
      typeof downloadTripMap
    >(downloadTripMap)._handler(
      { auth: { getUserIdentity: () => Promise.reject(new Error("Token expired")) } },
      new Request(`https://some-deployment.convex.site${pathOf("trip", "key")}`)
    );
    expect(response.status).toBe(401);
  });

  test("a traveller taken off the trip loses it at once, and the others keep it", async () => {
    const { key, t, travellerOf, tripOf } = await withMap();
    expect((await rows(t)).wants).toHaveLength(1);
    await t.run((ctx) => endTravellerAppAccess(ctx, travellerOf.asha));
    expect(await answers(t, "asha", tripOf.asha, key)).toEqual(NOTHING);
    // Nothing says any more what they asked for.
    expect((await rows(t)).wants).toEqual([]);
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
    // Neither was the traveller's doing: the whole day's downloads are still theirs.
    expect((await rows(t)).uses.filter(({ jobCardId }) => jobCardId === undefined)).toEqual([]);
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

  test("trip deleted: what it counted goes too, also when its pieces went before", async () => {
    const { jobCardId, t } = await withMap();
    await t.run(async (ctx) => {
      for (const map of await ctx.db.query("customerTripMaps").collect()) {
        await ctx.db.delete("customerTripMaps", map._id);
      }
    });
    expect((await rows(t)).uses.map((use) => use.jobCardId)).toEqual([jobCardId]);
    await deleteTrip(t, jobCardId);
    const { uses, wants } = await rows(t);
    expect([...uses, ...wants]).toEqual([]);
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

  test("account deleted: their access and every trace of them go at once; the piece stays for the others", async () => {
    const { key, t, tripOf } = await withMap();
    await download(t, "asha", tripOf.asha, key);
    expect(JSON.stringify(await rows(t))).toContain("asha");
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
    expect(JSON.stringify(await rows(t))).not.toContain("asha");
  });

  test("a piece nobody asks for any more goes with its file; one still asked for stays", async () => {
    const { key, t, tripOf } = await withMap();
    await pass(KEEP_UNASKED_MS - DAY);
    await ask(t, "ravi", tripOf.ravi);
    await pass(2 * DAY);
    expect(await get(t, "ravi", tripOf.ravi, key)).not.toBeNull();
    await pass(KEEP_UNASKED_MS);
    expect(await rows(t)).toEqual({ cuts: [], files: [], maps: [], uses: [], wants: [] });
  });
});

describe("heights for the hills", () => {
  const HILLS = ["11/1/2", "12/3/4", "9/0/1"];
  const askFor = (t: Harness, who: Actor, tripId: string, heights?: string[], tiles = TILES) =>
    actor(t, who).mutation(api.customerTripMap.ask, { heights, tiles, tripId });
  const png = (picture = pictureOf(), headers = {}) => new Response(picture, { headers });

  /** The file made for these heights when their source answers like this. */
  async function fileWith(
    answer: Parameters<typeof heightsFrom>[0],
    { file = worldFile(), heights = HILLS }: { file?: Uint8Array; heights?: string[] } = {}
  ) {
    const { t, tripOf } = await open();
    const world = play(t, playWorld(file, heightsFrom(answer)));
    const key = await keyOf(askFor(t, "asha", tripOf.asha, heights));
    await cutAll(t);
    const response = await download(t, "asha", tripOf.asha, key);
    expect(response.status).toBe(200);
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(await get(t, "asha", tripOf.asha, key)).toEqual({
      bytes: bytes.length,
      version: VERSION,
    });
    const map = readTripMap(bytes);
    // Whatever becomes of the heights, the map itself is whole.
    expect(map.of["1/1/0"]?.length).toBeGreaterThan(0);
    expect(map.of["1/0/0"]).toEqual(SEA);
    return { bytes, map, world };
  }

  test("the heights are in the file as their source sent them, after the squares", async () => {
    const sizes = new Map([
      ["11/1/2", 50],
      ["12/3/4", 60],
      ["9/0/1", 70],
    ]);
    const { map, world } = await fileWith((square) => png(pictureOf(sizes.get(square))));
    expect(map.index.v).toBe(1);
    expect(map.index.heights?.map(([square]) => square)).toEqual(HILLS);
    for (const square of HILLS) {
      expect(map.heights[square]).toEqual(pictureOf(sizes.get(square)));
    }
    const asked = world.asked.filter(({ url }) => !url.startsWith(WORLD));
    expect(asked.map(({ url }) => url).sort()).toEqual(
      HILLS.map((square) => `${HEIGHTS}${square}.png`)
    );
    for (const { headers } of asked) {
      expect([...headers]).toEqual([
        ["user-agent", "CitiusTraveller/1.0 (com.citiusholidays.app)"],
      ]);
    }
  });

  test("the key is made from both lists, and without heights it is the key of before", async () => {
    const { t, tripOf } = await open();
    const world = play(t);
    // Written down from the version that knew no heights.
    const before = "824cd7a278489e3a058af57b91a313ee35442f5bc58df5596dd19821101e80b6";
    expect(await keyOf(ask(t, "asha", tripOf.asha))).toBe(before);
    expect(await keyOf(askFor(t, "asha", tripOf.asha, []))).toBe(before);
    const hilly = await keyOf(askFor(t, "asha", tripOf.asha, HILLS));
    expect(hilly).not.toBe(before);
    expect(await keyOf(askFor(t, "ravi", tripOf.ravi, [...HILLS].reverse()))).toBe(hilly);
    await cutAll(t);
    expect(cutsOf(world)).toHaveLength(2);
    // Counted like any other new piece.
    expect(await askFor(t, "asha", tripOf.asha, ["1/0/0"])).toBeNull();
  });

  test.each([
    ["one more than allowed", Array.from({ length: 401 }, (_, index) => `12/${index}/0`)],
    ["deeper than 12", ["13/0/0"]],
    ["outside the world", ["2/4/0"]],
    ["another address", ["1/0/0", "../../other/1/0/0"]],
    ["another way to write one", ["01/0/0"]],
  ])("heights refused, and the whole ask with them: %s", async (_name, heights) => {
    const { t, tripOf } = await open();
    const world = play(t);
    expect(await askFor(t, "asha", tripOf.asha, heights)).toBeNull();
    await cutAll(t);
    expect(world.asked).toEqual([]);
  });

  test("the most heights allowed are taken", async () => {
    const { t, tripOf } = await open();
    play(t);
    const most = Array.from({ length: MAX_MAP_HEIGHTS }, (_, index) => `12/${index}/0`);
    expect(MAX_MAP_HEIGHTS).toBe(400);
    expect(await askFor(t, "asha", tripOf.asha, most)).not.toBeNull();
  });

  test.each<[string, () => Promise<Response> | Response | undefined]>([
    ["it has none of them", () => undefined],
    ["it refuses", () => new Response("no", { status: 403 })],
    ["it is broken", () => new Response("no", { status: 500 })],
    ["it cannot be reached", () => Promise.reject(new Error("no route"))],
    ["it never answers", () => new Promise<Response>(() => undefined)],
    ["not a picture", () => new Response("<html>")],
    ["trouble, with a picture", () => new Response(pictureOf(), { status: 500 })],
    ["it points elsewhere", () => new Response(null, { headers: { Location: "/x" }, status: 302 })],
    ["another width", () => png(pictureOf(40, [512, 256]))],
    ["another height", () => png(pictureOf(40, [256, 512]))],
    ["more behind the picture", () => png(Uint8Array.from([...pictureOf(), 1]))],
    ["cut short", () => png(pictureOf().slice(0, -1))],
    ["too long, and it says so", () => png(pictureOf(), { "Content-Length": "999999999" })],
    ["too long, without a word", () => png(pictureOf(MAX_HEIGHT_BYTES))],
  ])("the map is made without the heights, in time: %s", async (_name, answer) => {
    const began = Date.now();
    // So many that waiting for each in turn would take longer than a cut may.
    const heights = Array.from({ length: 80 }, (_, index) => `9/${index}/0`);
    const { map } = await fileWith(answer, { heights });
    expect(map.index).not.toHaveProperty("heights");
    expect(Date.now() - began).toBeLessThan(HEIGHTS_MS + 10_000);
  });

  test("an answer without end is cut off at the largest picture accepted", async () => {
    let sent = 0;
    const endless = () =>
      new Response(
        new ReadableStream(
          {
            pull: (stream) => {
              sent += 65_536;
              stream.enqueue(new Uint8Array(65_536));
            },
          },
          { highWaterMark: 0 }
        )
      );
    const { map } = await fileWith(endless, { heights: ["1/0/0"] });
    expect(map.index).not.toHaveProperty("heights");
    // Twice, as a try that failed is made once more.
    expect(sent).toBeLessThanOrEqual(2 * (MAX_HEIGHT_BYTES + 65_536));
  });

  test("the one that is missing is left out, and the others are kept", async () => {
    const { map } = await fileWith((square) => (square === "12/3/4" ? undefined : png()));
    expect(map.index.heights?.map(([square]) => square)).toEqual(["11/1/2", "9/0/1"]);
  });

  test("heights that never answer hold up only themselves, and a log line counts them", async () => {
    const heights = Array.from({ length: 60 }, (_, index) => `9/${index}/0`);
    const silent = heights.filter((_square, index) => index % 6 === 0).slice(0, 8);
    const { map } = await fileWith(
      async (square) => {
        if (silent.includes(square)) {
          return await new Promise<Response>(() => undefined);
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
        return png();
      },
      { heights }
    );
    expect(map.index.heights).toHaveLength(heights.length - silent.length);
    // How many, and nothing about whose.
    expect(vi.mocked(console.warn).mock.calls).toEqual([
      ["Heights left out of a trip map: 8 of 60"],
    ]);
  });

  test("one that failed is tried once more, and a whole set says nothing in the log", async () => {
    const failed = new Set<string>();
    const { map } = await fileWith((square) => {
      if (failed.has(square)) {
        return png();
      }
      failed.add(square);
      return new Response(null, { status: 503 });
    });
    expect(map.index.heights).toHaveLength(HILLS.length);
    expect(console.warn).not.toHaveBeenCalled();
  });

  test("after a failed cut the map is made without heights, so they cannot cost it", async () => {
    const { t, tripOf } = await open();
    // Slow enough that the squares and the heights together take longer than a cut may.
    const world = playWorld(
      worldFile({ gap: 70_000, more: MORE_SQUARES.length }),
      async ({ url }) => {
        if (url.startsWith(HEIGHTS)) {
          return await new Promise<Response>(() => undefined);
        }
        await new Promise((resolve) => setTimeout(resolve, 18_000));
      }
    );
    play(t, world);
    const key = await keyOf(askFor(t, "asha", tripOf.asha, HILLS, MORE_SQUARES));
    await pass(2 * CUT_AND_UPLOAD_MS + (CUT_PAUSES_MS[0] ?? 0), 400);
    expect((await rows(t)).maps.map(({ failedCuts, state }) => [state, failedCuts])).toEqual([
      ["ready", 1],
    ]);
    const response = await download(t, "asha", tripOf.asha, key);
    const map = readTripMap(new Uint8Array(await response.arrayBuffer()));
    expect(map.index).not.toHaveProperty("heights");
    expect(map.index.tiles).toHaveLength(MORE_SQUARES.length);
    expect(vi.mocked(console.warn).mock.calls).toEqual([
      ["Heights left out of a trip map: 3 of 3"],
      ["Heights left out of a trip map: 3 of 3"],
    ]);
  });

  test("a redirect is not followed, from neither source", async () => {
    const { t, tripOf } = await open();
    const world = play(
      t,
      playWorld(
        worldFile(),
        heightsFrom(() => png())
      )
    );
    const modes = new Set<RequestRedirect | undefined>();
    const inner = globalThis.fetch;
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
      if (url.startsWith(WORLD) || url.startsWith(HEIGHTS)) {
        modes.add(init?.redirect);
      }
      return inner(url, init);
    });
    await askFor(t, "asha", tripOf.asha, HILLS);
    await cutAll(t);
    expect(world.asked.length).toBeGreaterThan(HILLS.length);
    expect([...modes]).toEqual(["manual"]);
  });

  test("heights over the size are left out from the highest zoom down, never the map", async () => {
    const large = pictureOf(200_000);
    const deep = Array.from({ length: 60 }, (_, index) => `12/${index}/0`);
    const low = Array.from({ length: 20 }, (_, index) => `8/${index}/0`);
    const { bytes, map } = await fileWith(() => png(large), { heights: [...deep, ...low] });
    const kept = map.index.heights?.map(([square]) => square) ?? [];
    expect(kept).toEqual(expect.arrayContaining(low));
    expect(kept.length).toBeGreaterThan(low.length);
    expect(kept.length).toBeLessThan(deep.length);
    expect(bytes.length).toBeLessThanOrEqual(MAX_HEIGHTS_BYTES + 100_000);

    // Beside a large map there is less room: the whole file keeps to its limit.
    const town = new Uint8Array(MAX_MAP_BYTES - 1_000_000);
    town.set([0x1f, 0x8b]);
    const full = await fileWith(() => png(large), { file: worldFile({ town }), heights: low });
    expect(full.bytes.length).toBeLessThanOrEqual(MAX_MAP_BYTES);
    expect(full.map.index.heights).toHaveLength(4);
  });

  test("a low zoom that arrives last still has its place before the highest", async () => {
    const deep = Array.from({ length: 60 }, (_, index) => `12/${index}/0`);
    const { bytes, map } = await fileWith(
      async (square) => {
        if (square === "8/0/0") {
          await new Promise((resolve) => setTimeout(resolve, 3000));
        }
        return png(pictureOf(200_000));
      },
      { heights: ["8/0/0", ...deep] }
    );
    const kept = map.index.heights?.map(([square]) => square) ?? [];
    expect(kept).toContain("8/0/0");
    expect(kept.length).toBeLessThan(deep.length);
    expect(bytes.length).toBeLessThanOrEqual(MAX_HEIGHTS_BYTES + 100_000);
  });

  test("with heights there are still at most four requests at once, to both sources together", async () => {
    const { t, tripOf } = await open();
    const world = playWorld(
      worldFile({ gap: 70_000, more: MORE_SQUARES.length }),
      heightsFrom((square) =>
        // The first is slow, so it is still under way when the squares are read.
        square === "9/0/0" ? new Promise(() => undefined) : png()
      )
    );
    play(t, world);
    const heights = Array.from({ length: 20 }, (_, index) => `9/${index}/0`);
    const key = await keyOf(askFor(t, "asha", tripOf.asha, heights, MORE_SQUARES));
    await cutAll(t);
    expect(await get(t, "asha", tripOf.asha, key)).not.toBeNull();
    expect(world.state.mostAtOnce).toBe(MAX_REQUESTS_AT_ONCE);
  });

  test("a height is held at its own size, not at the largest", async () => {
    const world = playWorld(
      worldFile(),
      heightsFrom(() => png())
    );
    vi.stubGlobal("fetch", world.answer);
    const cut = openTripMapCut({ endsAt: Date.now() + DAY, maxBytes: MAX_MAP_BYTES });
    const reading = (async () => {
      const held: number[] = [];
      const { parts } = await cut.plan(["1/0/0"], HILLS);
      for await (const part of parts()) {
        held.push(part.buffer.byteLength);
      }
      return held;
    })();
    await pass(2000, 40);
    cut.close();
    expect((await reading).slice(-HILLS.length)).toEqual(HILLS.map(() => pictureOf().length));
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
    play(t, stopped());
    const [theirs, key] = await Promise.all([
      // Someone else's upload of the same minute, which is not ours to delete.
      t.run((ctx) => ctx.storage.store(new Blob(["x"], { type: "image/webp" }))),
      keyOf(ask(t, "asha", tripOf.asha)),
    ]);
    await pass(1000);
    expect((await rows(t)).cuts).toHaveLength(1);
    await storeLost(t);
    await pass(CUT_LEASE_MS);
    expect((await rows(t)).files.map((file) => file._id)).toEqual([theirs]);
    play(t);
    await pass(CUT_PAUSES_MS[0] ?? 0);
    await cutAll(t);
    expect(await get(t, "asha", tripOf.asha, key)).not.toBeNull();
    // A file that arrives after the clean-up goes too, and the good one is left alone.
    await pass(2 * CUT_LEASE_MS);
    await storeLost(t);
    await pass(LAST_LOOK_MS);
    expect((await download(t, "asha", tripOf.asha, key)).status).toBe(200);
    expect((await rows(t)).files).toHaveLength(2);
  });

  test("an upload that never ends is ended, and the piece is cut again", async () => {
    const { t, tripOf } = await open();
    let stops = 1;
    play(t, playWorld(), (stored) => {
      stops -= 1;
      return stops >= 0 ? never(stored) : told(stored);
    });
    const key = await keyOf(ask(t, "asha", tripOf.asha));
    await pass(1000);
    await pass(CUT_AND_UPLOAD_MS);
    await pass(1000);
    expect((await rows(t)).cuts).toEqual([]);
    await pass(CUT_PAUSES_MS[0] ?? 0);
    await cutAll(t);
    expect(await get(t, "asha", tripOf.asha, key)).not.toBeNull();
    // The file of the first upload was stored, but nobody was told.
    await pass(CUT_LEASE_MS);
    expect((await rows(t)).files).toHaveLength(1);
  });

  test("a cut row left behind, for whatever reason, does not stop the queue", async () => {
    const { t, tripOf } = await withMap();
    const other = await secondTrip(t);
    await t.run(async (ctx) => {
      const [map] = await ctx.db.query("customerTripMaps").collect();
      if (map) {
        await ctx.db.insert("customerTripMapCuts", { mapId: map._id, startedAt: Date.now() });
      }
    });
    const key = await keyOf(ask(t, "ravi", other.tripId));
    await pass(CUT_LEASE_MS + 1000);
    await cutAll(t);
    expect(await get(t, "ravi", other.tripId, key)).not.toBeNull();
    // The piece the row named was ready, and still is.
    expect(await get(t, "ravi", tripOf.ravi, key)).not.toBeNull();
  });

  describe("the world file misbehaves", () => {
    const planWith = (answer: World["answer"]) => {
      vi.stubGlobal("fetch", (url: string, init?: RequestInit) => answer(url, init));
      const cut = openTripMapCut({ endsAt: Date.now() + DAY, maxBytes: MAX_MAP_BYTES });
      const ended = cut.plan(["1/0/0"]).then(
        () => "planned",
        (error: Error) => error.message
      );
      return ended.finally(cut.close);
    };
    async function afterTries<T>(ended: Promise<T>) {
      await pass(20_000, 40);
      return await ended;
    }

    test("a directory that swells when unpacked is refused at the limit", async () => {
      const swelling = gzip(new Uint8Array(64 * 1024 * 1024));
      const head = worldFile().slice(0, 16_384);
      head.set(swelling.subarray(0, head.length - 127), 127);
      new DataView(head.buffer).setBigUint64(16, BigInt(head.length - 127), true);
      let unpacked = 0;
      const world = playWorld(worldFile(), ({ headers }) =>
        headers.get("range")
          ? new Response(head, { headers: { ETag: "x" }, status: 206 })
          : undefined
      );
      const seen = vi.spyOn(Uint8Array.prototype, "set").mockImplementation(function set(
        this: Uint8Array,
        from,
        at = 0
      ) {
        unpacked = Math.max(unpacked, this.length);
        // SAFETY: the cutter copies bytes only.
        const bytes = from as Uint8Array;
        for (let index = 0; index < bytes.length; index += 1) {
          this[at + index] = bytes[index] ?? 0;
        }
      });
      const ended = await afterTries(planWith(world.answer));
      seen.mockRestore();
      expect(ended).toContain("too large");
      expect(unpacked).toBeLessThanOrEqual(2 * MAX_DIRECTORY_BYTES);
    });

    test("a directory whose checksum is wrong is refused", async () => {
      const damaged = worldFile();
      // The first directory begins at 127; its gzip ends with a checksum and a length, 4 bytes each.
      const length = Number(new DataView(damaged.buffer).getBigUint64(16, true));
      const at = 127 + length - 8;
      damaged[at] = ((damaged[at] ?? 0) + 1) % 256;
      const world = playWorld(damaged);
      expect(await afterTries(planWith(world.answer))).toContain("cannot be unpacked");
    });

    test("an answer that is not wanted is cancelled, and a too long one is not read", async () => {
      const cancelled: string[] = [];
      const read: string[] = [];
      const body = (name: string) =>
        new ReadableStream(
          {
            cancel: () => {
              cancelled.push(name);
            },
            pull: () => {
              read.push(name);
            },
          },
          { highWaterMark: 0 }
        );
      const whole = playWorld(worldFile(), ({ headers }) =>
        headers.get("range") ? new Response(body("whole"), { status: 200 }) : undefined
      );
      expect(await afterTries(planWith(whole.answer))).toContain("200");
      expect(cancelled).toEqual(["whole", "whole", "whole"]);
      const long = playWorld(worldFile(), ({ headers }) =>
        headers.get("range")
          ? new Response(body("long"), {
              headers: { "Content-Length": "999999999", ETag: "x" },
              status: 206,
            })
          : undefined
      );
      expect(await afterTries(planWith(long.answer))).toContain("longer than");
      expect(cancelled.slice(3)).toEqual(["long", "long", "long"]);
      expect(read).toEqual([]);
    });
  });

  test("a cut that reports after its time has its file deleted", async () => {
    const { t, tripOf } = await open();
    play(t, stopped());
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
