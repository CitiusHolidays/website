import { expect, test } from "bun:test";
import { isAboutDates } from "./run-date-tests-west";

test("The western run takes tests about dates and leaves screens and Convex runs out", () => {
  expect(isAboutDates("a.test.ts", 'expect(day("2026-12-31"))')).toBe(true);
  expect(isAboutDates("a.test.js", "new Date(0)")).toBe(true);
  expect(isAboutDates("a.test.ts", 'expect(sum(1, 2)).toBe("3")')).toBe(false);
  expect(isAboutDates("a.mounted.test.jsx", 'import { JSDOM } from "jsdom"; new Date(0)')).toBe(
    false
  );
  expect(isAboutDates("a.mounted.test.tsx", "new Date(0)")).toBe(false);
  expect(isAboutDates("a.convex.integration.ts", "new Date(0)")).toBe(false);
});
