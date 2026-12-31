import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../../../convex/_generated/api";
import { importKeyOfPerson } from "../../../convex/crm/lib/importKeys";
import { decryptPassportDetails, keyedHash, plainHash } from "../../../convex/lib/encryption";
import {
  type Harness,
  passportsOf,
  setup,
  travellersOf,
} from "../../../test-helpers/passengerImportHarness";
import { importSheet, rowsOfSheet } from "../../../test-helpers/passengerImportSheets";

/**
 * "TBA", "Pending" or "applied 12/12/2026" stand where a passport number is missing. They are saved
 * as staff wrote them, and are nobody's number: two people with one of them are two people. A real
 * number that two people have still asks. Everybody is made up.
 */
const SECRET = "synthetic-migration-secret";
beforeEach(() => {
  vi.stubEnv("ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));
  vi.stubEnv("MIGRATION_SECRET", SECRET);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const HEADER = [
  "SURNAME",
  "GIVEN NAME",
  "Date of Birth As per passport",
  "Contact Number",
  "Passport Number",
];
type Cells = [surname: string, given: string, birth: string, phone: string, number: string];
const ONE: Cells = ["SAMPLE", "ONE", "02/01/1990", "9000000001", "TBA"];
const TWO: Cells = ["SAMPLE", "TWO", "03/01/1990", "9000000002", "TBA"];
const upload = (f: Harness, ...rows: Cells[]) => importSheet(f, "traveller", HEADER, ...rows);
const withNumber = ([surname, given, birth, phone]: Cells, number: string): Cells => [
  surname,
  given,
  birth,
  phone,
  number,
];
/** Each guest with what is saved of the number: the text, and whether it has a hash. */
const numbersOf = async (f: Harness) => {
  const [guests, passports] = await Promise.all([travellersOf(f), passportsOf(f)]);
  return guests.map(({ _id, fullName }) => {
    const saved = passports.find(({ travellerId }) => travellerId === _id);
    const text = saved && decryptPassportDetails(saved.encryptedPayload)?.number;
    return [fullName, text, saved?.passportNumberHash, saved?.lastFour];
  });
};

test.each([
  "TBA",
  "PENDING",
  "applied 12/12/2026",
  "in process 2",
  "renewal 2026",
  "will send 123",
])("Two people with “%s” are two people, in one sheet and in the next", async (text) => {
  const f = await setup();
  const rows = [withNumber(ONE, text), withNumber(TWO, text)];
  expect(rowsOfSheet("traveller", HEADER, ...rows)).toHaveLength(2);
  expect((await upload(f, ...rows)).result).toMatchObject({ created: 2, failed: 0 });
  const saved = [
    ["SAMPLE ONE", text, undefined, undefined],
    ["SAMPLE TWO", text, undefined, undefined],
  ];
  expect(await numbersOf(f)).toEqual(saved);
  expect((await travellersOf(f)).map(({ passportStatus }) => passportStatus)).toEqual([
    "Pending",
    "Pending",
  ]);

  // Another sheet of the same people: each is found by name, and nobody is added.
  const otherPhone = ([surname, given, birth, , number]: Cells): Cells => [
    surname,
    given,
    birth,
    "9000000009",
    number,
  ];
  const again = await upload(f, ...rows.map(otherPhone));
  expect(again.previewed).toEqual(["update", "update"]);
  expect(again.result).toMatchObject({ created: 0, failed: 0, updated: 2 });
  expect(await numbersOf(f)).toEqual(saved);
});

test("One with TBA and one with PENDING", async () => {
  const f = await setup();
  await upload(f, ONE, withNumber(TWO, "PENDING"));
  const swapped = await upload(f, withNumber(ONE, "PENDING"), TWO);
  expect(swapped.result).toMatchObject({ created: 0, failed: 0, updated: 2 });
  expect(await travellersOf(f)).toHaveLength(2);
});

test("TBA gives way to the real number, which no later TBA takes away", async () => {
  const f = await setup();
  await upload(f, ONE, TWO);
  const real = await upload(f, withNumber(ONE, "Z1234567"), TWO);
  expect(real.result).toMatchObject({ created: 0, failed: 0, updated: 2 });
  const saved = [
    ["SAMPLE ONE", "Z1234567", keyedHash("Z1234567"), "4567"],
    ["SAMPLE TWO", "TBA", undefined, undefined],
  ];
  expect(await numbersOf(f)).toEqual(saved);
  expect((await travellersOf(f))[0]?.passportStatus).toBe("Received");
  await upload(f, withNumber(ONE, "to follow"), TWO);
  expect(await numbersOf(f)).toEqual(saved);
  // A real number that somebody else has still asks.
  const taken = await upload(f, withNumber(TWO, "Z1234567"));
  expect(taken.result.created).toBe(0);
  expect(await travellersOf(f)).toHaveLength(2);
});

test("One name twice, both with TBA: the birth date tells them apart, or staff see the second as a duplicate", async () => {
  const f = await setup();
  const other: Cells = ["SAMPLE", "ONE", "09/09/1965", "9000000005", "TBA"];
  expect((await upload(f, ONE, other)).result).toMatchObject({ created: 2, failed: 0 });
  expect((await upload(f, ONE, other)).result).toMatchObject({ failed: 0 });
  expect(await travellersOf(f)).toHaveLength(2);
  expect(rowsOfSheet("traveller", HEADER, ONE, ONE)).toHaveLength(1);
});

test("A window of before calls TBA a key and a received passport, and is understood", async () => {
  const f = await setup();
  const rows = rowsOfSheet("traveller", HEADER, ONE, TWO).map((row) => ({
    ...row,
    passportStatus: "Received",
  }));
  // It listed the second TBA as a duplicate, so each came in an upload of its own.
  for (const row of rows) {
    // biome-ignore lint/performance/noAwaitInLoops: one upload after the other.
    const result = await f.ops.action(api.crm.importActions.commitPassengerImport, {
      jobCardId: f.jobCardId,
      rows: [{ ...row, importKey: "passport:TBA" }],
    });
    expect(result).toMatchObject({ created: 1, failed: 0 });
  }
  const guests = await travellersOf(f);
  expect(guests.map(({ passportStatus }) => passportStatus)).toEqual(["Pending", "Pending"]);
  expect(new Set(guests.map(({ importKey }) => importKey)).size).toBe(2);
});

test("Two saved with TBA by the code of before are two after the rebuild, and the sheet finds both", async () => {
  const f = await setup();
  await upload(f, ONE, TWO, ["SAMPLE", "THREE", "04/01/1990", "9000000003", "Z7654321"]);
  const guests = await travellersOf(f);
  // As the live code left them: "TBA" hashed like a number, and one key for both.
  await f.t.run(async (ctx) => {
    for (const { _id } of guests.slice(0, 2)) {
      // biome-ignore lint/performance/noAwaitInLoops: two rows of a test.
      const details = await ctx.db
        .query("passportDetails")
        .withIndex("by_travellerId", (q) => q.eq("travellerId", _id))
        .unique();
      await ctx.db.patch("travellers", _id, { importKey: "passport:TBA" });
      if (details) {
        const then = { lastFour: "TBA", passportNumberHash: plainHash("TBA") };
        await ctx.db.patch("passportDetails", details._id, then);
      }
    }
    // Her key says TBA, and her details have a number: nothing is guessed, and she is counted.
    if (guests[2]) {
      await ctx.db.patch("travellers", guests[2]._id, { importKey: "passport:TBA" });
    }
  });
  const dryRun = await f.t.action(internal.crm.personalHashRebuild.dryRun, { secret: SECRET });
  expect(dryRun).toMatchObject({ keysNotMatching: 1, textsWithoutNumber: 2 });
  const done = await f.t.action(internal.crm.personalHashRebuild.rebuildAll, { secret: SECRET });
  expect(done).toMatchObject({
    isDone: true,
    left: { wouldChange: { guests: 0, passports: 0 } },
    notes: { keysNotMatching: 1, textsWithoutNumber: 2 },
  });
  expect(await numbersOf(f)).toEqual([
    ["SAMPLE ONE", "TBA", undefined, undefined],
    ["SAMPLE TWO", "TBA", undefined, undefined],
    ["SAMPLE THREE", "Z7654321", keyedHash("Z7654321"), "4321"],
  ]);
  const keyOf = (fullName: string, dateOfBirth: string, contactNo: string) =>
    keyedHash(importKeyOfPerson({ contactNo, dateOfBirth, fullName }));
  expect((await travellersOf(f)).map(({ importKey }) => importKey)).toEqual([
    keyOf("SAMPLE ONE", "1990-01-02", "9000000001"),
    keyOf("SAMPLE TWO", "1990-01-03", "9000000002"),
    keyedHash("passport:TBA"),
  ]);
  const again = await upload(f, ONE, TWO);
  expect(again.previewed).toEqual(["update", "update"]);
  expect(again.result).toMatchObject({ created: 0, failed: 0 });
  expect(await travellersOf(f)).toHaveLength(3);
});

test("Before the rebuild, too, the next sheet finds both by name", async () => {
  const f = await setup();
  await upload(f, ONE, TWO);
  await f.t.run(async (ctx) => {
    const [guests, passports] = await Promise.all([
      ctx.db.query("travellers").collect(),
      ctx.db.query("passportDetails").collect(),
    ]);
    const then = { lastFour: "TBA", passportNumberHash: plainHash("TBA") };
    await Promise.all([
      ...guests.map(({ _id }) => ctx.db.patch("travellers", _id, { importKey: "passport:TBA" })),
      ...passports.map(({ _id }) => ctx.db.patch("passportDetails", _id, then)),
    ]);
  });
  // The very same sheet would be answered from its receipt, so this one has another word.
  const again = await upload(f, withNumber(ONE, "PENDING"), withNumber(TWO, "PENDING"));
  expect(again.previewed).toEqual(["update", "update"]);
  expect(again.result).toMatchObject({ created: 0, failed: 0, updated: 2 });
  expect(await travellersOf(f)).toHaveLength(2);
});
