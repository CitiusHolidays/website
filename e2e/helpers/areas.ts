import type { Page } from "@playwright/test";

/** The link of a sidebar area, which opens its first page. Its name goes on to say what is new. */
export const areaLink = (page: Page, area: string) =>
  page
    .getByRole("navigation", { name: "Workspace areas" })
    .getByRole("link", { name: new RegExp(`^${area}`) });

/**
 * Shows an area's pages without leaving the page on screen: a click on the area would open its first
 * page. Only a hidden page list has the keyboard's button for that, so the list is hidden first.
 */
export async function showAreaPages(page: Page, area: string) {
  await areaLink(page, area).waitFor();
  const hideList = page.getByRole("button", { name: "Hide page list" });
  if (await hideList.isVisible()) {
    await hideList.click();
  }
  await page.getByRole("button", { name: `Show ${area} pages` }).press("Enter");
}
