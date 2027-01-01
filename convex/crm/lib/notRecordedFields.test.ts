import { describe, expect, test } from "bun:test";
import { isVisaMissing } from "./notRecordedFields";

describe("a visa somebody has to be reminded of", () => {
  const guess = { notRecordedFields: ["visaRequired" as const] };

  test("one somebody said is needed, until it is there", () => {
    expect(isVisaMissing({ visaStatus: "Not Started" })).toBe(true);
    expect(isVisaMissing({ visaStatus: "Submitted" })).toBe(true);
    expect(isVisaMissing({ visaStatus: "Approved" })).toBe(false);
    expect(isVisaMissing({ visaStatus: "Not Required" })).toBe(false);
  });

  test("never a guess, unless staff moved the visa on", () => {
    expect(isVisaMissing({ ...guess, visaStatus: "Not Started" })).toBe(false);
    expect(isVisaMissing({ ...guess, visaStatus: "Submitted" })).toBe(true);
    expect(isVisaMissing({ notRecordedFields: ["roomType"], visaStatus: "Not Started" })).toBe(
      true
    );
  });
});
