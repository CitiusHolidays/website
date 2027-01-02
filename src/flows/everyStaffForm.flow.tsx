import { onTheMadeUpDate } from "@convex/everyFunction/moment.fixture";
import { expect } from "vitest";
import { sharedCompany } from "./flowAppPage";
import { defineFlow } from "./flowRuntime";
import { openOperationsCompany } from "./operationsCompany";
import { fillInAndSave } from "./staffForm";
import { FORMS, OPERATIONS_FORMS } from "./staffForms";

/**
 * The staff forms that live on a page of their own, filled in and saved the way staff do, on the
 * real backend functions: every word typed must be stored, or be on its way to the payment service.
 * The traveller checklist is not here: it draws without end where React Compiler does not run.
 * `bun run test:map` fails for a new form until a test names its file, as this one does.
 */
/** It stays open on purpose: useTripNote.ts keeps what is typed meanwhile for the next save. */
const KEEPS_TYPING = "travellerApp/parts/destination/TripNoteForm.tsx";
/** Their fields still take words after the press. Those words are not in what is being saved. */
const isOpenWhileSaving = (file: string) =>
  file.startsWith("operations/panels/") || OPEN_WHILE_SAVING.has(file);
const OPEN_WHILE_SAVING = new Set([
  "jobCard/TripAccessForm.tsx",
  "paymentReview/PaymentPanel.tsx",
  "record/SidePanelForm.tsx",
  "travellerApp/parts/day-plan/PlanDialog.tsx",
  "workspace/officeCheckIn/DeleteSessionForm.tsx",
  "workspace/officeCheckIn/OfficeSettingsDialog.tsx",
  "workspace/officeCheckIn/TeamRecordDialogs.tsx",
  "workspace/operations/PassportCheckForm.tsx",
]);

function keepsWhatWasTyped(file: string, save: () => ReturnType<typeof fillInAndSave>) {
  defineFlow(`Staff form ${file} keeps what was typed`, () =>
    onTheMadeUpDate(async () => {
      const { again, dead, failures, left, missing, open, screen, words } = await save();
      expect(dead, "a choice that is made does not show").toEqual([]);
      expect(again, "a second press while it saves sent it again").toBe(0);
      expect(left, "the browser itself would send the form and leave the page").toEqual([]);
      const isLocked = open.length === 0;
      expect(isLocked, "whether what is typed while it saves could be lost").toBe(
        !(isOpenWhileSaving(file) || file === KEEPS_TYPING)
      );
      expect(missing, `${screen}\n${JSON.stringify(failures)}`).toEqual([]);
      expect(words.length).toBeGreaterThan(0);
    })
  );
}

for (const [file, formIn] of Object.entries(FORMS)) {
  keepsWhatWasTyped(file, async () => {
    const company = await sharedCompany();
    return await fillInAndSave(company, formIn(company.ids));
  });
}
for (const [file, formIn] of Object.entries(OPERATIONS_FORMS)) {
  keepsWhatWasTyped(file, async () => {
    const company = await openOperationsCompany();
    return await fillInAndSave(company, formIn(company));
  });
}
