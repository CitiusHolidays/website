import { type BrowserContext, test as base, expect, type Page } from "@playwright/test";
import { storageStatePath } from "../helpers/auth";
import { watchForFaults } from "../helpers/faults";
import type { E2eRoleProfileKey } from "./staffProfiles";

const PHONE = { height: 844, width: 390 };
const DESKTOP = { height: 1000, width: 1440 };

interface OpenOptions {
  /**
   * For a journey that only loads pages: Playwright turns the browser's cache off once an address is
   * answered for the page, and each load then fetches all of the app's code again.
   */
  cached?: boolean;
  phone?: boolean;
  /**
   * Data Saver on, so a page does not also fetch the pages its links lead to. For journeys that load
   * many whole pages, which otherwise spend most of their time on pages nobody opens.
   */
  saveData?: boolean;
}

interface PortalFixtures {
  /** Opens the Staff Workspace signed in as this role, and fails the test on any fault it logs. */
  openAs: (role: E2eRoleProfileKey, options?: OpenOptions) => Promise<Page>;
}

/**
 * For journeys: a press that throws, logs an error or gets a server error fails its test. Journeys
 * save nothing, so tests of one worker share a role's browser session, with its loaded code.
 */
export const test = base.extend<PortalFixtures, { sessions: Map<string, BrowserContext> }>({
  openAs: async ({ browser, sessions }, use) => {
    const faults: string[] = [];
    const pages: Page[] = [];
    await use(async (role, { cached = false, phone = false, saveData = false } = {}) => {
      const key = `${role} ${phone ? "phone" : "desktop"}`;
      let session = sessions.get(key);
      if (!session) {
        session = await browser.newContext({
          hasTouch: phone,
          isMobile: phone,
          reducedMotion: "reduce",
          storageState: storageStatePath(role),
          viewport: phone ? PHONE : DESKTOP,
        });
        sessions.set(key, session);
      }
      const page = await session.newPage();
      pages.push(page);
      if (saveData) {
        await page.addInitScript(() => {
          Object.defineProperty(navigator, "connection", { value: { saveData: true } });
        });
      }
      // The payment provider is an outside service, so its answer to Check status is made up.
      if (!cached) {
        await page.route("**/api/portal/payment-links/*/check", (route) =>
          route.fulfill({ json: { message: "Still waiting for the payment.", status: "active" } })
        );
      }
      watchForFaults(page, role, faults);
      return page;
    });
    await Promise.all(pages.map((page) => page.close()));
    expect(faults, "faults the pages logged").toEqual([]);
  },
  sessions: [
    async ({ browserName: _browserName }, use) => {
      const sessions = new Map<string, BrowserContext>();
      await use(sessions);
      await Promise.all([...sessions.values()].map((session) => session.close()));
    },
    { scope: "worker" },
  ],
});
