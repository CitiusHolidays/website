import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { act } from "react";
import { buildCreateCommands } from "@/lib/portal/commandPalette";
import { CONTRACTING_TEAM_ROLES, TICKETING_TEAM_ROLES } from "@/lib/portal/constants";
import { MODAL_COMMAND_IDS } from "@/lib/portal/modalCommandAdapter";
import { getPortalDataDependencies } from "@/lib/portal/portalDataDependencies";
import {
  COMMERCIAL_FILES_MODAL,
  INITIAL_FORM,
  READ_ONLY_MODALS,
  SPREADSHEET_MODALS,
} from "@/lib/portal/workspaceContract";
import { installPortalDom, openDialog } from "./officeCheckIn/officeCheckInTestHarness";

const dom = installPortalDom("https://citius.test/portal/office-check-in");
const nothing = () => undefined;
const always = () => true;
// A page that reads no list itself, so a dialog there has only what its own entry asks for.
const EMPTY_PAGE = "office-check-in";
const ID = "x1";

// Flight export shows its itinerary only after a Job Card is picked inside it, so it is not here.
const LISTS = {
  dialogTeam: [
    {
      email: "all@citius.test",
      id: ID,
      name: "Every Role",
      roles: [
        ...CONTRACTING_TEAM_ROLES,
        ...TICKETING_TEAM_ROLES,
        "Accounts",
        "Operations",
        "Sales",
        "Tour Manager",
      ],
      status: "Active",
    },
  ],
  jobCards: [{ clientName: "Job client", collaboratorStaffIds: [ID], id: ID, jobCode: "JC-1" }],
  leaveBalances: [{ availableDays: 7, id: ID, leaveType: "Casual", staffId: ID }],
  leaveHeadApproverCandidates: [{ id: ID, label: "Approver one" }],
  pnrs: [{ id: ID, jobCardId: ID, pnrCode: "PNR1", route: "BOM-DXB" }],
  proposals: [
    {
      attachments: [{ fileName: "Costing.xlsx", fileSize: 1, id: ID }],
      clientName: "Proposal client",
      collaboratorStaffIds: [ID],
      finalizedPdf: { fileName: "Final.pdf", fileSize: 1, uploadedAt: "2026-01-01" },
      id: ID,
      proposalCode: "P-1",
      proposalRevision: 2,
      queryId: ID,
      status: "Sent",
    },
  ],
  queries: [
    {
      clientName: "Query client",
      createdAt: "2026-01-01",
      id: ID,
      queryCode: "Q-1",
      salesStatus: "Order Confirmed",
    },
  ],
  travellers: [{ fullName: "Traveller one", id: ID, jobCardId: ID, jobCode: "JC-1" }],
  travellersWithoutVisa: [{ fullName: "No visa one", id: ID, jobCardId: ID, jobCode: "JC-1" }],
  visas: [{ id: ID, jobCode: "JC-1", status: "Pending", travellerName: "Visa one" }],
};
/** Balances come with the leave records; every other list but the people has its own name. */
const DEPENDENCIES = { dialogTeam: "team", leaveBalances: "leaves" };
const dependencyOf = (list) => DEPENDENCIES[list] ?? list;

const LINKED = {
  entityId: ID,
  jobCardId: ID,
  pnrId: ID,
  proposalId: ID,
  queryId: ID,
  queryIds: [ID],
  salesDecision: "Order Confirmed",
  staffId: ID,
  travellerId: ID,
};
const FORMS = {
  editing: { ...INITIAL_FORM, ...LINKED },
  new: { ...INITIAL_FORM, salesDecision: "Order Confirmed" },
};
const DIALOGS = [
  ...MODAL_COMMAND_IDS,
  ...READ_ONLY_MODALS,
  ...SPREADSHEET_MODALS,
  COMMERCIAL_FILES_MODAL,
];

let createRoot;
let PortalConfirmProvider;
let PortalToastProvider;
let PortalWorkspaceSpreadsheetModals;

beforeAll(async () => {
  mock.module("convex/react", () => ({
    useAction: () => nothing,
    useConvex: () => ({ query: nothing }),
    useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
    useMutation: () => nothing,
    usePaginatedQuery: () => ({ loadMore: nothing, results: [], status: "Exhausted" }),
    useQuery: () => undefined,
  }));
  // A native select holds its options in the page while closed, so the test can read them all.
  mock.module("@/components/ui/application-select", () => ({
    Select: ({ id, options, value }) => (
      <select id={id} onChange={nothing} value={value ?? ""}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    ),
  }));
  [
    { createRoot },
    { PortalConfirmProvider },
    { PortalToastProvider },
    { PortalWorkspaceSpreadsheetModals },
  ] = await Promise.all([
    import("react-dom/client"),
    import("../PortalConfirmDialog"),
    import("../PortalToast"),
    import("./modals/PortalWorkspaceSpreadsheetModals"),
    import("./modals/CommercialFilesModal"),
    import("./TravelBatchEntityModalBridge"),
    import("./modals/PassengerImportModal"),
    import("./modals/FlightImportModal"),
    import("./modals/PassengerExportModal"),
    import("./modals/FlightExportModal"),
  ]);
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});

/** Everything a person could read or pick in the open dialog. */
function shownIn(dialog) {
  const typed = [...dialog.querySelectorAll("input")].map(({ value }) => value);
  return [dialog.textContent, ...typed].join();
}

/** The lists whose rows this dialog shows, found by taking each one away in turn. */
async function listsShownBy(modal, form) {
  const container = document.createElement("div");
  const opener = document.createElement("button");
  document.body.append(opener, container);
  opener.focus();
  const root = createRoot(container);
  const show = (lists) =>
    act(async () =>
      root.render(
        <PortalToastProvider>
          <PortalConfirmProvider>
            <PortalWorkspaceSpreadsheetModals
              workspace={{
                access: { permissions: [], roles: ["Admin"], staffId: ID },
                closeModal: nothing,
                error: "",
                fieldErrors: {},
                form,
                has: always,
                isSaving: false,
                modal,
                patchForm: nothing,
                pendingExpenseProofFiles: [],
                pendingProposalFiles: [],
                pendingQueryFiles: [],
                submit: nothing,
                updateForm: nothing,
                ...lists,
              }}
            />
          </PortalConfirmProvider>
        </PortalToastProvider>
      )
    );
  await show(LISTS);
  const dialog = await openDialog();
  const complete = shownIn(dialog);
  const shown = [];
  for (const list of Object.keys(LISTS)) {
    // biome-ignore lint/performance/noAwaitInLoops: one dialog is on screen, without one list at a time.
    await show({ ...LISTS, [list]: [] });
    if (shownIn(dialog) !== complete) {
      shown.push(list);
    }
  }
  await act(async () => root.unmount());
  container.remove();
  opener.remove();
  return shown;
}

describe("Every dialog loads the lists it shows, on any page", () => {
  const seen = new Set();
  for (const modal of DIALOGS) {
    test(modal, async () => {
      const loaded = getPortalDataDependencies({ modal, view: EMPTY_PAGE });
      const missing = {};
      for (const [state, form] of Object.entries(FORMS)) {
        // biome-ignore lint/performance/noAwaitInLoops: the dialogs share one document.
        const shown = await listsShownBy(modal, form);
        for (const list of shown) {
          seen.add(list);
        }
        const absent = shown.filter((list) => !loaded.has(dependencyOf(list)));
        if (absent.length > 0) {
          missing[state] = absent;
        }
      }
      expect(missing).toEqual({});
    }, 20_000);
  }

  test("The check can see every list", () => {
    expect([...seen].sort()).toEqual(Object.keys(LISTS).sort());
  });

  test("Every Create command opens a dialog that exists", () => {
    const opened = [];
    for (const { run } of buildCreateCommands({
      has: always,
      openModal: (modal) => opened.push(modal),
    })) {
      run();
    }
    expect(opened.length).toBeGreaterThan(0);
    expect(opened.filter((modal) => !DIALOGS.includes(modal))).toEqual([]);
  });

  test("No list is read while no dialog is open", () => {
    expect(getPortalDataDependencies({ modal: null, view: EMPTY_PAGE }).size).toBe(0);
  });
});
