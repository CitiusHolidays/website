import { expect } from "@playwright/test";
import { test } from "../../fixtures/portalTest";
import { companyRecordsOn, expectCompanyRecord } from "../../helpers/companyRecords";
import { expectNothingDead, openMain } from "../../helpers/everyButton";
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
  test(`admin: every button and link of ${target.label} does something`, async ({ openAs }) => {
    test.setTimeout(120_000);
    const page = await openAs("admin", { saveData: true });
    const pressed = await expectNothingDead(page, "admin", () => openMain(page, target));
    expect(pressed.length).toBeGreaterThan(0);
  });

  const records = companyRecordsOn(target.href, "admin");
  for (const { tab, text } of records) {
    if (tab) {
      test(`admin: every button and link of ${target.label}, ${tab} does something`, async ({
        openAs,
      }) => {
        test.setTimeout(120_000);
        const page = await openAs("admin", { saveData: true });
        await expectNothingDead(page, "admin", async () => {
          const main = await openMain(page, target);
          await main.getByRole("tab", { name: tab }).click();
          await expectCompanyRecord(page, text);
          return main;
        });
      });
    }
  }

  const record = records.find(({ opens }) => opens);
  if (record) {
    test(`admin: every button and link of a record of ${target.label} does something`, async ({
      openAs,
    }) => {
      test.setTimeout(120_000);
      const page = await openAs("admin", { saveData: true });
      const pressed = await expectNothingDead(page, "admin", async () => {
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

test("admin: every button and link of Office check-in, Office setup does something", async ({
  openAs,
}) => {
  test.setTimeout(120_000);
  const page = await openAs("admin", { saveData: true });
  const target = workspaceOf("admin").pages.find(({ href }) => href === "/portal/office-check-in");
  const pressed = await expectNothingDead(page, "admin", async () => {
    const main = await openMain(page, target ?? workspaceOf("admin").pages[0]);
    await main.getByRole("button", { exact: true, name: "Office setup" }).click();
    await expect(main.getByText("Journey Office").first()).toBeVisible();
    return main;
  });
  expect(pressed.length).toBeGreaterThan(0);
});
