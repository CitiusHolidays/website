import { describe, expect, test } from "bun:test";
import { travellerListArguments } from "./workspaceListArguments";

describe("travellerListArguments", () => {
  test("Sends the India reference date with the passport expiry filter", () => {
    const args = travellerListArguments({
      access: { permissions: ["view:visa"], roles: ["Admin"] },
      dateBounds: {},
      jobCardFilter: "",
      listFilters: { passportExpiryUrgency: "expired" },
      normalizedSearch: "",
      passportReferenceDate: "2026-12-27",
      referenceDate: "2026-12-26",
      view: "passport",
    });
    expect(args.passportExpiryUrgency).toBe("expired");
    expect(args.passportReferenceDate).toBe("2026-12-27");
  });

  test("Falls back to referenceDate when the India reference date is omitted", () => {
    const args = travellerListArguments({
      access: { permissions: ["view:visa"], roles: ["Admin"] },
      dateBounds: {},
      jobCardFilter: "",
      listFilters: { passportExpiryUrgency: "expired" },
      normalizedSearch: "",
      referenceDate: "2026-12-26",
      view: "passport",
    });
    expect(args.passportExpiryUrgency).toBe("expired");
    expect(args.passportReferenceDate).toBe("2026-12-26");
  });
});
