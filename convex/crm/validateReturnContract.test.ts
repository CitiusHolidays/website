import { describe, expect, test } from "bun:test";
import { v } from "convex/values";
import type { RuntimeValue } from "../lib/runtimeValues";
import {
  assertMatchesRegisteredReturnContract,
  assertMatchesReturnContract,
} from "./validateReturnContract";

/** Many backend tests trust this checker, so it must refuse each kind of wrong value itself. */
const BYTES = new ArrayBuffer(2);
const KINDS = {
  array: [v.array(v.string()), ["a"], "a", [1]],
  bigint: [v.int64(), 1n, 1],
  boolean: [v.boolean(), false, "false"],
  bytes: [v.bytes(), BYTES, "ab"],
  id: [v.id("staffUsers"), "k1", 1],
  literal: [v.literal("yes"), "yes", "no"],
  null: [v.null(), null, 0],
  number: [v.number(), 1, "1"],
  object: [
    v.object({ name: v.string(), note: v.optional(v.string()) }),
    { name: "a" },
    null,
    { name: 1 },
    {},
    { extra: 1, name: "a" },
    { name: "a", note: 1 },
  ],
  string: [v.string(), "a", 1],
  union: [v.union(v.string(), v.null()), null, 1],
} satisfies Record<string, [Parameters<typeof assertMatchesReturnContract>[0], ...RuntimeValue[]]>;

describe.each(Object.entries(KINDS))("A returned %s", (_kind, [validator, right, ...wrong]) => {
  const checks = {
    "by its validator": (value: RuntimeValue) => assertMatchesReturnContract(validator, value),
    "by the function": (value: RuntimeValue) =>
      assertMatchesRegisteredReturnContract(
        { exportReturns: () => JSON.stringify(validator.json) },
        value
      ),
  };

  test.each(Object.entries(checks))("%s passes when right and fails when wrong", (_by, check) => {
    expect(() => check(right)).not.toThrow();
    for (const value of [...wrong, undefined]) {
      expect(() => check(value)).toThrow();
    }
  });
});

test("a returned record passes when right and fails on a wrong name or value", () => {
  const record = v.record(v.union(v.literal("a"), v.literal("b")), v.number());
  expect(() => assertMatchesReturnContract(record, { a: 1 })).not.toThrow();
  for (const value of ["a", null, { a: "1" }, { c: 1 }]) {
    expect(() => assertMatchesReturnContract(record, value)).toThrow();
  }
});
