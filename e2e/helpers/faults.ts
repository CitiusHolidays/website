import type { Page } from "@playwright/test";

/** Vercel serves these two scripts only on its own hosting, so a local copy never has them. */
const VERCEL_SCRIPTS = "/_vercel/";

/** Adds to `faults` every error the page throws or logs, and every server error it gets. */
export function watchForFaults(page: Page, role: string, faults: string[]) {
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
