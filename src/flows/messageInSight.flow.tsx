import { type Company, openCompany } from "@convex/everyFunction/company.fixture";
import { onTheMadeUpDate } from "@convex/everyFunction/moment.fixture";
import { ConvexError } from "convex/values";
import { expect } from "vitest";
import { appears, holdWrites, nameOf, typeEverywhere } from "./flowAppPage";
import { defineFlow } from "./flowRuntime";
import { type LeftForm, openForm, placeOfForm, workIn } from "./leaveForm";
import { saysWhy, watchSight } from "./messageInSight";
import { openOperationsCompany } from "./operationsCompany";
import { operationsPage, tripPage } from "./operationsPage";
import {
  FORMS,
  MODAL_FORMS,
  MORE_OPERATIONS_PANELS,
  MORE_PANELS,
  OPERATIONS_FORMS,
  SAVED_RECORDS,
} from "./staffForms";
import { onceStill } from "./stillness";
import { pressSave } from "./twoStaffForm";

/**
 * Every staff form whose save the server refuses, twice with the same words. Whoever pressed Save has to
 * see why without looking for it. `twoStaffForm.ts` asks the same where a colleague saved first.
 */
const SHEET =
  "needs a sheet that was checked first; spreadsheetModalShell.tsx scrolls to its message";
/** Forms that are not pressed here, each with the reason. */
const NOT_PRESSED = {
  "operations/panels/SheetReader.tsx": SHEET,
  "SaveViewDialog.js": "says it under its only field, in a panel that has nothing to scroll",
  "travellerApp/parts/day-plan/StartPlanDialog.tsx": "asks the server for nothing",
  "travellerApp/parts/destination/TripNoteForm.tsx": "says it in one line with the button",
  "workspace/modals/CommercialFilesModal.tsx": "says it right above the button that uploads",
  "workspace/modals/FlightImportModal.tsx": SHEET,
  "workspace/modals/PassengerImportModal.tsx": SHEET,
} satisfies Record<string, string>;
const notPressed = new Set(Object.keys(NOT_PRESSED));
const REFUSED = "The made-up server says no.";

/** The button that sends a form whose line in `staffForms.ts` does not name it. */
function sendButton() {
  const button = placeOfForm().querySelector("button[type=submit]");
  if (!button) {
    throw new Error(`No button sends this form: ${nameOf(placeOfForm()).slice(0, 200)}`);
  }
  return button;
}

async function refusedTwice(company: Company, form: LeftForm) {
  const { page } = await openForm(company, form);
  const still = () => onceStill(page.backend.idle, () => [nameOf(document.body)]);
  try {
    await workIn(form);
    const save = form.save ?? nameOf(sendButton());
    const pressAndLook = async (press: string) => {
      const outOfSight = watchSight();
      // The server takes a moment, in which a question before the save has gone.
      const writes = holdWrites(page.backend);
      await pressSave(page, save);
      await still();
      writes.refuse(new ConvexError(REFUSED));
      await still();
      const fault = saysWhy()
        ? outOfSight()
        : `Nothing says why: ${nameOf(placeOfForm()).slice(0, 300)}`;
      return fault ? [`At the ${press} press. ${fault}`] : [];
    };
    const first = await pressAndLook("first");
    return [...first, ...(await pressAndLook("second"))];
  } finally {
    page.close();
  }
}

const walked = new Set<string>();
function staysInSight(name: string, open: () => Promise<[Company, LeftForm]>) {
  walked.add(name);
  if (notPressed.has(name)) {
    return;
  }
  defineFlow(`Refused in ${name}: the message is in sight`, () =>
    onTheMadeUpDate(async () => {
      const faults = await refusedTwice(...(await open()));
      if (faults.length > 0) {
        throw new Error(faults.join("\n"));
      }
    })
  );
}

const office = async () => {
  const company = await openCompany();
  company.goOn();
  return company;
};
for (const [file, formIn] of Object.entries(FORMS)) {
  staysInSight(file, async () => {
    const company = await office();
    return [company, formIn(company.ids)];
  });
}
for (const [file, formIn] of Object.entries({ ...MODAL_FORMS, ...MORE_PANELS, ...SAVED_RECORDS })) {
  staysInSight(file, async () => {
    const company = await office();
    return [company, formIn(company)];
  });
}
for (const [file, formIn] of Object.entries({ ...OPERATIONS_FORMS, ...MORE_OPERATIONS_PANELS })) {
  staysInSight(file, async () => {
    const company = await openOperationsCompany();
    return [company, formIn(company)];
  });
}

defineFlow("Refused in every form: each reason is about a form that is there", () => {
  const gone = [...notPressed].filter((name) => !walked.has(name));
  return gone.length > 0
    ? Promise.reject(new Error(`No such form: ${gone.join(", ")}`))
    : Promise.resolve();
});

const TYPED_BESIDE = "Ash";
const SEARCH = 'main input[placeholder^="A name"]';
/** Presses Save while the server still thinks, and goes on with something else before it refuses. */
defineFlow("Refused while Asha types in the search beside a person: her letters stay", () =>
  onTheMadeUpDate(async () => {
    const company = await openOperationsCompany();
    const person = tripPage(company, "Operations", "person", company.ids.travellerId);
    const thing = new URL(person.address, window.location.origin).searchParams.get("thing") ?? "";
    const form = { ...operationsPage("people", "Operations", thing), press: [] };
    const { page } = await openForm(company, form);
    try {
      await workIn(form);
      const search = await appears(
        "The search box",
        () => document.querySelector<HTMLInputElement>(SEARCH) ?? undefined
      );
      const writes = holdWrites(page.backend);
      await pressSave(page, "Save");
      search.focus();
      typeEverywhere({ "Find a person": TYPED_BESIDE }, document.body, { fields: SEARCH });
      writes.refuse(new ConvexError(REFUSED));
      await onceStill(page.backend.idle, () => [nameOf(document.body)]);
      expect(nameOf(placeOfForm())).toContain(REFUSED);
      expect(document.activeElement === search && search.value).toBe(TYPED_BESIDE);
    } finally {
      page.close();
    }
  })
);

defineFlow("Refused for one tour manager, saved for the next: nobody is led back", () =>
  onTheMadeUpDate(async () => {
    const company = await openOperationsCompany();
    const form = { ...tripPage(company, "Admin", "tourManager"), press: [] };
    const { page } = await openForm(company, form);
    const still = () => onceStill(page.backend.idle, () => [nameOf(document.body)]);
    try {
      await workIn(form);
      const [first = "", second = ""] = [...placeOfForm().querySelectorAll("button")]
        .map(nameOf)
        .filter((name) => name.startsWith("Save the note for"));
      const writes = holdWrites(page.backend, new ConvexError(REFUSED));
      await pressSave(page, first);
      await still();
      expect(nameOf(document.activeElement ?? document.body)).toContain(REFUSED);
      writes.holdNoMore();
      await pressSave(page, second);
      await still();
      expect(nameOf(document.body)).toContain("The note is saved.");
      expect(nameOf(placeOfForm())).toContain(REFUSED);
      expect(nameOf(document.activeElement ?? document.body)).not.toContain(REFUSED);
    } finally {
      page.close();
    }
  })
);
