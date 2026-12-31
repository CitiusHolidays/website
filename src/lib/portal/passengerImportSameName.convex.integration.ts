import { describe, expect, test } from "vitest";
import { api } from "../../../convex/_generated/api";
import { keyedHash } from "../../../convex/lib/encryption";
import {
  type Harness,
  installImportEncryptionKey,
  passportsOf,
  setup,
  travellersOf,
} from "../../../test-helpers/passengerImportHarness";
import {
  importSheet,
  importSheetChoosing,
  rowsOfSheet,
  takeSheet,
} from "../../../test-helpers/passengerImportSheets";
import { passengerImportBatches } from "./passengerImportClient";

installImportEncryptionKey();

// Synthetic people only.
const HEADER = [
  "SURNAME",
  "GIVEN NAME",
  "Date of Birth As per passport",
  "Contact Number",
  "Passport Number",
  "Food Preference",
];
const FIRST = ["Kumar", "Amit", "12/06/1980", "9811100001", "P1000001", "JAIN"];
const SECOND = ["Kumar", "Amit", "03/09/1991", "9811100002", "P1000002", "VEG"];
const withCell = (row: string[], column: number, value: string) =>
  row.map((cell, index) => (index === column ? value : cell));
const without = (row: string[], ...columns: number[]) =>
  columns.reduce((cells, column) => withCell(cells, column, ""), row);
const [DOB, PHONE, PASSPORT] = [2, 3, 4];

const people = async (f: Harness) =>
  (await travellersOf(f)).map(({ contactNo, foodPreference }) => [contactNo, foodPreference]);
const BOTH = [
  ["9811100001", "Jain"],
  ["9811100002", "Veg"],
];

describe("two travellers with the same name", () => {
  test.each([
    ["passport numbers", [FIRST, SECOND]],
    ["birth dates and phones", [without(FIRST, PASSPORT), without(SECOND, PASSPORT)]],
    ["phones alone", [without(FIRST, PASSPORT, DOB), without(SECOND, PASSPORT, DOB)]],
    ["a passport number on one row", [without(FIRST, PASSPORT), SECOND]],
  ])("on one sheet stay two people, told apart by %s", async (_case, rows) => {
    const f = await setup();
    const { previewed, result } = await importSheet(f, "traveller", HEADER, ...rows);
    expect(previewed).toEqual(["create", "create"]);
    expect(result).toMatchObject({ created: 2, failed: 0, updated: 0 });
    expect(await people(f)).toEqual(BOTH);
  });

  test("are updated, each from their own row, when the sheet comes again", async () => {
    const f = await setup();
    await importSheet(f, "traveller", HEADER, FIRST, SECOND);
    const { previewed, result } = await importSheet(f, "traveller", HEADER, SECOND, FIRST);
    expect(previewed).toEqual(["update", "update"]);
    expect(result).toMatchObject({ created: 0, failed: 0, updated: 2 });
    expect(await people(f)).toEqual(BOTH);
  });

  test("stay two people when the second comes on a later sheet", async () => {
    const f = await setup();
    await importSheet(f, "traveller", HEADER, FIRST);
    const { previewed, result } = await importSheet(f, "traveller", HEADER, SECOND);
    expect(previewed).toEqual(["create"]);
    expect(result).toMatchObject({ created: 1, updated: 0 });
    expect(await people(f)).toEqual(BOTH);
  });

  test("take one saved guest for the row that fits them, whichever comes first", async () => {
    const f = await setup();
    await importSheet(f, "traveller", HEADER, without(SECOND, PASSPORT));
    const { previewed } = await importSheet(
      f,
      "traveller",
      HEADER,
      without(FIRST, PASSPORT),
      without(SECOND, PASSPORT)
    );
    expect(previewed).toEqual(["create", "update"]);
    expect(await people(f)).toEqual([BOTH[1], BOTH[0]]);
  });

  test.each([
    ["with passport numbers", FIRST, SECOND],
    ["without them", without(FIRST, PASSPORT), without(SECOND, PASSPORT)],
  ])("far apart on a long sheet stay two people, %s", async (_case, first, second) => {
    const f = await setup();
    const others = Array.from({ length: 50 }, (_, index) => [
      "Guest",
      `Number ${String.fromCharCode(65 + (index % 26))}${String.fromCharCode(65 + Math.floor(index / 26))}`,
      "",
      "",
      "",
      "VEG",
    ]);
    const { jobCardId } = f;
    const upload = async (food: string) => {
      const guests = others.map((cells) => withCell(cells, 5, food));
      const batches = passengerImportBatches(
        rowsOfSheet("traveller", HEADER, first, ...guests, second)
      );
      expect(batches.map(({ otherRows }) => otherRows.length)).toEqual([1, 1]);
      const counts: number[][] = [];
      for (const batch of batches) {
        // biome-ignore lint/performance/noAwaitInLoops: the import window sends them in order.
        const { created, updated } = await f.ops.action(
          api.crm.importActions.commitPassengerImport,
          { ...batch, jobCardId }
        );
        counts.push([created, updated]);
      }
      return counts;
    };
    expect(await upload("VEG")).toEqual([
      [50, 0],
      [2, 0],
    ]);
    const named = async () => (await people(f)).filter(([phone]) => phone);
    expect(await named()).toEqual(BOTH);
    expect(await upload("JAIN")).toEqual([
      [0, 50],
      [0, 2],
    ]);
    expect(await named()).toEqual(BOTH);
  });
});

test("the only guest of a name takes a new phone or a corrected birth date", async () => {
  const f = await setup();
  await importSheet(f, "traveller", HEADER, without(FIRST, PASSPORT));
  const newPhone = withCell(without(FIRST, PASSPORT), PHONE, "9811100009");
  expect((await importSheet(f, "traveller", HEADER, newPhone)).previewed).toEqual(["update"]);
  const newDate = withCell(newPhone, DOB, "12/06/1981");
  expect((await importSheet(f, "traveller", HEADER, newDate)).previewed).toEqual(["update"]);
  expect(await people(f)).toEqual([["9811100009", "Jain"]]);
});

test("a new passport of the same name and birth date is the same guest", async () => {
  const f = await setup();
  await importSheet(f, "traveller", HEADER, FIRST);
  const renewed = withCell(without(FIRST, PHONE), PASSPORT, "P7000001");
  expect((await importSheet(f, "traveller", HEADER, renewed)).previewed).toEqual(["update"]);
  expect(await travellersOf(f)).toHaveLength(1);
});

describe("uploading the same sheet again", () => {
  const rows = [FIRST, ["Shah", "Ravi", "01/02/1975", "9811100003", "P1000003", "VEG"]];

  test("brings back the guests staff deleted since when the person uploading adds them", async () => {
    const f = await setup();
    await importSheet(f, "traveller", HEADER, ...rows);
    const [amit] = await travellersOf(f);
    await f.ops.mutation(api.crm.travellers.removeMany, { travellerIds: [amit._id] });
    const one = await importSheetChoosing(f, takeSheet, "traveller", HEADER, ...rows);
    expect(one.previewed).toEqual(["refuse", "update"]);
    expect(one.result).toMatchObject({ completed: true, created: 1, failed: 0, updated: 1 });
    expect(await travellersOf(f)).toHaveLength(2);

    const travellerIds = (await travellersOf(f)).map(({ _id }) => _id);
    await f.ops.mutation(api.crm.travellers.removeMany, { travellerIds });
    const both = await importSheetChoosing(f, takeSheet, "traveller", HEADER, ...rows);
    expect(both.result).toMatchObject({ completed: true, created: 2, failed: 0, updated: 0 });
    expect(await travellersOf(f)).toHaveLength(2);
  });

  test("writes nothing when a request comes twice", async () => {
    const f = await setup();
    const first = await importSheet(f, "traveller", HEADER, ...rows);
    expect(first.result).toMatchObject({ created: 2, updated: 0 });
    const before = await travellersOf(f);
    expect((await importSheet(f, "traveller", HEADER, ...rows)).result).toMatchObject({
      created: 2,
      updated: 0,
    });
    expect(await travellersOf(f)).toEqual(before);
  });
});

describe("two new guests sharing a passport number in one sheet", () => {
  const PASSENGER = ["WILLING TO GO", "Name As per Govt. ID Proof", "Passport no "];
  const BOB = ["CONFIRMED", "OTHER BOB", "X0000001"];
  const ANNA = ["CONFIRMED", "ERIKSSON ANNA", "X000 0001"];

  test("never collapse into one guest or rename the first to the second", async () => {
    const f = await setup();
    // The window lists the second as a duplicate, however the number is written.
    const window = await importSheet(f, "passenger", PASSENGER, BOB, ANNA);
    expect(window.previewed).toEqual(["create"]);
    expect((await travellersOf(f)).map(({ fullName }) => fullName)).toEqual(["OTHER BOB"]);

    // A window of before sends both.
    const [bobRow] = rowsOfSheet("passenger", PASSENGER, BOB);
    const [annaRow] = rowsOfSheet("passenger", PASSENGER, ANNA);
    const both = await setup();
    const result = await both.ops.action(api.crm.importActions.commitPassengerImport, {
      jobCardId: both.jobCardId,
      rows: [bobRow, { ...annaRow, id: "second", sourceRowNumber: 3 }],
    });
    expect(result).toMatchObject({ created: 2, failed: 0, updated: 0 });
    const guests = await travellersOf(both);
    expect(guests.map(({ fullName }) => fullName).sort()).toEqual(["ERIKSSON ANNA", "OTHER BOB"]);
    const bob = guests.find(({ fullName }) => fullName === "OTHER BOB");
    expect(bob?.passportStatus).toBe("Received");
    expect(
      (await passportsOf(both)).filter((details) => details.travellerId === bob?._id)
    ).toHaveLength(1);
  });

  test("creates the same two guests for a blank and a numbered passport row in either order", async () => {
    const header = [
      "WILLING TO GO",
      "Name As per Govt. ID Proof",
      "Date of Birth",
      "Contact No.",
      "Passport no ",
    ];
    const blank = ["CONFIRMED", "RAVI SHAH", "12/06/1980", "9811100001", ""];
    const numbered = ["CONFIRMED", "RAVI SHAH", "12/06/1980", "9811100001", "Z1234567"];
    const run = async (...cells: string[][]) => {
      const f = await setup();
      const { result } = await importSheet(f, "passenger", header, ...cells);
      expect(result).toMatchObject({ created: 2, failed: 0, updated: 0 });
      const [guests, details] = await Promise.all([travellersOf(f), passportsOf(f)]);
      return guests
        .map(({ _id, fullName, importKey, passportStatus }) => ({
          details: details
            .filter((record) => record.travellerId === _id)
            .map(({ lastFour, passportNumberHash }) => ({ lastFour, passportNumberHash })),
          fullName,
          importKey,
          passportStatus,
        }))
        .sort((left, right) => String(left.importKey).localeCompare(String(right.importKey)));
    };
    const [blankFirst, passportFirst] = await Promise.all([
      run(blank, numbered),
      run(numbered, blank),
    ]);
    expect(blankFirst).toEqual(passportFirst);
    expect(new Set(blankFirst.map(({ importKey }) => importKey))).toEqual(
      new Set(["passport:Z1234567", "ravi-shah|1980-06-12|9811100001"].map(keyedHash))
    );
  });
});
