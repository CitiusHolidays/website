import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  commitRows,
  installImportEncryptionKey,
  KNOWN_NUMBER,
  passportsOf,
  setup,
  sheetRow,
  travellersOf,
} from "../../../test-helpers/passengerImportHarness";

installImportEncryptionKey();
beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2027-01-04T06:00:00Z"), toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

/** The scan clean up waits 14 days after somebody was changed, so a sheet that changes nothing must not count. */
test("the same sheet once more changes nobody's time; one with another phone does", async () => {
  const f = await setup();
  const rows = [
    { ...sheetRow("SYNTHETIC", "ONE", KNOWN_NUMBER), contactNo: "9000000001" },
    { ...sheetRow("SYNTHETIC", "TWO"), sourceRowNumber: 3 },
  ];
  const times = async () => ({
    passports: (await passportsOf(f)).map(({ updatedAt }) => updatedAt),
    people: (await travellersOf(f)).map(({ updatedAt }) => updatedAt),
  });
  await commitRows(f, rows);
  // The second time a new guest's row is completed; from then on nothing is new.
  await commitRows(f, rows);
  const before = await times();
  expect(before.people).toHaveLength(2);
  vi.setSystemTime(Date.now() + 86_400_000);
  await commitRows(f, rows);
  expect(await times()).toEqual(before);
  await commitRows(f, [{ ...rows[0], contactNo: "9000000002" }, rows[1]]);
  const after = await times();
  expect(after.people[0]).toBeGreaterThan(before.people[0]);
  expect(after.people[1]).toBe(before.people[1]);
});
