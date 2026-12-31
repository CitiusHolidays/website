import type { FunctionArgs } from "convex/server";
import { expect, test } from "vitest";
import {
  type Harness,
  installImportEncryptionKey,
  passportsOf,
  type SheetRow,
  setup,
  sheetRow,
  travellersOf,
} from "../../test-helpers/passengerImportHarness";
import { api } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { hashPassportNumber } from "../lib/passportPayloadCrypto";
import { CHANGED_SINCE_CHECK_MESSAGE } from "./importLateUpload";

/**
 * Somebody checks a sheet and uploads it later; others work on the Job Card in between. Nothing they
 * saved is overwritten unseen, and nothing is refused that did not change. Everybody is made up.
 */
installImportEncryptionKey();

type Request = FunctionArgs<typeof api.crm.importActions.commitPassengerImport>;
type Row = Request["rows"][number];
const NUMBER = "Q1112223";
/** A row of a traveller master, which writes a guest's own fields as well as the passport. */
const masterRow = (surname: string, givenName: string, more: Partial<Row> = {}): Row => {
  const { number = "" } = more.passport ?? {};
  const row: SheetRow = sheetRow(surname, givenName, number);
  return {
    ...row,
    importKey: `${surname} ${givenName}|1990-01-02`,
    importKind: "traveller",
    ...more,
  };
};
const passport = (number: string) => ({
  dateOfBirth: "1990-01-02",
  expiryDate: "",
  issueDate: "",
  nationality: "",
  number,
});

let checks = 0;
/** One import window: the check now, and presses of the upload button whenever they come. */
async function openWindow(f: Harness, rows: Row[], choices?: Request["choices"]) {
  const preview = await f.ops.action(api.crm.importActions.previewPassengerImport, {
    jobCardId: f.jobCardId,
    rows,
  });
  checks += 1;
  const check = {
    id: `check-${checks}`,
    rows: preview.rows.map(({ check: seen, id, travellerId }) => ({ id, seen, travellerId })),
  };
  const press = (sent = rows) =>
    f.ops.action(api.crm.importActions.commitPassengerImport, {
      check,
      choices,
      jobCardId: f.jobCardId,
      rows: sent,
    });
  return { press, preview: preview.rows };
}
const uploadNow = async (f: Harness, rows: Row[]) => (await openWindow(f, rows)).press();
const change = (f: Harness, guest: Doc<"travellers">, fields: Partial<Doc<"travellers">>) =>
  f.t.run((ctx) => ctx.db.patch("travellers", guest._id, fields));
const only = async (f: Harness) => {
  const [guest] = await travellersOf(f);
  if (!guest) {
    throw new Error("expected a guest");
  }
  return guest;
};
const receiptsOf = (f: Harness) =>
  f.t.run(async (ctx) => JSON.stringify(await ctx.db.query("crmImportBatches").collect()));

test("The number was saved for somebody else meanwhile: the row is refused, the others go on", async () => {
  const f = await setup();
  const mine = await openWindow(f, [
    masterRow("SAMPLE", "ONE", { passport: passport(NUMBER) }),
    { ...masterRow("SAMPLE", "TWO"), sourceRowNumber: 3 },
  ]);
  await uploadNow(f, [masterRow("OTHER", "PERSON", { passport: passport(NUMBER) })]);

  const late = await mine.press();
  expect(late).toMatchObject({ created: 1, failed: 1, updated: 0 });
  expect(late.rowResults[0]).toMatchObject({
    disposition: "failed",
    fullName: "SAMPLE ONE",
    message:
      "Passport ****2223 was saved for OTHER PERSON after you checked this sheet, so the row was not saved. Find out whose passport it is, correct the sheet or that guest, then import again.",
  });
  expect((await travellersOf(f)).map(({ fullName }) => fullName)).toEqual([
    "OTHER PERSON",
    "SAMPLE TWO",
  ]);
  // What is stored of the refusal names nobody, and the request sent again is refused again.
  const stored = await receiptsOf(f);
  expect(stored).toContain(CHANGED_SINCE_CHECK_MESSAGE);
  expect(stored).not.toContain("OTHER PERSON");
  expect(await mine.press()).toMatchObject({ failed: 1 });
  expect(await travellersOf(f)).toHaveLength(2);
});

test("The guest who was shown was renamed meanwhile, by another sheet or by hand", async () => {
  for (const how of ["sheet", "hand"]) {
    const f = await setup();
    await uploadNow(f, [masterRow("SAMPLE", "ONE", { passport: passport(NUMBER) })]);
    const mine = await openWindow(f, [masterRow("SAMPLE", "ONEE", { passport: passport(NUMBER) })]);
    if (how === "sheet") {
      await uploadNow(f, [masterRow("OTHER", "PERSON", { passport: passport(NUMBER) })]);
    } else {
      const names = { fullName: "OTHER PERSON", givenName: "PERSON", surname: "OTHER" };
      await change(f, await only(f), names);
    }
    const late = await mine.press();
    expect(late.rowResults).toMatchObject([
      { disposition: "failed", message: expect.stringContaining("was saved for OTHER PERSON") },
    ]);
    expect(await only(f)).toMatchObject({ fullName: "OTHER PERSON" });
  }
});

test("A value that another upload or staff gave since stays, and the report says so", async () => {
  const f = await setup();
  await uploadNow(f, [masterRow("SAMPLE", "ONE", { contactNo: "9000000001", travelHub: "Delhi" })]);
  const mine = await openWindow(f, [
    masterRow("SAMPLE", "ONE", { contactNo: "9000000002", travelHub: "Mumbai" }),
  ]);
  expect(mine.preview[0]?.changes?.map(({ field }) => field)).toEqual(["contactNo", "travelHub"]);
  await uploadNow(f, [masterRow("SAMPLE", "ONE", { contactNo: "9000000003" })]);
  const late = await mine.press();
  expect(late.rowResults).toMatchObject([
    {
      disposition: "updated",
      message: "Kept, because it changed on the Job Card after the check: phone.",
    },
  ]);
  expect(await only(f)).toMatchObject({ contactNo: "9000000003", travelHub: "Mumbai" });
});

test("A value that staff emptied since is not filled in again", async () => {
  const f = await setup();
  await uploadNow(f, [masterRow("SAMPLE", "ONE", { contactNo: "9000000001" })]);
  const mine = await openWindow(f, [masterRow("SAMPLE", "ONE", { contactNo: "9000000001" })]);
  await change(f, await only(f), { contactNo: "" });
  await mine.press();
  expect(await only(f)).toMatchObject({ contactNo: "" });
});

test("The guest got another passport number meanwhile", async () => {
  const f = await setup();
  await uploadNow(f, [masterRow("SAMPLE", "ONE")]);
  const mine = await openWindow(f, [masterRow("SAMPLE", "ONE", { passport: passport(NUMBER) })]);
  await uploadNow(f, [masterRow("SAMPLE", "ONE", { passport: passport("R4445556") })]);
  const late = await mine.press();
  expect(late).toMatchObject({ failed: 1, updated: 0 });
  const saved = await passportsOf(f);
  expect(saved.map(({ passportNumberHash }) => passportNumberHash)).toEqual([
    await hashPassportNumber("R4445556"),
  ]);
});

test("The guest was added, deleted or moved to another Job Card meanwhile", async () => {
  const added = await setup();
  const first = await openWindow(added, [masterRow("SAMPLE", "ONE", { contactNo: "9000000001" })]);
  await uploadNow(added, [masterRow("SAMPLE", "ONE", { contactNo: "9000000002" })]);
  expect((await first.press()).rowResults).toMatchObject([
    {
      message: expect.stringContaining("SAMPLE ONE was added to this Job Card with other details"),
    },
  ]);
  expect(await only(added)).toMatchObject({ contactNo: "9000000002" });

  for (const how of ["deleted from", "moved to another"]) {
    const f = await setup({ fullName: "SAMPLE ONE", givenName: "ONE", surname: "SAMPLE" });
    const mine = await openWindow(f, [masterRow("SAMPLE", "ONE")]);
    const guest = await only(f);
    await f.t.run(async (ctx) => {
      const elsewhere = (await ctx.db.query("jobCards").collect()).find(
        ({ _id }) => _id !== f.jobCardId
      );
      if (how === "deleted from") {
        await ctx.db.delete("travellers", guest._id);
      } else if (elsewhere) {
        await ctx.db.patch("travellers", guest._id, { jobCardId: elsewhere._id });
      }
    });
    expect((await mine.press()).rowResults).toMatchObject([
      { disposition: "failed", message: expect.stringContaining(how) },
    ]);
    expect(await travellersOf(f)).toEqual([]);
  }
});

test("A guest marked not travelling meanwhile stays so, and the report says it", async () => {
  const f = await setup();
  await uploadNow(f, [masterRow("SAMPLE", "ONE", { contactNo: "9000000001" })]);
  const mine = await openWindow(f, [masterRow("SAMPLE", "ONE", { contactNo: "9000000002" })]);
  await change(f, await only(f), { cancellation: true });
  expect((await mine.press()).rowResults).toMatchObject([
    { message: expect.stringContaining("This guest is cancelled on the Job Card and stays so.") },
  ]);
  expect(await only(f)).toMatchObject({ cancellation: true });
});

test("Nothing is refused when nothing changed, when the press is repeated, or for two of one sheet", async () => {
  const f = await setup();
  const one = masterRow("SAMPLE", "ONE", {
    contactNo: "9000000001",
    passport: passport(NUMBER),
  });
  const rows = [one, { ...masterRow("SAMPLE", "TWO"), sourceRowNumber: 3 }];
  const [mine, colleague] = await Promise.all([openWindow(f, rows), openWindow(f, rows)]);
  expect(await mine.press()).toMatchObject({ created: 2, failed: 0 });
  // The answer got lost, and the same window is pressed again.
  expect(await mine.press()).toMatchObject({ failed: 0 });
  // A colleague had checked the same sheet, and says nothing new.
  const same = await colleague.press();
  expect(same).toMatchObject({ failed: 0 });
  expect(await travellersOf(f)).toHaveLength(2);
  // Work that has nothing to do with the sheet is no reason either.
  const again = await openWindow(f, [{ ...one, contactNo: "9000000009" }]);
  await change(f, await only(f), { callingStatus: "Done", updatedAt: Date.now() + 5 });
  expect(await again.press()).toMatchObject({ failed: 0, updated: 1 });
  expect(await only(f)).toMatchObject({ contactNo: "9000000009" });
});

test("An upload meets the guests of its own earlier rows, and goes on", async () => {
  const f = await setup();
  const first = masterRow("SAMPLE", "ONE", { passport: passport(NUMBER) });
  const second = masterRow("SAMPLE", "ONE", {
    contactNo: "9000000001",
    id: "Passport:again",
    importKey: `passport:${NUMBER}`,
    passport: passport(NUMBER),
    sourceRowNumber: 3,
    travelHub: "Delhi",
  });
  const mine = await openWindow(f, [first, second]);
  expect(await mine.press([first])).toMatchObject({ created: 1, failed: 0 });
  expect(await mine.press([second])).toMatchObject({ failed: 0, updated: 1 });
  expect(await only(f)).toMatchObject({ contactNo: "9000000001", travelHub: "Delhi" });
});

test("The sheet's value that was chosen over a shown one is not taken over a later one", async () => {
  const f = await setup();
  await uploadNow(f, [masterRow("SAMPLE", "ONE", { contactNo: "9000000001" })]);
  await change(f, await only(f), { contactNo: "9111111111" });
  const row = masterRow("SAMPLE", "ONE", { contactNo: "9000000002" });
  const { preview } = await openWindow(f, [row]);
  const [difference] = preview[0]?.differences ?? [];
  const mine = await openWindow(f, [row], {
    [row.id]: { takeSheet: { contactNo: difference?.seen ?? "" } },
  });
  await change(f, await only(f), { contactNo: "9222222222" });
  await mine.press();
  expect(await only(f)).toMatchObject({ contactNo: "9222222222" });
});
