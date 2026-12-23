import { describe, expect, test } from "bun:test";
import { reuseRows, sameByValue } from "./steadyValue";

const action = () => undefined;

describe("sameByValue", () => {
  test("Compares lists and plain objects all the way down", () => {
    const row = { files: [{ name: "a.pdf" }], id: "1", owner: null };
    expect(sameByValue(row, structuredClone(row))).toBe(true);
    expect(sameByValue(row, { ...row, files: [{ name: "b.pdf" }] })).toBe(false);
    expect(sameByValue(row, { ...row, owner: undefined })).toBe(false);
    expect(sameByValue({ id: "1" }, { id: "1", owner: undefined })).toBe(false);
    expect(sameByValue({ owner: undefined }, { office: undefined })).toBe(false);
    expect(sameByValue([1, 2], [2, 1])).toBe(false);
    expect(sameByValue([], {})).toBe(false);
  });

  test("Never calls two functions, dates, addresses or sets the same unless they are one", () => {
    expect(sameByValue({ run: action }, { run: action })).toBe(true);
    expect(sameByValue({ run: action }, { run: () => undefined })).toBe(false);
    expect(sameByValue(new Date(0), new Date(1))).toBe(false);
    expect(sameByValue(new URLSearchParams("a=1"), new URLSearchParams("a=2"))).toBe(false);
    expect(sameByValue(new Set([1]), new Set([2]))).toBe(false);
  });
});

describe("reuseRows", () => {
  const before = [
    { id: "1", stage: "Inquiry" },
    { id: "2", stage: "Inquiry" },
  ];

  test("A new answer that says the same is the old list", () => {
    expect(reuseRows(before, structuredClone(before))).toBe(before);
  });

  test("Only the changed row is new", () => {
    const next = reuseRows(before, [
      { id: "1", stage: "Inquiry" },
      { id: "2", stage: "Proposal" },
    ]);
    expect(next).not.toBe(before);
    expect(next[0]).toBe(before[0]);
    expect(next[1]).toEqual({ id: "2", stage: "Proposal" });
  });

  test("Another order, a row less and a row more are other lists", () => {
    const [first, second] = before;
    expect(reuseRows(before, [{ ...second }, { ...first }])).toEqual([second, first]);
    expect(reuseRows(before, [{ ...first }])).toEqual([first]);
    expect(reuseRows(before, [...before, { id: "3", stage: "Lost" }])).toHaveLength(3);
  });
});
