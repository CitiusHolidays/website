import { expect, type Page } from "@playwright/test";
import { test } from "../../fixtures/portalTest";
import { companyRecordsOn, expectCompanyRecord } from "../../helpers/companyRecords";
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
 * What no other flow opens on a phone: every tab, and a record of every list with its menu and its edit
 * form. The layout check draws each screen a flow was on, so there is nothing to measure here. The pages
 * come from the menu itself, so a new one is looked at without a line here.
 */
const { pages } = workspaceOf("admin");
const RECORDS = pages
  .map((target) => ({ records: companyRecordsOn(target.href, "admin"), target }))
  .filter(({ records }) => records.some(({ opens, tab }) => opens || tab));

/** A phone shows one stage of the pipeline at a time, and the first can be empty. */
async function showRecords(page: Page) {
  const rows = recordRows(page).first();
  const main = workspaceMain(page);
  const tabs = main
    .getByRole("group", { name: /stage/i })
    .getByRole("button")
    .or(main.getByRole("tab"));
  await expect(async () => {
    for (let index = 0; index < (await tabs.count()) && !(await rows.isVisible()); index += 1) {
      await tabs.nth(index).click();
      await rows.waitFor({ state: "visible", timeout: 1000 }).catch(() => undefined);
    }
    expect(await rows.isVisible(), "a record to open").toBe(true);
  }).toPass({ timeout: 15_000 });
}

/** Asked for by name, so it is drawn even when another role has been on the same screen. */
const draw = (page: Page, name: string) => page.screenshot({ path: `layout ${name}.png` });

for (const { records, target } of RECORDS) {
  test(`@layout phone: ${target.label}`, async ({ openAs }) => {
    const page = await openAs("admin", { phone: true, saveData: true });
    await openPage(page, target);
    const main = workspaceMain(page);
    for (const { tab, text } of records) {
      if (tab) {
        await main.getByRole("tab", { name: tab }).click();
        await expectCompanyRecord(page, text);
      }
      await draw(page, `phone ${target.label} ${tab ?? ""}`);
    }

    const first = records.find(({ opens }) => opens);
    if (!first) {
      return;
    }
    await openPage(page, target);
    if (first.tab) {
      await main.getByRole("tab", { name: first.tab }).click();
      await expectCompanyRecord(page, first.text);
    }
    await showRecords(page);
    await openRow(page, target.href, recordRows(page).first());
    const record = hasRecordPages(target.href) ? main : recordDrawer(page);
    const more = record.getByRole("button", { name: /^More actions/ }).filter({ visible: true });
    if ((await more.count()) > 0) {
      await more.first().click();
      await expect(page.getByRole("menu").first()).toBeVisible();
      await page.keyboard.press("Escape");
    }
    const edit = record.getByRole("button", { name: /^Edit/ }).filter({ visible: true });
    if ((await edit.count()) > 0) {
      await edit.first().click();
      await expect(page.getByRole("textbox").filter({ visible: true }).first()).toBeVisible();
    }
    await draw(page, `phone ${target.label} last`);
  });
}

/** The one place of today's fault in known-crm-faults.json that a role of its own has. */
test("@layout computer: the first page of sales-cement", async ({ openAs }) => {
  const page = await openAs("sales-cement", { saveData: true });
  await openPage(page, workspaceOf("sales-cement").pages[0]);
  await expect(page.getByRole("link", { name: /^All Sales Queries.*attention/ })).toBeVisible();
  await draw(page, "computer sales-cement");
});
