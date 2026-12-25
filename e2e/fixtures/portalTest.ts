import { test as base, expect, type Page } from "@playwright/test";
import { storageStatePath } from "../helpers/auth";
import type { E2eRoleProfileKey } from "./staffProfiles";

export const PHONE = { height: 844, width: 390 };
const DESKTOP = { height: 1000, width: 1440 };

/** Vercel serves these two scripts only on its own hosting, so a local copy never has them. */
const VERCEL_SCRIPTS = "/_vercel/";

interface OpenOptions {
  phone?: boolean;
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

/** For journeys: a press that throws, logs an error or gets a server error fails its test. */
export const test = base.extend<PortalFixtures>({
  openAs: async ({ browser }, use) => {
    const faults: string[] = [];
    const contexts: { close: () => Promise<void> }[] = [];
    await use(async (role, { phone = false } = {}) => {
      const context = await browser.newContext({
        hasTouch: phone,
        isMobile: phone,
        reducedMotion: "reduce",
        storageState: storageStatePath(role),
        viewport: phone ? PHONE : DESKTOP,
      });
      contexts.push(context);
      const page = await context.newPage();
      watchForFaults(page, role, faults);
      return page;
    });
    await Promise.all(contexts.map((context) => context.close()));
    expect(faults, "faults the pages logged").toEqual([]);
  },
});
