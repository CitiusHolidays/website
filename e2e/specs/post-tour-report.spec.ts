import { execFileSync } from "node:child_process";
import { expect, type Locator, type Page, type TestInfo, test } from "@playwright/test";
import { e2eStaffEmail, loadE2eStaffProfiles } from "../fixtures/staffProfiles";
import { openPortalAs } from "../helpers/auth";
import { holdToConfirmDelete } from "../helpers/confirm";
import { e2eConvexDeployment, e2eConvexRunArguments } from "../helpers/convexAssert";
import { fillPortalDate } from "../helpers/date";
import { openRowMenu } from "../helpers/records";
import { selectOptionByMatchingLabel } from "../helpers/select";
import { E2E_SKIP_REASON, hasE2eCredentials } from "../helpers/skip";

const JC = "JC-E2E-WORKFLOW-EO";
/** What the page says, once loaded, to staff who may not read a draft. */
const DRAFT_IS_PRIVATE =
  /^No submitted report yet\. |^Select an available Job Card to read|^This tour is not available/;
const reportForm = (page: Page) => page.getByRole("form", { name: "Internal post-tour report" });
/** A report its reader cannot edit, as text. */
const reportDocument = (page: Page) =>
  page.getByRole("article", { name: "Internal post-tour report" });

/** Answers match in full: "Yes" is also the start of "Yes, with changes". */
async function answer(select: Locator, value: string) {
  await selectOptionByMatchingLabel(select, new RegExp(`^${value}$`));
  await expect(select).toHaveText(value);
}

function answerQuestion(page: Page, question: string, value: string) {
  return answer(reportForm(page).getByRole("combobox", { exact: true, name: question }), value);
}

/** The Job Card's More menu, which holds the feedback links. */
async function openFeedbackMenu(page: Page) {
  const menu = await openRowMenu(page.locator("main"), JC);
  await expect(
    menu.getByRole("menuitem", { exact: true, name: "Internal tour report" })
  ).toBeVisible();
  return menu;
}

async function capture(page: Page, info: TestInfo, name: string) {
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
    .toBeLessThanOrEqual(1);
  await page.screenshot({
    fullPage: !(name.includes("confirm") || name.includes("dropdown")),
    path: info.outputPath(`${name}.png`),
  });
}
function setLocalAdminFixture(admin: boolean) {
  if (e2eConvexDeployment() !== "local" || process.env.E2E_PROVISIONING_TARGET !== "development") {
    throw new Error("This fixture role check is local-only");
  }
  const profile = loadE2eStaffProfiles().find((row) => row.key === "admin");
  if (!profile) {
    throw new Error("Missing designated admin fixture");
  }
  const args = {
    email: e2eStaffEmail("admin"),
    emailNormalized: e2eStaffEmail("admin"),
    key: profile.key,
    name: profile.name,
    roles: admin ? [...profile.roles, "Admin"] : profile.roles,
  };
  const prefix = e2eConvexRunArguments("return null;").slice(0, -2);
  execFileSync("bunx", [...prefix, "crm/e2eSeed:upsertStaffProfile", JSON.stringify(args)], {
    stdio: ["ignore", "pipe", "pipe"],
  });
}
test("@workflow internal tour report preserves drafts, submits once, shares with staff and supports Admin archive/restore", async ({
  browser,
}, info) => {
  test.skip(!hasE2eCredentials(), E2E_SKIP_REASON);
  // About 30 seconds on four cores, and over a minute on two.
  test.setTimeout(120_000);
  const { context, page } = await openPortalAs(browser, "operations");
  let reportUrl = "";
  try {
    await page.setViewportSize({ height: 1000, width: 1440 });
    await page.goto("/portal/job-cards");
    await openFeedbackMenu(page);
    await capture(page, info, "jc-feedback-dropdown-desktop");
    await page.keyboard.press("Escape");
    await page.setViewportSize({ height: 844, width: 390 });
    const feedbackMenu = await openFeedbackMenu(page);
    await capture(page, info, "jc-feedback-dropdown-phone");
    await feedbackMenu.getByRole("menuitem", { exact: true, name: "Internal tour report" }).click();
    await expect(reportForm(page)).toBeVisible();
    reportUrl = page.url();
    await fillPortalDate(
      reportForm(page).getByLabel("Tour start date *", { exact: true }),
      "2026-10-01"
    );
    await fillPortalDate(
      reportForm(page).getByLabel("Tour end date *", { exact: true }),
      "2026-10-04"
    );
    await reportForm(page)
      .getByLabel("Tour Manager *", { exact: true })
      .fill("Synthetic Operations trip manager");
    await reportForm(page)
      .getByLabel("What were the three biggest highlights of the tour?", { exact: true })
      .fill("Clear airport arrivals, useful conference sessions, and a well-paced city visit.");
    await page.getByRole("button", { exact: true, name: "Earlier team notes" }).click();
    await page.getByRole("button", { exact: true, name: "Internal tour report" }).click();
    await expect(
      reportForm(page).getByLabel("What were the three biggest highlights of the tour?", {
        exact: true,
      })
    ).toHaveValue(
      "Clear airport arrivals, useful conference sessions, and a well-paced city visit."
    );
    const performance = reportForm(page).locator('[data-report-section="2"]').getByRole("combobox");
    await expect(performance).toHaveCount(5);
    for (let i = 0; i < 5; i += 1) {
      await answer(performance.nth(i), ["4", "5 · Excellent", "4", "3", "5 · Excellent"][i]);
    }
    const timingMiss = reportForm(page).getByRole("checkbox", {
      exact: true,
      name: "Itinerary / timing",
    });
    await timingMiss.click();
    await expect(timingMiss).toBeChecked();
    await reportForm(page)
      .getByLabel("Describe the most important issue encountered", { exact: true })
      .fill("The first transfer arrived late.");
    await reportForm(page)
      .getByLabel("How was the issue resolved?", { exact: true })
      .fill("Operations arranged a replacement vehicle.");
    await reportForm(page)
      .getByLabel("What should we do differently next time?", { exact: true })
      .fill("Confirm dispatch and the driver briefing the previous evening.");
    const suppliers = reportForm(page).locator('[data-report-section="4"]').getByRole("combobox");
    await expect(suppliers).toHaveCount(6);
    for (let i = 0; i < 6; i += 1) {
      await answer(suppliers.nth(i), ["2", "4", "4", "4", "4", "N.A."][i]);
    }
    await reportForm(page)
      .getByLabel(
        "Hotel: What went wrong, and would you recommend this supplier for future groups?",
        { exact: true }
      )
      .fill("Rooms were late. Use again only with written early check-in.");
    await expect(
      reportForm(page).getByText("Restaurant / catering: What went wrong", { exact: false })
    ).toHaveCount(0);
    await answerQuestion(page, "Unexpected additional cost?", "No");
    await answerQuestion(page, "Cost variation against approved budget?", "No");
    await answerQuestion(page, "Refund or recovery pending?", "Yes");
    await answerQuestion(page, "Billing and supplier closure completed?", "Pending");
    await reportForm(page)
      .getByLabel("Amount, reason and responsible person for anything additional or pending", {
        exact: true,
      })
      .fill("INR 1,200 transfer refund. Operations owner will recover it.");
    await answerQuestion(page, "Overall tour rating, 1 to 10", "8");
    await answerQuestion(page, "Overall status", "Good");
    await answerQuestion(
      page,
      "Repeat this destination and itinerary for a similar group?",
      "Yes, with changes"
    );
    await reportForm(page)
      .getByLabel("Top three learnings for future trips", { exact: true })
      .fill("Confirm rooms, allow transfer time, and brief hosts earlier.");
    await page.getByRole("button", { exact: true, name: "Save draft" }).click();
    await expect(
      page.getByText("Draft saved. No submission alert has been sent.", { exact: true })
    ).toBeVisible();
    await page.setViewportSize({ height: 1000, width: 1440 });
    await capture(page, info, "internal-report-draft-desktop");
    await page.setViewportSize({ height: 844, width: 390 });
    await capture(page, info, "internal-report-draft-phone");
    for (let section = 1; section <= 6; section += 1) {
      await reportForm(page)
        .locator(`[data-report-section="${section}"]`)
        .screenshot({ path: info.outputPath(`internal-report-section-${section}-phone.png`) });
    }
    const hr = await openPortalAs(browser, "hr");
    try {
      await hr.page.goto(reportUrl);
      // HR's page has loaded, and holds the report neither as a form nor as text.
      await expect(hr.page.getByText(DRAFT_IS_PRIVATE)).toBeVisible();
      await expect(reportForm(hr.page)).toHaveCount(0);
      await expect(reportDocument(hr.page)).toHaveCount(0);
    } finally {
      await hr.context.close();
    }
    await page.getByRole("button", { exact: true, name: "Submit report" }).click();
    await expect(
      page.getByText("Submitted report. All CRM staff can read this snapshot.", { exact: true })
    ).toBeVisible();
    await expect(reportDocument(page)).toBeVisible();
    await expect(reportForm(page)).toHaveCount(0);
    await expect(page.getByRole("button", { exact: true, name: "Submit report" })).toHaveCount(0);
    await capture(page, info, "internal-report-submitted-phone");
  } finally {
    await context.close();
  }
  const hr = await openPortalAs(browser, "hr");
  try {
    await hr.page.goto(reportUrl);
    await expect(reportDocument(hr.page)).toBeVisible();
    await expect(reportDocument(hr.page)).toContainText("The first transfer arrived late.");
    await expect(reportForm(hr.page)).toHaveCount(0);
    await expect(hr.page.getByRole("button", { exact: true, name: "Save draft" })).toHaveCount(0);
    await capture(hr.page, info, "internal-report-staff-read-desktop");
  } finally {
    await hr.context.close();
  }
  for (const role of ["admin", "hr", "finance", "sales", "contracting"] as const) {
    const session = await openPortalAs(browser, role);
    try {
      await session.page.goto("/portal/activity");
      const inbox = session.page.getByRole("region", { name: "Your notifications" });
      await inbox.getByRole("button", { exact: true, name: "All" }).click();
      await expect(inbox.locator('[aria-busy="false"]')).toBeVisible();
      // The same notice several times in a row is one closed row.
      const closedRuns = inbox.locator('li > button[aria-expanded="false"]');
      while ((await closedRuns.count()) > 0) {
        await closedRuns.first().click();
      }
      await expect(
        inbox.getByRole("button").filter({ hasText: `The internal report for ${JC} is ready` })
      ).toHaveCount(role === "admin" ? 1 : 0);
    } finally {
      await session.context.close();
    }
  }
  const directors = await openPortalAs(browser, "admin");
  try {
    await directors.page.goto(reportUrl);
    await expect(reportDocument(directors.page)).toBeVisible();
    await expect(
      directors.page.getByRole("button", { exact: true, name: "Archive report" })
    ).toHaveCount(0);
  } finally {
    await directors.context.close();
  }
  // Reuse the existing synthetic credential; this local-only role fixture is restored below.
  setLocalAdminFixture(true);
  try {
    const admin = await openPortalAs(browser, "admin");
    try {
      await admin.page.goto(reportUrl);
      await admin.page.setViewportSize({ height: 844, width: 390 });
      await admin.page.getByRole("button", { exact: true, name: "Archive report" }).click();
      await expect(admin.page.getByRole("alertdialog")).toBeVisible();
      await capture(admin.page, info, "internal-report-admin-archive-confirm-phone");
      await holdToConfirmDelete(admin.page);
      await expect(
        admin.page.getByText("Archived reports, Admin only", { exact: true })
      ).toBeVisible();
      await admin.page.getByText("Archived reports, Admin only", { exact: true }).click();
      await capture(admin.page, info, "internal-report-admin-archive-phone");
      await admin.page.getByRole("button", { exact: true, name: "Restore report" }).click();
      await admin.page.getByTestId("portal-confirm-submit").click();
      await expect(
        admin.page.getByText("Submitted report. All CRM staff can read this snapshot.", {
          exact: true,
        })
      ).toBeVisible();
    } finally {
      await admin.context.close();
    }
  } finally {
    setLocalAdminFixture(false);
  }
});
