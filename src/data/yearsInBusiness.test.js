import { describe, expect, it } from "bun:test";
import { yearsInBusiness } from "./yearsInBusiness.mjs";

describe("yearsInBusiness", () => {
  it("reads 15 from the 9 November 2026 anniversary", () => {
    expect(yearsInBusiness(new Date(2026, 10, 8))).toBe(14);
    expect(yearsInBusiness(new Date(2026, 10, 9))).toBe(15);
    expect(yearsInBusiness(new Date(2026, 11, 6))).toBe(15);
  });

  it("goes up on each later anniversary", () => {
    expect(yearsInBusiness(new Date(2027, 0, 15))).toBe(15);
    expect(yearsInBusiness(new Date(2027, 10, 9))).toBe(16);
  });
});
