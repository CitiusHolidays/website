import { expect } from "@playwright/test";
import { selectOptionByMatchingLabel } from "../helpers/select";
import { recordDrawer, workspaceMain } from "../helpers/workspacePages";
import { PortalPage } from "./portalPage";

/** The people of one trip, on its page in Operations. */
export class TravellersPage extends PortalPage {
  /** Opens the trip of a Job Card: from the list of trips, or from the Job Card once it has ended. */
  async openTrip(jobCode: string) {
    await this.gotoPortalView("/portal/operations/trips");
    const main = workspaceMain(this.page);
    await main.getByRole("searchbox", { name: "Find a trip" }).fill(jobCode);
    const found = main.locator("a.ops-trip-who").filter({ visible: true });
    const none = main.getByRole("heading", { name: "No trip matches" });
    await expect(found.or(none).first()).toBeVisible({ timeout: 15_000 });
    if ((await found.count()) === 1) {
      await found.click();
      await expect(main.getByText(jobCode).filter({ visible: true }).first()).toBeVisible({
        timeout: 15_000,
      });
      return;
    }
    await this.gotoPortalView(`/portal/job-cards?q=${encodeURIComponent(jobCode)}`);
    const row = workspaceMain(this.page)
      .locator(`[data-record-opener][aria-label^="Open ${jobCode}"]`)
      .filter({ visible: true })
      .first();
    await expect(row).toBeVisible({ timeout: 15_000 });
    const id = await row.getAttribute("data-record-opener");
    await this.gotoPortalView(`/portal/operations/trip/${id}`);
    await expect(workspaceMain(this.page).getByText(jobCode).first()).toBeVisible({
      timeout: 15_000,
    });
  }

  /** The code of any trip, to add a person to. */
  async firstAvailableJobCode() {
    await this.gotoPortalView("/portal/job-cards");
    const row = workspaceMain(this.page)
      .locator('[data-record-opener][aria-label^="Open "]')
      .filter({ visible: true })
      .first();
    await expect(row).toBeVisible({ timeout: 15_000 });
    const [code = ""] = ((await row.getAttribute("aria-label")) ?? "")
      .replace("Open ", "")
      .split(", ");
    return code;
  }

  /** Adds a person to the trip on screen. */
  async addPerson(fullName: string) {
    // A trip without anybody shows no table yet, and so has no button of its own for this.
    const add = workspaceMain(this.page).getByRole("button", { name: "Add a person" });
    if (await add.isVisible()) {
      await add.click();
    } else {
      const trip = new URL(this.page.url()).pathname.split("/").at(-1);
      await this.gotoPortalView(`/portal/operations/trip/${trip}?thing=add.${trip}`);
    }
    const panel = recordDrawer(this.page);
    await panel.getByLabel("Given names").fill(fullName);
    await selectOptionByMatchingLabel(panel.getByRole("combobox", { name: /^Sex/ }), "F (female)");
    await panel.getByRole("button", { exact: true, name: "Add" }).click();
    await expect(panel).toHaveCount(0, { timeout: 15_000 });
    await expect(this.person(fullName)).toBeVisible({ timeout: 15_000 });
  }

  /** The person's name in the table, which opens them. */
  person(fullName: string) {
    return workspaceMain(this.page).getByRole("button", { exact: true, name: fullName });
  }

  async openPerson(fullName: string) {
    await this.person(fullName).click();
    const panel = recordDrawer(this.page);
    await expect(panel.getByRole("heading", { exact: true, name: fullName })).toBeVisible({
      timeout: 15_000,
    });
    return panel;
  }
}
