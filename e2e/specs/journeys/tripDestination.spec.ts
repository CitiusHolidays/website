import { expect, type Page } from "@playwright/test";
import { test } from "../../fixtures/portalTest";
import { openRow, recordRows, workspaceMain } from "../../helpers/workspacePages";

const JOB_CARDS = "/portal/job-cards";

/** Picks another page in the dialog that Change opens. */
async function changeTo(page: Page, title: string, submit: string) {
  await workspaceMain(page).getByRole("button", { name: "Change the destination page" }).click();
  const dialog = page.getByRole("dialog", { name: "Choose a destination page" });
  await dialog.getByRole("radio", { name: new RegExp(`^${title}`) }).click();
  await dialog.getByRole("button", { exact: true, name: submit }).click();
  await expect(dialog).toHaveCount(0);
}

// This part reads with `useQueries`, which subscribes in another way than `useQuery`. What is saved has
// to show without a reload.
test("admin: a trip's destination page and note show as soon as they are saved", async ({
  openAs,
}) => {
  const page = await openAs("admin", { saveData: true });
  await page.goto(JOB_CARDS);
  const trip = recordRows(page).and(page.locator('[aria-label^="Open JC/ES/001/"]')).first();
  await openRow(page, JOB_CARDS, trip);
  await page.goto(`${new URL(page.url()).pathname}?tab=app&part=destination`);
  const main = workspaceMain(page);
  const change = main.getByRole("button", { name: "Change the destination page" });
  const use = main.getByRole("button", { exact: true, name: "Use Baku" });
  await use.click();
  await expect(change).toBeVisible();
  await changeTo(page, "No page", "Use no page");
  await expect(change).toHaveCount(0);
  await use.click();
  await expect(change).toBeVisible();
  const note = main.getByRole("textbox", { name: /^Note for this trip/ });
  await note.fill("Bring a warm coat.");
  await main.getByRole("button", { exact: true, name: "Save the note" }).click();
  await expect(main.getByRole("button", { exact: true, name: "Save the note" })).toHaveCount(0);
  await expect(note).toHaveValue("Bring a warm coat.");
});
