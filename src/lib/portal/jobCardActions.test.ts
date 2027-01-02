import { describe, expect, test } from "bun:test";
import { continueJobCardCascade } from "@convex/crm/jobCardDeletion";
import { ROLE_PERMISSIONS } from "./constants";
import {
  type JobCardActionVisibility,
  jobCardActionVisibility,
  jobCardDeleteMessage,
  jobCardHolderActions,
  jobCardOwnerToAssign,
  nextJobCardStatus,
} from "./jobCardActions";
import { getPermissionsForRoles } from "./permissions";

const NOTHING: JobCardActionVisibility = {
  assignContracting: false,
  assignOps: false,
  assignTicketing: false,
  canManage: false,
  canManageTravelBatches: false,
  sharesOnlyHeld: false,
};
const EVERYTHING: JobCardActionVisibility = {
  assignContracting: true,
  assignOps: true,
  assignTicketing: true,
  canManage: true,
  canManageTravelBatches: true,
  sharesOnlyHeld: false,
};
const ACCOUNTS = {
  ...NOTHING,
  canManage: true,
  canManageTravelBatches: true,
  sharesOnlyHeld: true,
};
const BATCHES = { ...NOTHING, canManageTravelBatches: true };

/** Written out, not computed, so a changed rule or role shows here. */
const BY_ROLE = {
  Accounts: ACCOUNTS,
  "Accounts Head": ACCOUNTS,
  Admin: EVERYTHING,
  Contracting: NOTHING,
  "Contracting Cement": NOTHING,
  "Contracting Head": { ...NOTHING, assignContracting: true },
  "Director Cement": EVERYTHING,
  Directors: EVERYTHING,
  Finance: NOTHING,
  "Head of Ticketing": { ...NOTHING, assignTicketing: true },
  HR: NOTHING,
  Operations: BATCHES,
  "Operations Cement": BATCHES,
  "Operations Head": { ...EVERYTHING, assignTicketing: false },
  Sales: NOTHING,
  "Sales Cement": NOTHING,
  "Sales Head": NOTHING,
  Ticketing: NOTHING,
  "Tour Manager": NOTHING,
} satisfies Record<string, JobCardActionVisibility>;

/** What staff read for each step of the deletion. A step without words here fails the test below. */
const DELETED_WORDS = {
  additionalServices: "additional services",
  checklistTasks: "checklist tasks",
  customerParentalConsents: "parental consents",
  customerTripAccessHolds: "records of access taken away",
  customerTripInvites: "app invites",
  eventFlows: "event flows",
  expenseEntries: "expenses with their proofs and approvals",
  fieldAnnouncements: "announcements",
  fieldHeadcountStops: "headcounts",
  flightGroups: "flight groups",
  flightSegments: "flight segments",
  hotels: "hotels",
  invoices: "invoices",
  itineraries: "itineraries and day plans",
  passportNameScanApplications: "passport name scans",
  passportNameScanResults: "passport name scans",
  passportNameScanRuns: "passport name scans",
  passportVisaDeskChecks: "travellers",
  pnrs: "PNRs",
  postTourFeedback: "post-tour feedback",
  postTourFeedbackPhotos: "feedback photos",
  postTourReports: "post-tour report",
  roomFillRequests: "rooming entries",
  roomFillRuns: "rooming entries",
  roomFillStarts: "rooming entries",
  roomingListEntries: "rooming entries",
  seatAllocations: "seats",
  tickets: "tickets",
  tourManagerAssignments: "tour manager assignments",
  travelBatches: "Travel in Series groups",
  travelerFeedbackPhotos: "feedback photos",
  travelerFeedbackRequests: "feedback links",
  travelerFeedbackResponses: "traveller feedback",
  travellerChecklistStates: "travellers' checklist",
  travellerChecklists: "travellers' checklist",
  travellerCountMarks: "travellers",
  travellers: "travellers",
  tripContacts: "contacts",
  tripCounts: "travellers",
  tripPhotos: "trip photos",
  tripRoomTexts: "travellers",
  vendors: "vendors",
  visaRecords: "visa records",
} satisfies Record<string, string>;

/** The steps as the deletion itself accepts them. */
function deletionStages() {
  // Convex puts `exportArgs` on every registered function; its public type leaves it out.
  const cascade: { exportArgs?: () => string; isConvexFunction: true } = continueJobCardCascade;
  const stages: { value: string }[] = JSON.parse(cascade.exportArgs?.() ?? "").value.stage.fieldType
    .value;
  return stages.map((stage) => stage.value);
}

const visibilityOf = (...roles: string[]) =>
  jobCardActionVisibility({ permissions: getPermissionsForRoles(roles), roles });

describe("What each role may do to a Job Card", () => {
  test("Covers every role there is", () => {
    expect(Object.keys(BY_ROLE).sort()).toEqual(Object.keys(ROLE_PERMISSIONS).sort());
  });

  for (const [role, expected] of Object.entries(BY_ROLE)) {
    test(role, () => expect(visibilityOf(role)).toEqual(expected));
  }

  test("Two roles add up, and unknown access allows nothing", () => {
    expect(visibilityOf("Operations", "Head of Ticketing")).toEqual({
      ...BATCHES,
      assignTicketing: true,
    });
    for (const access of [undefined, null, {}]) {
      expect(jobCardActionVisibility(access)).toEqual(NOTHING);
    }
  });
});

describe("Share, Unshare, Add Travel Batch and Edit on a series", () => {
  const shown = (job: { canEdit?: boolean }, ...roles: string[]) => {
    const may = jobCardHolderActions(job, visibilityOf(...roles));
    const { addTravelBatch, editSeries, share, unshare } = may;
    return { addTravelBatch, editSeries, share, unshare };
  };
  const all = { addTravelBatch: true, editSeries: true, share: true, unshare: true };
  const none = { addTravelBatch: false, editSeries: false, share: false, unshare: false };
  const series = { ...none, addTravelBatch: true, editSeries: true };

  test("Accounts sees them only on a Job Card the server takes them on", () => {
    for (const roles of [
      ["Accounts"],
      ["Accounts Head"],
      ["Accounts", "Accounts Head", "Finance"],
    ]) {
      expect(shown({ canEdit: false }, ...roles)).toEqual(none);
      expect(shown({ canEdit: true }, ...roles)).toEqual(all);
      // A server older than the page does not say.
      expect(shown({}, ...roles)).toEqual(all);
    }
  });

  test("Everybody else sees what they saw, also with Accounts as a second role", () => {
    for (const role of ["Admin", "Directors", "Director Cement", "Operations Head"]) {
      expect(shown({ canEdit: false }, role)).toEqual(all);
      expect(shown({ canEdit: false }, role, "Accounts")).toEqual(all);
    }
    for (const role of ["Operations", "Operations Cement"]) {
      expect(shown({ canEdit: false }, role)).toEqual(series);
      expect(shown({ canEdit: false }, role, "Accounts")).toEqual(all);
    }
  });
});

describe("The step a Job Card asks for", () => {
  test("Moves forward only, up to Closed", () => {
    expect(nextJobCardStatus("Open")).toBe("In Operations");
    expect(nextJobCardStatus("In Operations")).toBe("Ready for Departure");
    expect(nextJobCardStatus("Ready for Departure")).toBe("On Tour");
    expect(nextJobCardStatus("On Tour")).toBe("Closed");
    for (const status of ["Closed", "", undefined]) {
      expect(nextJobCardStatus(status)).toBeNull();
    }
  });

  test("Asks for the first missing owner this person may assign", () => {
    const job = { status: "Open", ticketingRequired: true };
    expect(jobCardOwnerToAssign(job, EVERYTHING)).toBe("Contracting");
    expect(jobCardOwnerToAssign({ ...job, contractingOwnerId: "s-1" }, EVERYTHING)).toBe(
      "Operations"
    );
    expect(jobCardOwnerToAssign(job, visibilityOf("Head of Ticketing"))).toBe("Ticketing");
    expect(jobCardOwnerToAssign(job, visibilityOf("Finance"))).toBeUndefined();
  });

  test("Asks for no owner on a closed card, or for tickets nobody needs", () => {
    const owned = { contractingOwnerName: "Asha", operationsOwnerName: "Dev" };
    expect(
      jobCardOwnerToAssign({ ...owned, status: "Open", ticketingRequired: false }, EVERYTHING)
    ).toBeUndefined();
    expect(jobCardOwnerToAssign({ status: "Closed" }, EVERYTHING)).toBeUndefined();
  });

  test("The delete question names the card and says it cannot be undone", () => {
    const message = jobCardDeleteMessage("JC/AB/096/26-27");
    expect(message).toStartWith("Delete JC/AB/096/26-27?");
    expect(message).toEndWith("This cannot be undone.");
  });

  test("The delete question names the folder in Google Drive only when the trip has one", () => {
    const words = "Google Drive: the trip's folder and the passports in it";
    expect(jobCardDeleteMessage("JC/AB/096/26-27", true)).toContain(words);
    expect(jobCardDeleteMessage("JC/AB/096/26-27", false)).not.toContain("Google Drive");
  });

  test("The delete question names everything the deletion removes", () => {
    expect(new Set(deletionStages())).toEqual(new Set(Object.keys(DELETED_WORDS)));
    const message = jobCardDeleteMessage("JC/AB/096/26-27");
    for (const words of Object.values(DELETED_WORDS)) {
      expect(message).toContain(words);
    }
    // Outside the steps: the card's files, and what goes with each traveller.
    for (const words of ["files", "passport records", "meal preferences", "notifications"]) {
      expect(message).toContain(words);
    }
  });
});
