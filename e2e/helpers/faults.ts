import type { Page } from "@playwright/test";

/** Vercel serves these two scripts only on its own hosting, so a local copy never has them. */
const VERCEL_SCRIPTS = "/_vercel/";
/** The public home page, which "Back to site" leads to and `bun run test:e2e:signed-in` does not build. */
const PUBLIC_HOME = /^https?:\/\/[^/]+\/(?:\?_rsc=[^/]*)?$/;

/** Adds to `faults` every error the page throws or logs, and every server error it gets. */
export function watchForFaults(page: Page, role: string, faults: string[]) {
  const report = (kind: string, detail: string) =>
    faults.push(`${role} on ${new URL(page.url()).pathname}: ${kind}: ${detail}`);
  page.on("pageerror", (error) => report("page error", error.message));
  page.on("console", (message) => {
    const { url } = message.location();
    const text = `${message.text()} (${url})`;
    if (
      message.type() === "error" &&
      !(text.includes(VERCEL_SCRIPTS) || (text.includes("404") && PUBLIC_HOME.test(url)))
    ) {
      report("logged error", text);
    }
  });
  page.on("response", (response) => {
    if (response.status() >= 500) {
      report("server error", `${response.status()} ${response.url()}`);
    }
  });
}
