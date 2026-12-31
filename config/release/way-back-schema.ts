import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { isRuntimeString } from "../../src/lib/runtimeValues";

/**
 * Whether a database made for one version takes every row another version can write. The release of the
 * Operations area has a way back: today's version with a wider database, on a branch of its own.
 * `way-back-schema.txt` is what that database takes, so a field added here later cannot be forgotten
 * there. After widening that branch, write the file again:
 * `bun config/release/way-back-schema.ts <checkout of the way back>`
 */
export type ValueType =
  | { type: "any" | "bigint" | "boolean" | "bytes" | "null" | "number" | "string" }
  | { type: "array"; value: ValueType }
  | { type: "id"; tableName: string }
  | { type: "literal"; value: boolean | number | string }
  | { type: "object"; value: Record<string, FieldType> }
  | { type: "record"; keys: ValueType; values: FieldType }
  | { type: "union"; value: ValueType[] };
interface FieldType {
  fieldType: ValueType;
  optional: boolean;
}
export type TableTypes = Record<string, ValueType>;

const FILE = join(import.meta.dir, "way-back-schema.txt");

const optionsOf = (type: ValueType) => (type.type === "union" ? type.value : [type]);

function objectGaps(
  written: Record<string, FieldType>,
  taken: Record<string, FieldType>,
  path: string
) {
  const unknown = Object.entries(written).flatMap(([name, field]) => {
    const here = taken[name];
    if (!here) {
      return [`${path}.${name} is not known there`];
    }
    const absent =
      field.optional && !here.optional ? [`${path}.${name} may not be missing there`] : [];
    return [...absent, ...gaps(field.fieldType, here.fieldType, `${path}.${name}`)];
  });
  const missing = Object.entries(taken)
    .filter(([name, field]) => !(field.optional || written[name]))
    .map(([name]) => `${path}.${name} is needed there`);
  return [...unknown, ...missing];
}

const isWordInText = (written: ValueType, taken: ValueType) =>
  written.type === "literal" && taken.type === "string" && isRuntimeString(written.value);

/** What one kind of value has that the other does not take. */
function optionGaps(written: ValueType, taken: ValueType, path: string): string[] {
  if (taken.type === "any" || isWordInText(written, taken)) {
    return [];
  }
  if (written.type === "object" && taken.type === "object") {
    return objectGaps(written.value, taken.value, path);
  }
  if (written.type === "array" && taken.type === "array") {
    return gaps(written.value, taken.value, `${path}[]`);
  }
  if (written.type === "record" && taken.type === "record") {
    return [
      ...gaps(written.keys, taken.keys, `${path}{key}`),
      ...gaps(written.values.fieldType, taken.values.fieldType, `${path}{value}`),
    ];
  }
  return JSON.stringify(written) === JSON.stringify(taken)
    ? []
    : [`${path} does not take ${JSON.stringify(written)}`];
}

/** Everything `written` can hold and `taken` refuses, by path; empty when every value fits. */
export function gaps(written: ValueType, taken: ValueType, path: string): string[] {
  return optionsOf(written).flatMap((option) => {
    const tries = optionsOf(taken).map((other) => ({
      found: optionGaps(option, other, path),
      isAlike: other.type === option.type && option.type !== "literal",
    }));
    if (tries.some(({ found }) => found.length === 0)) {
      return [];
    }
    const alike = tries.filter(({ isAlike }) => isAlike);
    return alike.length === 1
      ? alike[0].found
      : [`${path} does not take ${JSON.stringify(option).slice(0, 200)}`];
  });
}

/** The tables of a checkout's `convex/schema.ts`. */
export async function tableTypesOf(checkout: string): Promise<TableTypes> {
  const { default: schema } = await import(join(resolve(checkout), "convex/schema.ts"));
  const exported: { tables?: { documentType: ValueType; tableName: string }[] } | null = JSON.parse(
    schema.export()
  );
  const tables = exported?.tables;
  if (!tables) {
    throw new Error("The schema of this checkout names no tables");
  }
  return Object.fromEntries(
    tables
      .map(({ documentType, tableName }) => [tableName, documentType] as const)
      .sort(([one], [other]) => one.localeCompare(other))
  );
}

/** What the way back takes: a table to a line, its name before the first space. */
export const wayBackTables = (): TableTypes =>
  Object.fromEntries(
    readFileSync(FILE, "utf8")
      .trimEnd()
      .split("\n")
      .map((line) => {
        const space = line.indexOf(" ");
        return [line.slice(0, space), JSON.parse(line.slice(space + 1))];
      })
  );

if (import.meta.main) {
  const tables = Object.entries(await tableTypesOf(process.argv[2] ?? ""));
  writeFileSync(FILE, tables.map(([name, type]) => `${name} ${JSON.stringify(type)}\n`).join(""));
}
