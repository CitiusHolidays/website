import { expect } from "@playwright/test";
import { test } from "../../fixtures/portalTest";
import { companyRecordsOn } from "../../helpers/companyRecords";
import { expectNothingDead, openFirstRecord, openMain } from "../../helpers/everyButton";
import { workspaceOf } from "../../helpers/workspacePages";

/**
 * Presses every button a Director has and expects something to happen. What each opens is for the other
 * journeys to check; this one is for the button that opens nothing and that no table names.
 */
for (const target of workspaceOf("admin").pages) {
  test(`admin: every button and link of ${target.label} does something`, async ({ openAs }) => {
    test.setTimeout(120_000);
    const page = await openAs("admin", { saveData: true });
    const pressed = await expectNothingDead(page, "admin", () => openMain(page, target));
    expect(pressed.length).toBeGreaterThan(0);
  });

  const record = companyRecordsOn(target.href, "admin").find(({ opens }) => opens);
  if (record) {
    test(`admin: every button and link of a record of ${target.label} does something`, async ({
      openAs,
    }) => {
      test.setTimeout(120_000);
      const page = await openAs("admin", { saveData: true });
      const pressed = await expectNothingDead(page, "admin", () =>
        openFirstRecord(page, target, record.tab)
      );
      expect(pressed.length).toBeGreaterThan(0);
    });
  }
}
