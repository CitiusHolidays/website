import { expect } from "@playwright/test";
import { test } from "../../fixtures/portalTest";
import { listsToPress } from "../../helpers/companyRecords";
import { expectNothingDead, openFirstRecord, openMain } from "../../helpers/everyButton";
import { recordRows, workspaceOf } from "../../helpers/workspacePages";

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

  for (const { isNew, opens, tab } of listsToPress(target.href, "admin")) {
    if (opens) {
      const list = tab ? `${target.label}, ${tab}` : target.label;
      test(`admin: every button and link of a record of ${list} does something`, async ({
        openAs,
      }) => {
        test.setTimeout(120_000);
        const page = await openAs("admin", { saveData: true });
        if (isNew) {
          await openMain(page, target);
          if ((await recordRows(page).count()) === 0) {
            return;
          }
        }
        const pressed = await expectNothingDead(page, "admin", () =>
          openFirstRecord(page, target, tab)
        );
        expect(pressed.length).toBeGreaterThan(0);
      });
    }
  }
}
