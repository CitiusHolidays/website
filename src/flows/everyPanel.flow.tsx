import { OUTSIDE_MANAGER } from "@convex/everyFunction/company.fixture";
import { onTheMadeUpDate } from "@convex/everyFunction/moment.fixture";
import { compareWithRecord } from "@convex/everyFunction/record.fixture";
import { allowedColumns, saveColumns } from "@/components/portal/operations/people/peopleState";
import { type AppPage, openAppPage } from "./flowAppPage";
import { defineFlow } from "./flowRuntime";
import { type OperationsCompany, openOperationsCompany } from "./operationsCompany";
import { operationsPage } from "./operationsPage";
import { DRAWER, everyPlaceOf } from "./operationsPlaces";
import { everythingIn } from "./shownFacts";
import { onceStill } from "./stillness";

/**
 * Every word of every page and panel of the Operations area, with what each field holds, for somebody
 * of each kind: who may do everything, who may not choose a tour manager, and who may only look.
 * A wrong person, a wrong figure or a field that came to somebody who may not see it is another line.
 */
const SEES_ALL = {
  readsExpiry: true,
  readsPassports: true,
  seesManagers: true,
  seesPayment: true,
  seesRooming: true,
};

async function everyPanel(company: OperationsCompany, who: string) {
  const shown = new Map<string, string>();
  const read = async (kind: string, name: string, page: AppPage) => {
    const { backend, close } = await openAppPage(company, page);
    const isPanel = page.address.includes("thing=");
    const lines = await onceStill(backend.idle, () => {
      const place = document.querySelector(isPanel ? DRAWER : "main");
      return place ? everythingIn(place) : [];
    });
    close();
    const refused = backend.failures.map(({ message, name: asked }) => `  ${asked}: ${message}\n`);
    const text = `${name} for ${who}\n${lines || "  nothing opens"}\n${refused.join("")}`;
    shown.set(kind, (shown.get(kind) ?? "") + text);
  };
  for (const { kind, name, page } of everyPlaceOf(company, who)) {
    // biome-ignore lint/performance/noAwaitInLoops: one page or panel after another
    await read(kind, name, page);
  }
  // Most columns are hidden until somebody adds them, and each has a right of its own.
  saveColumns(allowedColumns(SEES_ALL, false).map(({ id }) => id));
  await read("page people", "people, every column", operationsPage("people", who));
  saveColumns(null);
  return shown;
}

// Ticketing and the tour managers, of the staff and from outside, may look at a trip, each at other
// parts of it, and change nothing.
for (const who of ["Admin", "Operations", "Ticketing", "Tour Manager", OUTSIDE_MANAGER]) {
  defineFlow(`Every page and panel of Operations says the same to ${who} as before`, () =>
    onTheMadeUpDate(async () => {
      const company = await openOperationsCompany();
      const difference = compareWithRecord(`operations/${who}`, await everyPanel(company, who), {
        accept: "bun run test:screen-records",
        at: new URL("./records/", import.meta.url),
        path: "src/flows/records",
        who: "The Operations area",
      });
      if (difference) {
        throw new Error(difference);
      }
    })
  );
}
