import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { gaps, tableTypesOf, type ValueType, wayBackTables } from "./way-back-schema";

/** Values the new version could name there by its types, and never writes. */
const NEVER_WRITTEN = [
  'notificationEmailOutbox.controlKeys[] does not take {"type":"literal","value":"files.trip_passports"}',
  'notificationEmailOutbox.controlKeys[] does not take {"type":"literal","value":"operations.automatic_rooms"}',
];

describe("The way back from the Operations release", () => {
  test("its database takes every row this version writes to a table both have", async () => {
    const wayBack = wayBackTables();
    const tables = await tableTypesOf(join(import.meta.dir, "../.."));
    // Tables only this version has need nothing: Convex keeps tables that a version does not name.
    const refused = Object.entries(tables).flatMap(([name, type]) =>
      wayBack[name] ? gaps(type, wayBack[name], name) : []
    );
    expect(refused.sort()).toEqual(NEVER_WRITTEN);
  });

  test("this version's database takes every row the way back writes, to go forward again", async () => {
    const tables = await tableTypesOf(join(import.meta.dir, "../.."));
    const refused = Object.entries(wayBackTables()).flatMap(([name, type]) =>
      tables[name] ? gaps(type, tables[name], name) : [`${name} is not known here`]
    );
    expect(refused).toEqual([]);
  });

  test("notices a new field, a new value and a field that may be missing", () => {
    const text: ValueType = { type: "string" };
    const row = (fields: Record<string, [ValueType, boolean]>): ValueType => ({
      type: "object",
      value: Object.fromEntries(
        Object.entries(fields).map(([name, [fieldType, optional]]) => [
          name,
          { fieldType, optional },
        ])
      ),
    });
    const word = (value: string): ValueType => ({ type: "literal", value });
    const there = row({
      name: [text, false],
      state: [{ type: "union", value: [word("a"), word("b")] }, false],
    });
    expect(gaps(there, there, "people")).toEqual([]);
    expect(
      gaps(
        row({
          mark: [text, true],
          name: [text, true],
          state: [{ type: "union", value: [word("a"), word("c")] }, false],
        }),
        there,
        "people"
      )
    ).toEqual([
      "people.mark is not known there",
      "people.name may not be missing there",
      'people.state does not take {"type":"literal","value":"c"}',
    ]);
  });
});
