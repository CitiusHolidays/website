import { expect, type Page } from "@playwright/test";
import { test } from "../../fixtures/portalTest";
import { openPortalAs, storageStatePath } from "../../helpers/auth";
import { setExtraRoles } from "../../helpers/backend";
import { holdToConfirmDelete } from "../../helpers/confirm";
import { withFeatureOn } from "../../helpers/featureSwitch";
import { screenshot } from "../../helpers/picture";
import { recordDrawer, workspaceMain } from "../../helpers/workspacePages";

/**
 * What only shows after an Admin did something, or while a switch is off: Recovery's failed email,
 * Payment review and deleting staff. One after another, also in a real browser, because each borrows the
 * same person for the Admin and two of them need the switches as they are.
 */
test.describe.configure({ mode: "default" });

/** The three failed emails of the made-up company, one for each answer to who may send it again. */
const TO_HEADS = "Query team assignment updated";
const TO_TICKETING_HEAD = "Ticketing assignment";
const TO_OPERATIONS = "Operations assignment";

async function openEmail(page: Page) {
  await page.goto("/portal/recovery?kind=email");
  const main = workspaceMain(page);
  await expect(main.getByRole("heading", { exact: true, name: "Recovery" }).last()).toBeVisible();
  return main;
}

/** The names on the left. The page puts what is wrong with the open one beside them. */
const rowOf = (page: Page, title: string) =>
  workspaceMain(page).locator("[data-recovery-name]").filter({ hasText: title });
const detailOf = (page: Page, title: string) =>
  workspaceMain(page).getByRole("region", { exact: true, name: title });

test("admin: reads whose email failed, and who may send it again", async ({ openAs }, testInfo) => {
  const page = await openAs("admin");
  const main = await openEmail(page);
  await expect(main.locator("[data-recovery-name]")).toHaveCount(3);

  await rowOf(page, TO_TICKETING_HEAD).click();
  await expect(rowOf(page, TO_TICKETING_HEAD)).toContainText("For E2E Ticketing Head:");
  const theirs = detailOf(page, TO_TICKETING_HEAD);
  await expect(theirs).toContainText(
    "Not sent to E2E Ticketing Head: the email service had a problem."
  );
  await expect(theirs).toContainText(
    "Then ask E2E Ticketing Head to send it again from their own Recovery page."
  );
  await screenshot(page, testInfo, "recovery-one-person");

  await rowOf(page, TO_OPERATIONS).click();
  await expect(rowOf(page, TO_OPERATIONS)).toContainText(
    "For E2E Operations: cannot be sent again"
  );
  await expect(detailOf(page, TO_OPERATIONS)).toContainText("Tell E2E Operations yourself.");

  await rowOf(page, TO_HEADS).click();
  const ours = detailOf(page, TO_HEADS);
  await expect(ours).toContainText("Not sent to 3 people: the email service had a problem.");
  // Nobody has switched sending again on, so no row has the button.
  await expect(ours).toContainText("Sending again is switched off.");
  await expect(main.getByRole("button", { name: /^Send again/ })).toHaveCount(0);

  await rowOf(page, TO_TICKETING_HEAD).click();
  await theirs.getByRole("link", { name: `Open the record: ${TO_TICKETING_HEAD}` }).click();
  await expect(page).toHaveURL((url) => url.searchParams.get("open") === "query");
});

test("admin: opens and closes a failed email on a phone", async ({ openAs }, testInfo) => {
  const page = await openAs("admin", { phone: true });
  await openEmail(page);
  const row = rowOf(page, TO_TICKETING_HEAD);
  if ((await row.getAttribute("aria-expanded")) === "false") {
    await row.click();
  }
  await expect(row).toHaveAttribute("aria-expanded", "true");
  await expect(detailOf(page, TO_TICKETING_HEAD)).toContainText("Not sent to E2E Ticketing Head");
  await screenshot(page, testInfo, "recovery-one-person-phone");
  await row.click();
  await expect(row).toHaveAttribute("aria-expanded", "false");
  await expect(detailOf(page, TO_TICKETING_HEAD)).toHaveCount(0);
});

test("heads: see only the email that was for them", async ({ openAs }) => {
  const operations = await openAs("leave-head");
  await openEmail(operations);
  await expect(detailOf(operations, TO_HEADS)).toContainText("Not sent to 3 people");
  await expect(workspaceMain(operations).locator("[data-recovery-name]")).toHaveCount(1);

  const page = await openAs("ticketing-head");
  const main = await openEmail(page);
  await expect(main.locator("[data-recovery-name]")).toHaveCount(2);
  await expect(rowOf(page, TO_OPERATIONS)).toHaveCount(0);
  await rowOf(page, TO_TICKETING_HEAD).click();
  await expect(detailOf(page, TO_TICKETING_HEAD)).toContainText("Not sent to you");
});

test("hr and accounts: read nobody else's email", async ({ openAs }) => {
  const hr = await openAs("hr");
  const main = await openEmail(hr);
  await expect(main).toContainText("No email to you, alone or with others, has failed.");
  await expect(main.locator("[data-recovery-name]")).toHaveCount(0);
  // Accounts has Recovery for its own work, and no email in it.
  const accounts = await openAs("accounts");
  await openEmail(accounts);
  await expect(workspaceMain(accounts)).toContainText("Nothing here needs you.");
  await expect(workspaceMain(accounts).locator("[data-recovery-name]")).toHaveCount(0);
});

test("sales and finance: Recovery is not open to them", async ({ openAs }) => {
  for (const role of ["sales", "finance"] as const) {
    const page = await openAs(role);
    await page.goto("/portal/recovery?kind=email");
    await expect(workspaceMain(page)).toContainText("Recovery is not open to you");
    await expect(workspaceMain(page).locator("[data-recovery-name]")).toHaveCount(0);
  }
});

// This run has no email service, so nothing leaves: the email stops again for the same reason.
test("a failed email is sent again once, by the people it was for", async ({ browser }) => {
  await withFeatureOn(browser, "Send failed CRM email again", async () => {
    const { context, page: admin } = await openPortalAs(browser, "admin");
    const main = await openEmail(admin);
    await rowOf(admin, TO_HEADS).click();
    await main.getByRole("button", { exact: true, name: `Send again: ${TO_HEADS}` }).click();
    await expect(detailOf(admin, TO_HEADS)).toContainText("It was already sent again once.");
    await rowOf(admin, TO_TICKETING_HEAD).click();
    await expect(rowOf(admin, TO_TICKETING_HEAD)).toContainText(
      "For E2E Ticketing Head: only they can send it again"
    );
    await expect(detailOf(admin, TO_TICKETING_HEAD)).toContainText(
      "Ask E2E Ticketing Head to send it again from their own Recovery page. Nobody else can."
    );
    await expect(main.getByRole("button", { name: /^Send again/ })).toHaveCount(0);
    await context.close();

    const head = await openPortalAs(browser, "ticketing-head");
    await openEmail(head.page);
    await rowOf(head.page, TO_TICKETING_HEAD).click();
    await workspaceMain(head.page)
      .getByRole("button", { exact: true, name: "Send again: Ticketing assignment" })
      .click();
    await expect(detailOf(head.page, TO_TICKETING_HEAD)).toContainText(
      "It was already sent again once"
    );
    await head.context.close();
  });
});

const HREF = "/portal/payment-review";
const REASON = "Agreed with the customer by phone";

const payments = (page: Page) => workspaceMain(page).locator("tbody tr").filter({ visible: true });
const paymentOf = (page: Page, kind: string) => payments(page).filter({ hasText: kind });

async function openPayment(page: Page, kind: string) {
  await paymentOf(page, kind).click({ position: { x: 3, y: 3 } });
  const panel = page.getByRole("dialog", { name: kind });
  await expect(panel).toBeVisible();
  return panel;
}

test("finance: Payment review is switched off until an Admin switches it on", async ({
  openAs,
}) => {
  const page = await openAs("finance");
  await page.goto(HREF);
  await expect(workspaceMain(page)).toContainText("Payment review is switched off");
  await expect(payments(page)).toHaveCount(0);
  await expect(page.locator(`a[href="${HREF}"]`)).toHaveCount(0);
});

test("finance: opens the payments that match nothing, and marks one as checked", async ({
  browser,
}, testInfo) => {
  await withFeatureOn(browser, "Payment review", async () => {
    const { context, page } = await openPortalAs(browser, "finance");
    await page.goto("/portal");
    await workspaceMain(page).getByRole("link", { name: "2 payments do not match" }).click();
    await expect(payments(page)).toHaveCount(2);
    await expect(
      page
        .getByRole("complementary", { name: "Sidebar" })
        .locator(`a.portal-nav-link[href="${HREF}"]`)
    ).toBeVisible();
    await expect(paymentOf(page, "Paid, no booking found")).toContainText("INR 45,000");
    await expect(paymentOf(page, "Not in rupees")).toContainText("JOURNEY-BALANCE");
    await expect(paymentOf(page, "Not in rupees")).toContainText("USD 99");
    await screenshot(page, testInfo, "payment-review");

    const unbooked = await openPayment(page, "Paid, no booking found");
    await expect(unbooked).toContainText("no booking was found for it");
    await expect(unbooked).toContainText("cit_bk_journeyUnbooked");
    await screenshot(page, testInfo, "payment-review-unbooked");
    await unbooked.getByLabel(/^Reason/).fill(REASON);
    await unbooked.getByRole("button", { exact: true, name: "Mark as checked" }).click();
    await expect(page.getByText("Marked as checked").first()).toBeVisible();
    await expect(paymentOf(page, "Paid, no booking found")).toHaveCount(0);

    await workspaceMain(page).getByRole("button", { exact: true, name: "Show it" }).click();
    await expect(paymentOf(page, "Paid, no booking found")).toContainText("E2E Finance");
    const marked = await openPayment(page, "Paid, no booking found");
    await expect(marked).toContainText(REASON);
    await marked.getByRole("button", { exact: true, name: "Put it back on the list" }).click();
    await expect(page.getByText("It is on the list again").first()).toBeVisible();

    await page.goto(HREF);
    await expect(payments(page)).toHaveCount(2);
    const dollars = await openPayment(page, "Not in rupees");
    await expect(dollars).toContainText("USD 99");
    await dollars.getByRole("link", { exact: true, name: "Open the invoice" }).click();
    await expect(page).toHaveURL((url) => url.searchParams.get("open") === "invoice");
    await expect(recordDrawer(page)).toContainText("JOURNEY-BALANCE");

    await page.setViewportSize({ height: 844, width: 390 });
    await page.goto(HREF);
    await expect(workspaceMain(page).getByText("Not in rupees").last()).toBeVisible();
    await screenshot(page, testInfo, "payment-review-phone");
    await context.close();

    const sales = await openPortalAs(browser, "sales");
    await sales.page.goto(HREF);
    await expect(workspaceMain(sales.page)).toContainText("Payment review is not open to you");
    await expect(workspaceMain(sales.page)).not.toContainText("USD 99");
    await sales.context.close();
  });
});

/** Two people of the made-up company who are nobody's profile, so that one of them can go. */
const BUSY = { email: "journey-busy@citius-e2e.test", name: "Journey Busy" };
const FREE = { email: "journey-leaver@citius-e2e.test", name: "Journey Leaver" };

async function askToDelete(page: Page, { email, name }: typeof BUSY) {
  await page.goto(`/portal/settings?q=${encodeURIComponent(name)}`);
  await workspaceMain(page)
    .getByRole("button", { exact: true, name: `More actions for ${name}` })
    .click();
  await page.getByRole("menuitem", { exact: true, name: `Delete ${email}` }).click();
  const question = page.getByRole("alertdialog", { name: "Delete this staff member?" });
  await expect(question).toBeVisible();
  return question;
}

// In a session of its own: this run has no email service, and the page logs that refusal as an error.
test("admin: a new person is asked again to verify their email", async ({ browser }) => {
  const context = await browser.newContext({ storageState: storageStatePath("admin") });
  const page = await context.newPage();
  await page.goto(`/portal/settings?q=${encodeURIComponent(BUSY.name)}`);
  await workspaceMain(page)
    .getByRole("button", { exact: true, name: `More actions for ${BUSY.name}` })
    .click();
  // The second name and the second answer once their sign-in was made, which only a real backend does.
  await page
    .getByRole("menuitem", { exact: true, name: "Send verification" })
    .or(page.getByRole("menuitem", { exact: true, name: "Resend verification" }))
    .click();
  await expect(
    page
      .getByText(/^(?:Verification email delivery failed|Failed to send onboarding email)$/)
      .first()
  ).toBeVisible();
  await context.close();
});

test("Admin: somebody with open work stays, and somebody without it is deleted", async ({
  browser,
}, testInfo) => {
  await setExtraRoles("admin", ["Admin"]);
  try {
    const { context, page } = await openPortalAs(browser, "admin");
    const refused = await askToDelete(page, BUSY);
    const work = refused.getByRole("region", { name: "Open work" });
    await expect(work).toContainText("Journey Busy still has open work. Hand it over first.");
    await expect(work).toContainText("Contracting SPOC of 1 open query");
    await expect(work.getByRole("link", { name: /^Q-0003/ })).toBeVisible();
    await expect(refused.getByTestId("portal-confirm-hold")).toBeDisabled();
    await screenshot(page, testInfo, "delete-staff-open-work");
    await page.setViewportSize({ height: 844, width: 390 });
    await screenshot(page, testInfo, "delete-staff-open-work-phone");
    await page.setViewportSize({ height: 1000, width: 1440 });
    await refused.getByRole("button", { exact: true, name: "Cancel" }).click();
    await expect(refused).toHaveCount(0);

    const allowed = await askToDelete(page, FREE);
    await expect(allowed.getByTestId("portal-confirm-hold")).toBeEnabled();
    await expect(allowed.getByRole("region", { name: "Open work" })).toHaveCount(0);
    await holdToConfirmDelete(page);
    await expect(page.getByText(`${FREE.email} deleted`).first()).toBeVisible();
    await page.goto("/portal/settings?q=Journey");
    await expect(workspaceMain(page).getByText(BUSY.email).first()).toBeVisible();
    await expect(workspaceMain(page).getByText(FREE.email)).toHaveCount(0);
    await context.close();
  } finally {
    await setExtraRoles("admin", []);
  }
});
