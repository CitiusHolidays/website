import { join } from "node:path";
import { type Browser, expect } from "@playwright/test";
import { vercelProtectionBrowserHeaders } from "../../config/e2e/vercel-protection";
import type { E2eRoleProfileKey } from "../fixtures/staffProfiles";
import { watchForFaults } from "./faults";

export function storageStatePath(role: E2eRoleProfileKey) {
  return join(process.cwd(), "e2e", ".auth", `${role}.json`);
}

function customerStorageStatePath() {
  return join(process.cwd(), "e2e", ".auth", "customer.json");
}

/**
 * Signs in as this role in a session of its own. Closing the session fails the test on any fault its
 * pages logged, beside whatever else went wrong.
 */
export async function openPortalAs(browser: Browser, role: E2eRoleProfileKey) {
  const context = await browser.newContext({
    extraHTTPHeaders: vercelProtectionBrowserHeaders(),
    storageState: storageStatePath(role),
  });
  const faults: string[] = [];
  context.on("page", (opened) => watchForFaults(opened, role, faults));
  const close = context.close.bind(context);
  context.close = async (options) => {
    await close(options);
    expect.soft(faults, "faults the pages logged").toEqual([]);
  };
  const page = await context.newPage();
  return { context, page };
}

export async function openCustomerAccount(browser: Browser) {
  const context = await browser.newContext({
    extraHTTPHeaders: vercelProtectionBrowserHeaders(),
    storageState: customerStorageStatePath(),
  });
  const page = await context.newPage();
  return { context, page };
}
