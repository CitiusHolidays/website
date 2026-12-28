import { expect } from "@playwright/test";
import { test } from "../../fixtures/portalTest";
import { companyRecordsOn } from "../../helpers/companyRecords";
import { expectNoDeadButtons, openMain } from "../../helpers/everyButton";
import {
  hasRecordPages,
  openPage,
  openRow,
  recordDrawer,
  recordRows,
  workspaceMain,
  workspaceOf,
} from "../../helpers/workspacePages";

/**
 * Presses every button a Director has and expects something to happen. What each opens is for the other
 * journeys to check; this one is for the button that opens nothing and that no table names.
 */
for (const target of workspaceOf("admin").pages) {
  test(`admin: every button of ${target.label} does something`, async ({ openAs }) => {
    const page = await openAs("admin", { saveData: true });
    const pressed = await expectNoDeadButtons(page, () => openMain(page, target));
    expect(pressed.length).toBeGreaterThan(0);
  });

  test(`admin: every button of ${target.label} on a phone does something`, async ({ openAs }) => {
    const page = await openAs("admin", { phone: true, saveData: true });
    await expectNoDeadButtons(page, () => openMain(page, target));
  });

  const record = companyRecordsOn(target.href, "admin").find(({ opens }) => opens);
  if (record) {
    test(`admin: every button of a record of ${target.label} does something`, async ({
      openAs,
    }) => {
      const page = await openAs("admin", { saveData: true });
      const pressed = await expectNoDeadButtons(page, async () => {
        await openPage(page, target);
        if (record.tab) {
          await workspaceMain(page).getByRole("tab", { name: record.tab }).click();
        }
        await openRow(page, target.href, recordRows(page).first());
        return hasRecordPages(target.href) ? workspaceMain(page) : recordDrawer(page);
      });
      expect(pressed.length).toBeGreaterThan(0);
    });
  }
}
