import { expect } from "@playwright/test";
import { test } from "../../fixtures/portalTest";
import { companyRecordsOn, expectCompanyRecord } from "../../helpers/companyRecords";
import { expectNothingDead, openMain } from "../../helpers/everyButton";
import { workspaceOf } from "../../helpers/workspacePages";

/** What everyButton.spec.ts does not see: the buttons and links behind a page's other tabs. */
for (const target of workspaceOf("admin").pages) {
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
