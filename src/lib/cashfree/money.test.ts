import { describe, expect, test } from "bun:test";
import { minorToRupees, rupeesToMinor } from "./money";

describe("rupees and paise", () => {
  test("every paisa up to 2,000 rupees, and around the largest amount, survives the round trip", () => {
    const largest = 999_999_999_999_999;
    const amounts = [
      ...Array.from({ length: 200_001 }, (_, minor) => minor),
      ...Array.from({ length: 1000 }, (_, below) => largest - below),
    ];
    const broken = amounts.filter((minor) => {
      const rupees = minorToRupees(minor);
      return (
        rupeesToMinor(rupees) !== minor ||
        rupeesToMinor(rupees.toFixed(2)) !== minor ||
        rupeesToMinor(JSON.parse(JSON.stringify(rupees))) !== minor
      );
    });
    expect(broken).toEqual([]);
  });

  test.each([
    ["200.12", 20_012],
    ["55.00", 5500],
    ["55.5", 5550],
    ["0.07", 7],
    [0, 0],
    [1.15, 115],
    [4.35, 435],
    [125_000, 12_500_000],
  ])("reads %p as %p paise", (value, minor) => {
    expect(rupeesToMinor(value)).toBe(minor);
  });

  test.each([
    1.005,
    0.1 + 0.2,
    -1,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    1e21,
    10_000_000_000_000,
    "10000000000000.00",
    "1.234",
    "-5.00",
    "1e3",
    "1,000.00",
    " 5.00",
    "5.",
    ".5",
    "05.00",
    "",
    "INR 5",
    null,
    undefined,
    true,
    {},
    [[5]],
  ])("refuses %p", (value) => {
    expect(rupeesToMinor(value)).toBeNull();
  });

  test.each([0.5, -1, Number.NaN, 1_000_000_000_000_000])("will not send %p paise", (minor) => {
    expect(() => minorToRupees(minor)).toThrow(RangeError);
  });
});
