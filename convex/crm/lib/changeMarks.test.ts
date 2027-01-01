import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { MARKED_FIELDS } from "./changeMarks";

const CONVEX_ROOT = join(import.meta.dir, "../..");
const TEST_FILE = /\.(?:test|fixture|integration)\.ts$/;
/** A write to a traveller that does not go through `lib/e2eOwnership`, which marks by itself. */
const RAW_WRITE =
  /db\s*\.(?:patch|replace)\(\s*"travellers",\s*[^,]+,\s*(withChangeMarks\(|[^;]*?;)/g;
/** What a marked field is called on the row. */
const NAMES = MARKED_FIELDS.flatMap((field) => {
  const names = { going: ["cancellation", "lastMinuteDrop"], room: ["hotelAllocation"] };
  return field === "going" || field === "room" ? names[field] : [field];
});

/** Raw writes in files that name such a field for another reason, each looked at. */
const REVIEWED = new Map([
  ["crm/passport.ts", "Writes the expiry date only."],
  ["crm/personalHashRebuild.ts", "Writes the fingerprints of a sheet only."],
  ["crm/personalHashWayBack.ts", "Writes the fingerprints of a sheet only."],
  ["crm/retention/passportScans.ts", "Clears what is known of a deleted passport."],
  ["crm/retention/travellers.ts", "Anonymises the guest and removes the marks with it."],
  ["crm/tripCounts.ts", "Writes the marks of the passport counts only."],
  ["crm/visa.ts", "Is refused: the guest of this visa record is gone."],
  ["migrations.ts", "Spells the kinds of room the new way, before there were marks."],
]);

test("No write of a marked field of a traveller goes past the one place that leaves a mark", () => {
  const files = readdirSync(CONVEX_ROOT, { recursive: true })
    .map(String)
    .filter((path) => path.endsWith(".ts") && !TEST_FILE.test(path));
  const found = files.flatMap((path) => {
    const source = readFileSync(join(CONVEX_ROOT, path), "utf8");
    const raw = [...source.matchAll(RAW_WRITE)].filter(([, write]) => write !== "withChangeMarks(");
    const names = NAMES.filter((name) => new RegExp(`\\b${name}\\b`).test(source));
    return raw.length > 0 && names.length > 0 ? [path] : [];
  });
  expect(found.filter((path) => !REVIEWED.has(path))).toEqual([]);
});
