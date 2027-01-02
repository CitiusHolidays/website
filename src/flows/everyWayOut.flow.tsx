import { openCompany } from "@convex/everyFunction/company.fixture";
import { onTheMadeUpDate } from "@convex/everyFunction/moment.fixture";
import { expect } from "vitest";
import { sharedCompany } from "./flowAppPage";
import { defineFlow } from "./flowRuntime";
import { type LeftForm, leaveEveryWay, type OpenCompany } from "./leaveForm";
import { openOperationsCompany } from "./operationsCompany";
import { panelsWithoutALine } from "./panelsWithWords";
import {
  FORMS,
  MODAL_FORMS,
  MORE_OPERATIONS_PANELS,
  MORE_PANELS,
  OPERATIONS_FORMS,
} from "./staffForms";

/**
 * Nobody loses a word that they typed in a side panel. Each one that takes words is opened as a person
 * opens it, filled in, and left by Escape, a press outside, a link on the page, the browser's Back and
 * the closing of the tab; and once more while its save runs. Each asks first, or holds still; Keep keeps
 * every word; Leave closes it, and the focus is where the person was.
 */
function wayOut(name: string, open: () => Promise<[OpenCompany, LeftForm]>) {
  defineFlow(`Way out of ${name}: nothing typed is lost`, () =>
    onTheMadeUpDate(async () => {
      const faults = await leaveEveryWay(...(await open()));
      if (faults.length > 0) {
        throw new Error(faults.join("\n"));
      }
    })
  );
}

for (const [file, formIn] of Object.entries(FORMS)) {
  wayOut(file, async () => {
    // Its own company: the flow that saves these forms deletes a session in the shared one.
    const company = await openCompany();
    company.goOn();
    return [company, formIn(company.ids)];
  });
}
for (const [file, formIn] of Object.entries({ ...MODAL_FORMS, ...MORE_PANELS })) {
  wayOut(file, async () => {
    const company = await sharedCompany();
    return [company, formIn(company)];
  });
}
for (const [file, formIn] of Object.entries({ ...OPERATIONS_FORMS, ...MORE_OPERATIONS_PANELS })) {
  wayOut(file, async () => {
    const company = await openOperationsCompany();
    return [company, formIn(company)];
  });
}

defineFlow("Way out of every panel: each that takes words has its line", () => {
  const lines = [FORMS, MORE_PANELS, OPERATIONS_FORMS, MORE_OPERATIONS_PANELS].flatMap(Object.keys);
  const { gone, missing } = panelsWithoutALine(lines);
  // A panel named here is new. Give it a line in staffForms.ts, and it is walked.
  expect(`No line: ${missing.join(", ")}`).toBe("No line: ");
  expect(`Holds no words any more: ${gone.join(", ")}`).toBe("Holds no words any more: ");
  return Promise.resolve();
});
