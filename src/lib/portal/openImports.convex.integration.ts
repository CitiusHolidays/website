import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../../../convex/_generated/api";
import {
  type Harness,
  installImportEncryptionKey,
  setup,
  sheetRow,
} from "../../../test-helpers/passengerImportHarness";
import { passengerImportCommitRequests } from "./passengerImportClient";

installImportEncryptionKey();

const PEOPLE = 608;
const MINUTE = 60 * 1000;
const letters = (index: number) =>
  String.fromCharCode(65 + (index % 26), 65 + (Math.floor(index / 26) % 26));

beforeEach(() => {
  vi.useFakeTimers({
    now: Date.parse("2026-12-31T06:00:00Z"),
    toFake: ["Date", "setTimeout", "clearTimeout"],
  });
});
afterEach(() => {
  vi.useRealTimers();
});

/** The requests the browser sends for a sheet of 608 people, 50 to a request. */
const wholeSheet = (f: Harness) =>
  passengerImportCommitRequests(
    f.jobCardId,
    Array.from({ length: PEOPLE }, (_, index) => ({
      ...sheetRow(`PERSON${letters(index)}`, `GIVEN${letters(index * 7)}`),
      sourceRowNumber: index + 2,
    }))
  );

type Requests = Awaited<ReturnType<typeof wholeSheet>>;

async function send(f: Harness, requests: Requests, who = f.ops) {
  for (const request of requests) {
    // biome-ignore lint/performance/noAwaitInLoops: the browser sends one part after another.
    await who.action(api.crm.importActions.commitPassengerImport, {
      ...request,
      jobCardId: f.jobCardId,
    });
  }
}

const open = (f: Harness) =>
  f.ops.query(api.crm.openImports.listOpenSheets, { jobCardId: f.jobCardId });

/** What the trip and To do say of its sheets: how many are in, and what somebody has to do. */
async function told(f: Harness) {
  const today = new Date(Date.now()).toISOString().slice(0, 10);
  const trip = await f.ops.query(api.crm.tripSteps.getTrip, { jobCardId: f.jobCardId, today });
  const { items } = await f.ops.query(api.crm.tripSteps.listToDo, { today });
  const brief = ({ done, needs, state, total }: (typeof items)[number]) =>
    `${done} of ${total} ${state} ${needs.map(({ code, count }) => `${code} ${count}`).join()}`;
  return {
    toDo: items.filter(({ step }) => step === "people").map(brief),
    trip: (trip ?? []).flatMap((group) =>
      group.steps
        .filter(({ step }) => step === "people")
        .map((step) => brief({ ...group, ...step }))
    ),
  };
}

/** What Recovery lists for somebody: the rows it says are left of each import. */
async function stuck(who: Harness["ops"]) {
  const referenceNow = Date.now();
  const paginationOpts = { cursor: null, numItems: 25 };
  const [{ page }, counts] = await Promise.all([
    who.query(api.crm.recovery.list, { kind: "imports", paginationOpts, referenceNow }),
    who.query(api.crm.recovery.counts, { referenceNow }),
  ]);
  expect(counts.find(({ kind }) => kind === "imports")?.count).toBe(page.length);
  return page.map(({ count, total }) => `${count} of ${total} left`);
}

/** Time goes by, and what was scheduled for it runs. */
async function wait(f: Harness, ms: number) {
  vi.advanceTimersByTime(ms);
  await f.t.finishInProgressScheduledFunctions();
}

/** Somebody else of the office, who may import to this trip as well. */
async function colleague(f: Harness, roles: ("Operations Head" | "Sales")[]) {
  const key = roles.join("-");
  await f.t.run((ctx) =>
    ctx.db.insert("staffUsers", {
      active: true,
      authUserId: `https://import-guests.test|${key}`,
      createdAt: Date.now(),
      email: `${key}@import-guests.test`,
      emailNormalized: `${key}@import-guests.test`,
      name: `Synthetic ${key}`,
      roles,
      updatedAt: Date.now(),
    })
  );
  return f.t.withIdentity({
    email: `${key}@import-guests.test`,
    issuer: "https://import-guests.test",
    subject: key,
    tokenIdentifier: `https://import-guests.test|${key}`,
  });
}

describe("a sheet whose page was closed", () => {
  test("says 250 of 608 until the same sheet is chosen again and goes on", async () => {
    const f = await setup();
    const requests = await wholeSheet(f);
    await send(f, requests.slice(0, 5));
    expect(await open(f)).toMatchObject([
      { isIn: 250, startedByName: "Synthetic ops", state: "under_way", total: PEOPLE },
    ]);
    expect(await told(f)).toEqual({ toDo: [], trip: ["250 of 608 under_way "] });
    await wait(f, 3 * MINUTE);
    expect(await open(f)).toMatchObject([{ isIn: 250, state: "stopped", total: PEOPLE }]);
    const stopped = ["250 of 608 needs_person sheet_stopped 358"];
    expect(await told(f)).toEqual({ toDo: stopped, trip: stopped });

    // The browser sends all of it again; what is in already is not written twice.
    await send(f, requests.slice(0, 6));
    expect(await open(f)).toMatchObject([{ isIn: 300, state: "under_way" }]);
    await send(f, requests.slice(6));
    expect(await open(f)).toEqual([]);
    expect(await told(f)).toEqual({ toDo: [], trip: [] });
    await wait(f, 10 * MINUTE);
    expect(await open(f)).toEqual([]);
    const people = await f.t.run((ctx) =>
      ctx.db
        .query("travellers")
        .withIndex("by_jobCardId", (q) => q.eq("jobCardId", f.jobCardId))
        .collect()
    );
    expect(people).toHaveLength(PEOPLE);
  }, 60_000);

  test("an import that takes long but goes on is never called stopped", async () => {
    const f = await setup();
    const requests = await wholeSheet(f);
    for (const request of requests.slice(0, 5)) {
      // biome-ignore lint/performance/noAwaitInLoops: one part a minute and a half.
      await send(f, [request]);
      await wait(f, 90_000);
      expect(await open(f)).toMatchObject([{ state: "under_way" }]);
    }
    await wait(f, 5 * MINUTE);
    expect(await open(f)).toMatchObject([{ isIn: 250, state: "stopped" }]);
  }, 60_000);

  test("reads as stopped two minutes after its last part, however long it ran before", async () => {
    const f = await setup();
    const requests = await wholeSheet(f);
    await send(f, requests.slice(0, 1));
    await wait(f, 25_000);
    await send(f, requests.slice(1, 2));
    // The first look, two minutes after the first part, finds the second one too fresh.
    await wait(f, 105_000);
    expect(await open(f)).toMatchObject([{ isIn: 100, state: "under_way" }]);
    await wait(f, 25_000);
    expect(await open(f)).toMatchObject([{ isIn: 100, state: "stopped" }]);
  }, 60_000);

  test("counts the rows that were refused on the way, which choosing it again does not bring in", async () => {
    const f = await setup();
    const requests = await wholeSheet(f);
    const [first] = requests;
    first.rows = first.rows.map((row, index) =>
      index < 2 ? { ...row, travelBatchReference: "North" } : row
    );
    await send(f, requests.slice(0, 2));
    await wait(f, 3 * MINUTE);
    const stopped = { isIn: 98, refused: 2, state: "stopped", total: PEOPLE };
    expect(await open(f)).toMatchObject([stopped]);
    await send(f, requests.slice(0, 2));
    await wait(f, 3 * MINUTE);
    expect(await open(f)).toMatchObject([stopped]);
  }, 60_000);

  test("a colleague who brings the same sheet in whole closes it for both", async () => {
    const f = await setup();
    const requests = await wholeSheet(f);
    await send(f, requests.slice(0, 2));
    await wait(f, 3 * MINUTE);
    expect(await stuck(f.ops)).toEqual(["508 of 608 left"]);
    const other = await colleague(f, ["Operations Head"]);
    await send(f, requests.slice(0, 3), other);
    await wait(f, 3 * MINUTE);
    // Neither has the whole sheet in yet, so both are still told.
    expect(await stuck(f.ops)).toEqual(["508 of 608 left"]);
    expect(await stuck(other)).toHaveLength(1);
    await send(f, requests, other);
    expect(await open(f)).toEqual([]);
    expect(await stuck(f.ops)).toEqual([]);
    expect(await stuck(other)).toEqual([]);
  }, 60_000);

  test("leaves Recovery when the same person brings the sheet in whole", async () => {
    const f = await setup();
    const requests = await wholeSheet(f);
    await send(f, requests.slice(0, 2));
    await wait(f, 3 * MINUTE);
    expect(await stuck(f.ops)).toEqual(["508 of 608 left"]);
    await send(f, requests);
    await wait(f, 3 * MINUTE);
    expect(await stuck(f.ops)).toEqual([]);
  }, 60_000);
});

test("everybody is in and only the last word is missing: nobody is told of work that is none", async () => {
  const f = await setup();
  const requests = (await wholeSheet(f)).slice(0, 1);
  await send(f, requests);
  // The page closed after the last part, before the sheet was called complete.
  await f.t.run(async (ctx) => {
    const [row] = await ctx.db.query("passengerImportOperations").collect();
    await ctx.db.patch("passengerImportOperations", row._id, { total: row.created });
  });
  const nothing = { toDo: [], trip: [] };
  expect(await told(f)).toEqual(nothing);
  await wait(f, 5 * MINUTE);
  expect(await told(f)).toEqual(nothing);
  expect(await open(f)).toEqual([]);
});

describe("finished as it is", () => {
  test("closes a stopped sheet, on the record, and choosing the sheet opens it again", async () => {
    const f = await setup();
    const requests = await wholeSheet(f);
    await send(f, requests.slice(0, 1));
    const [{ id }] = await open(f);
    const finish = (who = f.ops) =>
      who.mutation(api.crm.openImports.finishSheetAsItIs, { operationId: id });
    await expect(finish()).rejects.toThrow("still coming in");
    await wait(f, 3 * MINUTE);
    await expect(finish(await colleague(f, ["Sales"]))).rejects.toThrow("FORBIDDEN");
    expect(await open(f)).toHaveLength(1);

    await finish(await colleague(f, ["Operations Head"]));
    expect(await open(f)).toEqual([]);
    const log = await f.t.run((ctx) => ctx.db.query("activityLogs").collect());
    expect(log.map(({ message }) => message)).toContain(
      "Sheet left as it is for JC-IMPORT-A: 50 of 608 people are in"
    );
    await send(f, requests.slice(0, 2));
    expect(await open(f)).toMatchObject([{ isIn: 100, state: "under_way" }]);
  }, 60_000);
});
