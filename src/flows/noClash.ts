/**
 * Forms of `staffForms.ts` in which two staff cannot write over each other, each with the reason. Every
 * other form there is saved by two people in `twoStaffEveryForm.flow.tsx`, a new one too.
 */
const ONLY_NEW = "makes a new record, and changes none that is there";
const SAME_FOR_BOTH = "both want the same, and it is done once";
const EVERY_FIELD = "twoStaffOnePanel.flow.tsx walks every field of it";
const SHEET = "a sheet is checked again line by line as it is uploaded, and says what came of each";

export const NO_CLASH = {
  addJobCardCollaborator: "adds one person beside the others",
  addProposalCollaborator: "adds one person beside the others",
  "destinations/AddDestinationDialog.tsx": ONLY_NEW,
  expense: `${ONLY_NEW}; a saved one is walked as "an expense"`,
  "jobCard/TripAccessForm.tsx": SAME_FOR_BOTH,
  leave_create: `${ONLY_NEW}; a saved one is walked as "a leave"`,
  "operations/panels/AddPersonPanel.tsx": ONLY_NEW,
  "operations/panels/ChildrenPanel.tsx": EVERY_FIELD,
  "operations/panels/GroupPanel.tsx, a new group": ONLY_NEW,
  "operations/panels/GroupPanel.tsx, the first group": EVERY_FIELD,
  "operations/panels/HotelPanel.tsx, a new hotel": ONLY_NEW,
  "operations/panels/HotelPanel.tsx, the hotel of the trip": EVERY_FIELD,
  "operations/panels/PersonPanel.tsx, a child": EVERY_FIELD,
  "operations/panels/PersonPanel.tsx, an adult": EVERY_FIELD,
  "operations/panels/panelParts.tsx": EVERY_FIELD,
  "operations/panels/SheetReader.tsx": SHEET,
  "PortalTableLayouts.tsx": "the same name again replaces a layout, and the form says so",
  "paymentLinks/PaymentLinkForm.tsx": ONLY_NEW,
  "paymentReview/PaymentPanel.tsx": "marked once, and the second is told who was first",
  pnr: `${ONLY_NEW}; a saved one is walked as "a PNR"`,
  "postTour/PostTourFeedbackView.tsx": "everybody writes notes of their own",
  "postTour/TravelerFeedbackPanel.tsx": ONLY_NEW,
  "record/SidePanelForm.tsx": SAME_FOR_BOTH,
  removeJobCardCollaborator: SAME_FOR_BOTH,
  removeProposalCollaborator: SAME_FOR_BOTH,
  "SaveViewDialog.js": ONLY_NEW,
  "travel/externalTourManagers/ProfileAssignments.tsx": ONLY_NEW,
  "travel/externalTourManagers/ProfileAssignments.tsx, an old one":
    "has two flows of its own, from the pages of two managers",
  "travel/externalTourManagers/ProfileForm.tsx": ONLY_NEW,
  "travel/schedule/TripForm.tsx": `${ONLY_NEW}; a saved one is walked as "a trip on the travel schedule"`,
  travelBatch: `${ONLY_NEW}; a saved one is in EntityModalEditSaves.mounted.test.jsx`,
  traveller: ONLY_NEW,
  "travellerApp/parts/contacts/RowForm.tsx": `${ONLY_NEW}; a saved one is walked as "a contact of the trip"`,
  "travellerApp/parts/day-plan/PlanDialog.tsx": ONLY_NEW,
  "travellerApp/parts/day-plan/StartPlanDialog.tsx":
    "starts a plan; the day plan itself says when somebody else changed it",
  "travellerApp/parts/destination/SacredPlaces.tsx":
    "told, and has to be opened again; saving it twice is not part of this",
  "workspace/modals/CommercialFilesModal.tsx":
    "adds files; a note on a saved one is in CommercialFilesModal.mounted.test.jsx",
  "workspace/modals/FlightImportModal.tsx": SHEET,
  "workspace/modals/PassengerImportModal.tsx": SHEET,
  "workspace/officeCheckIn/OfficeSetupPanel.tsx": ONLY_NEW,
  "workspace/officeCheckIn/OfficeStaffDialog.tsx": "has two flows of its own, with two offices",
  "workspace/officeCheckIn/TeamRecordDialogs.tsx, a new entry": ONLY_NEW,
} satisfies Record<string, string>;

/** Decided once: the second is told, nothing is written over, and there is nothing left to decide. */
export const DECIDED_ONCE = new Set([
  "approvalDecide",
  "expenseReject",
  "operations/panels/DoubtPanel.tsx",
  "salesDecision",
  "workspace/inboundLeads/InboundLeadTriage.tsx",
  "workspace/officeCheckIn/DeleteSessionForm.tsx",
  // One page for the trip: the screen shows what the colleague chose, and the list closes.
  "travellerApp/parts/destination/ChooseDialog.tsx",
  // The form takes in what only the colleague answered, so it changes: a flow of its own in
  // twoStaffOffice.flow.tsx presses again.
  "postTour/StructuredPostTourReport.tsx",
]);

/** What the first one decided leaves nothing to fill in for somebody who only looked until then. */
export const NOTHING_LEFT = new Set(["workspace/operations/PassportCheckForm.tsx"]);
