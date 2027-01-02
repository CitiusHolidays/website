import { api } from "@convex/_generated/api";
import type { Company } from "@convex/everyFunction/company.fixture";
import { onTheMadeUpDate } from "@convex/everyFunction/moment.fixture";
import { expect } from "vitest";
import { sharedCompany } from "./flowAppPage";
import { defineFlow } from "./flowRuntime";
import { type OperationsCompany, openOperationsCompany, typeAWrongYear } from "./operationsCompany";
import { operationsPage, spareTripPage, tripPage } from "./operationsPage";
import { fillInAndSave, type StaffForm } from "./staffForm";

/**
 * The staff forms that live on a page of their own, filled in and saved the way staff do, on the
 * real backend functions: every word typed must be stored, or be on its way to the payment service.
 * The traveller checklist is not here: it draws without end where React Compiler does not run.
 * `bun run test:map` fails for a new form until a test names its file, as this one does.
 */
type Ids = Company["ids"];

const office = () => import("@/app/portal/office-check-in/page");
const jobCard = () => import("@/app/portal/job-cards/[jobCardId]/page");
const app = ({ jobCardId }: Ids, part: string) => ({
  address: `/portal/job-cards/${jobCardId}?tab=app&part=${part}&full=1`,
  page: jobCard,
  params: { jobCardId: String(jobCardId) },
  who: "Operations",
});

const FORMS = {
  "entityModal/EntityModalShell.js": () => ({
    address: "/portal/expenses",
    page: () => import("@/app/portal/expenses/page"),
    press: ["F&B: Edit"],
    save: "Save",
    typed: {
      "Card Amount": "771",
      "Cash Amount": "772",
      "E-Pay Amount": "773",
      "Expense Date": "09/11/2026",
    },
    who: "Sales",
  }),
  "jobCard/TripAccessForm.tsx": (ids) => ({
    ...app(ids, "invites"),
    press: ["Give back: Name not recorded"],
    save: "Give access back",
  }),
  "paymentLinks/PaymentLinkForm.tsx": ({ invoiceId }) => ({
    address: `/portal/finance?open=invoice&id=${invoiceId}`,
    page: () => import("@/app/portal/finance/page"),
    press: ["New link"],
    save: "Create and send link",
    typed: { "Amount (INR)": "77", Email: "typed@public.test" },
    who: "Finance",
  }),
  "paymentReview/PaymentPanel.tsx": () => ({
    address: "/portal/payment-review",
    page: () => import("@/app/portal/payment-review/page"),
    press: ["Open Wrong amount paid, Kailash"],
    save: "Mark as checked",
    who: "Finance",
  }),
  "postTour/StructuredPostTourReport.tsx": ({ jobCardId }) => ({
    address: `/portal/post-tour-feedback?jobCardId=${jobCardId}&view=report`,
    page: () => import("@/app/portal/post-tour-feedback/page"),
    press: [],
    save: "Save draft",
    typed: { "Tour end date": "20/12/2026", "Tour start date": "19/12/2026" },
    who: "Tour Manager",
  }),
  // The panel around the payment and trip access forms. Here it takes a trip away.
  "record/SidePanelForm.tsx": (ids) => ({
    ...app(ids, "invites"),
    press: ["Take access away: Organizer"],
    save: "Take access away",
  }),
  "travel/schedule/TripForm.tsx": () => ({
    address: "/portal/travel-schedule?open=trip&id=new",
    page: () => import("@/app/portal/travel-schedule/page"),
    press: [],
    save: "Save travel",
    typed: { From: "17/12/2026", Through: "18/12/2026" },
    who: "Admin",
  }),
  "travellerApp/parts/contacts/RowForm.tsx": (ids) => ({
    ...app(ids, "contacts"),
    press: ["Add a contact"],
    save: "Add contact",
  }),
  "travellerApp/parts/day-plan/PlanDialog.tsx": () => ({
    address: "/portal/destination-pages",
    page: () => import("@/app/portal/destination-pages/(list)/page"),
    press: ["Add a destination"],
    save: "Add and open",
    who: "Admin",
  }),
  "travellerApp/parts/destination/TripNoteForm.tsx": (ids) => ({
    ...app(ids, "destination"),
    first: ({ as }) =>
      as("Operations").mutation(api.crm.destinationGuides.setForTrip, {
        guideId: ids.guideId ?? "",
        jobCardId: String(ids.jobCardId),
        note: "",
      }),
    press: [],
    save: "Save the note",
  }),
  "workspace/officeCheckIn/DeleteSessionForm.tsx": () => ({
    address: "/portal/office-check-in",
    page: office,
    press: ["Open Operations", "Delete session"],
    save: "Delete session",
    who: "Directors",
  }),
  "workspace/officeCheckIn/OfficeSettingsDialog.tsx": () => ({
    address: "/portal/office-check-in",
    page: office,
    press: ["Office setup", "Edit Pune"],
    save: "Save",
    typed: {
      "Accuracy limit (metres)": "77",
      "Address 1": "203.0.113.77",
      "Time zone": "Asia/Kolkata",
    },
    who: "Admin",
  }),
  "workspace/officeCheckIn/TeamRecordDialogs.tsx": () => ({
    address: "/portal/office-check-in",
    page: office,
    press: ["Open Sales", "Correct times"],
    save: "Save times",
    stored: { "09:07": "1794454620000", "10:08": "1794458280000" },
    typed: { "Clock-in time": "09:07", "Clock-out time": "10:08" },
    who: "Admin",
  }),
} satisfies Record<string, (ids: Ids) => StaffForm>;

/** What stands in a passport, typed by staff. It is stored as one locked text. */
const PASSPORT = {
  "Date of birth": "06/04/1988",
  "Expiry date": "21/11/2031",
  "Issue date": "22/11/2021",
  Nationality: "INDIAN",
  "Passport number": "Z7654321",
  "Place of birth": "PUNE",
  "Place of issue": "MUMBAI",
};
/** Issued after the old one, which ends soon. */
const NEW_DATES = { "Expiry date": "21/10/2036", "Issue date": "22/10/2026" };
const NEW_PASSPORT = { ...NEW_DATES, "Passport number": "Z8765432" };
const readPassport = ({ as }: Company, travellerId: string | undefined) =>
  as("Operations").mutation(api.crm.passportCheck.openPassportCheck, {
    travellerId: String(travellerId),
  });
const HOTEL = { "Check in": "11/12/2026", "Check out": "14/12/2026" };
const DATES = { "Comes back on": "17/12/2026", "Leaves on": "11/12/2026" };
const PERSON = { "Travels on another day": "12/12/2026", "Visa appointment": "24/11/2026" };

/** The forms in the panels of Operations, each in a company of its own that has been worked on. */
const OPERATIONS_FORMS = {
  "operations/panels/AddPersonPanel.tsx": (company) => ({
    ...tripPage(company, "Operations", "add"),
    press: [],
    save: "Add",
  }),
  "operations/panels/DoubtPanel.tsx": (company) => ({
    ...tripPage(company, "Operations", "doubt", company.files.stranger),
    choose: {
      Sex: "F (female)",
      "Whose passport is this?": "Somebody new, in JC/SA/001/26-27 / B01",
    },
    press: [],
    readBack: async (opened) => {
      const made = await opened.t.run(({ db }) => db.query("travellers").order("desc").first());
      return await readPassport(opened, made?._id);
    },
    save: "Save and add",
    typed: { ...PASSPORT, "Given names": "MIRA", Surname: "AIYAR" },
  }),
  "operations/panels/GroupPanel.tsx, a new group": (company) => ({
    ...tripPage(company, "Operations", "group", "new"),
    press: [],
    save: "Save",
    typed: DATES,
  }),
  "operations/panels/GroupPanel.tsx, the first group": (company) => ({
    ...tripPage(company, "Operations", "group", company.ids.travelBatchId),
    press: [],
    save: "Save",
    typed: DATES,
  }),
  "operations/panels/HotelPanel.tsx, a new hotel": (company) => ({
    ...tripPage(company, "Operations", "hotel", "new"),
    press: [],
    save: "Save",
    typed: HOTEL,
  }),
  "operations/panels/HotelPanel.tsx, the hotel of the trip": (company) => ({
    ...tripPage(company, "Operations", "hotel", company.ids.hotelId),
    press: [],
    save: "Save",
    typed: HOTEL,
  }),
  "operations/panels/PassportDatesPanel.tsx": (company) => ({
    ...tripPage(company, "Operations", "expiry", `new.${company.ids.companionId}`),
    press: [],
    readBack: (opened) => readPassport(opened, company.ids.companionId),
    save: "Save the new passport",
    typed: NEW_PASSPORT,
  }),
  "operations/panels/PassportDatesPanel.tsx, the dates alone": (company) => ({
    ...tripPage(company, "Operations", "expiry", `wrong.${company.ids.companionId}`),
    first: async (opened) => {
      await typeAWrongYear(opened);
      return null;
    },
    press: [],
    readBack: (opened) => readPassport(opened, company.ids.companionId),
    save: "Save the dates",
    typed: NEW_DATES,
  }),
  "operations/panels/PersonPanel.tsx, a child": (company) => ({
    ...tripPage(company, "Operations", "person", company.ids.childId),
    press: [],
    save: "Save",
    typed: PERSON,
  }),
  "operations/panels/PersonPanel.tsx, an adult": (company) => ({
    ...tripPage(company, "Operations", "person", company.ids.travellerId),
    press: [],
    save: "Save",
    typed: PERSON,
  }),
  // The form that all the panels here are drawn with, as the dates of a trip use it.
  "operations/panels/panelParts.tsx": (company) => ({
    ...spareTripPage(company, "Admin", "dates"),
    press: [],
    save: "Save the dates",
    typed: DATES,
  }),
  "travel/externalTourManagers/ProfileAssignments.tsx": ({ ids }) => ({
    ...operationsPage("managers", "Admin", `manager.profile.${ids.externalProfileId}`),
    besideAnother: true,
    choose: { "Assign to a Job Card": "JC/SA/001", "Travel in series": "B02" },
    press: [],
    save: "Add assignment",
  }),
  "travel/externalTourManagers/ProfileForm.tsx": () => ({
    ...operationsPage("managers", "Admin", "manager.profile.new"),
    press: [],
    save: "Save profile",
  }),
  "workspace/operations/PassportCheckForm.tsx": (company) => ({
    ...tripPage(company, "Operations", "compare", company.ids.companionId),
    choose: { Sex: "M (male)" },
    press: [],
    readBack: (opened) => readPassport(opened, company.ids.companionId),
    save: "It matches",
    typed: PASSPORT,
  }),
} satisfies Record<string, (company: OperationsCompany) => StaffForm>;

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
