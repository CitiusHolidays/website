import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { act, useState } from "react";
import { createProductionModalCommandAdapter } from "@/lib/portal/modalCommandAdapter";
import { executeModalCommand } from "@/lib/portal/modalCommandExecutor";
import { createInitialModalForm, JOB_CARD_MODALS } from "@/lib/portal/modalLifecycle";
import { INITIAL_FORM } from "@/lib/portal/workspaceContract";
import { installPortalDom, typeInto } from "../workspace/officeCheckIn/officeCheckInTestHarness";

const dom = installPortalDom("https://citius.test/portal/visa");
const nothing = () => undefined;
const always = () => true;

const FILLED = {
  appointmentDate: "2027-01-25",
  id: "visa_1",
  jobCode: "JC/AB/084",
  notes: "Passport held by the embassy",
  status: "Submitted",
  travellerName: "Meera Iyer",
};
const BLANK = {
  appointmentDate: "",
  id: "visa_2",
  jobCode: "JC/AB/084",
  notes: "",
  status: "Checklist Shared",
  travellerName: "Arjun Rao",
};
const VISAS = [FILLED, BLANK];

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
    usePaginatedQuery: () => ({ loadMore: nothing, results: [], status: "Exhausted" }),
    useQueries: () => ({}),
    useQuery: nothing,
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

/** Edit Visa as the workspace runs it: opened from a row, saved through the production command. */
function EditVisa({ record, saved }) {
  const [form, setForm] = useState(() =>
    createInitialModalForm({
      initial: {
        appointmentDate: record.appointmentDate,
        entityId: record.id,
        notes: record.notes,
        visaRecordId: record.id,
        visaStatus: record.status,
      },
      initialForm: INITIAL_FORM,
      type: "visa",
      visas: VISAS,
    })
  );
  const submit = (event) => {
    event.preventDefault();
    return executeModalCommand({
      adapter: createProductionModalCommandAdapter({
        administration: {},
        commercial: {},
        operations: {
          updateVisaRecord: (args) => {
            saved.push(args);
          },
        },
        policy: { access: {}, has: always, jobCardModals: JOB_CARD_MODALS },
      }),
      form,
      modal: "visa",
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
      modal="visa"
      patchForm={(patch) => setForm((current) => ({ ...current, ...patch }))}
      submit={submit}
      travellersWithoutVisa={[]}
      updateForm={(name, value) => setForm((current) => ({ ...current, [name]: value }))}
      visas={VISAS}
    />
  );
}

function field(label) {
  const { htmlFor } = [...document.querySelectorAll("label")].find((node) =>
    node.textContent.startsWith(label)
  );
  return document.getElementById(htmlFor);
}

async function chooseRecord(record) {
  await act(async () =>
    field("Visa Record").dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }))
  );
  await act(async () =>
    [...document.querySelectorAll('[role="option"]')]
      .find((option) => option.textContent.trim() === `${record.travellerName} - ${record.jobCode}`)
      .click()
  );
}

async function waitForDialog(deadline = Date.now() + 5000) {
  if (document.querySelector('[role="dialog"]') || Date.now() > deadline) {
    return;
  }
  await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
  await waitForDialog(deadline);
}

/** The values on screen, as the person reads them. */
const shown = () => ({
  appointmentDate: field("Appointment Date").value,
  notes: field("Notes").value,
  status: field("Visa Status").textContent.trim(),
});

/** Opens Edit Visa on a record, makes the change, saves, and returns what was shown and sent. */
async function saveAfter(record, change) {
  const saved = [];
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () =>
      root.render(
        <PortalToastProvider>
          <PortalConfirmProvider>
            <EditVisa record={record} saved={saved} />
          </PortalConfirmProvider>
        </PortalToastProvider>
      )
    );
    await waitForDialog();
    await change();
    const values = shown();
    await act(async () =>
      document.querySelector('[data-testid="portal-entity-modal-save"]').click()
    );
    return { saved, values };
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
}

test("Choosing another visa record shows and saves that record's own values, blanks included", async () => {
  const { saved, values } = await saveAfter(FILLED, () => chooseRecord(BLANK));
  expect(saved).toEqual([
    { appointmentDate: "", notes: "", status: "Checklist Shared", visaRecordId: "visa_2" },
  ]);
  expect(values).toEqual({ appointmentDate: "", notes: "", status: "Checklist Shared" });
});

test("What was typed for one visa record is not saved onto the next one chosen", async () => {
  const { saved, values } = await saveAfter(BLANK, async () => {
    await act(async () => typeInto(dom, field("Notes"), "Meant for Arjun only"));
    await chooseRecord(FILLED);
    expect(shown().notes).toBe(FILLED.notes);
    await chooseRecord(BLANK);
  });
  expect(saved).toEqual([
    { appointmentDate: "", notes: "", status: "Checklist Shared", visaRecordId: "visa_2" },
  ]);
  expect(values.notes).toBe("");
});
