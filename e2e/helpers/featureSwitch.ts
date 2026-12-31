import type { Browser } from "@playwright/test";
import { expect } from "@playwright/test";
import { openPortalAs } from "./auth";
import { setExtraRoles } from "./backend";
import { workspaceMain } from "./workspacePages";

/**
 * Presses one switch under Live controls and applies the change with a reason, as an Admin does. The
 * Admin's tab is closed after it: in memory all tabs share one address, and it would follow the next.
 */
async function pressSwitch(browser: Browser, label: string, name: string) {
  const { context, page } = await openPortalAs(browser, "admin");
  const main = workspaceMain(page);
  await page.goto("/portal/settings");
  await main.getByRole("tab", { exact: true, name: "Live controls" }).click();
  await main.getByLabel("Search feature controls").fill(label);
  await main.getByRole("switch", { exact: true, name }).click();
  await main.getByRole("button", { exact: true, name: "Review 1 staged change" }).click();
  await main.getByLabel("Why are you making this change?").fill("Made-up company");
  await main.getByRole("button", { exact: true, name: "Apply changes now" }).click();
  await expect(page.getByText("1 feature change applied.").first()).toBeVisible();
  await context.close();
}

/**
 * Does `work` while an Admin has this feature on, and switches it off again whatever happens. No
 * seeded profile is an Admin, so Directors is one for as long as it takes.
 */
export async function withFeatureOn(browser: Browser, label: string, work: () => Promise<void>) {
  await setExtraRoles("admin", ["Admin"]);
  try {
    await pressSwitch(browser, label, `Make available ${label}`);
    try {
      await work();
    } finally {
      await pressSwitch(browser, label, `Pause ${label}`);
    }
  } finally {
    await setExtraRoles("admin", []);
  }
}
