import { type BrowserContext, test as base, expect, type Page } from "@playwright/test";
import { storageStatePath } from "../helpers/auth";
import type { E2eRoleProfileKey } from "./staffProfiles";

const PHONE = { height: 844, width: 390 };
const DESKTOP = { height: 1000, width: 1440 };

/** Vercel serves these two scripts only on its own hosting, so a local copy never has them. */
const VERCEL_SCRIPTS = "/_vercel/";

interface OpenOptions {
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

function watchForFaults(page: Page, role: string, faults: string[]) {
  const report = (kind: string, detail: string) =>
    faults.push(`${role} on ${new URL(page.url()).pathname}: ${kind}: ${detail}`);
  page.on("pageerror", (error) => report("page error", error.message));
  page.on("console", (message) => {
    const text = `${message.text()} (${message.location().url})`;
    if (message.type() === "error" && !text.includes(VERCEL_SCRIPTS)) {
      report("logged error", text);
    }
  });
  page.on("response", (response) => {
    if (response.status() >= 500) {
      report("server error", `${response.status()} ${response.url()}`);
    }
  });
}

/**
 * For journeys: a press that throws, logs an error or gets a server error fails its test. Journeys
 * save nothing, so tests of one worker share a role's browser session, with its loaded code.
 */
export const test = base.extend<PortalFixtures, { sessions: Map<string, BrowserContext> }>({
  openAs: async ({ browser, sessions }, use) => {
    const faults: string[] = [];
    const pages: Page[] = [];
    await use(async (role, { phone = false, saveData = false } = {}) => {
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
      watchForFaults(page, role, faults);
      return page;
    });
    await Promise.all(pages.map((page) => page.close()));
    expect(faults, "faults the pages logged").toEqual([]);
  },
  sessions: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright reads the fixtures this one needs from its first argument
    async ({}, use) => {
      const sessions = new Map<string, BrowserContext>();
      await use(sessions);
      await Promise.all([...sessions.values()].map((session) => session.close()));
    },
    { scope: "worker" },
  ],
});
