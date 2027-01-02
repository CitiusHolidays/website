import { fromAny } from "@total-typescript/shoehorn";
import { type FunctionReference, makeFunctionReference } from "convex/server";
import type { Value } from "convex/values";
import {
  isRuntimeBoolean,
  isRuntimeFunction,
  isRuntimeNumber,
  isRuntimeObject,
  isRuntimeString,
} from "../lib/runtimeValues";
import { modules } from "../test.setup";
import type { Inputs } from "./calls.fixture";

export type Kind = "action" | "mutation" | "query";
/** The methods and context functions of convex-test are typed by the function they are given. */
type Ask = (reference: FunctionReference<Kind>, args: Inputs) => Promise<Value>;

/** A validator as Convex exports it. */
type Expected =
  | { type: "any" | "bigint" | "boolean" | "bytes" | "null" | "number" | "record" | "string" }
  | { tableName: string; type: "id" }
  | { type: "array"; value: Expected }
  | { type: "literal"; value: Value }
  | { type: "object"; value: Record<string, { fieldType: Expected; optional: boolean }> }
  | { type: "union"; value: Expected[] };

export interface BackendFunction {
  args: Expected;
  id: string;
  isPublic: boolean;
  kind: Kind;
}

interface Registered {
  exportArgs?: () => string;
  isAction?: boolean;
  isMutation?: boolean;
  isPublic?: boolean;
  isQuery?: boolean;
}

const NOT_FUNCTIONS = /_generated|betterAuth|\.fixture\.|\.config\.|test\.setup|testSupport/;
const FILE_PARTS = /^\.\/|\.[jt]s$/g;

function kindOf({ isMutation, isQuery }: Registered): Kind {
  if (isQuery) {
    return "query";
  }
  return isMutation ? "mutation" : "action";
}

/** Every function the backend registers, read from the code itself. */
export async function everyFunction(): Promise<BackendFunction[]> {
  const files = Object.entries(modules).filter(([path]) => !NOT_FUNCTIONS.test(path));
  const found = await Promise.all(
    files.map(async ([path, load]) => {
      const exported = fromAny<Record<string, Registered | undefined>, unknown>(await load());
      return Object.entries(exported).flatMap(([name, value]): BackendFunction[] => {
        const args = isRuntimeFunction(value?.exportArgs) ? value.exportArgs() : null;
        // The generated `api` object answers any name with something, but never with text.
        return value && isRuntimeString(args)
          ? [
              {
                args: JSON.parse(args),
                id: `${path.replace(FILE_PARTS, "")}:${name}`,
                isPublic: value.isPublic === true,
                kind: kindOf(value),
              },
            ]
          : [];
      });
    })
  );
  return found.flat().sort((left, right) => (left.id < right.id ? -1 : 1));
}

/** Calls a function that is only known by its name, through the method of its kind. */
export const ask = <Method>(method: Method, id: string, args: Inputs) =>
  fromAny<Ask, Method>(method)(makeFunctionReference<Kind>(id), args);

export const takesInputs = ({ args }: BackendFunction) =>
  args.type === "object" && Object.keys(args.value).length > 0;

/** The simplest value that a validator accepts. */
function simplest(expected: Expected): Value {
  switch (expected.type) {
    case "array":
      return [];
    case "bigint":
      return BigInt(1);
    case "boolean":
      return true;
    case "bytes":
      return new ArrayBuffer(8);
    case "literal":
      return expected.value;
    case "null":
      return null;
    case "number":
      return 1;
    case "object":
      return requiredInputs(expected, {});
    case "any":
    case "record":
      return {};
    case "union":
      return simplest(expected.value[0]);
    default:
      return "made-up";
  }
}

function accepts(expected: Expected, value: Value | undefined): boolean {
  switch (expected.type) {
    case "any":
      return true;
    case "array":
      return Array.isArray(value);
    case "boolean":
      return isRuntimeBoolean(value);
    case "id":
      return isRuntimeString(value) && value.endsWith(expected.tableName);
    case "literal":
      return expected.value === value;
    case "null":
      return value === null;
    case "number":
      return isRuntimeNumber(value);
    case "object":
    case "record":
      return isRuntimeObject(value) && !Array.isArray(value);
    case "string":
      return isRuntimeString(value);
    case "union":
      return expected.value.some((option) => accepts(option, value));
    default:
      return value instanceof ArrayBuffer;
  }
}

/** What the function requires: the usual value of each name, or the simplest one of its type. */
function requiredInputs(expected: Expected, usual: Inputs) {
  const given: Inputs = {};
  if (expected.type === "object") {
    for (const [name, { fieldType, optional }] of Object.entries(expected.value)) {
      if (!optional) {
        given[name] =
          name in usual && accepts(fieldType, usual[name]) ? usual[name] : simplest(fieldType);
      }
    }
  }
  return given;
}

export const inputsFor = (called: BackendFunction, usual: Inputs, special: Inputs): Inputs => ({
  ...requiredInputs(called.args, usual),
  ...special,
});
