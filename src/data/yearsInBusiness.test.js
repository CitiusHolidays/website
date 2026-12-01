import { describe, expect, it } from "bun:test";
import { yearsInBusiness } from "./yearsInBusiness.mjs";

describe("yearsInBusiness", () => {
  it("goes up on the 9 November anniversary", () => {
    expect(yearsInBusiness(new Date(2026, 10, 8))).toBe(9);
    expect(yearsInBusiness(new Date(2026, 10, 9))).toBe(10);
    expect(yearsInBusiness(new Date(2026, 11, 1))).toBe(10);
  });

  it("counts whole years before the anniversary month", () => {
    expect(yearsInBusiness(new Date(2027, 0, 15))).toBe(10);
    expect(yearsInBusiness(new Date(2027, 10, 9))).toBe(11);
  });
});
