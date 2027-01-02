import { api } from "@convex/_generated/api";
import type { Company } from "@convex/everyFunction/company.fixture";
import { onTheMadeUpDate } from "@convex/everyFunction/moment.fixture";
import { compareWithRecord } from "@convex/everyFunction/record.fixture";
import { canAccessPortalRoute, PORTAL_ROUTES } from "@/lib/portal/portalRouteManifest";
import { connectFlowBackend } from "./flowBackend";
import { openPage } from "./flowPage";
import { defineFlow } from "./flowRuntime";
import { usualCompany } from "./keptCompany";
import { factsIn, words } from "./shownFacts";
import { onceStill } from "./stillness";

/**
 * What the lists show, column by column, for a company whose amounts, dates and names all differ:
 * a cell that shows the wrong one of two amounts, or another person's name, is another line here.
 */
const shown = (idle: () => boolean) =>
  onceStill(idle, () => {
    const page = document.querySelector("main");
    return page ? factsIn(page) : [];
  });

const TABS = 'main [role="tab"], main [role="radio"]';
const tabs = () => [...document.querySelectorAll<HTMLElement>(TABS)];

/** The page as it opens, and then under each of its tabs that shows something else. */
async function underEveryTab(idle: () => boolean) {
  const first = await shown(idle);
  const parts = first ? [first] : [];
  const seen = new Set([first]);
  for (const name of new Set(tabs().map(words))) {
    const tab = tabs().find((each) => words(each) === name);
    tab?.focus();
    tab?.click();
    // biome-ignore lint/performance/noAwaitInLoops: one tab after another
    const lines = await shown(idle);
    if (lines && !seen.has(lines)) {
      seen.add(lines);
      parts.push(`  under ${name}`, lines);
    }
  }
  return parts.join("\n");
}

async function everyList(company: Company, who: string) {
  const person = company.as(who);
  const access = await person.query(api.crm.staff.getMyPortalAccess, {});
  const permissions = new Set<string>(access.permissions);
  const lists = new Map<string, string>();
  for (const view of Object.keys(PORTAL_ROUTES)) {
    if (canAccessPortalRoute({ access, has: (one) => permissions.has(one), view })) {
      const backend = connectFlowBackend(person);
      // biome-ignore lint/performance/noAwaitInLoops: one page after another
      const page = await openPage({ access, address: `/portal/${view}`, backend, view });
      const lines = await underEveryTab(backend.idle);
      if (lines) {
        lists.set(view, `${view} for ${who}\n${lines}\n`);
      }
      page.close();
    }
  }
  return lists;
}

defineFlow("Every list shows the same amounts, dates and names as before", () =>
  onTheMadeUpDate(async () => {
    const company = await usualCompany();
    const difference = compareWithRecord("lists", await everyList(company, "Admin"), {
      accept: "bun run test:screen-records",
      at: new URL("./records/", import.meta.url),
      path: "src/flows/records",
      who: "The Staff Workspace",
    });
    if (difference) {
      throw new Error(difference);
    }
  })
);
