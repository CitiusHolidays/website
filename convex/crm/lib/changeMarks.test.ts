import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fromPartial } from "@total-typescript/shoehorn";
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import {
  canGoBack,
  choose,
  isStillOf,
  MARKED_FIELDS,
  pressesOf,
  startPress,
  startWayBack,
  withChangeMarks,
} from "./changeMarks";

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

type Guest = Doc<"travellers">;
const guest = (fields: Partial<Guest>) => fromPartial<Guest>({ _id: "guest", ...fields });
/** One write of one press, as the shared patch makes it. */
function saved(
  before: Guest,
  patch: Partial<Guest>,
  prepare: (ctx: MutationCtx) => void = (ctx) => startPress(ctx)
) {
  const ctx = fromPartial<MutationCtx>({});
  prepare(ctx);
  return { ...before, ...withChangeMarks(ctx, before, patch) };
}
const byPress = (id: string) => (ctx: MutationCtx) => startPress(ctx, id);

test("A value changed past the marks is nobody's press any more", () => {
  const pressed = saved(guest({ travelHub: "Delhi" }), { travelHub: "Pune" }, byPress("a"));
  expect(isStillOf(pressed, "travelHub", "a")?.had).toBe("Delhi");
  expect(pressesOf(pressed)).toEqual({ travelHub: "a" });
  // As the version on the way back writes it: without a mark.
  const changed = { ...pressed, travelHub: "Goa" };
  expect(isStillOf(changed, "travelHub", "a")).toBeNull();
  expect(pressesOf(changed)).toEqual({});
});

test("A group goes back past an automatic room, and not past a room staff gave", () => {
  const moved = saved(guest({}), fromPartial({ travelBatchId: "B" }), byPress("a"));
  const room = (isAutomatic: boolean) =>
    saved(moved, {}, (ctx) => {
      startPress(ctx);
      choose(ctx, moved._id, "room", { gave: "Room 1", had: "", isAutomatic });
    });
  expect(canGoBack(room(true), "travelBatchId", "a")?.had).toBe("");
  expect(canGoBack(room(false), "travelBatchId", "a")).toBeNull();
  // Taken back, the mark of the press goes with the automatic one above it.
  const back = saved(room(true), { travelBatchId: undefined }, (ctx) => startWayBack(ctx, "a"));
  expect(back.lastChanges).toBeUndefined();
});

test("Screens hear of no automatic press and of none that nobody named", () => {
  const placed = saved(guest({}), {}, (ctx) => {
    startPress(ctx);
    choose(ctx, guest({})._id, "roomType", { isAutomatic: true });
  });
  expect(placed.lastChanges?.roomType).toHaveLength(1);
  expect(pressesOf(placed)).toEqual({});
  expect(pressesOf(saved(guest({}), { travelHub: "Pune" }))).toEqual({});
});
