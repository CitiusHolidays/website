import { expect, test } from "bun:test";
import { join, resolve } from "node:path";
import { fromPartial } from "@total-typescript/shoehorn";
import type { Doc } from "../../convex/_generated/dataModel";
import type { MutationCtx } from "../../convex/_generated/server";
import { isStillOf, startPress, withChangeMarks } from "../../convex/crm/lib/changeMarks";
import { gaps, tableTypesOf, type ValueType, wayBackTables } from "./way-back-schema";

type Traveller = Doc<"travellers">;

/** Independent review: the way back branch itself (WAY_BACK=its folder), not the list kept of it. */
const folder = process.env.WAY_BACK ?? "";

test.skipIf(!folder)("the branch for the way back takes what this version writes", async () => {
  const [here, there] = [
    await tableTypesOf(join(import.meta.dir, "../..")),
    await tableTypesOf(folder),
  ];
  const refused = Object.entries(here).flatMap(([name, type]) =>
    there[name] ? gaps(type, there[name], name) : []
  );
  expect(refused.filter((line) => !line.includes("controlKeys"))).toEqual([]);
});

test.skipIf(!folder)("the list is that of the branch", async () => {
  const there = await tableTypesOf(folder);
  const differs = Object.entries(wayBackTables()).flatMap(([name, type]) =>
    there[name] ? gaps(type, there[name], name) : [`${name} is not in the branch`]
  );
  expect(differs).toEqual([]);
});

test.skipIf(!folder)(
  "it knows which press changed a value last, and has no list of room runs",
  async () => {
    const [here, there] = [
      await tableTypesOf(join(import.meta.dir, "../..")),
      await tableTypesOf(folder),
    ];
    const fieldsOf = (type?: ValueType) => (type?.type === "object" ? Object.keys(type.value) : []);
    expect(fieldsOf(here.travellers)).toContain("lastChanges");
    expect(fieldsOf(there.travellers)).toContain("lastChanges");
    expect(fieldsOf(here.roomFillRuns)).toContain("undonePeople");
    // Convex keeps a table that a version does not name, whatever its rows hold.
    expect(there.roomFillRuns).toBeUndefined();
  }
);

/** What the way back branch does to a row when somebody changes a value there. */
type WithoutOldMarks = (before: Traveller, patch: Partial<Traveller>) => Partial<Traveller>;

test.skipIf(!folder)(
  "a press from before the way back takes nothing away that was chosen there",
  async () => {
    const { withoutOldMarks }: { withoutOldMarks: WithoutOldMarks } = await import(
      join(resolve(folder), "convex/crm/lib/laterRelease.ts")
    );
    const saved = fromPartial<Traveller>({
      _id: "travellers_1",
      foodPreference: "Veg",
      roomType: "Twin",
    });
    const ctx = fromPartial<MutationCtx>({});
    const press = startPress(ctx);
    const pressed = {
      ...saved,
      ...withChangeMarks(ctx, saved, { foodPreference: "Jain", roomType: "Single" }),
    };
    const canTakeBack = (row: Traveller) =>
      [isStillOf(row, "foodPreference", press), isStillOf(row, "roomType", press)].map(Boolean);
    expect(canTakeBack(pressed)).toEqual([true, true]);
    // On the way back version: something else, another food, and back to the very value of the press.
    const change = (row: Traveller, edit: Partial<Traveller>): Traveller => ({
      ...row,
      ...withoutOldMarks(row, edit),
    });
    const seated = change(pressed, { specialRequests: "Window" });
    const there = change(change(seated, { foodPreference: "Veg" }), { foodPreference: "Jain" });
    expect(there.foodPreference).toBe("Jain");
    expect(canTakeBack(there)).toEqual([false, true]);
  }
);
