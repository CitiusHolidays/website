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
import {
  decryptPassportDetails,
  encryptPassportFields,
  keyedHash,
  passportNumberFacts,
} from "../lib/encryption";
import { SET_BY_STAFF } from "../lib/keyedHashFormat";
import { decryptText, hashPassportNumber, keyedHashOf } from "../lib/passportPayloadCrypto";
import { preparePassengerRows, rowsAsBefore } from "./importRows";
import { fingerprint } from "./importSavedValues";
import { earlierImportBatchId, SAME_NAME_GUESTS_MESSAGE } from "./importWorkerPolicy";
import { operationsData } from "./personalHashWayBack";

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

  test("Leaves the mark of what staff set themselves, and is done", async () => {
    const f = await setup(BOB);
    const [guest] = f.ids;
    await f.t.run((ctx) =>
      ctx.db.patch("travellers", guest, {
        importedValues: { foodPreference: "staff", roomType: "1-2" },
      })
    );
    await rebuildAll(f);
    const after = await f.t.run((ctx) => ctx.db.get("travellers", guest));
    expect(after?.importedValues).toEqual({
      foodPreference: "staff",
      roomType: expect.stringMatching(/^k1:/),
    });
    expect((await rebuildAll(f)).changed).toBe(0);
  });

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
    // The code of before kept nothing.
    await f.t.run(async (ctx) => {
      const kept = await ctx.db.query("personalHashKept").collect();
      await Promise.all(kept.map(({ _id }) => ctx.db.delete("personalHashKept", _id)));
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

  // The steps of the extras themselves are tested as they are without Operations.
  beforeEach(() => {
    operationsData.isInUse = false;
  });
  afterEach(() => {
    operationsData.isInUse = true;
  });

  test("Is refused where Operations is live, and changes no row", async () => {
    operationsData.isInUse = true;
    const { f } = await savedBefore();
    await rebuildAll(f);
    const [rows, kept] = await Promise.all([everything(f), keptRows(f)]);
    const { goBack: step, goBackAll: all, goBackDryRun: count } = internal.crm.personalHashWayBack;
    const args = { secret: SECRET };
    const words = "go back with the way back branch of Operations";
    await expect(f.t.mutation(step, { ...args, limit: 1 })).rejects.toThrow(words);
    await expect(f.t.action(all, args)).rejects.toThrow(words);
    await expect(f.t.action(count, args)).rejects.toThrow(words);
    expect(await everything(f)).toStrictEqual(rows);
    expect(await keptRows(f)).toEqual(kept);
    expect((await rebuildAll(f)).changed).toBe(0);
  });

  type Back = FunctionReturnType<typeof internal.crm.personalHashWayBack.goBack>;
  /** Goes back one row a page, until it is done or for so many calls. */
  async function goBack(f: Harness, calls = 200) {
    let page: Back | null = null;
    for (let pages = 0; page?.next !== null && pages < calls; pages += 1) {
      page = await f.t.mutation(internal.crm.personalHashWayBack.goBack, {
        limit: 1,
        secret: SECRET,
      });
    }
    return { isDone: page?.next === null };
  }
  const goBackAll = (f: Harness) =>
    f.t.action(internal.crm.personalHashWayBack.goBackAll, { secret: SECRET });
  const keptRows = (f: Harness) => f.t.run((ctx) => ctx.db.query("personalHashKept").collect());
  const NOTHING_BACK = {
    batches: 0,
    guests: 0,
    importedValues: 0,
    imports: 0,
    kept: 0,
    passports: 0,
    receipts: 0,
  };

  /** An old import, and guests whose old values cannot be worked out again from what they are now. */
  async function savedBefore() {
    const { checkValue, f } = await importedBefore({ hasFailedRow: true });
    const add = (guest: typeof BOB, importKey: string) =>
      f.t.run(async (ctx) => {
        const { number, ...names } = guest;
        const [template] = await ctx.db.query("travellers").collect();
        if (!template) {
          throw new Error("expected a guest");
        }
        const { _creationTime, _id, ...rest } = template;
        const travellerId = await ctx.db.insert("travellers", { ...rest, ...names, importKey });
        await ctx.db.insert("passportDetails", {
          createdAt: 1,
          createdBy: "synthetic-ops",
          encryptedPayload: encryptPassportFields({ number }),
          lastFour: number.slice(-4),
          passportNumberHash: plainHash(number),
          status: "Received",
          travellerId,
          updatedAt: 1,
        });
        return travellerId;
      });
    const ids = {
      dashed: await add({ ...ANNA, number: "Y-7654321" }, "passport:Y-7654321"),
      // Renamed since: nothing on the guest says this key any more.
      renamed: await add(BOB, "somebody-else|1980-01-01"),
      tba: await add({ ...BOB, fullName: "NO NUMBER", number: "TBA" }, "passport:TBA"),
    };
    return { checkValue, f, ids };
  }

  test("Goes back to exactly what was, wherever the rebuild and the way back stopped", async () => {
    let isDone = false;
    for (let calls = 0; !isDone; calls += 3) {
      const { f } = await savedBefore();
      const before = await everything(f);
      ({ isDone } = await rebuildAll(f, calls));
      await goBack(f, calls);
      expect(await goBackAll(f)).toMatchObject({
        isDone: true,
        left: { wouldChange: NOTHING_BACK },
        notes: { importsNotKnownBefore: 0, valuesLeftOut: 0, valuesNotMadeAnew: 0 },
      });
      expect(await everything(f)).toStrictEqual(before);
      expect(await keptRows(f)).toEqual([]);
      expect(await goBackAll(f)).toMatchObject({ changed: 0, isDone: true });
      expect(await everything(f)).toStrictEqual(before);
    }
  });

  test("The rebuild runs again after the way back, also after half of it", async () => {
    const { f } = await savedBefore();
    const before = await everything(f);
    await rebuildAll(f);
    const rebuilt = await everything(f);
    expect(await goBack(f, 9)).toEqual({ isDone: false });
    expect(await everything(f)).not.toEqual(rebuilt);
    await rebuildAll(f);
    expect(await everything(f)).toStrictEqual(rebuilt);
    await goBackAll(f);
    expect(await everything(f)).toStrictEqual(before);
    await rebuildAll(f);
    expect(await everything(f)).toStrictEqual(rebuilt);
    // The rebuild ends the pause of the way back, so sheets are taken again.
    expect(await send(f)).toMatchObject({ failed: 0 });
  });

  test("What is kept gives nothing away, and the dry run only counts", async () => {
    const { checkValue, f } = await savedBefore();
    await rebuildAll(f);
    const [rebuilt, kept] = await Promise.all([everything(f), keptRows(f)]);
    expect(kept.length).toBeGreaterThan(10);
    expect(plainLeft(kept, checkValue)).toEqual([]);
    expect(JSON.stringify(kept.map(({ sealed: _sealed, ...row }) => row))).not.toMatch(
      /passport:|\bTBA\b|7654321|k1:/
    );
    for (const { sealed } of kept) {
      // What is sealed is random letters, in which "TBA" can turn up. It must not stand there as text.
      expect(sealed).toMatch(/^[\w+/=]+:[\w+/=]+:[\w+/=]+$/);
      expect(sealed).not.toMatch(/passport:|7654321/);
    }
    const dryRun = await f.t.action(internal.crm.personalHashWayBack.goBackDryRun, {
      secret: SECRET,
    });
    expect(dryRun).toEqual({
      notes: { importsNotKnownBefore: 0, valuesLeftOut: 0, valuesNotMadeAnew: 0 },
      wouldChange: {
        batches: 1,
        guests: 7,
        importedValues: 7,
        imports: 1,
        kept: 0,
        passports: 5,
        receipts: 1,
      },
    });
    expect(await everything(f)).toStrictEqual(rebuilt);
    expect(await keptRows(f)).toEqual(kept);
  });

  test("Refuses imports while it runs and until the old code is there", async () => {
    const { f } = await savedBefore();
    await rebuildAll(f);
    await goBack(f, 2);
    await expect(send(f)).rejects.toThrow();
    await goBackAll(f);
    await expect(send(f)).rejects.toThrow();
  });

  test("Keeps what staff did since the rebuild, with values the old code can find", async () => {
    const { f, ids } = await savedBefore();
    const [meera, zoya, om, tara] = await travellersOf(f);
    if (!(meera && zoya && om && tara)) {
      throw new Error("expected the guests of the sheet");
    }
    await rebuildAll(f);
    const { id: byHand } = await f.ops.mutation(api.crm.travellers.create, {
      foodPreference: "Veg",
      fullName: "HAND MADE",
      guestType: "Employee",
      jobCardId: f.jobCardId,
      paymentType: "Company Paid",
      roomType: "Twin",
      visaRequired: false,
    });
    const added = { ...sheetRow("SHEET", "NEW", "K-9998887"), importKey: "passport:K-9998887" };
    await Promise.all([
      commitRows(f, [added]),
      f.ops.mutation(api.crm.travellers.update, {
        fullName: "RAO MEERA DEVI",
        travellerId: meera._id,
      }),
      f.ops.mutation(api.crm.travellers.update, { roomType: "Single", travellerId: om._id }),
      f.ops.mutation(api.crm.travellers.remove, { travellerId: ids.renamed }),
      savePassport(f, zoya._id, "N4445556"),
      savePassport(f, ids.tba, "M7778889"),
      savePassport(f, byHand, "L1231231"),
    ]);
    const asSaved = await everything(f);

    // The import made since keeps its id; the guests hold no keyed value any more.
    expect(await goBackAll(f)).toMatchObject({
      isDone: true,
      left: { wouldChange: NOTHING_BACK },
      notes: { importsNotKnownBefore: 3, valuesNotMadeAnew: 0 },
    });
    const after = await everything(f);
    // The old import knows a guest whom staff removed by the number in the record of their import.
    expect(after.batches.slice(-1)).toMatchObject([
      { introducedPassports: [{ passportNumberHash: plainHash("K-9998887") }] },
    ]);
    const theirs = ({ passports, travellers }: typeof after) => ({
      passports: passports.map(
        ({ lastFour: _four, passportNumberHash: _hash, ...passport }) => passport
      ),
      travellers: travellers.map(({ importKey: _key, importedValues: _values, ...row }) => row),
    });
    expect(theirs(after)).toStrictEqual(theirs(asSaved));
    const hashOf = (travellerId: string) =>
      after.passports.find((passport) => passport.travellerId === travellerId)?.passportNumberHash;
    const newGuest = after.travellers.find(({ surname }) => surname === "SHEET");
    expect(newGuest?.importKey).toBe("passport:K-9998887");
    expect(
      [meera._id, zoya._id, ids.tba, ids.dashed, byHand, newGuest?._id ?? ""].map(hashOf)
    ).toEqual(
      ["Q1112223", "N4445556", "M7778889", "Y-7654321", "L1231231", "K-9998887"].map(plainHash)
    );
    expect(after.travellers.find(({ _id }) => _id === meera._id)?.importKey).toBe(
      SHEET[0]?.importKey
    );
    // A record with a mark of staff's is one the extras do not know. They leave it out as a whole, which
    // nothing reads: with Operations live these steps are refused.
    const unmarked = after.travellers.map(({ importedValues = {}, ...guest }) => ({
      ...guest,
      importedValues: Object.values(importedValues).some((mark) => mark === SET_BY_STAFF)
        ? {}
        : importedValues,
    }));
    expect(JSON.stringify([after.passports, unmarked])).not.toContain("k1:");
    expect(await keptRows(f)).toEqual([]);
  });

  /** What the old code finds a guest and the values of the last upload by. */
  const foundBy = async (f: Harness) => {
    const { passports, travellers } = await everything(f);
    return travellers.map(({ _id, importedValues, importKey }) => {
      const passport = passports.find(({ travellerId }) => travellerId === _id);
      return {
        hash: passport?.passportNumberHash,
        importedValues,
        importKey,
        lastFour: passport?.lastFour,
      };
    });
  };
  const savePassport = async (f: Harness, travellerId: string, number: string) =>
    await f.ops.action(api.crm.passportActions.encryptAndStorePassport, {
      fileName: "synthetic.png",
      mimeType: "image/png",
      number,
      tempStorageId: await f.t.run((ctx) =>
        ctx.storage.store(new Blob([number], { type: "image/png" }))
      ),
      travellerId,
    });
  const importTravellers = (f: Harness, rows: typeof SHEET) =>
    f.ops.action(api.crm.importActions.commitPassengerImport, {
      jobCardId: f.jobCardId,
      rows: rows.map((row) => ({ ...row, importKind: "traveller" as const })),
    });

  describe.each([true, false])("saves of the new code, and then a rebuild: %s", (hasRebuild) => {
    test("A sheet that finds renamed and edited guests keeps their first values", async () => {
      const { f } = await savedBefore();
      const [, , om, tara] = await travellersOf(f);
      if (!(om && tara)) {
        throw new Error("expected the guests without a number");
      }
      await f.t.run(async (ctx) => {
        await ctx.db.patch("travellers", om._id, { fullName: "SOMEBODY RENAMED" });
        await ctx.db.patch("travellers", tara._id, { foodPreference: "Jain" });
      });
      const before = await foundBy(f);
      // Twice, for the second save finds keyed values only.
      expect(await importTravellers(f, SHEET)).toMatchObject({ created: 0, failed: 0, updated: 4 });
      expect(await importTravellers(f, [...SHEET].reverse())).toMatchObject({ created: 0 });
      expect(await foundBy(f)).not.toEqual(before);
      if (hasRebuild) {
        await rebuildAll(f);
      }
      expect(await goBackAll(f)).toMatchObject({
        left: { wouldChange: NOTHING_BACK },
        notes: { valuesLeftOut: 0, valuesNotMadeAnew: 0 },
      });
      expect(await foundBy(f)).toStrictEqual(before);
      expect(await keptRows(f)).toEqual([]);
    });

    test("A passport that staff save gets the hash the old code would have saved", async () => {
      const { f, ids } = await savedBefore();
      const before = await foundBy(f);
      // The number once more with a new scan, another number, and a text in the place of one.
      await savePassport(f, ids.dashed, "Y-7654321");
      await savePassport(f, ids.tba, "TBA");
      await savePassport(f, ids.renamed, "N-4445556");
      await savePassport(f, ids.renamed, "N-4445557");
      if (hasRebuild) {
        await rebuildAll(f);
      }
      expect((await goBackAll(f)).notes).toMatchObject({ valuesNotMadeAnew: 0 });
      const at = (await travellersOf(f)).findIndex(({ _id }) => _id === ids.renamed);
      const expected = before.map((guest, index) =>
        index === at ? { ...guest, hash: plainHash("N-4445557"), lastFour: "5557" } : guest
      );
      expect(await foundBy(f)).toStrictEqual(expected);
    });

    test("Guests a sheet adds get their old keys, whatever staff change after", async () => {
      const { f } = await savedBefore();
      if (hasRebuild) {
        await rebuildAll(f);
      }
      const known = (await travellersOf(f)).length;
      const added = [
        { ...sheetRow("NOOR", "ALI"), id: "Passport:20", importKey: "noor-ali|1991-02-03" },
        { ...sheetRow("BASU", "LILA", "K9998887"), id: "Passport:21" },
        { ...sheetRow("SETH", "RIA", "TO FOLLOW"), id: "Passport:22" },
        { ...sheetRow("PAUL", "UMA", "Applied"), id: "Passport:23" },
        { ...sheetRow("JAIN", "ISHA", "TBA"), id: "Passport:24" },
        // As the window of today sends such a row.
        { ...sheetRow("LAL", "OMAR", "to follow"), id: "Passport:25", importKey: "lal-omar" },
      ].map((row, index) => ({
        ...row,
        importKey: row.importKey || `passport:${row.passport.number.toUpperCase()}`,
        sourceRowNumber: index + 20,
      }));
      expect(await commitRows(f, added)).toMatchObject({ created: 6, failed: 0 });
      const guests = (await travellersOf(f)).slice(known);
      await f.t.run(async (ctx) => {
        await Promise.all(
          guests.map(({ _id }, index) =>
            ctx.db.patch("travellers", _id, { contactNo: "9000000009", fullName: `NEW ${index}` })
          )
        );
      });
      // Staff remove one of them, and the record of the import still has the number.
      await f.ops.mutation(api.crm.travellers.remove, { travellerId: guests[1]?._id ?? "" });
      expect(await goBackAll(f)).toMatchObject({
        left: { wouldChange: NOTHING_BACK },
        notes: { valuesLeftOut: 0, valuesNotMadeAnew: 0 },
      });
      const { batches, travellers } = await everything(f);
      expect(travellers.slice(known).map(({ importKey }) => importKey)).toEqual([
        "noor-ali|1991-02-03",
        "passport:TO FOLLOW",
        // The window of before took these two words for no number.
        "paul-uma",
        "jain-isha",
        "passport:TO FOLLOW",
      ]);
      expect(batches.slice(-1)).toMatchObject([
        {
          introducedPassports: [
            { passportNumberHash: plainHash("K9998887"), travellerId: guests[1]?._id },
          ],
        },
      ]);
      expect(JSON.stringify(travellers)).not.toContain("k1:");
    });
  });

  test("After the old values are deleted, neither a sheet nor staff keep any more", async () => {
    const { f, ids } = await savedBefore();
    await rebuildAll(f);
    await f.t.action(internal.crm.personalHashWayBack.forgetOldValues, { secret: SECRET });
    await savePassport(f, ids.tba, "N4445556");
    const added = { ...sheetRow("NOOR", "ALI", "K9998887"), importKey: "passport:K9998887" };
    expect(await commitRows(f, [added])).toMatchObject({ created: 1, failed: 0 });
    expect(await importTravellers(f, SHEET)).toMatchObject({ created: 0, failed: 0 });
    expect(await keptRows(f)).toEqual([]);
  });

  /** The ways staff can take a guest off a Job Card. */
  const REMOVALS = {
    alone: (f: Harness, travellerId: string) =>
      f.ops.mutation(api.crm.travellers.remove, { travellerId }),
    "with others": (f: Harness, travellerId: string) =>
      f.ops.mutation(api.crm.travellers.removeMany, { travellerIds: [travellerId] }),
    "with the Job Card": (f: Harness) =>
      f.ops.mutation(api.crm.jobCards.remove, { jobCardId: f.jobCardId }),
  };
  test.each(["alone", "with others", "with the Job Card"] as const)(
    "Of a guest removed %s only the old hash in the import's record stays, and the way back uses it",
    async (how) => {
      vi.useFakeTimers();
      try {
        const { f } = await savedBefore();
        const [batch] = (await everything(f)).batches;
        await rebuildAll(f);
        const [meera] = await travellersOf(f);
        if (!meera) {
          throw new Error("expected a guest");
        }
        const keptOfMeera = async () => {
          const rows = await keptRows(f);
          const opened = await Promise.all(
            rows.map(async ({ sealed, stage }) => ({ stage, text: await decryptText(sealed) }))
          );
          return opened
            .filter(({ text }) => /Q1112223/.test(text) || text.includes(plainHash("Q1112223")))
            .map(({ stage }) => stage)
            .sort();
        };
        expect(await keptOfMeera()).toEqual(["batches", "guests", "passports"]);
        await f.t.run(async (ctx) => {
          const [staff] = await ctx.db.query("staffUsers").collect();
          if (staff) {
            await ctx.db.patch("staffUsers", staff._id, { roles: ["Admin"] });
          }
        });
        await REMOVALS[how](f, meera._id);
        await f.t.finishAllScheduledFunctions(vi.runAllTimers);
        expect(await keptOfMeera()).toEqual(["batches"]);
        expect((await keptRows(f)).filter(({ rowId }) => rowId === meera._id)).toEqual([]);
        await goBackAll(f);
        expect(await keptRows(f)).toEqual([]);
        const [after] = (await everything(f)).batches;
        expect(after).toStrictEqual(batch);
      } finally {
        vi.useRealTimers();
      }
    }
  );

  test("Is over once the old values are deleted, and only then", async () => {
    const { f } = await savedBefore();
    await rebuildAll(f);
    const [rebuilt, kept] = await Promise.all([everything(f), keptRows(f)]);
    const forget = (secret: string) =>
      f.t.action(internal.crm.personalHashWayBack.forgetOldValues, { secret });
    await expect(forget("wrong")).rejects.toThrow("Invalid migration secret");
    expect(await keptRows(f)).toEqual(kept);
    expect(await forget(SECRET)).toEqual({ deleted: kept.length });
    expect(await keptRows(f)).toEqual([]);
    await expect(goBackAll(f)).rejects.toThrow("no way back");
    expect(await everything(f)).toStrictEqual(rebuilt);
    await expect(
      f.t.action(internal.crm.personalHashWayBack.goBackAll, { secret: "wrong" })
    ).rejects.toThrow("Invalid migration secret");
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
