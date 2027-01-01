import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { act, createRef, useImperativeHandle, useState } from "react";
import {
  CONTRACTING_TEAM_ROLES,
  PORTAL_PERMISSIONS as P,
  TICKETING_TEAM_ROLES,
} from "@/lib/portal/constants";
import { isPortalValidationError } from "@/lib/portal/formValidation";
import {
  createProductionModalCommandAdapter,
  MODAL_COMMAND_IDS,
} from "@/lib/portal/modalCommandAdapter";
import { executeModalCommand } from "@/lib/portal/modalCommandExecutor";
import {
  createFocusedEditModalForm,
  createInitialModalForm,
  JOB_CARD_MODALS,
} from "@/lib/portal/modalLifecycle";
import { getPermissionsForRoles } from "@/lib/portal/permissions";
import { changeForm } from "@/lib/portal/recordChanges";
import { buildTravelBatchModalInitial, INITIAL_FORM } from "@/lib/portal/workspaceContract";
import {
  installPortalDom,
  openDialog,
  typeInto,
} from "../workspace/officeCheckIn/officeCheckInTestHarness";

const dom = installPortalDom("https://citius.test/portal/queries");
const nothing = () => undefined;
const always = () => true;
const ACCESS = { permissions: Object.values(P), roles: ["Admin"], staffId: "" };

/** Shaped like a stored record's id, so a dialog that shows one is caught. */
const id = (name) => name.padEnd(32, "0");
const STORED_ID = /[a-z]+\d0{20,}/;

const EVERY_ROLE = [
  ...CONTRACTING_TEAM_ROLES,
  ...TICKETING_TEAM_ROLES,
  "Accounts",
  "Operations",
  "Sales",
  "Tour Manager",
];
const pair = (row) => [1, 2].map(row);
const BOOKING = {
  flights: pair((n) => ({
    airline: `Air ${n}`,
    canChoose: true,
    id: id(`flight${n}`),
    legs: [],
    name: `Group ${n}`,
    route: `BOM-DX${n}`,
  })),
  pnrFlightId: id("flight1"),
  seatLeft: null,
  travellerCount: 2,
};
let seatsLeft = ["12A"];
/** The server's answer for a saved ticket that is moved to the second PNR. */
const bookingFor = ({ pnrId, ticketId }) =>
  ticketId && pnrId === id("pnr2")
    ? { ...BOOKING, seatLeft: { seatNumbers: seatsLeft, travellerName: "Traveller 1" } }
    : BOOKING;
const LISTS = {
  jobCards: pair((n) => ({
    clientName: `Client ${n}`,
    collaboratorStaffIds: [id("staff1"), id("staff2")],
    id: id(`job${n}`),
    jobCode: `JC-${n}`,
  })),
  leaveHeadApproverCandidates: pair((n) => ({ id: id(`staff${n}`), label: `Approver ${n}` })),
  pnrs: pair((n) => ({
    id: id(`pnr${n}`),
    jobCardId: id("job1"),
    pnrCode: `PNR${n}`,
    route: "BOM-DXB",
  })),
  proposals: pair((n) => ({
    clientName: `Client ${n}`,
    collaboratorStaffIds: [id("staff1"), id("staff2")],
    id: id(`proposal${n}`),
    proposalCode: `P-${n}`,
    proposalRevision: n + 1,
    queryId: id("query1"),
    status: "Sent",
  })),
  queries: pair((n) => ({
    clientName: `Client ${n}`,
    contractingOwnerId: id("staff1"),
    id: id(`query${n}`),
    queryCode: `Q-${n}`,
    salesStatus: "Order Confirmed",
    ticketingOwnerId: id("staff1"),
    ticketingScope: "International",
  })),
  team: [1, 2, 3].map((n) => ({
    email: `${n}@citius.test`,
    id: id(`staff${n}`),
    mobile: `90${n}`,
    name: `Person ${n}`,
    roles: EVERY_ROLE,
    status: "Active",
  })),
  travellers: pair((n) => ({
    fullName: `Traveller ${n}`,
    id: id(`traveller${n}`),
    jobCardId: id("job1"),
    jobCode: "JC-1",
  })),
  travellersWithoutVisa: pair((n) => ({
    fullName: `Traveller ${n}`,
    id: id(`traveller${n}`),
    jobCardId: id("job1"),
    jobCode: "JC-1",
  })),
  visas: pair((n) => ({
    id: id(`visa${n}`),
    jobCode: "JC-1",
    notes: `Visa note ${n}`,
    status: "Pending",
    travellerName: `Traveller ${n}`,
  })),
};
const NO_LISTS = Object.fromEntries(Object.keys(LISTS).map((list) => [list, []]));

const JOB_LINK = {
  _linkedRecordId: id("job1"),
  _linkedRecordLabel: "JC-1",
  jobCardId: id("job1"),
};
const TRIP = {
  destination: "Baku",
  travelEndDate: "2027-03-08",
  travelStartDate: "2027-03-02",
};
const SENT_PROPOSAL = {
  airfarePerPax: 2000,
  approxMargin: 900,
  confirmedPax: 12,
  landCostPerPax: 4000,
  proposalId: id("proposal1"),
  proposalRevision: 2,
  queryId: id("query1"),
  sellingPricePerPax: 9000,
  visaCostPerPax: 500,
  ...TRIP,
};

/** Every dialog that saves, holding a saved record with a value in each field. */
const SAVED = {
  addJobCardCollaborator: { jobCardId: id("job1"), staffId: id("staff1") },
  addProposalCollaborator: { proposalId: id("proposal1"), staffId: id("staff1") },
  approvalDecide: { approvalId: id("approval1"), decisionNote: "Which guest?" },
  assignContracting: { queryId: id("query1"), staffId: id("staff1") },
  assignContractingOwner: { jobCardId: id("job1"), staffId: id("staff1") },
  assignJobCardCreator: { queryId: id("query1"), staffId: id("staff1") },
  assignOperationsOwner: { jobCardId: id("job1"), staffId: id("staff1") },
  assignQueryTeams: { queryId: id("query1") },
  assignQueryTicketing: { queryId: id("query1"), ticketingStaffId: id("staff1") },
  assignTicketingOwner: { jobCardId: id("job1"), staffId: id("staff1") },
  expense: {
    ...JOB_LINK,
    cardAmount: "100",
    cashAmount: "200",
    category: "Transport",
    currency: "INR",
    entityId: id("expense1"),
    epayAmount: "300",
    expenseDate: "2026-12-20",
    expenseType: "jobCard",
    paidBy: "Person 1",
    particulars: "Airport cab",
    tourManagerName: "Person 1",
  },
  expenseReject: {
    decisionNote: "The bill is for another trip.",
    expenseId: id("expense1"),
    rejectAs: "manager",
  },
  hotel: {
    ...JOB_LINK,
    checkInDate: "2027-03-02",
    checkOutDate: "2027-03-08",
    city: "Baku",
    entityId: id("hotel1"),
    hotelName: "Grand",
    notes: "Late arrival",
  },
  invoice: {
    ...JOB_LINK,
    dueDate: "2027-02-01",
    entityId: id("invoice1"),
    expectedAmount: "5000",
    invoiceNumber: "INV-1",
    receivedAmount: "1000",
  },
  jobCard: createFocusedEditModalForm("jobCard", {
    clientName: "Client 1",
    confirmedPax: 12,
    id: id("job1"),
    proposalId: id("proposal1"),
    queryId: id("query1"),
    roomCount: 6,
    ...TRIP,
  }),
  leave_create: {
    _linkedRecordId: id("staff1"),
    _linkedRecordLabel: "Person 1",
    endDate: "2027-02-18",
    entityId: id("leave1"),
    leaveType: "Casual",
    reason: "Family",
    staffId: id("staff1"),
    startDate: "2027-02-16",
  },
  pnr: {
    ...JOB_LINK,
    airline: "Air",
    entityId: id("pnr1"),
    fareType: "Group",
    flightGroupId: id("flight1"),
    pnrCode: "PNR1",
    route: "BOM-DXB",
    totalSeats: "14",
  },
  proposal: createFocusedEditModalForm("proposal", {
    airfarePerPax: 2000,
    clientName: "Client 1",
    id: id("proposal1"),
    itinerarySummary: "Four nights",
    landCostPerPax: 4000,
    queryId: id("query1"),
    sellingPrice: 9000,
    taxRate: 5,
    visaCostPerPax: 500,
  }),
  query: createFocusedEditModalForm("query", {
    batchingNotes: "Two groups",
    budgetAmount: 75_000,
    clientName: "Client 1",
    contactMobile: "9000000001",
    contactPerson: "Contact",
    contractingOwnerId: id("staff1"),
    contractingOwnerName: "Person 1",
    id: id("query1"),
    notes: "Window seats",
    paxCount: 12,
    queryType: "MICE",
    salesOwnerName: "Person 1",
    source: "Client",
    ticketingScope: "International",
    travelInBatches: true,
    travelType: "International Travel",
    ...TRIP,
  }),
  queryStatus: {
    contractingAirlinesCost: "2000",
    contractingLandCost: "4000",
    contractingStatus: "Proposal in progress",
    contractingVisaCost: "500",
    queryId: id("query1"),
  },
  removeJobCardCollaborator: { jobCardId: id("job1"), staffId: id("staff1") },
  removeProposalCollaborator: { proposalId: id("proposal1"), staffId: id("staff1") },
  salesDecision: { ...SENT_PROPOSAL, salesDecision: "Order Confirmed" },
  "salesDecision, lost": {
    ...SENT_PROPOSAL,
    lostReason: "Other",
    lostReasonOther: "Budget cut",
    salesDecision: "Order Lost",
  },
  "salesDecision, trip change": {
    ...SENT_PROPOSAL,
    salesDecision: "Date/Destination Change Required",
  },
  seat: {
    ...JOB_LINK,
    entityId: id("seat1"),
    notes: "Aisle",
    pnrId: id("pnr1"),
    seatNumber: "14C",
    seatStatus: "Held",
    travellerId: id("traveller1"),
  },
  staff: {
    confirmationDate: "2026-01-01",
    department: "Sales",
    emailAlertRoles: ["Accounts"],
    leaveHeadApproverId: id("staff2"),
    leavePolicyGroup: "Default",
    location: "Mumbai",
    marriageLeaveUsed: true,
    maternityEventsUsed: "1",
    mobile: "901",
    paternityEventsUsed: "1",
    reportingManagerName: "Person 2",
    reportingManagerStaffId: id("staff2"),
    staffActive: true,
    staffEmail: "1@citius.test",
    staffFunction: "Rep",
    staffId: id("staff1"),
    staffName: "Person 1",
    staffRoles: ["Sales"],
  },
  "staff, manager without a staff record": {
    maternityEventsUsed: "1",
    paternityEventsUsed: "1",
    reportingManagerName: "Someone Outside",
    staffEmail: "1@citius.test",
    staffId: id("staff1"),
    staffName: "Person 1",
  },
  ticket: {
    ...JOB_LINK,
    cabinClass: "Economy",
    entityId: id("ticket1"),
    foodPreference: "Veg",
    paymentType: "Company Paid",
    pnrId: id("pnr1"),
    seatNumber: "12A",
    seatPreference: "Window",
    ticketNumber: "T-1",
    ticketStatus: "Issued",
    ticketType: "FIT Ticket",
    travellerId: id("traveller1"),
  },
  tourManager: {
    entityId: id("assignment1"),
    jobCardId: id("job1"),
    notes: "Speaks Russian",
    paidBy: "901",
    reportingInstructions: "Gate 4",
    staffEmail: "1@citius.test",
    staffId: id("staff1"),
    tourManagerName: "Person 1",
    travelBatchId: id("batch1"),
    travelStartDate: "2027-03-01",
  },
  travelBatch: buildTravelBatchModalInitial({
    batch: {
      batchReference: "JC-1 / B01",
      confirmedPax: 7,
      contractingOwnerId: id("staff1"),
      contractingOwnerName: "Person 1",
      id: id("batch1"),
      jobCardId: id("job1"),
      operationsOwnerId: id("staff1"),
      operationsOwnerName: "Person 1",
      roomCount: 3,
      status: "Open",
      ticketingOwnerId: id("staff1"),
      ticketingOwnerName: "Person 1",
      tourManagerName: "Person 1",
      ...TRIP,
    },
  }),
  traveller: {
    ...JOB_LINK,
    ageGroup: "minor",
    biometricAppointmentDate: "2027-01-10",
    contactNo: "900",
    email: "guest@citius.test",
    entityId: id("traveller1"),
    fullName: "Traveller 1",
    gender: "Male",
    givenName: "Anil",
    guardianTravellerId: id("guardian1"),
    guestCompanions: "Spouse",
    hotelAllocation: "Grand",
    initialGuardianTravellerIds: `${id("guardian1")},${id("guardian2")}`,
    initialParentalConsent: "received",
    initialParentalConsentNote: "By email",
    marketingConsent: "withdrawn",
    marketingConsentNote: "Asked to stop",
    notes: "Aisle",
    parentalConsent: "received",
    parentalConsentNote: "By email",
    passportStatus: "Received",
    secondGuardianTravellerId: id("guardian2"),
    surname: "Rao",
    travelBatchId: id("batch1"),
    travelDate: "2027-03-02",
    travelHub: "Mumbai",
  },
  visa: {
    appointmentDate: "2027-01-25",
    entityId: id("visa1"),
    notes: "Bring originals",
    visaRecordId: id("visa1"),
    visaStatus: "Submitted",
  },
  visa_create: { travellerId: id("traveller1") },
};
const modalOf = (name) => name.split(",")[0];

let createRoot;
let EntityModal;
let PortalConfirmProvider;
let PortalToastProvider;

beforeAll(async () => {
  mock.module("convex/react", () => ({
    useAction: () => nothing,
    useConvex: () => ({ query: () => new Promise(() => undefined) }),
    useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
    useMutation: () => nothing,
    usePaginatedQuery: () => ({
      loadMore: nothing,
      results: pair((n) => ({ batchReference: `JC-1 / B0${n}`, id: id(`batch${n}`) })),
      status: "Exhausted",
    }),
    useQueries: () => ({}),
    useQuery: (reference, args) => {
      if (args === "skip") {
        return;
      }
      const name = getFunctionName(reference);
      if (name === "crm/proposals:listSentForQuery") {
        return args.queryId === id("query1") ? LISTS.proposals : [];
      }
      return name === "crm/ticketing:listBookingFlights"
        ? bookingFor(args)
        : [1, 2, 3].map((n) => ({ fullName: `Guardian ${n}`, id: id(`guardian${n}`) }));
    },
  }));
  // A native select holds its options in the page while closed, so the test can read them all.
  mock.module("@/components/ui/application-select", () => ({
    Select: ({
      "data-field-label": label,
      disabled,
      id: fieldId,
      onValueChange,
      options,
      value,
    }) => (
      <select
        data-field-label={label}
        disabled={disabled}
        id={fieldId}
        onChange={(event) => onValueChange(event.target.value)}
        value={value ?? ""}
      >
        {options.map((option) => (
          <option disabled={option.disabled} key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    ),
  }));
  [{ createRoot }, { EntityModal }, { PortalConfirmProvider }, { PortalToastProvider }] =
    await Promise.all([
      import("react-dom/client"),
      import("../EntityModal"),
      import("../PortalConfirmDialog"),
      import("../PortalToast"),
    ]);
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});

/** Only a form that says what it opened with keeps track, as every form of the portal does. */
const afterChange = (form, patch) =>
  form._opened ? changeForm(form, form, patch) : { ...form, ...patch };

function Dialog({ initial, lists, modal, ref }) {
  const [form, setForm] = useState(initial);
  const [files, setFiles] = useState([]);
  useImperativeHandle(ref, () => ({
    files,
    form,
    reset: () => {
      setForm(initial);
      setFiles([]);
    },
  }));
  return (
    <EntityModal
      access={ACCESS}
      close={nothing}
      error=""
      form={form}
      has={always}
      isSaving={false}
      modal={modal}
      patchForm={(patch) => setForm((current) => afterChange(current, patch))}
      pendingExpenseProofFiles={files}
      pendingProposalFiles={files}
      pendingQueryFiles={files}
      setPendingExpenseProofFiles={setFiles}
      setPendingProposalFiles={setFiles}
      setPendingQueryFiles={setFiles}
      submit={nothing}
      updateForm={(name, value) => setForm((current) => afterChange(current, { [name]: value }))}
      {...lists}
    />
  );
}

const openSaved = (name, lists = LISTS) => openWith(modalOf(name), SAVED[name], lists);

async function openWith(modal, values, lists) {
  const container = document.createElement("div");
  const opener = document.createElement("button");
  document.body.append(opener, container);
  opener.focus();
  const root = createRoot(container);
  const control = createRef();
  const initial = createInitialModalForm({
    initial: values,
    initialForm: INITIAL_FORM,
    type: modal,
    ...lists,
  });
  await act(async () =>
    root.render(
      <PortalToastProvider>
        <PortalConfirmProvider>
          <Dialog initial={initial} lists={lists} modal={modal} ref={control} />
        </PortalConfirmProvider>
      </PortalToastProvider>
    )
  );
  const dialog = await openDialog();
  return {
    close: async () => {
      await act(async () => root.unmount());
      container.remove();
      opener.remove();
    },
    control,
    dialog,
    modal,
  };
}

/** What reaches the server: a field left undefined does not. A file is shown by its name. */
function asReceived(value) {
  if (value instanceof dom.window.File) {
    return value.name;
  }
  if (Array.isArray(value)) {
    return value.map(asReceived);
  }
  if (value?.constructor !== Object) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).flatMap(([field, item]) =>
      item === undefined ? [] : [[field, asReceived(item)]]
    )
  );
}

/** What the server is sent for the dialog as it stands, or what the person is told instead. */
async function save({ control, modal }) {
  const { files, form } = control.current;
  const sent = [];
  const data = {
    has: always,
    pendingExpenseProofFiles: files,
    pendingQueryFiles: files,
    queries: LISTS.queries,
    team: LISTS.team,
  };
  const dependencies = new Proxy(data, {
    get: (known, name) =>
      known[name] ??
      ((args) => {
        sent.push([name, args]);
        return { id: "saved" };
      }),
  });
  try {
    await executeModalCommand({
      adapter: createProductionModalCommandAdapter({
        administration: dependencies,
        commercial: dependencies,
        operations: dependencies,
        policy: { access: ACCESS, has: always, jobCardModals: JOB_CARD_MODALS },
      }),
      form,
      modal,
    });
  } catch (error) {
    // The form's own rules, and the executor's "Select a Job Card."
    if (isPortalValidationError(error) || error.message === "Select a Job Card.") {
      return { refused: error.message };
    }
    throw error;
  }
  return { sent: asReceived(sent) };
}

const labelOf = (node) =>
  node.dataset.fieldLabel ||
  node.closest("fieldset[data-field-key]")?.querySelector("span[id$='-label']")?.textContent ||
  node.closest("div")?.parentElement.querySelector("label")?.textContent ||
  node.id;

const pick = (select, value) => {
  Object.getOwnPropertyDescriptor(dom.window.HTMLSelectElement.prototype, "value").set.call(
    select,
    value
  );
  select.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
};
const CHANGED = { date: "03/03/2027", email: "other@citius.test", number: "33" };

/** What a person can do to each control they can reach: change it, and empty it. */
function editsOf(dialog) {
  const edits = [];
  const add = (how, node, run, shown) =>
    edits.push({ name: `${how} ${labelOf(node)}`, run, shown });
  const reachable = (selector) =>
    [...dialog.querySelectorAll(selector)].filter(
      (node) => !(node.disabled || node.readOnly || node.getAttribute("aria-hidden") === "true")
    );
  for (const select of reachable("select")) {
    const options = [...select.options].filter((option) => !option.disabled);
    const other = options.find((option) => option.value && option.value !== select.value);
    if (other) {
      add("change", select, () => pick(select, other.value));
    }
    if (select.value && options.some((option) => option.value === "")) {
      add("clear", select, () => pick(select, ""), select.selectedOptions[0].textContent);
    }
  }
  // A date is taken when the person leaves the field.
  const typeAndLeave = (input, value) => {
    typeInto(dom, input, value);
    input.dispatchEvent(new dom.window.FocusEvent("focusout", { bubbles: true }));
  };
  // A search box finds a choice. It holds nothing that is saved.
  for (const input of reachable(
    "input:not([type=checkbox], [type=file], [type=hidden], [type=search]), textarea"
  )) {
    if (input.type === "date") {
      continue; // The calendar behind a date field, which writes the same value as the field.
    }
    const kind = input.placeholder === "DD/MM/YYYY" ? "date" : input.type;
    add("change", input, () => typeAndLeave(input, CHANGED[kind] ?? "Changed"));
    if (input.value) {
      add("clear", input, () => typeAndLeave(input, ""));
    }
  }
  for (const input of reachable("input[type=file]")) {
    add("add to", input, () => {
      Object.defineProperty(input, "files", {
        configurable: true,
        value: [new dom.window.File(["x"], "brief.pdf", { type: "application/pdf" })],
      });
      input.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    });
  }
  const groups = new Map();
  for (const box of reachable('[role="checkbox"]')) {
    groups.set(labelOf(box), [...(groups.get(labelOf(box)) ?? []), box]);
  }
  const isChecked = (box) => box.getAttribute("aria-checked") === "true";
  for (const boxes of groups.values()) {
    const [on, off] = [boxes.find(isChecked), boxes.find((box) => !isChecked(box))];
    if (off) {
      add("change", boxes[0], () => off.click());
    }
    if (on) {
      add("clear", boxes[0], () => on.click());
    }
  }
  return edits;
}

/** `upsertStaff` stores the whole record it is sent. Every other update skips what is left out. */
const STORES_WHOLE_RECORD = new Set(["upsertStaff"]);

function leftOut(before, after) {
  const [command, fields] = before.sent[0];
  const next = after.sent.find(([name]) => name === command)?.[1] ?? {};
  return STORES_WHOLE_RECORD.has(command)
    ? []
    : Object.keys(fields).filter((field) => !(field in next));
}

/** A choice stored by id and by name is only gone when the name it showed is gone too. */
function stillNamed({ shown }, { sent }) {
  const [command, fields] = sent[0];
  return (
    Boolean(shown) && STORES_WHOLE_RECORD.has(command) && Object.values(fields).includes(shown)
  );
}

function fault(edit, before, after) {
  if (after.refused) {
    return null;
  }
  if (JSON.stringify(after.sent) === JSON.stringify(before.sent)) {
    return `${edit.name}: not sent`;
  }
  if (stillNamed(edit, after)) {
    return `${edit.name}: still sends ${edit.shown}`;
  }
  const dropped = edit.name.startsWith("clear") ? leftOut(before, after) : [];
  return dropped.length > 0 ? `${edit.name}: left out ${dropped.join(", ")}` : null;
}

/** Runs the steps one after the other, as a person would, and returns what each one gave. */
async function inTurn([item, ...rest], step) {
  if (item === undefined) {
    return [];
  }
  const result = await step(item);
  return [result, ...(await inTurn(rest, step))];
}

/** Makes each edit on its own, saves, and lists the edits the server would never hear of. */
async function faultsIn(opened) {
  const before = await save(opened);
  expect(before.refused).toBeUndefined();
  const edits = editsOf(opened.dialog);
  expect(edits.length).toBeGreaterThan(0);
  const faults = await inTurn(edits, async ({ name }) => {
    const edit = editsOf(opened.dialog).find((entry) => entry.name === name);
    await act(async () => edit.run());
    const found = fault(edit, before, await save(opened));
    await act(async () => opened.control.current.reset());
    return found;
  });
  return faults.filter(Boolean);
}

describe("Every control a person can change in a saved record reaches the server", () => {
  test("Every dialog that saves is here", () => {
    expect([...new Set(Object.keys(SAVED).map(modalOf))].sort()).toEqual(
      [...MODAL_COMMAND_IDS].sort()
    );
  });

  for (const name of Object.keys(SAVED)) {
    test(name, async () => {
      const opened = await openSaved(name);
      try {
        expect(await faultsIn(opened)).toEqual([]);
      } finally {
        await opened.close();
      }
    }, 30_000);
  }
});

/** Dialogs that change a record someone else may have open: they send only what this person changed. */
const EDITS = Object.keys(SAVED).filter(
  (name) => SAVED[name].entityId || ["assignQueryTeams", "queryStatus", "staff"].includes(name)
);
/** What goes unchecked: the record's own id, and the Sales Rep's, whose name is checked beside it. */
const RECORD_ID =
  /^(salesOwnerStaffId|(expense|hotel|invoice|jobCard|leave|pnr|proposal|query|seatAllocation|staff|ticket|tourManager|travelBatch|traveller|visaRecord)Id)$/;

describe("A saved record gets only what this person changed", () => {
  for (const name of EDITS) {
    test(name, async () => {
      const opened = await openWith(modalOf(name), { ...SAVED[name], _opened: {} }, LISTS);
      try {
        expect(await save(opened)).toEqual({ sent: [] });
        // Another visa record brings its own values, so choosing one changes nothing yet.
        // Choosing another Query in Assign teams shows that Query's own team; only its team edits go.
        const edits = editsOf(opened.dialog).filter(
          (edit) =>
            !(
              edit.name.startsWith("add to") ||
              edit.name === "change Visa Record" ||
              (name === "assignQueryTeams" && edit.name === "change Query")
            )
        );
        const problems = await inTurn(edits, async (listed) => {
          const edit = editsOf(opened.dialog).find((entry) => entry.name === listed.name);
          await act(async () => edit.run());
          const { refused, sent } = await save(opened);
          await act(async () => opened.control.current.reset());
          const [[command, fields] = []] = refused ? [] : sent;
          if (refused || command === undefined) {
            // A second look at an edit that sends nothing: it changed nothing the server keeps.
            return refused ? null : `${edit.name}: not sent`;
          }
          const { seen = {}, ...values } = fields;
          const unchecked = Object.keys(values).filter(
            (field) => !(field in seen || RECORD_ID.test(field) || STORES_WHOLE_RECORD.has(command))
          );
          return unchecked.length > 0 || Object.keys(seen).length === 0
            ? `${edit.name}: sent unchecked ${unchecked.join(", ")}`
            : null;
        });
        expect(problems.filter(Boolean)).toEqual([]);
      } finally {
        await opened.close();
      }
    }, 30_000);
  }
});

describe("The Sales Rep of a saved Query", () => {
  // The server takes only an active Sales Rep, and keeps the saved person when none is sent.
  const savedAfter = async (how) => {
    const values = { ...SAVED.query, salesOwnerName: "Someone Who Left" };
    const opened = await openWith(
      "query",
      { ...values, _savedSalesOwnerName: values.salesOwnerName },
      LISTS
    );
    const step = editsOf(opened.dialog).find(({ name }) => name === how);
    await act(async () => step.run());
    const { sent } = await save(opened);
    await opened.close();
    return sent[0][1];
  };

  test("Is not sent back by an edit of something else", async () => {
    const detail = { id: id("query1"), salesOwnerName: "Someone Who Left" };
    expect(createFocusedEditModalForm("query", detail)._savedSalesOwnerName).toBe(
      "Someone Who Left"
    );
    const sent = await savedAfter("change Notes");
    expect(sent.notes).toBe("Changed");
    expect(sent).not.toHaveProperty("salesOwnerName");
    expect(sent).not.toHaveProperty("salesOwnerStaffId");
  });

  test("Is sent when a person changes it", async () => {
    expect(await savedAfter("change Sales Rep")).toMatchObject({
      salesOwnerName: "Person 1",
      salesOwnerStaffId: id("staff1"),
    });
    expect(await savedAfter("clear Sales Rep")).toMatchObject({ salesOwnerName: "" });
  });
});

describe("The team of a saved Query", () => {
  const assigned = {
    contractingOwnerId: id("staff1"),
    submittedToContractingAt: "2026-12-01T00:00:00.000Z",
    ticketingScope: "Domestic",
  };
  const roles = (...names) => ({ permissions: getPermissionsForRoles(names), roles: names });
  const CHANGE = "To change the Contracting SPOC or Ticketing Scope, press";

  test.each([
    ["a director", roles("Directors"), assigned, `${CHANGE} “Assign teams” on the Query.`],
    ["Sales, before it is set", roles("Sales"), {}, `${CHANGE} “Assign contracting” on the Query.`],
    [
      "Sales, once it is set",
      roles("Sales"),
      assigned,
      "A head or director can change them with “Assign teams” on the Query.",
    ],
    [
      "a director, before it is submitted",
      roles("Directors"),
      {},
      "press “Submit to Contracting” on the Query, then “Assign teams”.",
    ],
  ])("Names the button that changes it for %s", async (_who, access, team, help) => {
    const query = createFocusedEditModalForm("query", { id: id("query1"), ...team });
    const opened = await openWith("query", query, { ...LISTS, access });
    const shown = opened.dialog.textContent;
    await opened.close();
    expect(shown).toContain(help);
  });
});

describe("The margin of a confirmed Query", () => {
  const edit = async (values, how) => {
    const opened = await openWith("salesDecision", { ...SAVED.salesDecision, ...values }, LISTS);
    const step = editsOf(opened.dialog).find(({ name }) => name === `${how} Approx. Margin (INR)`);
    await act(async () => step?.run());
    const result = await save(opened);
    await opened.close();
    return result;
  };

  test("Cannot be emptied once saved, and says so", async () => {
    expect(await edit({ approxMargin: "900" }, "clear")).toEqual({
      refused: "Enter the margin. A saved margin can be changed, but not removed.",
    });
  });

  test("Can be left empty while none is saved, and changed at any time", async () => {
    const left = await edit({ approxMargin: "" }, "clear");
    expect(left.sent[0][1]).not.toHaveProperty("approxMargin");
    const changed = await edit({ approxMargin: "0" }, "change");
    expect(changed.sent[0][1].approxMargin).toBe(33);
  });
});

describe("A dialog whose lists have not loaded shows no stored id", () => {
  for (const name of Object.keys(SAVED)) {
    test(name, async () => {
      const { close, dialog } = await openSaved(name, NO_LISTS);
      const shown = [
        dialog.textContent,
        ...[...dialog.querySelectorAll("input, textarea")].map((input) => input.value),
      ];
      await close();
      expect(shown.filter((text) => STORED_ID.test(text))).toEqual([]);
    });
  }
});

const FULL_JOB = {
  ...LISTS.jobCards[0],
  confirmedPax: 12,
  contractingOwnerId: id("staff1"),
  contractingOwnerName: "Person 1",
  operationsOwnerId: id("staff1"),
  operationsOwnerName: "Person 1",
  roomCount: 6,
  status: "In Operations",
  ticketingOwnerId: id("staff1"),
  ticketingOwnerName: "Person 1",
  tourManagerName: "Person 1",
  ...TRIP,
};
const JOB_LISTS = { ...LISTS, jobCards: [FULL_JOB, LISTS.jobCards[1]] };
/** What a person types into each new record that hangs on a Job Card. */
const NEW_ON_A_JOB = {
  expense: { cardAmount: "100", category: "Transport", expenseDate: "2026-12-20", paidBy: "Me" },
  hotel: { hotelName: "Grand" },
  invoice: { invoiceNumber: "INV-9" },
  pnr: { pnrCode: "PNR9" },
  seat: { seatNumber: "14C" },
  ticket: { ticketNumber: "T-9" },
  tourManager: { staffId: id("staff2") },
  travelBatch: {},
  traveller: { fullName: "Traveller 9" },
};

/** Opens the dialog, picks each Job Card in turn, and returns what Save then sends. */
async function savedAfterJobs(modal, values, jobIds) {
  const opened = await openWith(modal, values, JOB_LISTS);
  const jobCard = () =>
    [...opened.dialog.querySelectorAll("select")].find((node) => labelOf(node) === "Job Card");
  await inTurn(jobIds, (jobId) => act(async () => pick(jobCard(), jobId)));
  const result = await save(opened);
  await opened.close();
  return result;
}

describe("A Job Card picked by mistake leaves nothing on the next one", () => {
  const [full, blank] = JOB_LISTS.jobCards.map((job) => job.id);
  for (const [modal, typed] of Object.entries(NEW_ON_A_JOB)) {
    test(modal, async () => {
      const direct = await savedAfterJobs(modal, typed, [blank]);
      expect(direct.sent).toHaveLength(1);
      expect(await savedAfterJobs(modal, typed, [full, blank])).toEqual(direct);
      expect(await savedAfterJobs(modal, typed, [full, "", blank])).toEqual(direct);
    });
  }

  test("What the person typed stays", async () => {
    const { sent } = await savedAfterJobs("hotel", { city: "Ganja", hotelName: "Grand" }, [blank]);
    expect(sent[0][1].city).toBe("Ganja");
  });

  test("A Tour Manager entry moved to another Job Card keeps its own person", async () => {
    const outside = {
      ...SAVED.tourManager,
      jobCardId: blank,
      staffId: "",
      tourManagerName: "Ravi",
    };
    const { sent } = await savedAfterJobs("tourManager", outside, [full]);
    expect(sent[0][1]).toMatchObject({ jobCardId: full, name: "Ravi" });
  });

  test("A new Tour Manager entry is refused until its person is chosen", async () => {
    expect(await savedAfterJobs("tourManager", {}, [full])).toEqual({
      refused: "Select a tour manager.",
    });
  });
});

describe("Opening a saved record fills none of its blanks from the records it links to", () => {
  const full = {
    ...JOB_LISTS,
    jobCards: [FULL_JOB],
    queries: LISTS.queries.map((query) => ({ ...query, budgetAmount: 500, paxCount: 9, ...TRIP })),
    travellers: LISTS.travellers.map((traveller) => ({
      ...traveller,
      foodPreference: "Jain",
      paymentType: "Self Paid",
      travelBatchId: id("batch1"),
    })),
  };
  for (const [name, saved] of Object.entries(SAVED).filter(([, form]) => form.entityId)) {
    test(name, () => {
      const blank = Object.fromEntries(
        Object.entries(saved).map(([field, value]) => {
          const link = field === "queryIds" || field.endsWith("Id");
          return [field, link ? value : ""];
        })
      );
      const opened = createInitialModalForm({
        initial: blank,
        initialForm: INITIAL_FORM,
        type: modalOf(name),
        ...full,
      });
      expect(opened).toMatchObject(blank);
    });
  }

  test("An Office expense is not put on the only Job Card there is", () => {
    const office = { entityId: id("expense1"), expenseType: "office", jobCardId: "" };
    const opened = createInitialModalForm({
      initial: office,
      initialForm: INITIAL_FORM,
      type: "expense",
      ...full,
    });
    expect(opened.jobCardId).toBe("");
  });
});

describe("A price typed on a proposal stays when its Queries change", () => {
  const costs = (land, air, visa) => ({
    contractingAirlinesCost: air,
    contractingLandCost: land,
    contractingVisaCost: visa,
  });
  const lists = {
    ...LISTS,
    proposals: [],
    queries: [
      { ...LISTS.queries[0], ...costs(1000, 200, 30) },
      { ...LISTS.queries[1], ...costs(5000, 600, 70) },
    ],
  };
  const FIRST = { airfarePerPax: 200, landCostPerPax: 1000, visaCostPerPax: 30 };
  const SECOND = { airfarePerPax: 600, landCostPerPax: 5000, visaCostPerPax: 70 };
  const [first, second] = ["Q-1 - Client 1", "Q-2 - Client 2"];
  const toggle = (label) => (dialog) =>
    dialog.querySelector(`[role="checkbox"][aria-label="${label}"]`).click();
  const type = (label, value) => (dialog) =>
    typeInto(
      dom,
      [...dialog.querySelectorAll("input")].find((input) => labelOf(input) === label),
      value
    );

  /** Opens the dialog, does each step in turn, and returns what Save then sends. */
  const savedAfter = async (values, steps) => {
    const opened = await openWith("proposal", values, lists);
    await inTurn(steps, (step) => act(async () => step(opened.dialog)));
    const result = await save(opened);
    await opened.close();
    return result.sent[0][1];
  };

  test("A second Query beside the first", async () => {
    const steps = [toggle(first), type("Land Cost/Pax", "1234"), toggle(second)];
    const sent = await savedAfter({}, steps);
    expect(sent).toMatchObject({ ...FIRST, landCostPerPax: 1234 });
    expect(sent.queryIds).toEqual([id("query1"), id("query2")]);
  });

  test("A price emptied by hand is not filled in again by a second Query", async () => {
    const sent = await savedAfter({}, [toggle(first), type("Visa Cost/Pax", ""), toggle(second)]);
    expect(sent).toMatchObject({ ...FIRST, visaCostPerPax: 0 });
  });

  test("A price typed before any Query is chosen", async () => {
    const sent = await savedAfter({}, [type("Land Cost/Pax", "1234"), toggle(first)]);
    expect(sent).toMatchObject({ ...FIRST, landCostPerPax: 1234 });
  });

  test("Another Query in place of the first brings its own prices, except for a typed one", async () => {
    const swap = [toggle(first), toggle(second)];
    expect(await savedAfter({}, [toggle(first), ...swap])).toMatchObject(SECOND);
    expect(await savedAfter({}, [toggle(first), toggle(second), toggle(first)])).toMatchObject(
      SECOND
    );
    expect(
      await savedAfter({}, [toggle(first), type("Airfare/Pax", "250"), ...swap])
    ).toMatchObject({ ...SECOND, airfarePerPax: 250 });
  });

  test("A new proposal shows the client of its Query, which is what the server stores", async () => {
    const clientName = (dialog) =>
      [...dialog.querySelectorAll("input, textarea")].find((field) =>
        labelOf(field).startsWith("Client Name")
      );
    const opened = await openWith("proposal", {}, lists);
    const seen = [];
    const look = (dialog) => seen.push([clientName(dialog).value, clientName(dialog).readOnly]);
    await inTurn(
      [type("Client Name", "Typed"), look, toggle(first), look, toggle(first), look],
      (step) => act(async () => step(opened.dialog))
    );
    await opened.close();
    expect(seen).toEqual([
      ["Typed", false],
      ["Client 1", true],
      ["Client 1", false],
    ]);
  });

  test("A client renamed on a saved proposal stays, because the server stores it", async () => {
    const sent = await savedAfter(SAVED.proposal, [
      type("Client Name", "Harbourline"),
      toggle(second),
      toggle(first),
    ]);
    expect(sent).toMatchObject({ clientName: "Harbourline", queryIds: [id("query2")] });
  });

  test("The saved prices of a proposal", async () => {
    expect(await savedAfter(SAVED.proposal, [toggle(second)])).toMatchObject({
      airfarePerPax: 2000,
      landCostPerPax: 4000,
      visaCostPerPax: 500,
    });
  });
});

describe("A ticket moved to another PNR", () => {
  const move = (dialog) => {
    const pnr = [...dialog.querySelectorAll("select")].find((field) =>
      field.dataset.fieldLabel?.startsWith("PNR")
    );
    pnr.value = id("pnr2");
    pnr.dispatchEvent(new window.Event("change", { bubbles: true }));
  };
  const NOTE = "Traveller 1 keeps seat 12A on the old PNR. Change it in Seat Allocation";

  test("Says which seat stays behind and leads to it, in a tab of its own", async () => {
    const { close, dialog } = await openSaved("ticket");
    expect(dialog.textContent).not.toContain("on the old PNR");
    await act(async () => move(dialog));
    expect(dialog.querySelector('[role="status"]').textContent).toBe(NOTE);
    const link = [...dialog.querySelectorAll("a")].find(({ textContent }) =>
      textContent.includes("Seat Allocation")
    );
    expect(link.getAttribute("href")).toBe(
      `/portal/seat-allocation?jc=${id("job1")}&q=Traveller+1`
    );
    expect(link.target).toBe("_blank");
    await close();
  });

  test.each([
    [["3C", "12A"], "keeps 2 seats (3C, 12A) on the old PNR. Change them in Seat Allocation"],
    [["12A", "12A"], "keeps 2 seats (12A) on the old PNR. Change them in Seat Allocation"],
  ])("Names every seat of %j that stays behind", async (seats, said) => {
    try {
      seatsLeft = seats;
      const { close, dialog } = await openSaved("ticket");
      await act(async () => move(dialog));
      expect(dialog.querySelector('[role="status"]').textContent).toContain(said);
      await close();
    } finally {
      seatsLeft = ["12A"];
    }
  });

  test("A new ticket moves nobody", async () => {
    const { entityId: _entityId, ...fresh } = SAVED.ticket;
    const { close, dialog } = await openWith("ticket", fresh, LISTS);
    await act(async () => move(dialog));
    expect(dialog.textContent).not.toContain("on the old PNR");
    await close();
  });
});

test("An invoice's received amount says that link payments in rupees are added automatically", async () => {
  const { close, dialog } = await openSaved("invoice");
  const label = [...dialog.querySelectorAll("label")].find((candidate) =>
    candidate.textContent.startsWith("Received Amount")
  );
  const input = document.getElementById(label.htmlFor);
  const help = document.getElementById(input.getAttribute("aria-describedby").split(" ")[0]);
  expect(help.textContent).toBe(
    "Rupees paid on a payment link are added here automatically. Do not add them yourself."
  );
  await close();
});
