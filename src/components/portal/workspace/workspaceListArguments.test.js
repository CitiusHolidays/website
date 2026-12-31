import { describe, expect, test } from "bun:test";
import { travellerListArguments } from "./workspaceListArguments";

describe("travellerListArguments", () => {
  test("A form lists the travellers of the chosen Job Card, whatever the page under it filters by", () => {
    const page = {
      access: null,
      dateBounds: { createdAtFrom: 1, createdAtTo: 2 },
      listFilters: { passportCheckStatus: "pending", status: "Issued" },
      normalizedSearch: "rao",
      referenceDate: "2026-12-26",
      view: "tickets",
    };
    expect(travellerListArguments({ ...page, jobCardFilter: "job_1" })).toEqual({
      jobCardId: "job_1",
    });
    expect(travellerListArguments({ ...page, jobCardFilter: "" })).toEqual({
      jobCardId: undefined,
    });
  });
});
