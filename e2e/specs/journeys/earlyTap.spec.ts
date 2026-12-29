import { expect } from "@playwright/test";
import { test } from "../../fixtures/portalTest";
import { workspaceMain } from "../../helpers/workspacePages";

/**
 * React draws a page again as it starts it. A tap that begins on the server's link and ends after that
 * reaches no link, and must still lead where the link did.
 */
for (const phone of [false, true]) {
  test(`admin: a link pressed while the page starts is followed${phone ? " on a phone" : ""}`, async ({
    openAs,
  }) => {
    const page = await openAs("admin", { phone, saveData: true });
    let letCodeCome: () => void = () => undefined;
    const pressed = new Promise<void>((resolve) => {
      letCodeCome = resolve;
    });
    await page.route("**/_next/static/chunks/*.js", async (route) => {
      await pressed;
      await route.continue();
    });
    await page.goto("/portal/ticketing", { waitUntil: "commit" });
    const link = workspaceMain(page).getByRole("link", { exact: true, name: "Name change" });
    await link.hover();
    const drawnByServer = await link.elementHandle();
    await page.mouse.down();
    letCodeCome();
    // Should React ever keep the link, the browser's own click does the rest.
    await expect
      .poll(() => drawnByServer?.evaluate((element) => element.isConnected), { timeout: 5000 })
      .toBe(false)
      .catch(() => undefined);
    await page.mouse.up();
    await expect(page).toHaveURL(/\/portal\/tickets\?.*f_ticketStatus=Name\+Change/);
  });
}
