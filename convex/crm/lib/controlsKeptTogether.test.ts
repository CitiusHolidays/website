import { describe, expect, test } from "bun:test";
import { controlsToLookAt, keptTogetherProblem } from "./controlsKeptTogether";
import { catalogEntry, type OperationalControlKey } from "./operationalControls";

const PASSPORTS = "files.trip_passports";
const NEEDS = ["jobs.purge_passport_scans", "jobs.maintain_google_drive"] as const;

const problem = (...on: OperationalControlKey[]) => keptTogetherProblem((key) => on.includes(key));

describe("controls that stand together", () => {
  test("Trip passports are never on without what deletes them", () => {
    expect(problem(PASSPORTS, ...NEEDS)).toBeNull();
    expect(problem(PASSPORTS, NEEDS[0])).toContain("Google Drive cleanup");
    expect(problem(PASSPORTS, NEEDS[1])).toContain("Passport scan retention");
    expect(problem()).toBeNull();
    expect(problem(NEEDS[0])).toBeNull();
  });

  test("any of the three asks about all three; another control asks about none", () => {
    for (const key of [PASSPORTS, ...NEEDS]) {
      expect(controlsToLookAt([key])).toEqual([PASSPORTS, ...NEEDS]);
    }
    expect(controlsToLookAt(["jobs.run_workflow_nudges"])).toEqual([]);
  });

  test("the running system stops too when one of them is missing", () => {
    expect(catalogEntry(PASSPORTS).dependencies).toEqual([...NEEDS]);
  });
});
