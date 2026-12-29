import { test } from "../../fixtures/portalTest";
import { NEW_BUTTONS, openNewForm } from "../../helpers/newButtons";

/**
 * Who has each button, and that it opens for them, is in sidebar.spec.ts. This is the full load: the
 * page shows its buttons before they work, and a press in that gap must still open the form.
 */
for (const newButton of NEW_BUTTONS.filter(({ roles }) => roles.includes("admin"))) {
  const { button, href } = newButton;
  test(`admin: ${button} on ${href} opens when pressed the moment it shows`, async ({ openAs }) => {
    const page = await openAs("admin");
    await page.goto(href, { waitUntil: "commit" });
    await openNewForm(page, newButton);
  });
}
