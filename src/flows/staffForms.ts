import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import type { Company } from "@convex/everyFunction/company.fixture";
import { fromAny } from "@total-typescript/shoehorn";
import type { ModalCommandId } from "@/lib/portal/modalCommandAdapter";
import type { LeftForm } from "./leaveForm";
import type { OperationsCompany } from "./operationsCompany";
import { operationsPage, spareTripPage, tripPage } from "./operationsPage";
import type { StaffForm } from "./staffForm";

/** Where each staff form is, and what goes in it. `bun run test:map` reads the files named here. */
type Ids = Company["ids"];

const office = () => import("@/app/portal/office-check-in/page");
const jobCard = () => import("@/app/portal/job-cards/[jobCardId]/page");
const app = ({ jobCardId }: Ids, part: string) => ({
  address: `/portal/job-cards/${jobCardId}?tab=app&part=${part}&full=1`,
  page: jobCard,
  params: { jobCardId: String(jobCardId) },
  who: "Operations",
});

export const FORMS = {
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
    kept: "usePostTourReportDraft.ts keeps the draft for the next visit in this tab",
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
    goOn: "Keep mine",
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
      "Address 2": "203.0.113.78",
      "Time zone": "Asia/Kolkata",
    },
    who: "Admin",
  }),
  "workspace/officeCheckIn/TeamRecordDialogs.tsx": () => ({
    address: "/portal/office-check-in",
    otherwise: { "Clock-in time": "09:17", "Clock-out time": "10:18" },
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
/** The two dates that are typed again when they look wrong, or for the next passport. */
const PASSPORT_DATES = { "Expiry date": "20/11/2031", "Issue date": "21/11/2021" };
const OTHER_PASSPORT_DATES = { "Expiry date": "18/11/2031", "Issue date": "19/11/2021" };
const readPassport = ({ as }: Company, travellerId: string | undefined) =>
  as("Operations").mutation(api.crm.passportCheck.openPassportCheck, {
    travellerId: String(travellerId),
  });
const HOTEL = { "Check in": "11/12/2026", "Check out": "14/12/2026" };
const DATES = { "Comes back on": "17/12/2026", "Leaves on": "11/12/2026" };
const PERSON = { "Travels on another day": "12/12/2026", "Visa appointment": "24/11/2026" };

/** The forms in the panels of Operations, each in a company of its own that has been worked on. */
export const OPERATIONS_FORMS = {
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
    ...tripPage(company, "Operations", "expiry", `wrong.${company.ids.companionId}`),
    // A year of two digits was read as one of the last century.
    first: async ({ ids, t }) => {
      await t.run(({ db }) =>
        db.patch("travellers", fromAny<Id<"travellers">, unknown>(ids.companionId), {
          passportExpiryDate: "1931-04-18",
        })
      );
      return null;
    },
    otherwise: OTHER_PASSPORT_DATES,
    press: [],
    readBack: (opened) => readPassport(opened, company.ids.companionId),
    save: "Save the dates",
    typed: PASSPORT_DATES,
  }),
  "operations/panels/PassportDatesPanel.tsx, a new passport": (company) => ({
    ...tripPage(company, "Operations", "expiry", `new.${company.ids.companionId}`),
    otherwise: { ...OTHER_PASSPORT_DATES, "Passport number": "Z7654323" },
    press: [],
    readBack: (opened) => readPassport(opened, company.ids.companionId),
    save: "Save the new passport",
    typed: { ...PASSPORT_DATES, "Passport number": "Z7654322" },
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
    goOn: "Open it again",
    otherwise: { ...PASSPORT, "Place of birth": "NAGPUR" },
    press: [],
    readBack: (opened) => readPassport(opened, company.ids.companionId),
    save: "It matches",
    typed: PASSPORT,
  }),
} satisfies Record<string, (company: OperationsCompany) => StaffForm>;

const queries = () => import("@/app/portal/queries/page");
const jobCards = () => import("@/app/portal/job-cards/(list)/page");
const expenses = () => import("@/app/portal/expenses/page");
/** From the menu of a row, as staff open them. */
const QUERY_MENU = "More actions for Q-0001";
const JOB_MENU = "More actions for JC/SA/001/26-27";
const onQueries = (press: readonly string[], save = "Save"): LeftForm => ({
  address: "/portal/queries",
  page: queries,
  press,
  save,
  who: "Admin",
});
const onJobCards = (press: readonly string[], save = "Save"): LeftForm => ({
  address: "/portal/job-cards",
  page: jobCards,
  press,
  save,
  who: "Admin",
});

/** No screen opens it any more: "Assign teams" and the Job Card creators took its place. */
type UnopenedModal = "assignJobCardCreator";

/** The list with the SPOC, and not the one with the record: that stays. */
const spoc = (label: string, mine: string, other: string) => ({
  choicesStay: true,
  choose: { [label]: mine },
  chooseOtherwise: { [label]: other },
});

/** Every form of `EntityModalShell.js`. A new one in MODAL_COMMAND_IDS has to have its line here. */
export const MODAL_FORMS = {
  addJobCardCollaborator: () => onJobCards([JOB_MENU, "Share"]),
  addProposalCollaborator: () => ({
    address: "/portal/proposals",
    page: () => import("@/app/portal/proposals/page"),
    press: ["More actions for P-0001", "Invite Contracting"],
    save: "Save",
    who: "Admin",
  }),
  approvalDecide: () => ({
    address: "/portal/approvals",
    page: () => import("@/app/portal/approvals/page"),
    press: ["More actions for APR-0002", "Reject APR-0002"],
    save: "Save",
    who: "Admin",
  }),
  assignContracting: ({ orders }) => ({
    ...onQueries([]),
    ...spoc("Contracting SPOC", "Contracting Head", "Contracting Cement"),
    address: `/portal/queries?open=assignContracting&id=${orders.asked.queryId}`,
  }),
  assignContractingOwner: () => ({
    ...onJobCards([JOB_MENU, "Assign Contracting"]),
    ...spoc("Contracting SPOC", "Contracting Head", "Second Group Guide"),
  }),
  assignOperationsOwner: () => onJobCards([JOB_MENU, "Assign Ops"]),
  assignQueryTeams: () => ({
    ...onQueries([QUERY_MENU, "Assign teams"]),
    choicesStay: true,
    choose: { "Contracting SPOC": "Contracting Head" },
    chooseOtherwise: { "Contracting SPOC": "Contracting Cement" },
  }),
  assignQueryTicketing: ({ orders }) => ({
    ...onQueries([]),
    ...spoc("Ticketing SPOC", "Head of Ticketing", "Second Group Guide"),
    address: `/portal/queries?open=assignQueryTicketing&id=${orders.asked.queryId}`,
  }),
  assignTicketingOwner: () => ({
    ...onJobCards([JOB_MENU, "Assign Ticketing"]),
    ...spoc("Ticketing SPOC", "Head of Ticketing", "Second Group Guide"),
  }),
  expense: () => ({
    address: "/portal/expenses",
    page: expenses,
    press: ["Add Expense"],
    save: "Save",
    typed: { "Expense Date": "09/11/2026" },
    who: "Sales",
  }),
  expenseReject: () => ({
    address: "/portal/expenses",
    page: expenses,
    press: ["More actions for Hotel expense Office", "Finance reject"],
    save: "Reject",
    who: "Admin",
  }),
  invoice: () => ({
    address: "/portal/finance",
    page: () => import("@/app/portal/finance/page"),
    press: ["Open Journey Textiles JC/SA/001/26-27", "Edit invoice"],
    save: "Save",
    who: "Admin",
  }),
  jobCard: () => onJobCards([JOB_MENU, "Edit"]),
  leave_create: () => ({
    address: "/portal/employees-on-leave",
    page: () => import("@/app/portal/employees-on-leave/page"),
    press: ["Record Leave"],
    save: "Save",
    typed: { "End Date": "18/12/2026", "Start Date": "17/12/2026" },
    who: "Admin",
  }),
  pnr: () => ({
    address: "/portal/flights",
    page: () => import("@/app/portal/flights/page"),
    press: ["Add PNR"],
    save: "Save",
    who: "Admin",
  }),
  proposal: () => ({
    address: "/portal/proposals",
    page: () => import("@/app/portal/proposals/page"),
    press: ["More actions for P-0001", "Edit"],
    save: "Save",
    typed: { Tax: "0.01" },
    who: "Admin",
  }),
  query: () => onQueries([QUERY_MENU, "Edit query"], "Save query"),
  queryStatus: () => ({
    address: "/portal/contracting",
    choicesStay: true,
    page: () => import("@/app/portal/contracting/page"),
    press: ["Q-0001: Status"],
    save: "Save",
    who: "Contracting",
  }),
  removeJobCardCollaborator: ({ ids, staff }) => ({
    ...onJobCards([JOB_MENU, "Unshare"]),
    choicesStay: true,
    choose: { Collaborator: "Operations" },
    first: ({ as }) =>
      as("Admin").mutation(api.crm.jobCards.addCollaborator, {
        jobCardId: String(ids.jobCardId),
        staffId: staff.Operations,
      }),
  }),
  removeProposalCollaborator: ({ orders, staff }) => ({
    address: "/portal/proposals",
    choicesStay: true,
    choose: { Collaborator: "Contracting" },
    first: ({ as }) =>
      as("Admin").mutation(api.crm.proposals.addCollaborator, {
        proposalId: String(orders.priced.proposalId),
        staffId: staff.Contracting,
      }),
    page: () => import("@/app/portal/proposals/page"),
    press: ["More actions for P-0001", "Unshare"],
    save: "Save",
    who: "Admin",
  }),
  salesDecision: () => onQueries(["Sales Decision"]),
  seat: () => ({
    address: "/portal/seat-allocation",
    page: () => import("@/app/portal/seat-allocation/page"),
    press: ["Edit seat 12A"],
    save: "Save",
    who: "Admin",
  }),
  staff: () => ({
    address: "/portal/settings",
    page: () => import("@/app/portal/settings/page"),
    press: ["Sales: Edit"],
    save: "Save",
    who: "Admin",
  }),
  ticket: () => ({
    address: "/portal/tickets",
    page: () => import("@/app/portal/tickets/page"),
    press: ["Edit T-1"],
    save: "Save",
    who: "Admin",
  }),
  travelBatch: () => onJobCards([JOB_MENU, "Add Travel Batch"]),
  traveller: () => ({ ...onJobCards(["Search"]), find: "New traveller" }),
} satisfies Record<Exclude<ModalCommandId, UnopenedModal>, (company: Company) => LeftForm>;

const GUESTS = [
  ["Full Name", "Gender"],
  ["Made Upname", "Female"],
];

/** Records that are saved already, where the lists above open the same form for a new one. */
export const SAVED_RECORDS = {
  "a contact of the trip": ({ ids }) => ({
    ...app(ids, "contacts"),
    goOn: "Keep mine",
    press: ["More actions for Baku desk", "Edit"],
    save: "Save",
  }),
  "a leave": () => ({
    address: "/portal/employees-on-leave",
    otherwise: { "End Date": "20/12/2026", "Start Date": "19/12/2026" },
    page: () => import("@/app/portal/employees-on-leave/page"),
    press: ["More actions for leave for Sales", "Edit leave for Sales"],
    save: "Save",
    typed: { "End Date": "18/12/2026", "Start Date": "17/12/2026" },
    who: "Admin",
  }),
  "a PNR": ({ ids }) => ({
    address: `/portal/ticketing?open=pnr&id=${ids.pnrId}`,
    page: () => import("@/app/portal/ticketing/page"),
    press: ["Edit PNR"],
    save: "Save",
    who: "Admin",
  }),
  "a trip on the travel schedule": ({ ids }) => ({
    address: `/portal/travel-schedule?open=trip&id=${ids.travelId}`,
    otherwise: { From: "19/12/2026", Through: "20/12/2026" },
    page: () => import("@/app/portal/travel-schedule/page"),
    press: ["Edit trip"],
    save: "Save travel",
    typed: { From: "17/12/2026", Through: "18/12/2026" },
    who: "Admin",
  }),
  "an expense": () => ({
    address: "/portal/expenses",
    page: expenses,
    press: ["F&B: Edit"],
    save: "Save",
    typed: { "Expense Date": "09/11/2026" },
    who: "Sales",
  }),
} satisfies Record<string, (company: Company) => LeftForm>;

/** Panels that hold words and that no list above has: by file, and what is open in it. */
export const MORE_PANELS = {
  "destinations/AddDestinationDialog.tsx": () => ({
    address: "/portal/destination-pages",
    page: () => import("@/app/portal/destination-pages/(list)/page"),
    press: ["Add a destination"],
    who: "Admin",
  }),
  "PortalTableLayouts.tsx": () => ({
    ...onQueries(["Columns", "Save this layout"]),
    save: undefined,
  }),
  "postTour/PostTourFeedbackView.tsx": ({ ids }) => ({
    address: `/portal/post-tour-feedback?open=tourFeedback&id=${ids.jobCardId}&view=managers`,
    page: () => import("@/app/portal/post-tour-feedback/page"),
    press: [],
    save: "Save feedback",
    who: "Tour Manager",
  }),
  "postTour/TravelerFeedbackPanel.tsx": ({ ids }) => ({
    address: `/portal/post-tour-feedback?open=tourFeedback&id=${ids.jobCardId}&view=travellers`,
    page: () => import("@/app/portal/post-tour-feedback/page"),
    press: [],
    who: "Operations",
  }),
  "record/useRecordEdit.ts": ({ orders }) => ({
    address: `/portal/queries?open=query&id=${orders.asked.queryId}`,
    page: queries,
    press: ["Edit trip"],
    save: "Save",
    who: "Admin",
  }),
  "SaveViewDialog.js": () => ({ ...onQueries([]), press: ["Inquiry0, 0 queries", "Save view"] }),
  "travellerApp/parts/day-plan/StartPlanDialog.tsx": ({ ids }) => ({
    ...app(ids, "day-plan"),
    press: ["B01 · trip's plan", "Start a plan for B01"],
    tick: ["empty"],
  }),
  "travellerApp/parts/destination/ChooseDialog.tsx": ({ ids }) => ({
    ...app(ids, "destination"),
    // The only page there is stands chosen already, so there has to be another one.
    first: async ({ as, t }) => {
      const pages = await t.run(({ db }) => db.query("destinationGuides").collect());
      if (pages.length < 2) {
        await as("Admin").mutation(api.crm.destinationGuides.saveDraft, {
          content: { intro: "", matches: [], sections: [], title: "Goa" },
          expectedRevision: 0,
        });
      }
      return null;
    },
    press: ["Choose another page"],
    save: "Use this page",
    tick: ["Goa"],
  }),
  "travellerApp/parts/destination/SacredPlaces.tsx": ({ ids }) => ({
    ...app(ids, "destination"),
    press: ["Choose the sacred places"],
    tick: [""],
  }),
  "workspace/inboundLeads/InboundLeadTriage.tsx": () => ({
    address: "/portal/inbound-leads",
    page: () => import("@/app/portal/inbound-leads/page"),
    press: ["Open Website Visitor"],
    save: "Convert to Query",
    who: "Admin",
  }),
  "workspace/modals/CommercialFilesModal.tsx": () => ({
    ...onQueries([QUERY_MENU, "Files"]),
    save: undefined,
  }),
  "workspace/modals/FlightImportModal.tsx": () => ({
    address: "/portal/flights",
    page: () => import("@/app/portal/flights/page"),
    press: ["More", "Import Flights"],
    sheet: [
      ["Date", "Airline", "Flight", "Departure", "From", "Arrival", "To"],
      ["12-Jan-27", "Test Air", "TA 101", "10:00", "DEL", "12:00", "BOM"],
    ],
    who: "Admin",
  }),
  "workspace/modals/PassengerImportModal.tsx": () => ({
    address: "/portal/ticketing",
    page: () => import("@/app/portal/ticketing/page"),
    press: ["More", "Import Passengers"],
    sheet: GUESTS,
    who: "Admin",
  }),
  "workspace/officeCheckIn/OfficeSetupPanel.tsx": () => ({
    address: "/portal/office-check-in",
    page: office,
    press: ["Office setup", "Add office"],
    save: "Add office",
    typed: { "Short code": "GOA" },
    who: "Admin",
  }),
  "workspace/officeCheckIn/OfficeStaffDialog.tsx": () => ({
    address: "/portal/office-check-in",
    page: office,
    press: ["Office setup", "Staff (2)"],
    save: "Save changes",
    tick: ["Ticketing"],
    who: "Admin",
  }),
  "workspace/officeCheckIn/TeamRecordDialogs.tsx, a new entry": () => ({
    address: "/portal/office-check-in",
    page: office,
    press: ["Open Ticketing"],
    save: "Add entry",
    typed: { "Clock-in time": "09:07", "Clock-out time": "10:08" },
    who: "Admin",
  }),
  "workspace/officeCheckIn/TeamRecordDialogs.tsx, a review": () => ({
    address: "/portal/office-check-in",
    page: office,
    press: ["Open Sales", "Review"],
    save: "Save review",
    tick: ["No, reject it"],
    who: "Admin",
  }),
} satisfies Record<string, (company: Company) => LeftForm>;

/** The panels of Operations that hold words and are in no list above, by their name in the address. */
export const MORE_OPERATIONS_PANELS = {
  "operations/panels/ChildrenPanel.tsx": (company) => ({
    ...tripPage(company, "Operations", "children"),
    press: [],
    save: "Save",
  }),
  "operations/panels/SheetReader.tsx": (company) => ({
    ...tripPage(company, "Operations", "sheets"),
    press: [],
    sheet: GUESTS,
  }),
  "operations/panels/TourManagerPanel.tsx": (company) => ({
    ...tripPage(company, "Admin", "tourManager"),
    press: [],
    save: "Save the note for Tour Manager",
  }),
  "operations/people/PeoplePanels.tsx": (company) => ({
    ...operationsPage("people", "Operations"),
    choicesStay: true,
    choose: { "Change it to": "Granted" },
    chooseOtherwise: { "Change it to": "Refused" },
    press: ["Change"],
    save: "Change 1 person",
    tickFirst: company.ids.travellerId,
  }),
  "travel/externalTourManagers/ProfileAssignments.tsx, an old one": (company) => ({
    ...operationsPage("managers", "Admin", `manager.profile.${company.ids.externalProfileId}`),
    choose: { "Unlinked assignment": "Old Guide" },
    first: ({ as, ids }) =>
      as("Admin").mutation(api.crm.ops.createTourManager, {
        jobCardId: String(ids.spareJobCardId),
        name: "Old Guide",
      }),
    press: [],
    save: "Link assignment",
  }),
  "travel/externalTourManagers/ProfileForm.tsx, a saved one": ({ ids }) => ({
    ...operationsPage("managers", "Admin", `manager.profile.${ids.externalProfileId}`),
    besideAnother: true,
    press: [],
    save: "Save profile",
  }),
} satisfies Record<string, (company: OperationsCompany) => LeftForm>;
