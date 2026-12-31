import { createHash } from "node:crypto";
import type { FunctionReturnType } from "convex/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../../../convex/_generated/api";
import { preparePassengerRows } from "../../../convex/crm/importRows";
import {
  afterStoppedRebuild,
  commitRows,
  type Harness,
  importOne,
  previewRows,
  setup,
  sheetRow,
  travellersOf,
} from "../../../test-helpers/passengerImportHarness";
import { importSheet } from "../../../test-helpers/passengerImportSheets";

/**
 * Guests saved before numbers and import keys were keyed, before, half way through and after the
 * rebuild. They are stored as the code of then stored them. Everybody is made up.
 */
const SECRET = "synthetic-migration-secret";
const plain = (text: string) => createHash("sha256").update(text).digest("hex");
beforeEach(() => {
  vi.stubEnv("ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));
  vi.stubEnv("MIGRATION_SECRET", SECRET);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

type Page = FunctionReturnType<typeof internal.crm.personalHashRebuild.rebuild>;
type Stage = NonNullable<Page["next"]>["stage"];

/** Runs the rebuild to its end, or until it comes to a stage. */
async function rebuild(f: Harness, untilStage?: Stage) {
  let at: Page["next"] | undefined;
  while (at !== null && !(untilStage && at?.stage === untilStage)) {
    // biome-ignore lint/performance/noAwaitInLoops: each page starts where the last one ended.
    const answer: Page = await f.t.mutation(internal.crm.personalHashRebuild.rebuild, {
      at,
      secret: SECRET,
    });
    at = answer.next;
  }
}

const MEERA = { ...sheetRow("RAO", "MEERA"), importKey: "rao meera|1990-01-02" };

test("A renamed guest is found by the key of an old import, before the rebuild", async () => {
  const f = await setup({ fullName: "RAO MEERA KUMARI", importKey: MEERA.importKey });
  expect(await importOne(f, MEERA)).toEqual({ action: "update", created: 0, updated: 1 });
  expect(await travellersOf(f)).toHaveLength(1);
});

test("The same sheet still imports after an import that came before the rebuild", async () => {
  const f = await setup({ fullName: "RAO MEERA KUMARI", importKey: MEERA.importKey });
  await commitRows(f, [MEERA]);
  await rebuild(f);
  const changed = { ...MEERA, foodPreference: "Veg" as const, id: "Passport:again" };
  const again = await commitRows(f, [changed]);
  expect({ errors: again.batches.flatMap(({ errors }) => errors), failed: again.failed }).toEqual({
    errors: [],
    failed: 0,
  });
  expect(await travellersOf(f)).toHaveLength(1);
});

test("Two old guests of one name are told apart by their keys, before the rebuild", async () => {
  const other = "rao meera|1961-05-06";
  const f = await setup(
    { fullName: "RAO MEERA", importKey: MEERA.importKey },
    { fullName: "RAO MEERA", importKey: other }
  );
  const rows = await previewRows(f, [
    MEERA,
    { ...MEERA, id: "Passport:2", importKey: other, sourceRowNumber: 3 },
  ]);
  expect(rows.map(({ action, travellerId }) => [action, travellerId])).toEqual([
    ["update", f.ids[0]],
    ["update", f.ids[1]],
  ]);
});

test("Two old guests of one name are told apart after the rebuild", async () => {
  const other = "rao meera|1961-05-06";
  const f = await setup(
    { fullName: "RAO MEERA", importKey: MEERA.importKey },
    { fullName: "RAO MEERA", importKey: other }
  );
  await rebuild(f);
  const rows = await previewRows(f, [
    MEERA,
    { ...MEERA, id: "Passport:2", importKey: other, sourceRowNumber: 3 },
  ]);
  expect(rows.map(({ travellerId }) => travellerId)).toEqual(f.ids);
});

test("A guest of another group is not added again by an old plain hash, before the rebuild", async () => {
  const f = await setup({
    check: { passportNumberHash: plain("X0000001") },
    fullName: "OTHER BOB",
    number: "X0000001",
  });
  // The save step alone: the preview shows a group's tour manager nobody, so it says "create".
  const access = await f.ops.query(api.crm.staff.getMyPortalAccess, {});
  const [row] = preparePassengerRows([sheetRow("OTHER", "BOB", "X0000001")]);
  if (!(access && row)) {
    throw new Error("expected access and a row");
  }
  await expect(
    f.t.mutation(internal.crm.imports.commitPassengerImportRow, {
      access,
      jobCardId: f.jobCardId,
      matchDecision: { action: "create" },
      row,
    })
  ).rejects.toThrow();
  expect(await travellersOf(f)).toHaveLength(1);
});

test("A name in another script does not leave the birth date in the import key", async () => {
  const f = await setup();
  const header = ["SURNAME", "GIVEN NAME", "Date of Birth As per passport", "Contact Number"];
  await importSheet(f, "traveller", header, ["राव", "मीरा", "02/01/1990", ""]);
  const [guest] = await travellersOf(f);
  expect(guest?.importKey).not.toContain("1990");
});

test("Half way (passports done, guests not) numbers and keys still find the guest", async () => {
  const f = await setup(
    {
      check: { passportNumberHash: plain("X0000001") },
      fullName: "OTHER BOB",
      importKey: "passport:X0000001",
      number: "X0000001",
    },
    { fullName: "RAO MEERA KUMARI", importKey: MEERA.importKey }
  );
  await rebuild(f, "guests");
  await afterStoppedRebuild(f);
  expect(await importOne(f, sheetRow("NEW", "NAME", "X0000001"))).toMatchObject({ updated: 1 });
  expect(await importOne(f, MEERA)).toMatchObject({ created: 0, updated: 1 });
});
