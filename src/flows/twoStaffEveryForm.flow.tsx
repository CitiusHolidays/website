import type { Company } from "@convex/everyFunction/company.fixture";
import { onTheMadeUpDate } from "@convex/everyFunction/moment.fixture";
import { expect } from "vitest";
import { forgetPostTourReportDraft } from "@/components/portal/postTour/usePostTourReportDraft";
import { defineFlow } from "./flowRuntime";
import { usualCompany } from "./keptCompany";
import type { LeftForm } from "./leaveForm";
import { DECIDED_ONCE, NO_CLASH, NOTHING_LEFT } from "./noClash";
import { openOperationsCompany } from "./operationsCompany";
import {
  FORMS,
  MODAL_FORMS,
  MORE_OPERATIONS_PANELS,
  MORE_PANELS,
  OPERATIONS_FORMS,
  SAVED_RECORDS,
} from "./staffForms";
import { twoStaffSave, workAfterBina } from "./twoStaffForm";

const LINES = [
  { isCutOff: false, line: "on a live connection" },
  { isCutOff: true, line: "on a lost connection" },
];

const cannotClash = new Set(Object.keys(NO_CLASH));

function twoStaff(name: string, open: () => Promise<[Company, LeftForm]>) {
  if (cannotClash.has(name)) {
    return;
  }
  for (const { isCutOff, line } of LINES) {
    defineFlow(`Two staff in ${name}, ${line}: the second is told, and nothing is lost`, () =>
      onTheMadeUpDate(async () => {
        const faults = await twoStaffSave(...(await open()), {
          isCutOff,
          isFinal: DECIDED_ONCE.has(name),
        });
        if (faults.length > 0) {
          throw new Error(faults.join("\n"));
        }
      })
    );
  }
  if (!(DECIDED_ONCE.has(name) || NOTHING_LEFT.has(name))) {
    defineFlow(`Two staff in ${name}, Bina first: the form goes on working for Asha`, () =>
      onTheMadeUpDate(async () => {
        const faults = await workAfterBina(...(await open()));
        if (faults.length > 0) {
          throw new Error(faults.join("\n"));
        }
      })
    );
  }
}
const office = async () => {
  const company = await usualCompany();
  // An earlier flow in this tab can have left words in the report of the same people.
  forgetPostTourReportDraft(company.staff["Tour Manager"], String(company.ids.jobCardId));
  return company;
};

for (const [file, formIn] of Object.entries(FORMS)) {
  twoStaff(file, async () => {
    const company = await office();
    return [company, formIn(company.ids)];
  });
}
for (const [file, formIn] of Object.entries({ ...MODAL_FORMS, ...MORE_PANELS, ...SAVED_RECORDS })) {
  twoStaff(file, async () => {
    const company = await office();
    return [company, formIn(company)];
  });
}
for (const [file, formIn] of Object.entries({ ...OPERATIONS_FORMS, ...MORE_OPERATIONS_PANELS })) {
  twoStaff(file, async () => {
    const company = await openOperationsCompany();
    return [company, formIn(company)];
  });
}

defineFlow("Two staff in every panel: each reason is about a form that is there", () => {
  const lines = new Set(
    [
      FORMS,
      MODAL_FORMS,
      MORE_PANELS,
      SAVED_RECORDS,
      OPERATIONS_FORMS,
      MORE_OPERATIONS_PANELS,
    ].flatMap(Object.keys)
  );
  const gone = [...cannotClash, ...DECIDED_ONCE, ...NOTHING_LEFT].filter(
    (name) => !lines.has(name)
  );
  expect(`No such form: ${gone.join(", ")}`).toBe("No such form: ");
  return Promise.resolve();
});
