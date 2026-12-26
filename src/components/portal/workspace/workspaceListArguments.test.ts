import { describe, expect, test } from "bun:test";
import { getPermissionsForRoles } from "@/lib/portal/permissions";
import { travellerListArguments } from "./workspaceListArguments";

const asked = (roles: string[], view: string, passportCheckStatus: string) =>
  travellerListArguments({
    access: { allowed: true, permissions: getPermissionsForRoles(roles), roles },
    dateBounds: {},
    jobCardFilter: "",
    listFilters: { passportCheckStatus },
    normalizedSearch: "",
    referenceDate: "2026-12-26",
    view,
  }).passportCheckStatus;

describe("The passport list's filter by details check", () => {
  test("Goes to the server for someone who may open passports", () => {
    expect(asked(["Operations"], "passport", "pending")).toBe("pending");
    expect(asked(["Operations"], "passport", "correction_required")).toBe("correction_required");
  });

  test("Is never sent for anyone else, from another page or with a value the server lacks", () => {
    expect(asked(["Tour Manager"], "passport", "pending")).toBeUndefined();
    expect(asked(["Operations"], "travellers", "pending")).toBeUndefined();
    expect(asked(["Operations"], "passport", "anything")).toBeUndefined();
  });
});
