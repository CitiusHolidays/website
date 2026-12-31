import { expect, test } from "@playwright/test";
import { openPortalAs } from "../helpers/auth";
import { cancelEntityModal, entityModal, expectEntityModalOpen } from "../helpers/modal";
import { screenshot } from "../helpers/picture";
import { E2E_SKIP_REASON, hasE2eCredentials } from "../helpers/skip";

test.describe("@review signed-in screenshot gaps", () => {
  test.skip(!hasE2eCredentials(), E2E_SKIP_REASON);

  test("Query table, command palette, columns and account menu", async ({ browser }, testInfo) => {
    const { context, page } = await openPortalAs(browser, "sales");
    try {
      await page.setViewportSize({ height: 1000, width: 1440 });
      await page.goto("/portal/queries");
      await expect(page.locator("[data-portal-route-component='QueriesView']")).toBeVisible();
      await expect(page.locator("tbody tr").first()).toBeVisible();
      await screenshot(page, testInfo, "queries-desktop");
      await page.getByRole("button", { name: /^Search commands \(/ }).click();
      await expect(page.getByRole("combobox", { name: "Search portal commands" })).toBeVisible();
      await screenshot(page, testInfo, "commands-desktop");
      await page.keyboard.press("Escape");
      await page.getByRole("button", { exact: true, name: "Columns" }).first().click();
      await screenshot(page, testInfo, "columns-desktop");
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: /Open account menu for/ }).click();
      await expect(page.getByRole("menu")).toBeVisible();
      await screenshot(page, testInfo, "account-menu-desktop");
      await page.keyboard.press("Escape");
      await page.setViewportSize({ height: 844, width: 390 });
      await screenshot(page, testInfo, "queries-phone");
      await page.getByRole("button", { exact: true, name: "Search" }).click();
      await expect(page.getByRole("combobox", { name: "Search portal commands" })).toBeVisible();
      await screenshot(page, testInfo, "commands-phone");
    } finally {
      await context.close();
    }
  });

  test("Ticketing overview at desktop and phone widths", async ({ browser }, testInfo) => {
    const { context, page } = await openPortalAs(browser, "ticketing-head");
    try {
      await page.setViewportSize({ height: 1000, width: 1440 });
      await page.goto("/portal/ticketing");
      await expect(
        page
          .locator("[data-portal-route-component='TicketDashboardView']")
          .filter({ visible: true })
      ).toBeVisible();
      await expect(page.getByText("FIT tickets", { exact: true })).toBeVisible();
      await screenshot(page, testInfo, "ticketing-overview-desktop");
      await page.setViewportSize({ height: 844, width: 390 });
      await screenshot(page, testInfo, "ticketing-overview-phone");
    } finally {
      await context.close();
    }
  });

  for (const scenario of [
    {
      action: "Add Hotel",
      component: "HotelRoomingView",
      id: "hotel",
      path: "/portal/hotels",
      role: "operations",
    },
    {
      action: "Add seat",
      component: "SeatView",
      id: "seat",
      path: "/portal/seat-allocation",
      role: "ticketing",
    },
    {
      action: "Create Visa Record",
      component: "VisaTrackingView",
      id: "visa",
      path: "/portal/visa",
      role: "operations",
    },
  ] as const) {
    test(`${scenario.id} form remains explicit at desktop and phone widths`, async ({
      browser,
    }, testInfo) => {
      const { context, page } = await openPortalAs(browser, scenario.role);
      try {
        await page.setViewportSize({ height: 1000, width: 1440 });
        await page.goto(scenario.path);
        await expect(
          page
            .locator(`[data-portal-route-component='${scenario.component}']`)
            .filter({ visible: true })
        ).toBeVisible();
        await page
          .getByTestId("portal-list-toolbar-actions")
          .getByRole("button", { exact: true, name: scenario.action })
          .click();
        await expectEntityModalOpen(page);
        await expect(entityModal(page)).toHaveCSS("opacity", "1");
        await screenshot(page, testInfo, `${scenario.id}-form-desktop`);
        await page.setViewportSize({ height: 844, width: 390 });
        await screenshot(page, testInfo, `${scenario.id}-form-phone`);
        await cancelEntityModal(page);
      } finally {
        await context.close();
      }
    });
  }
});
