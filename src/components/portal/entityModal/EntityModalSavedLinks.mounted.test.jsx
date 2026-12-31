import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, useState } from "react";
import { createProductionModalCommandAdapter } from "@/lib/portal/modalCommandAdapter";
import { executeModalCommand } from "@/lib/portal/modalCommandExecutor";
import { createInitialModalForm, JOB_CARD_MODALS } from "@/lib/portal/modalLifecycle";
import { INITIAL_FORM } from "@/lib/portal/workspaceContract";
import { installPortalDom, openDialog } from "../workspace/officeCheckIn/officeCheckInTestHarness";

const dom = installPortalDom("https://citius.test/portal/travellers");
const nothing = () => undefined;
const always = () => true;

// The row `listTravellers`, `listTourManagers` and `listJobCards` send: a Job Card counts its
// series and does not list them.
const JOB = { clientName: "Harbourline", id: "job_1", jobCode: "JC/AB/084", travelBatchCount: 1 };
const _TRAVELLER = {
  fullName: "Meera Iyer",
  id: "traveller_1",
  jobCardId: "job_1",
  travelBatchId: "batch_1",
  travelBatchReference: "JC/AB/084 / B01",
};
const _TOUR_MANAGER = {
  availabilityDate: "2026-12-01",
  email: "ravi@citius.test",
  id: "tm_1",
  jobCardId: "job_1",
  name: "Ravi Tour",
  notes: "",
  phone: "900",
  staffId: "staff_1",
  travelBatchId: "batch_1",
};
const TEAM = [{ id: "staff_1", name: "Ravi Tour", roles: ["Tour Manager"], status: "Active" }];

const LOADING = { results: [], status: "LoadingFirstPage" };
const LOADED = {
  results: [
    { batchReference: "JC/AB/084 / B01", id: "batch_1" },
    { batchReference: "JC/AB/084 / B02", id: "batch_2" },
  ],
  status: "Exhausted",
};
const _PARTIAL = { results: LOADED.results.slice(1), status: "CanLoadMore" };
const OTHER_JOB = { ...JOB, id: "job_2", jobCode: "JC/AB/085" };
const LISTS = { jobCards: [JOB, OTHER_JOB] };
let series = LOADING;
const seriesReads = [];

let createRoot;
let EntityModal;
let PortalConfirmProvider;
let PortalToastProvider;
let JobCardTravelBatchesCell;
let PnrRowMenu;
let SeatRowMenu;
let TicketRowMenu;
let invoiceColumns;
let leaveColumns;

beforeAll(async () => {
  mock.module("convex/react", () => ({
    useAction: () => async () => undefined,
    useConvex: () => ({ query: () => new Promise(() => undefined) }),
    useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
    useMutation: () => async () => undefined,
    usePaginatedQuery: (_reference, args) => {
      if (args !== "skip") {
        seriesReads.push(args.jobCardId);
      }
      return { loadMore: nothing, ...series };
    },
    useQueries: () => ({}),
    useQuery: () => undefined,
  }));
  [
    { createRoot },
    { EntityModal },
    { PortalConfirmProvider },
    { PortalToastProvider },
    { JobCardTravelBatchesCell },
    { PnrRowMenu },
    { SeatRowMenu },
    { TicketRowMenu },
    { invoiceColumns },
    { leaveColumns },
  ] = await Promise.all([
    import("react-dom/client"),
    import("../EntityModal"),
    import("../PortalConfirmDialog"),
    import("../PortalToast"),
    import("../workspace/operations/JobCardTravelBatchesCell"),
    import("../workspace/ticketing/ticketList/PnrRowMenu"),
    import("../workspace/ticketing/ticketList/SeatRowMenu"),
    import("../workspace/ticketing/ticketList/TicketRowMenu"),
    import("../workspace/admin/finance/financeColumns"),
    import("../workspace/admin/leaveColumns"),
  ]);
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});

/** The workspace's own steps: open with the loaded lists, edit, then save through the command. */
function Dialog({ initial, lists, modal, saved }) {
  const [form, setForm] = useState(() =>
    createInitialModalForm({ initial, initialForm: INITIAL_FORM, type: modal, ...lists })
  );
  const save = (name) => (args) => {
    saved.push([name, args]);
  };
  const submit = (event) => {
    event.preventDefault();
    return executeModalCommand({
      adapter: createProductionModalCommandAdapter({
        administration: {},
        commercial: {},
        operations: {
          team: TEAM,
          updateTourManager: save("updateTourManager"),
          updateTraveller: save("updateTraveller"),
        },
        policy: { access: {}, has: always, jobCardModals: JOB_CARD_MODALS },
      }),
      form,
      modal,
    });
  };
  return (
    <EntityModal
      access={{}}
      close={nothing}
      error=""
      form={form}
      has={always}
      isSaving={false}
      modal={modal}
      patchForm={(patch) => setForm((current) => ({ ...current, ...patch }))}
      submit={submit}
      team={TEAM}
      updateForm={(name, value) => setForm((current) => ({ ...current, [name]: value }))}
      {...lists}
    />
  );
}

async function render(element) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <PortalToastProvider>
        <PortalConfirmProvider>{element}</PortalConfirmProvider>
      </PortalToastProvider>
    )
  );
  return {
    container,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

/** What the row's own Edit button opens the dialog with. */
async function openedByEdit(rowActions) {
  const opened = [];
  const page = await render(rowActions((modal, initial) => opened.push({ initial, modal })));
  await act(async () => page.container.querySelector('button[aria-label^="Edit"]').click());
  await page.unmount();
  return opened[0];
}

function field(label) {
  const { htmlFor } = [...document.querySelectorAll("label")].find((node) =>
    node.textContent.startsWith(label)
  );
  return document.getElementById(htmlFor);
}

async function _choose(label, option) {
  await act(async () =>
    field(label).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }))
  );
  await act(async () =>
    [...document.querySelectorAll('[role="option"]')]
      .find((node) => node.textContent.trim() === option)
      .click()
  );
}

/** Opens the dialog, makes the change, saves, and returns the command the server is sent. */
async function _saveAfter(opened, change) {
  const saved = [];
  const page = await render(<Dialog {...opened} lists={LISTS} saved={saved} />);
  await openDialog();
  await change();
  await act(async () => document.querySelector('[data-testid="portal-entity-modal-save"]').click());
  await page.unmount();
  return saved[0];
}

const ON_A_JOB = { id: "row_1", jobCardId: "job_9", jobCode: "JC/AB/099" };
const INVOICE = { ...ON_A_JOB, expectedAmount: 10, invoiceNumber: "INV-1", receivedAmount: 0 };
const LEAVE = {
  canEdit: true,
  endDate: "2027-02-18",
  id: "leave_1",
  leaveType: "Casual",
  reason: "Family",
  staffId: "staff_9",
  staffName: "Aarti Kulkarni",
  startDate: "2027-02-16",
  status: "Pending",
};
const actionOf = (columns, row) => columns.find(({ id }) => id === "action").render(row);
/** The row's Edit in each list whose dialog shows a link it cannot change. */
const LOCKED_LINKS = {
  invoice: (openModal) => actionOf(invoiceColumns({ openModal }), INVOICE),
  pnr: (openModal) => <PnrRowMenu openModal={openModal} row={{ ...ON_A_JOB, pnrCode: "PNR1" }} />,
  seat: (openModal) => (
    <SeatRowMenu openModal={openModal} row={{ ...ON_A_JOB, seatNumber: "14C" }} />
  ),
  ticket: (openModal) => (
    <TicketRowMenu openModal={openModal} row={{ ...ON_A_JOB, ticketNumber: "T-1" }} />
  ),
};

describe("A link that Edit cannot change reads as its record, with no list loaded", () => {
  const shownIn = async ({ initial, modal }, label) => {
    const page = await render(<Dialog initial={initial} lists={{}} modal={modal} saved={[]} />);
    await openDialog();
    const { readOnly, value } = field(label);
    await page.unmount();
    return { readOnly, value };
  };

  for (const [modal, edit] of Object.entries(LOCKED_LINKS)) {
    test(`The Job Card of a ${modal}`, async () => {
      const opened = await openedByEdit(edit);
      expect(opened.modal).toBe(modal);
      expect(await shownIn(opened, "Job Card")).toEqual({ readOnly: true, value: "JC/AB/099" });
    });
  }

  const ON_A_TICKET = {
    ...ON_A_JOB,
    pnrCode: "8QYGHS",
    pnrId: "pnr_9",
    route: "AMD-NRT-AMD",
    seatNumber: "14C",
    travellerId: "traveller_9",
    travellerName: "Raghav Upadhyay",
  };
  test.each([
    ["seat", (props) => <SeatRowMenu {...props} />, { Traveller: "Raghav Upadhyay - JC/AB/099" }],
    [
      "ticket",
      (props) => <TicketRowMenu {...props} />,
      { PNR: "8QYGHS - AMD-NRT-AMD", Traveller: "Raghav Upadhyay - JC/AB/099" },
    ],
  ])("The people and bookings on a %s", async (modal, rowMenu, names) => {
    const { initial } = await openedByEdit((openModal) => rowMenu({ openModal, row: ON_A_TICKET }));
    const page = await render(<Dialog initial={initial} lists={{}} modal={modal} saved={[]} />);
    await openDialog();
    const shown = Object.keys(names).map((label) => [label, field(label).textContent]);
    await page.unmount();
    expect(Object.fromEntries(shown)).toEqual(names);
  });

  test("The Job Card of a series", async () => {
    series = { results: [{ batchReference: "B01", id: "batch_1", jobCardId: "job_1" }] };
    const opened = [];
    const page = await render(
      <JobCardTravelBatchesCell
        canManage
        job={JOB}
        openModal={(modal, initial) => opened.push({ initial, modal })}
      />
    );
    const press = (text) =>
      act(async () =>
        [...page.container.querySelectorAll("button")]
          .find((button) => button.textContent.startsWith(text))
          .click()
      );
    await press("View series");
    await press("Edit");
    await page.unmount();
    expect(await shownIn(opened[0], "Job Card")).toEqual({ readOnly: true, value: "JC/AB/084" });
  });

  test("The person of a leave request", async () => {
    const opened = await openedByEdit((openModal) =>
      actionOf(
        leaveColumns({
          access: { staffId: "staff_9" },
          decisions: { savingAction: nothing },
          openModal,
        }),
        LEAVE
      )
    );
    expect(await shownIn(opened, "Employee")).toEqual({ readOnly: true, value: "Aarti Kulkarni" });
  });
});
