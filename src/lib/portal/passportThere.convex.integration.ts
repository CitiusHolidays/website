import { describe, expect, test, vi } from "vitest";
import { api, internal } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { encryptPassportFields } from "../../../convex/lib/encryption";
import {
  type Harness,
  installExportEnvironment,
  setup,
} from "../../../test-helpers/passengerExportHarness";
import { importSheet } from "../../../test-helpers/passengerImportSheets";
import { forRandomCases } from "../../../test-helpers/randomCases";

/** When somebody counts as having a passport: a number or a picture, not a birth date alone. */
installExportEnvironment();

const TODAY = "2026-12-26";
const HEADER = ["SURNAME", "GIVEN NAME", "Date of Birth", "Passport Number", "ROOMING Category"];

/** Five people with a birth date in the sheet; the last two have an empty passport number. */
async function sheetWithBirthDates() {
  const f = await setup();
  await importSheet(
    f,
    "rooming",
    HEADER,
    ...["AA", "BB", "CC", "DD", "EE"].map((name, index) => [
      `SU${name}`,
      `GI${name}`,
      "1980-05-04",
      index < 3 ? `Z100000${index}` : "",
      "TWIN",
    ])
  );
  await settle(f);
  return f;
}

const settle = (f: Harness) => f.t.finishAllScheduledFunctions(vi.runAllTimers);
const people = (f: Harness) => f.t.run((ctx) => ctx.db.query("travellers").collect());
const personCalled = async (f: Harness, name: string) => {
  const found = (await people(f)).find(({ fullName }) => fullName.includes(name));
  return found ?? expect.fail(`Nobody is called ${name}`);
};
const detailsOf = (f: Harness, travellerId: Id<"travellers">) =>
  f.t.run((ctx) =>
    ctx.db
      .query("passportDetails")
      .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
      .unique()
  );

/** The same question asked of every place that answers it. */
async function answers(f: Harness) {
  const [list, trip, departure, check] = await Promise.all([
    f.ops.query(api.crm.travellers.listPage, {
      jobCardId: f.jobCardId,
      paginationOpts: { cursor: null, numItems: 50 },
    }),
    f.ops.query(api.crm.tripSteps.getTrip, { jobCardId: f.jobCardId, today: TODAY }),
    f.ops.query(api.crm.tripPassports.getDeparture, { jobCardId: f.jobCardId, today: TODAY }),
    f.t.query(internal.crm.tripCounts.checkTrip, { jobCardId: f.jobCardId }),
  ]);
  const pending = await f.ops.query(api.crm.travellers.listPage, {
    jobCardId: f.jobCardId,
    paginationOpts: { cursor: null, numItems: 50 },
    passportCheckStatus: "pending",
  });
  const typed = await f.ops.query(api.crm.travellers.listPage, {
    jobCardId: f.jobCardId,
    paginationOpts: { cursor: null, numItems: 50 },
    passportCheckStatus: "pending",
    passportPicture: "missing",
  });
  const step = (name: string) => trip?.[0]?.steps.find((one) => one.step === name);
  const need = (name: string, code: string) =>
    step(name)?.needs.find((one) => one.code === code)?.count ?? 0;
  return {
    added: step("passports")?.done,
    listedMissing: list.page.filter((row) => row.passportCheckStatus === "none").length,
    listedPending: pending.page.length,
    matches: check.matches,
    missing: departure.passportsMissing,
    notChecked: departure.passportsNotChecked,
    picturesToAdd: need("passports", "passport_pictures_to_add"),
    toAdd: need("passports", "passports_to_add"),
    toCompare: need("compare", "passports_to_compare"),
    typedListed: typed.page.length,
    withoutPicture: departure.passportsWithoutPicture,
  };
}
/** `typed` of them have a number and no picture: a picture is asked for, and nothing is to compare. */
const HAVE = (count: number, typed: number, of = 5) => ({
  added: count,
  listedMissing: of - count,
  listedPending: count,
  matches: true,
  missing: of - count,
  notChecked: count - typed,
  picturesToAdd: typed,
  toAdd: of - count,
  toCompare: count - typed,
  typedListed: typed,
  withoutPicture: typed,
});

describe("a sheet with birth dates and empty passport numbers", () => {
  test("only those with a number are added; the others are asked for, and keep their birth date", async () => {
    const f = await sheetWithBirthDates();
    expect(await answers(f)).toEqual(HAVE(3, 3));
    const without = await personCalled(f, "GIEE");
    expect(without.passportStatus).toBe("Pending");
    const open = await f.ops.mutation(api.crm.passportCheck.openPassportCheck, {
      travellerId: without._id,
    });
    expect(open.fields).toEqual({ dateOfBirth: "1980-05-04" });
  });

  test("people saved before this rule come right with the recount", async () => {
    const f = await sheetWithBirthDates();
    // As the code before wrote them, with the numbers it made of them.
    await f.t.run(async (ctx) => {
      for (const { _id } of await ctx.db.query("travellers").collect()) {
        // biome-ignore lint/performance/noAwaitInLoops: made-up rows, one after another.
        await ctx.db.patch("travellers", _id, {
          passportDetailsOnly: undefined,
          passportPictureMissing: undefined,
        });
      }
      for (const table of ["tripCounts", "travellerCountMarks"] as const) {
        for (const { _id } of await ctx.db.query(table).collect()) {
          // biome-ignore lint/performance/noAwaitInLoops: made-up rows, one after another.
          await ctx.db.delete(table, _id);
        }
      }
    });
    await f.t.mutation(internal.crm.tripCounts.rebuildAll, {});
    await settle(f);
    expect(await answers(f)).toEqual(HAVE(3, 3));
    // Nothing is left to repair the second time.
    expect(await f.t.mutation(internal.crm.tripCounts.rebuildAll, {})).toMatchObject({
      repaired: 0,
    });
  });
});

describe("words in place of a passport number", () => {
  const WORDS = ["N/A", "NA", "-", "PENDING", "TBA", "tbd", "To be shared", "nil", "x", "0"];
  const NAMES = WORDS.map((_, index) => `${String.fromCharCode(65 + index)}WORD`);

  test("count as no passport, are kept as written, and refuse nobody", async () => {
    const f = await setup();
    await importSheet(
      f,
      "rooming",
      HEADER,
      ...WORDS.map((word, index) => [`SU${NAMES[index]}`, `GI${NAMES[index]}`, "", word, "TWIN"]),
      ["SUREAL", "GIREAL", "", "Z 1234567", "TWIN"]
    );
    await settle(f);
    expect(await people(f)).toHaveLength(11);
    expect(await answers(f)).toEqual(HAVE(1, 1, 11));
    const { _id: travellerId, passportStatus } = await personCalled(f, `GI${NAMES[6]}`);
    expect(passportStatus).toBe("Pending");
    const open = await f.ops.mutation(api.crm.passportCheck.openPassportCheck, { travellerId });
    expect(open.fields.number).toBe("To be shared");

    // As the code before saved them: the recount puts it right.
    await f.t.run(async (ctx) => {
      for (const { _id } of await ctx.db.query("travellers").collect()) {
        // biome-ignore lint/performance/noAwaitInLoops: made-up rows, one after another.
        await ctx.db.patch("travellers", _id, { passportDetailsOnly: undefined });
      }
    });
    await f.t.mutation(internal.crm.tripCounts.rebuildAll, {});
    await settle(f);
    expect(await answers(f)).toEqual(HAVE(1, 1, 11));
  });
});

describe("rows from before a traveller said anything of the passport", () => {
  test("the recount fills in the blank ones, and says before how many there are", async () => {
    const f = await sheetWithBirthDates();
    await f.t.run(async (ctx) => {
      const all = await ctx.db.query("travellers").collect();
      for (const { _id, fullName } of all) {
        // biome-ignore lint/performance/noAwaitInLoops: made-up rows, one after another.
        await ctx.db.patch("travellers", _id, {
          passportCheckStatus: undefined,
          passportDetailsOnly: undefined,
          passportExpiryDate: fullName.includes("GIBB") ? undefined : "2027-02-01",
          passportPictureMissing: undefined,
        });
        if (fullName.includes("GIEE")) {
          const details = await ctx.db
            .query("passportDetails")
            .withIndex("by_travellerId", (q) => q.eq("travellerId", _id))
            .unique();
          await ctx.db.delete("passportDetails", details?._id ?? expect.fail("No details"));
        }
      }
    });
    const blank = await f.t.query(internal.crm.tripCounts.countBlankPassportChecks, {});
    expect(blank).toMatchObject({ isDone: true, travellers: 5, withDetails: 4, withOnlyADate: 1 });
    await f.t.mutation(internal.crm.tripCounts.rebuildAll, {});
    await settle(f);
    expect(await answers(f)).toEqual(HAVE(3, 3));
    const trip = await f.ops.query(api.crm.tripSteps.getTrip, {
      jobCardId: f.jobCardId,
      today: TODAY,
    });
    // The two with a number and a date; a date without a number is only a passport to add.
    expect(trip?.[0]?.steps.flatMap(({ needs }) => needs)).toContainEqual({
      code: "passports_expiring",
      count: 2,
    });
    expect(await f.t.query(internal.crm.tripCounts.countBlankPassportChecks, {})).toMatchObject({
      withDetails: 0,
    });
  });
});

describe("a passport that comes and goes", () => {
  const PICTURE = { fileName: "passport.jpg", mimeType: "image/jpeg" };
  const saveMetadata = (f: Harness, travellerId: Id<"travellers">, fields: { number?: string }) =>
    f.t
      .run(async (ctx) => await ctx.storage.store(new Blob(["sealed"])))
      .then((storageId) =>
        f.ops.mutation(internal.crm.passport.savePassportMetadata, {
          ...PICTURE,
          createdBy: "test",
          encryptedPayload: encryptPassportFields(fields),
          storageId,
          travellerId,
        })
      );

  test("a picture nobody read yet counts, and goes again with the passport", async () => {
    const f = await sheetWithBirthDates();
    const { _id } = await personCalled(f, "GIDD");
    await saveMetadata(f, _id, {});
    expect(await answers(f)).toEqual(HAVE(4, 3));
    await f.ops.mutation(internal.crm.passport.deletePassportMetadata, { travellerId: _id });
    expect(await answers(f)).toEqual(HAVE(3, 3));
    expect((await personCalled(f, "GIDD")).passportStatus).toBe("Pending");
  });

  test("a number taken out in the check leaves no passport, unless there is a picture", async () => {
    const f = await sheetWithBirthDates();
    const withoutNumber = async (name: string) => {
      const { _id: travellerId } = await personCalled(f, name);
      const open = await f.ops.mutation(api.crm.passportCheck.openPassportCheck, { travellerId });
      const { fullName, givenNames, surname } = open;
      await f.ops.action(api.crm.passportCheckActions.decidePassportCheck, {
        decision: "correction_required",
        fields: { dateOfBirth: "1980-05-04" },
        reason: "other",
        revision: open.revision,
        shownName: { fullName, givenNames, surname },
        travellerId,
      });
      return travellerId;
    };
    const travellerId = await withoutNumber("GIAA");
    expect((await detailsOf(f, travellerId))?.passportNumberHash).toBeUndefined();
    // The one sent back is no passport any more.
    expect(await answers(f)).toEqual(HAVE(2, 2));
    expect((await personCalled(f, "GIAA")).passportStatus).toBe("Pending");

    await saveMetadata(f, (await personCalled(f, "GIBB"))._id, {});
    await withoutNumber("GIBB");
    expect(await answers(f)).toMatchObject({ added: 2, matches: true, missing: 3, toAdd: 3 });
  });

  test("any order of sheets, pictures and removals: every place says the same", async () => {
    await forRandomCases(6, async (random) => {
      const f = await setup();
      const names = ["AA", "BB", "CC", "DD", "EE", "FF"];
      for (let step = 0; step < 12; step += 1) {
        const name = random.pick(names);
        // biome-ignore lint/performance/noAwaitInLoops: each step builds on the one before.
        const known = (await people(f)).find(({ fullName }) => fullName.includes(`GI${name}`));
        const kind = random.pick(["delete", "picture", "sheet", "sheet", "sheet"] as const);
        random.note(`${kind} ${name}`);
        if (kind === "sheet") {
          const birth = random.pick(["1980-05-04", ""]);
          const number = random.pick(["", "", `Z2000${names.indexOf(name)}00`]);
          await importSheet(f, "rooming", HEADER, [
            `SU${name}`,
            `GI${name}`,
            birth,
            number,
            "TWIN",
          ]);
        } else if (known && kind === "picture") {
          await saveMetadata(f, known._id, {});
        } else if (known) {
          await f.ops.mutation(internal.crm.passport.deletePassportMetadata, {
            travellerId: known._id,
          });
        }
        await settle(f);
        const all = await people(f);
        const details = await Promise.all(all.map(({ _id }) => detailsOf(f, _id)));
        const typed = details.filter((row) => row?.passportNumberHash && !row.storageId).length;
        const there = details.filter((row) => row?.passportNumberHash || row?.storageId).length;
        if (all.length > 0) {
          expect(await answers(f)).toMatchObject({
            added: there,
            listedMissing: all.length - there,
            listedPending: there,
            matches: true,
            missing: all.length - there,
            toCompare: there - typed,
            withoutPicture: typed,
          });
        }
      }
    });
  }, 60_000);
});
