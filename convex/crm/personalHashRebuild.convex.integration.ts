import { createHash, createHmac } from "node:crypto";
import type { FunctionReturnType } from "convex/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  afterStoppedRebuild,
  commitRows,
  type Harness,
  passportsOf,
  previewRows,
  setup,
  sheetRow,
  travellersOf,
} from "../../test-helpers/passengerImportHarness";
import { api, internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { decryptPassportDetails, keyedHash, passportNumberFacts } from "../lib/encryption";
import { hashPassportNumber, keyedHashOf } from "../lib/passportPayloadCrypto";
import { preparePassengerRows, rowsAsBefore } from "./importRows";
import { fingerprint } from "./importSavedValues";
import { earlierImportBatchId, SAME_NAME_GUESTS_MESSAGE } from "./importWorkerPolicy";

/**
 * A copy of the database must not be enough to work out a passport number, and a number stored
 * before that was so must still be found. Every number and person is made up.
 */

const KEY = Buffer.alloc(32, 7).toString("base64");
const SECRET = "synthetic-migration-secret";
const NO_NOTES = {
  keysNotMatching: 0,
  numbersNotOpened: 0,
  numbersWrittenTwice: 0,
  textsWithoutNumber: 0,
};
const plainHash = (text: string) => createHash("sha256").update(text).digest("hex");

beforeEach(() => {
  vi.stubEnv("ENCRYPTION_KEY", KEY);
  vi.stubEnv("MIGRATION_SECRET", SECRET);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the stored hash of a passport number", () => {
  test("Cannot be made without the key, and both runtimes make the same one", async () => {
    const key = createHash("sha256").update(`citius-personal-data-hash-v1:${KEY}`).digest();
    const expected = `k1:${createHmac("sha256", key).update(plainHash("Z1234567")).digest("hex")}`;
    expect(passportNumberFacts("z12 34567")).toEqual({
      lastFour: "4567",
      passportNumberHash: expected,
    });
    expect(await hashPassportNumber("z12 34567")).toBe(expected);
    expect(await keyedHashOf(plainHash("Z1234567"))).toBe(expected);
    vi.stubEnv("ENCRYPTION_KEY", Buffer.alloc(32, 8).toString("base64"));
    expect(await hashPassportNumber("Z1234567")).not.toBe(expected);
  });

  test("Is refused without a key instead of falling back to a plain one", async () => {
    vi.stubEnv("ENCRYPTION_KEY", "");
    expect(() => keyedHash("Z1234567")).toThrow("ENCRYPTION_KEY");
    await expect(hashPassportNumber("Z1234567")).rejects.toThrow("ENCRYPTION_KEY");
  });
});

/**
 * Rebuilds until it says it is done, or for so many calls, at one row a page. Returns how many rows
 * it changed.
 */
async function rebuildAll(f: Harness, calls = Number.POSITIVE_INFINITY) {
  type Page = FunctionReturnType<typeof internal.crm.personalHashRebuild.rebuild>;
  let at: Page["next"] | undefined;
  let changed = 0;
  for (let pages = 0; at !== null && pages < Math.min(calls, 80); pages += 1) {
    const page: Page = await f.t.mutation(internal.crm.personalHashRebuild.rebuild, {
      at,
      limit: 1,
      secret: SECRET,
    });
    changed += page.changed;
    at = page.next;
  }
  if (calls === Number.POSITIVE_INFINITY) {
    expect(at).toBeNull();
  }
  return { changed, isDone: at === null };
}

/** The passports in the order the test named the guests; `setup` stores them all at once. */
const passportsInOrder = async (f: Harness) => {
  const passports = await passportsOf(f);
  return f.ids.map((id) => passports.find(({ travellerId }) => travellerId === id));
};

const BOB = { fullName: "OTHER BOB", givenName: "BOB", number: "X0000001", surname: "OTHER" };
const ANNA = {
  fullName: "ERIKSSON ANNA",
  givenName: "ANNA",
  number: "Y7654321",
  surname: "ERIKSSON",
};
const asBefore = (guest: typeof BOB, spelled = guest.number) => ({
  ...guest,
  check: { passportNumberHash: plainHash(spelled) },
});

describe("rebuilding the plain hashes", () => {
  test("Finds old guests by number as before, also one stored with a space, and runs twice", async () => {
    // Anna's was hashed with the space staff typed; a guest without a hash is left as they are.
    const spaced = { ...asBefore(ANNA, "Y765 4321"), number: "Y765 4321" };
    const f = await setup(asBefore(BOB), spaced, {
      ...BOB,
      check: { passportNumberHash: undefined },
      fullName: "THIRD GUEST",
      number: "W8888888",
    });
    expect((await rebuildAll(f)).changed).toBe(2);
    const hashes = async () =>
      (await passportsInOrder(f)).map((passport) => passport?.passportNumberHash);
    const rebuilt = [keyedHash("X0000001"), keyedHash("Y7654321"), undefined];
    expect(await hashes()).toEqual(rebuilt);

    // The names on the sheet are nobody's, so only the number can find these two.
    const preview = await previewRows(f, [
      sheetRow("NEW", "NAME", "x000 0001"),
      sheetRow("SECOND", "NAME", "Y765 4321"),
    ]);
    expect(preview).toMatchObject([
      { action: "update", travellerId: f.ids[0] },
      { action: "update", travellerId: f.ids[1] },
    ]);
    expect((await rebuildAll(f)).changed).toBe(0);
    expect(await hashes()).toEqual(rebuilt);
  });

  const DASHED = { ...ANNA, number: "Y-7654321" };
  test.each(["before", "after"])(
    "A sheet with a dash finds the guest saved without one, and the other way round, %s the rebuild",
    async (when) => {
      const dashed = {
        ...asBefore(DASHED),
        fullName: "OLD NAME",
        givenName: "NAME",
        importKey: "passport:Y-7654321",
        surname: "OLD",
      };
      const f = await setup(asBefore(BOB), dashed);
      if (when === "after") {
        await rebuildAll(f);
        const saved = await passportsInOrder(f);
        expect(saved.map((passport) => passport?.passportNumberHash)).toEqual(
          ["X0000001", "Y7654321"].map(keyedHash)
        );
        const guest = (await travellersOf(f)).find(({ _id }) => _id === f.ids[1]);
        expect(guest?.importKey).toBe(keyedHash("passport:Y-7654321"));
      }
      const rows = [
        sheetRow("NEW", "NAMEA", "X\u20130000001"),
        { ...sheetRow("NEW", "NAMEB", "Y7654321"), sourceRowNumber: 3 },
      ];
      expect(await previewRows(f, rows)).toMatchObject([
        { action: "update", travellerId: f.ids[0] },
        { action: "update", travellerId: f.ids[1] },
      ]);
      expect(await commitRows(f, rows)).toMatchObject({ created: 0, failed: 0, updated: 2 });
      // What staff wrote stays as they wrote it.
      const [, kept] = await passportsInOrder(f);
      expect(decryptPassportDetails(kept?.encryptedPayload ?? "")?.number).toBe("Y-7654321");
    }
  );

  test("Two guests whose numbers differ by a dash both stay as they are, and are counted", async () => {
    const f = await setup(
      asBefore(ANNA),
      { ...asBefore(DASHED), fullName: "SECOND GUEST", importKey: "passport:Y-7654321" },
      asBefore(BOB)
    );
    const [guests, dryRun] = await Promise.all([
      travellersOf(f),
      f.t.action(internal.crm.personalHashRebuild.dryRun, { secret: SECRET }),
    ]);
    expect(dryRun).toMatchObject({ numbersNotOpened: 0, numbersWrittenTwice: 1 });
    const done = await f.t.action(internal.crm.personalHashRebuild.rebuildAll, { secret: SECRET });
    expect(done).toMatchObject({ isDone: true, notes: { numbersWrittenTwice: 1 } });
    const saved = await passportsInOrder(f);
    expect(saved.map((passport) => passport?.passportNumberHash)).toEqual(
      ["Y7654321", "Y-7654321", "X0000001"].map(keyedHash)
    );
    const asStaffSee = ({
      importKey: _key,
      importedValues: _values,
      ...guest
    }: Doc<"travellers">) => guest;
    expect((await travellersOf(f)).map(asStaffSee)).toEqual(guests.map(asStaffSee));
    // A sheet still tells the two apart by their names, and adds neither again.
    const rows = [
      sheetRow("ERIKSSON", "ANNA", "Y7654321"),
      sheetRow("SECOND", "GUEST", "Y-7654321"),
    ];
    expect(await commitRows(f, rows.slice(0, 1))).toMatchObject({ created: 0, updated: 1 });
    expect(await commitRows(f, rows.slice(1))).toMatchObject({ created: 0, updated: 1 });
    expect(await travellersOf(f)).toHaveLength(3);
  });

  test("A number that does not open keeps its old hash, keyed, and is counted", async () => {
    const f = await setup(asBefore(BOB));
    await f.t.run(async (ctx) => {
      const [details] = await ctx.db.query("passportDetails").collect();
      if (details) {
        await ctx.db.patch("passportDetails", details._id, { encryptedPayload: "not:a:payload" });
      }
    });
    const dryRun = await f.t.action(internal.crm.personalHashRebuild.dryRun, { secret: SECRET });
    expect(dryRun).toMatchObject({ numbersNotOpened: 1 });
    await rebuildAll(f);
    expect((await passportsOf(f))[0]?.passportNumberHash).toBe(keyedHash("X0000001"));
  });

  test("Finds an old guest by number before the rebuild has run, too", async () => {
    const f = await setup(asBefore(BOB));
    const row = sheetRow("NEW", "NAME", "X0000001");
    expect(await previewRows(f, [row])).toMatchObject([
      { action: "update", travellerId: f.ids[0] },
    ]);
    expect(await commitRows(f, [row])).toMatchObject({ created: 0, failed: 0, updated: 1 });
  });

  /** Everything stored about imports, and the guests and passports they made. */
  const everything = (f: Harness) =>
    f.t.run(async (ctx) => ({
      batches: await ctx.db.query("passengerImportOperationBatches").collect(),
      imports: await ctx.db.query("passengerImportOperations").collect(),
      passports: await ctx.db.query("passportDetails").collect(),
      receipts: await ctx.db.query("crmImportBatches").collect(),
      // Which jobs there are; how far each has run depends on the moment.
      scheduled: (await ctx.db.system.query("_scheduled_functions").collect()).map(
        ({ _id, name, scheduledTime }) => ({ _id, name, scheduledTime })
      ),
      travellers: await ctx.db.query("travellers").collect(),
    }));
  const SHEET = [
    sheetRow("RAO", "MEERA", "Q1112223"),
    { ...sheetRow("KHAN", "ZOYA", "z76 54321"), importKey: "passport:Z76 54321" },
    { ...sheetRow("SHAH", "OM"), importKey: "shah-om|1990-01-02" },
    { ...sheetRow("IYER", "TARA"), importKey: "iyer-tara" },
  ].map((row, index) => ({ ...row, id: `Passport:${index + 2}`, sourceRowNumber: index + 2 }));
  const request = (f: Harness) => ({
    jobCardId: f.jobCardId,
    operation: {
      batchIndex: 0,
      batchTotal: 1,
      complete: true,
      importKinds: ["passport"],
      sourceDigest: plainHash("this sheet"),
      total: SHEET.length,
    },
    rows: SHEET,
  });
  const send = (f: Harness) =>
    f.ops.action(api.crm.importActions.commitPassengerImport, request(f));

  /** What the last upload wrote on a guest, as it was remembered before that was keyed. */
  async function plainValues(guest: Doc<"travellers">) {
    const { fullName, givenName = "", importedValues = {}, surname = "" } = guest;
    const said = [
      ...Object.values(guest).map(String),
      ...["Yes", "No", "Adult", "Minor", [fullName, givenName, surname].join("|")],
    ];
    const plain = new Map(
      await Promise.all(
        said.map(async (text) => [await keyedHashOf(fingerprint(text)), fingerprint(text)] as const)
      )
    );
    const values = Object.entries(importedValues).map(([field, stored]) => [
      field,
      plain.get(stored) ?? "unknown",
    ]);
    expect(values.length).toBeGreaterThan(5);
    expect(values.map(([, value]) => value)).not.toContain("unknown");
    return Object.fromEntries(values);
  }

  /**
   * An import as the code of before left it: every keyed value is the plain one again. A row that
   * failed is tried again whenever its sheet comes back, so only the test of its id has one.
   */
  async function importedBefore({ hasFailedRow = false } = {}) {
    const f = await setup();
    expect(await send(f)).toMatchObject({ created: 4, failed: 0 });
    const prepared = preparePassengerRows(SHEET);
    const { checkValue, place } = earlierImportBatchId(
      f.jobCardId,
      0,
      rowsAsBefore(SHEET, prepared)
    );
    const batchId = `${place}${checkValue}`;
    const { batches, imports, passports, receipts, travellers } = await everything(f);
    await f.t.run(async (ctx) => {
      const [run] = imports;
      const [batch] = batches;
      const [receipt] = receipts;
      if (!(run && batch && receipt)) {
        throw new Error("expected one import");
      }
      const plainNumber = (hash = "") =>
        plainHash(["Q1112223", "Z7654321"].find((number) => keyedHash(number) === hash) ?? "");
      await ctx.db.patch("passengerImportOperations", run._id, {
        sourceDigest: plainHash("this sheet"),
      });
      await ctx.db.patch("passengerImportOperationBatches", batch._id, {
        batchId,
        introducedPassports: batch.introducedPassports?.map(
          ({ passportNumberHash, travellerId }) => ({
            passportNumberHash: plainNumber(passportNumberHash),
            travellerId,
          })
        ),
      });
      await ctx.db.patch("crmImportBatches", receipt._id, {
        batchId: `${batchId}:${run._id}`,
        errors: hasFailedRow
          ? [{ id: `${batchId}:row:9`, kind: "terminal", message: "Seat 12A is taken" }]
          : [],
      });
      const guests = travellers.filter(({ importKey }) => importKey);
      for (const [index, { importKey }] of SHEET.entries()) {
        const guest = guests[index];
        if (guest) {
          await ctx.db.patch("travellers", guest._id, {
            importedValues: await plainValues(guest),
            importKey,
          });
        }
      }
      for (const passport of passports.filter(({ passportNumberHash }) => passportNumberHash)) {
        await ctx.db.patch("passportDetails", passport._id, {
          passportNumberHash: plainNumber(passport.passportNumberHash),
        });
      }
    });
    return { checkValue, f };
  }
  const plainLeft = <Stored>(state: Stored, oldCheckValue: string) => {
    const text = JSON.stringify(state);
    return [
      // Any remembered value without the mark: `"roomType":"1abc-2def"`.
      ...(text.match(/"\w+":"[0-9a-z]{1,7}-[0-9a-z]{1,7}"/g) ?? []),
      oldCheckValue,
      plainHash("this sheet"),
      ...["Q1112223", "Z7654321", "z76 54321", "Z76 54321"].flatMap((number) => [
        number,
        plainHash(number),
      ]),
      "1990-01-02",
      "shah-om",
      "iyer-tara",
    ].filter((value) => new RegExp(value.replace("|", "\\|")).test(text));
  };

  test("Leaves nothing readable, loses no row or result, and the dry run only counts", async () => {
    const { checkValue, f } = await importedBefore({ hasFailedRow: true });
    const before = await everything(f);
    expect(plainLeft(before, checkValue).length).toBeGreaterThan(5);
    const dryRun = () => f.t.action(internal.crm.personalHashRebuild.dryRun, { secret: SECRET });
    const wouldChange = {
      batches: 1,
      guests: 4,
      importedValues: 4,
      imports: 1,
      passports: 2,
      receipts: 1,
    };
    const nothingToSay = {
      ...NO_NOTES,
      messagesToRead: 0,
      unknownIds: 0,
    };
    expect(await dryRun()).toEqual({ ...nothingToSay, wouldChange });
    expect(await everything(f)).toEqual(before);

    expect((await rebuildAll(f)).changed).toBe(13);
    const after = await everything(f);
    expect(plainLeft(after, checkValue)).toEqual([]);
    const place = `passenger:${f.jobCardId}:0:`;
    const keyedId = `${place}${await keyedHashOf(checkValue)}`;
    expect(after.receipts).toEqual([
      {
        ...before.receipts[0],
        batchId: `${keyedId}:${before.imports[0]?._id}`,
        errors: [{ id: `${keyedId}:row:9`, kind: "terminal", message: "Seat 12A is taken" }],
      },
    ]);
    // Only the values that were readable are other ones: no date, count, state or schedule.
    const rest = ({
      batches,
      imports,
      passports,
      receipts,
      scheduled,
      travellers,
    }: typeof after) => ({
      batches: batches.map(({ batchId: _id, introducedPassports: _numbers, ...row }) => row),
      imports: imports.map(({ sourceDigest: _digest, ...row }) => row),
      passports: passports.map(({ passportNumberHash: _hash, ...row }) => row),
      receipts: receipts.map(({ batchId: _id, errors: _errors, ...row }) => row),
      scheduled,
      travellers: travellers.map(({ importKey: _key, importedValues: _values, ...row }) => row),
    });
    expect(rest(after)).toEqual(rest(before));
    expect((await rebuildAll(f)).changed).toBe(0);
    expect(await everything(f)).toEqual(after);
  });

  test.each(["before", "after"])(
    "The sheet of an old import sent again %s the rebuild changes nothing staff did",
    async (when) => {
      const { checkValue, f } = await importedBefore();
      if (when === "after") {
        await rebuildAll(f);
      }
      const [edited] = await travellersOf(f);
      if (!edited) {
        throw new Error("expected the first guest");
      }
      await f.t.run((ctx) => ctx.db.patch("travellers", edited._id, { roomType: "Single" }));
      // The preview only reads.
      const [{ travellers: guests }, preview] = await Promise.all([
        everything(f),
        f.ops.action(api.crm.importActions.previewPassengerImport, {
          jobCardId: f.jobCardId,
          rows: SHEET,
          sourceDigest: plainHash("this sheet"),
        }),
      ]);
      expect(preview.rows.map(({ action }) => action)).toEqual(SHEET.map(() => "update"));
      expect(await send(f)).toMatchObject({ created: 4, failed: 0, updated: 0 });
      const after = await everything(f);
      expect(after.travellers).toEqual(guests);
      expect([after.imports, after.batches, after.receipts].map(({ length }) => length)).toEqual([
        1, 1, 1,
      ]);
      expect(plainLeft([after.imports, after.batches, after.receipts], checkValue)).toEqual([]);
      expect(await send(f)).toMatchObject({ created: 4, failed: 0 });
      expect((await everything(f)).imports).toHaveLength(1);
    }
  );

  test("One command goes on where a stopped rebuild was, waits for an import, and says counts only", async () => {
    const { checkValue, f } = await importedBefore();
    expect((await rebuildAll(f, 3)).isDone).toBe(false);
    const markId = await f.t.run((ctx) =>
      ctx.db.insert("travellerImportMarks", { kind: "import", until: Date.now() + 60_000 })
    );
    const command = f.t.action(internal.crm.personalHashRebuild.rebuildAll, { secret: SECRET });
    await new Promise<void>((resolve) => setTimeout(resolve, 100));
    expect(plainLeft(await everything(f), checkValue)).not.toEqual([]);
    await f.t.run((ctx) => ctx.db.delete("travellerImportMarks", markId));
    const none = {
      batches: 0,
      guests: 0,
      importedValues: 0,
      imports: 0,
      passports: 0,
      receipts: 0,
    };
    expect(await command).toEqual({
      changed: 10,
      isDone: true,
      left: {
        ...NO_NOTES,
        messagesToRead: 0,
        unknownIds: 0,
        wouldChange: none,
      },
      notes: NO_NOTES,
      secondsImportsRefused: expect.any(Number),
      secondsWaited: 1,
    });
    expect(plainLeft(await everything(f), checkValue)).toEqual([]);
    const again = await f.t.action(internal.crm.personalHashRebuild.rebuildAll, { secret: SECRET });
    expect(again).toMatchObject({ changed: 0, isDone: true, secondsWaited: 0 });
    await expect(
      f.t.action(internal.crm.personalHashRebuild.rebuildAll, { secret: "wrong" })
    ).rejects.toThrow("Invalid migration secret");
  });

  test("The same sheet is answered at every place where the rebuild can stand", async () => {
    let isDone = false;
    for (let calls = 0; !isDone; calls += 1) {
      const { checkValue, f } = await importedBefore();
      ({ isDone } = await rebuildAll(f, calls));
      await afterStoppedRebuild(f);
      const { travellers: guests } = await everything(f);
      const answer = await send(f);
      expect({ calls, ...answer }).toMatchObject({ calls, created: 4, failed: 0, updated: 0 });
      // Going on from there leaves nothing readable, and the sheet is still answered.
      await rebuildAll(f);
      expect(await send(f)).toMatchObject({ created: 4, failed: 0, updated: 0 });
      const after = await everything(f);
      const asStaffSee = ({
        importKey: _key,
        importedValues: _values,
        ...guest
      }: Doc<"travellers">) => guest;
      expect(after.travellers.map(asStaffSee)).toEqual(guests.map(asStaffSee));
      expect([after.imports, after.batches, after.receipts].map(({ length }) => length)).toEqual([
        1, 1, 1,
      ]);
      expect(plainLeft(after, checkValue)).toEqual([]);
    }
  });

  test("Another sheet finds every old guest, and leaves them keyed", async () => {
    const { checkValue, f } = await importedBefore();
    const rows = SHEET.map((row) => ({ ...row, contactNo: "9000000001" }));
    expect(await commitRows(f, rows)).toMatchObject({ created: 0, failed: 0, updated: 4 });
    const { batches, passports, receipts, travellers } = await everything(f);
    expect(plainLeft([passports, travellers], checkValue)).toEqual([]);
    expect(plainLeft([...batches.slice(-1), ...receipts.slice(-1)], checkValue)).toEqual([]);
    expect(await travellersOf(f)).toHaveLength(4);
  });

  test("A value of the last upload follows the next sheet, and one that staff changed stays, wherever the rebuild stands", async () => {
    let isDone = false;
    for (let calls = 0; !isDone; calls += 1) {
      const { checkValue, f } = await importedBefore();
      const [first, second] = await travellersOf(f);
      if (!(first && second)) {
        throw new Error("expected two guests");
      }
      await f.t.run((ctx) => ctx.db.patch("travellers", first._id, { foodPreference: "Jain" }));
      ({ isDone } = await rebuildAll(f, calls));
      await afterStoppedRebuild(f);
      const rows = SHEET.map((row) => ({
        ...row,
        foodPreference: "Non-Veg" as const,
        importKind: "traveller" as const,
      }));
      expect(
        await f.ops.action(api.crm.importActions.commitPassengerImport, {
          jobCardId: f.jobCardId,
          rows,
        })
      ).toMatchObject({ created: 0, failed: 0, updated: 4 });
      const food = (await travellersOf(f)).map(({ foodPreference }) => foodPreference);
      expect({ calls, food }).toEqual({ calls, food: ["Jain", "Non-Veg", "Non-Veg", "Non-Veg"] });
      await rebuildAll(f);
      expect(plainLeft(await everything(f), checkValue)).toEqual([]);
    }
  });

  test("Two guests with one key are nobody's: staff are asked, and nothing throws", async () => {
    const importKey = "rao-meera|1990-01-02";
    const f = await setup(
      { fullName: "RAO MEERA KUMARI", importKey },
      { fullName: "RAO M", importKey: keyedHash(importKey) }
    );
    const row = { ...sheetRow("RAO", "MEERA"), importKey };
    expect(await previewRows(f, [row])).toMatchObject([
      { action: "refuse", message: SAME_NAME_GUESTS_MESSAGE },
    ]);
    const result = await commitRows(f, [row]);
    expect(result.rowResults).toMatchObject([
      { disposition: "failed", message: SAME_NAME_GUESTS_MESSAGE },
    ]);
    const access = await f.ops.query(api.crm.staff.getMyPortalAccess, {});
    const [prepared] = preparePassengerRows([row]);
    if (!(access && prepared)) {
      throw new Error("expected access and a row");
    }
    await expect(
      f.t.mutation(internal.crm.imports.commitPassengerImportRow, {
        access,
        jobCardId: f.jobCardId,
        matchDecision: { action: "create" },
        row: prepared,
      })
    ).rejects.toThrow(SAME_NAME_GUESTS_MESSAGE);
    expect(await travellersOf(f)).toHaveLength(2);
  });

  test("Counts receipts in a form nobody knows, and messages that may quote a person", async () => {
    const f = await setup();
    await send(f);
    await f.t.run(async (ctx) => {
      const [receipt] = await ctx.db.query("crmImportBatches").collect();
      if (!receipt) {
        throw new Error("expected a receipt");
      }
      const { _creationTime, _id, ...row } = receipt;
      const errors = [
        { id: "passport:Q1112223", message: "Object: {number: Q1112223}" },
        { id: "Passport:4", message: "Try again" },
      ];
      await ctx.db.insert("crmImportBatches", { ...row, batchId: "old-batch", errors });
    });
    const counted = await f.t.action(internal.crm.personalHashRebuild.dryRun, { secret: SECRET });
    expect(counted).toMatchObject({
      messagesToRead: 1,
      unknownIds: 1,
      wouldChange: { batches: 0, guests: 0, receipts: 1 },
    });
    expect((await rebuildAll(f)).changed).toBe(1);
    const { receipts } = await everything(f);
    expect(receipts[1]?.errors.map(({ id }) => id)).toEqual([
      keyedHash("passport:Q1112223"),
      "Passport:4",
    ]);
  });

  test("Is refused without the migration secret", async () => {
    const f = await setup(asBefore(BOB));
    await expect(
      f.t.mutation(internal.crm.personalHashRebuild.rebuild, { secret: "wrong" })
    ).rejects.toThrow("Invalid migration secret");
    await expect(
      f.t.action(internal.crm.personalHashRebuild.dryRun, { secret: "wrong" })
    ).rejects.toThrow("Invalid migration secret");
    expect((await passportsOf(f))[0]?.passportNumberHash).toBe(plainHash("X0000001"));
  });
});
