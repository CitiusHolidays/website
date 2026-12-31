import { expect, test } from "bun:test";
import { listAmount } from "./listAmount";

test("The amount beside a title says how much of the list is loaded", () => {
  expect(listAmount({ count: null, partial: true })).toBeNull();
  expect(listAmount({ count: 50, partial: true, total: 386 })).toBe("50 of 386 loaded");
  expect(listAmount({ count: 50, partial: true })).toBe("50 loaded so far");
  expect(listAmount({ count: 1386, partial: false })).toBe("1,386 records");
  expect(listAmount({ count: 1, partial: false, total: 1 })).toBe("1 record");
  expect(listAmount({ count: 0, partial: false })).toBe("0 records");
});

test("A total smaller than the rows on screen is out of date and is not shown", () => {
  expect(listAmount({ count: 50, partial: true, total: 49 })).toBe("50 loaded so far");
});

test("A list that reads itself to the end never shows a number that looks final before it is", () => {
  const list = { count: 1250, partial: true };
  expect(listAmount({ ...list, wholeList: "loading" })).toBe("1,250 so far, still loading");
  expect(listAmount({ ...list, wholeList: "limited" })).toBe("First 1,250 loaded, there are more");
});
