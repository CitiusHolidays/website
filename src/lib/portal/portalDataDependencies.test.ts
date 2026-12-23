import { describe, expect, test } from "bun:test";
import { getPortalDataDependencies } from "./portalDataDependencies";

describe("Portal data dependency declarations", () => {
  test("A dashboard route does not subscribe to operational domain lists", () => {
    expect([...getPortalDataDependencies({ view: "dashboard" })]).toEqual(["dashboard"]);
  });

  test("Activity view declares the activity dependency for extended notification history", () => {
    expect([...getPortalDataDependencies({ view: "activity" })]).toEqual(["activity"]);
  });

  test("Loads only the active view primary and support data", () => {
    expect([...getPortalDataDependencies({ view: "contracting" })].sort()).toEqual([
      "queries",
      "team",
    ]);
    expect([...getPortalDataDependencies({ view: "approvals" })]).toEqual(["approvals"]);
    expect([...getPortalDataDependencies({ view: "passport" })].sort()).toEqual([
      "jobCards",
      "travellers",
    ]);
  });

  test("Visa loads the traveller picker with its dialog, not with the page", () => {
    expect([...getPortalDataDependencies({ view: "visa" })].sort()).toEqual(["jobCards", "visas"]);
    expect(getPortalDataDependencies({ modal: "visa", view: "visa" })).toContain("travellers");
    expect(getPortalDataDependencies({ modal: "visa", view: "visa" })).not.toContain(
      "travellersWithoutVisa"
    );
    expect(getPortalDataDependencies({ modal: "visa_create", view: "visa" })).toContain(
      "travellersWithoutVisa"
    );
  });

  test("Proposals loads the queries to link with its dialog, not with the page", () => {
    expect([...getPortalDataDependencies({ view: "proposals" })]).toEqual(["proposals"]);
    expect(getPortalDataDependencies({ modal: "proposal", view: "proposals" })).toContain(
      "queries"
    );
    expect(getPortalDataDependencies({ deepLinkOpen: "proposal", view: "proposals" })).toContain(
      "queries"
    );
  });

  test("Adds modal and deep-link support without restoring all-domain fan-out", () => {
    expect(
      [
        ...getPortalDataDependencies({
          deepLinkOpen: "approval",
          modal: "ticket",
          view: "dashboard",
        }),
      ].sort()
    ).toEqual(["approvals", "dashboard", "expenses", "jobCards", "pnrs", "tickets", "travellers"]);

    expect([...getPortalDataDependencies({ modal: "query", view: "queries" })].sort()).toEqual([
      "queries",
      "team",
    ]);

    expect(
      [...getPortalDataDependencies({ modal: "salesDecision", view: "queries" })].sort()
    ).toEqual(["proposals", "queries"]);

    expect(
      [...getPortalDataDependencies({ modal: "jobCard", view: "accounts-job-cards" })].sort()
    ).toEqual(["accountsJobCardCreators", "jobCards", "proposals", "queries"]);
  });
});
