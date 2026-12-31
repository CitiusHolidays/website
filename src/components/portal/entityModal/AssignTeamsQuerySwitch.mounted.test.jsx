import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { act, createRef, useImperativeHandle, useState } from "react";
import { assigneeRoles } from "@/lib/portal/assigneeRoles";
import { assignTeamsForm } from "@/lib/portal/assignTeamsForm";
import { PORTAL_ROLES } from "@/lib/portal/constants";
import { createProductionModalCommandAdapter } from "@/lib/portal/modalCommandAdapter";
import { executeModalCommand } from "@/lib/portal/modalCommandExecutor";
import { createInitialModalForm, JOB_CARD_MODALS } from "@/lib/portal/modalLifecycle";
import { changeForm } from "@/lib/portal/recordChanges";
import { INITIAL_FORM } from "@/lib/portal/workspaceContract";
import { installPortalDom, openDialog } from "../workspace/officeCheckIn/officeCheckInTestHarness";

const dom = installPortalDom("https://citius.test/portal/queries");
const nothing = () => undefined;
const always = () => true;
const ACCESS = { permissions: [], roles: ["Contracting Head"], staffId: "" };
const QUERIES = [
  {
    clientName: "Client A",
    contractingOwnerId: "staff-a1",
    id: "query-a",
    queryCode: "Q-A",
    ticketingOwnerId: "staff-a2",
    ticketingScope: "Both",
  },
  { clientName: "Client B", id: "query-b", queryCode: "Q-B" },
  {
    clientName: "Client C",
    contractingOwnerId: "staff-c1",
    id: "query-c",
    queryCode: "Q-C",
    ticketingOwnerId: "staff-c2",
    ticketingScope: "International",
  },
];
const TEAM = [
  { id: "staff-a1", name: "Contracting A", roles: ["Contracting"] },
  { id: "staff-a2", name: "Ticketing A", roles: ["Ticketing"] },
  { id: "staff-b1", name: "Contracting B", roles: ["Contracting"] },
  { id: "staff-c1", name: "Contracting C", roles: ["Contracting"] },
  { id: "staff-c2", name: "Ticketing C", roles: ["Ticketing"] },
];

let createRoot;
let EntityModal;
let PortalConfirmProvider;
let PortalToastProvider;

beforeAll(async () => {
  mock.module("convex/react", () => ({
    useAction: () => nothing,
    useConvex: () => ({ query: nothing }),
    useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
    useMutation: () => nothing,
    usePaginatedQuery: () => ({ loadMore: nothing, results: [], status: "Exhausted" }),
    useQueries: () => ({}),
    useQuery: () => undefined,
  }));
  mock.module("@/components/ui/application-select", () => ({
    Select: ({
      "data-field-key": fieldKey,
      "data-field-label": label,
      disabled,
      id,
      onValueChange,
      options,
      value,
    }) => (
      <select
        data-field-key={fieldKey}
        data-field-label={label}
        disabled={disabled}
        id={id}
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

function Dialog({ initial, modal = "assignQueryTeams", ref, team = TEAM }) {
  const [form, setForm] = useState(initial);
  useImperativeHandle(ref, () => ({ form }));
  return (
    <EntityModal
      access={ACCESS}
      close={nothing}
      error=""
      form={form}
      has={always}
      isSaving={false}
      modal={modal}
      patchForm={(patch) => setForm((current) => changeForm(current, current, patch))}
      pendingExpenseProofFiles={[]}
      pendingProposalFiles={[]}
      pendingQueryFiles={[]}
      queries={QUERIES}
      submit={nothing}
      team={team}
      updateForm={(name, value) =>
        setForm((current) => changeForm(current, current, { [name]: value }))
      }
    />
  );
}

async function openForm(props) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <PortalToastProvider>
        <PortalConfirmProvider>
          <Dialog {...props} />
        </PortalConfirmProvider>
      </PortalToastProvider>
    )
  );
  const dialog = await openDialog();
  expect(dialog).not.toBeNull();
  return {
    close: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
    dialog,
  };
}

async function openAssignTeams() {
  const control = createRef();
  const initial = {
    ...createInitialModalForm({
      access: ACCESS,
      initial: assignTeamsForm(QUERIES[0]),
      initialForm: INITIAL_FORM,
      queries: [],
      team: TEAM,
      type: "assignQueryTeams",
    }),
    _opened: {},
  };
  return { ...(await openForm({ initial, ref: control })), control };
}

const field = (dialog, key) => dialog.querySelector(`select[data-field-key="${key}"]`);
const visibleTeam = (dialog) => ({
  queryId: field(dialog, "queryId").value,
  staffId: field(dialog, "staffId").value,
  ticketingScope: field(dialog, "ticketingScope").value,
  ticketingStaffId: field(dialog, "ticketingStaffId").value,
});

async function pick(dialog, key, value) {
  const select = field(dialog, key);
  await act(() => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLSelectElement.prototype, "value").set.call(
      select,
      value
    );
    select.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  });
}

async function saveAssignTeams(form) {
  const sent = [];
  const dependencies = new Proxy(
    { has: always, queries: [], team: [] },
    {
      get: (known, name) =>
        known[name] ??
        ((args) => {
          sent.push([name, args]);
          return { id: "saved" };
        }),
    }
  );
  await executeModalCommand({
    adapter: createProductionModalCommandAdapter({
      administration: dependencies,
      commercial: dependencies,
      operations: dependencies,
      policy: { access: ACCESS, has: always, jobCardModals: JOB_CARD_MODALS },
    }),
    form,
    modal: "assignQueryTeams",
  });
  return sent;
}

test("switching Query in Assign teams resets or refills the team and sends only its own changes", async () => {
  const page = await openAssignTeams();
  try {
    expect(visibleTeam(page.dialog)).toEqual({
      queryId: "query-a",
      staffId: "staff-a1",
      ticketingScope: "Both",
      ticketingStaffId: "staff-a2",
    });
    expect(page.control.current.form._opened).toEqual({});

    await pick(page.dialog, "queryId", "query-b");
    expect(visibleTeam(page.dialog)).toEqual({
      queryId: "query-b",
      staffId: "",
      ticketingScope: "",
      ticketingStaffId: "",
    });
    expect(page.control.current.form).toMatchObject({
      _opened: { staffId: "", ticketingScope: "", ticketingStaffId: "" },
      _saved: {},
      queryId: "query-b",
    });

    await pick(page.dialog, "staffId", "staff-b1");
    await pick(page.dialog, "ticketingScope", "Domestic");
    expect(await saveAssignTeams(page.control.current.form)).toEqual([
      [
        "assignQueryTeams",
        {
          contractingStaffId: "staff-b1",
          queryId: "query-b",
          seen: { contractingStaffId: "", ticketingScope: "" },
          ticketingScope: "Domestic",
        },
      ],
    ]);

    await pick(page.dialog, "queryId", "query-c");
    expect(visibleTeam(page.dialog)).toEqual({
      queryId: "query-c",
      staffId: "staff-c1",
      ticketingScope: "International",
      ticketingStaffId: "staff-c2",
    });
    expect(page.control.current.form).toMatchObject({
      _opened: {
        staffId: "staff-c1",
        ticketingScope: "International",
        ticketingStaffId: "staff-c2",
      },
      _saved: {},
      queryId: "query-c",
    });
    expect(await saveAssignTeams(page.control.current.form)).toEqual([]);

    await pick(page.dialog, "ticketingScope", "Both");
    expect(await saveAssignTeams(page.control.current.form)).toEqual([
      [
        "assignQueryTeams",
        {
          queryId: "query-c",
          seen: { ticketingScope: "International" },
          ticketingScope: "Both",
        },
      ],
    ]);
  } finally {
    await page.close();
  }
});

const EVERY_ROLE = PORTAL_ROLES.map((role) => ({ id: `staff-${role}`, name: role, roles: [role] }));

// Whom each server command takes is held beside these roles, in assigneeRoles.convex.integration.ts.
test.each([
  ["assignContracting", "contracting", "staffId"],
  ["assignQueryTeams", "contracting", "staffId"],
  ["assignQueryTeams", "ticketing", "ticketingStaffId"],
  ["assignQueryTicketing", "ticketing", "ticketingStaffId"],
  ["assignJobCardCreator", "accounts", "staffId"],
  ["assignContractingOwner", "contracting", "staffId"],
  ["assignOperationsOwner", "operations", "staffId"],
  ["assignTicketingOwner", "ticketing", "staffId"],
])("%s offers the %s people its save accepts", async (modal, people, key) => {
  const page = await openForm({ initial: { ...INITIAL_FORM }, modal, team: EVERY_ROLE });
  try {
    const offered = [...field(page.dialog, key).options].map(({ label, value }) => value && label);
    expect(new Set(offered.filter(Boolean))).toEqual(new Set(assigneeRoles(modal)[people]));
  } finally {
    await page.close();
  }
});
