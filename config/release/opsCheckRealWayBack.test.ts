import { expect, test } from "bun:test";
import { join } from "node:path";
import { gaps, tableTypesOf, wayBackTables } from "./way-back-schema";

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
