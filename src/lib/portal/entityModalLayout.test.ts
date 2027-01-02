import { describe, expect, test } from "bun:test";
import { getEntityModalFieldColumns, getEntityModalSize } from "./entityModalLayout";

describe("EntityModalLayout", () => {
  test("Sizes compact workflow modals for content-fit width", () => {
    expect(getEntityModalSize("salesDecision")).toBe("compact");
    expect(getEntityModalFieldColumns("salesDecision")).toBe(1);
  });

  test("Keeps large task sheets to one readable document width", () => {
    expect(getEntityModalSize("query")).toBe("full");
    expect(getEntityModalFieldColumns("query")).toBe(2);
    expect(getEntityModalSize("travelBatch")).toBe("full");
  });

  test("Gives multi-field operational forms room for two columns", () => {
    expect(getEntityModalSize("assignQueryTeams")).toBe("medium");
    expect(getEntityModalFieldColumns("seat")).toBe(2);
  });
});
